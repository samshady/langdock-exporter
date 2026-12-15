import type {
  EntityAdapter,
  EntityItemMeta,
  EntityModuleId,
  ExportErrorRecord,
  ExportFileEntry,
  ExportModuleSummary,
  ExportOptions,
  ExportProgress,
  ExportReport,
  ProbeResult,
  SyncIndex,
} from "./types.js";
import { isFatalFileSystemError } from "../packaging/folder.js";

export interface RunExportCallbacks {
  onProgress?: (progress: ExportProgress) => void;
  onFile?: (file: ExportFileEntry) => Promise<void> | void;
  onSyncCheckpoint?: (index: SyncIndex) => Promise<void> | void;
}

export interface RunExportResult {
  report: ExportReport;
  syncIndex: SyncIndex;
}

export class ExporterRegistry {
  private readonly adapters = new Map<EntityModuleId, EntityAdapter>();

  register(adapter: EntityAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: EntityModuleId): EntityAdapter | undefined {
    return this.adapters.get(id);
  }

  listAdapters(): EntityAdapter[] {
    return Array.from(this.adapters.values());
  }

  async preflightAll(
    moduleIds?: EntityModuleId[],
    signal?: AbortSignal,
  ): Promise<ProbeResult[]> {
    const targets = moduleIds
      ? moduleIds
          .map((id) => this.adapters.get(id))
          .filter((a): a is EntityAdapter => Boolean(a))
      : this.listAdapters();

    const results: ProbeResult[] = [];
    for (const adapter of targets) {
      if (signal?.aborted) break;
      try {
        results.push(await adapter.probe(signal));
      } catch (err) {
        results.push({
          moduleId: adapter.id,
          label: adapter.label,
          status: "unavailable",
          featureFlagged: adapter.featureFlagged,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
    return results;
  }

  async runExport(
    options: ExportOptions,
    existingIndex: SyncIndex = {},
    callbacks: RunExportCallbacks = {},
    signal?: AbortSignal,
    appRelease?: string,
  ): Promise<RunExportResult> {
    const startedAt = new Date().toISOString();
    const nextIndex: SyncIndex = { ...existingIndex };
    const moduleSummaries: ExportModuleSummary[] = [];
    const errors: ExportErrorRecord[] = [];
    let cancelled = false;
    let abortedByFatalError: string | undefined;

    const sinceMs = options.sinceIso ? Date.parse(options.sinceIso) : Number.NaN;
    const hasSinceFilter = Number.isFinite(sinceMs);

    for (const moduleId of options.modules) {
      if (signal?.aborted || abortedByFatalError) {
        cancelled = Boolean(signal?.aborted);
        break;
      }

      const adapter = this.adapters.get(moduleId);
      if (!adapter) {
        errors.push({ moduleId, message: `Unknown module: ${moduleId}` });
        continue;
      }

      callbacks.onProgress?.({
        phase: "preflight",
        moduleId,
        completed: 0,
        total: 0,
        message: `Checking ${adapter.label}...`,
      });

      const probe = await adapter.probe(signal);
      if (probe.status !== "available") {
        moduleSummaries.push({
          moduleId,
          probeStatus: probe.status,
          listed: 0,
          exported: 0,
          skippedUnchanged: 0,
          failed: 0,
        });
        if (!adapter.featureFlagged && probe.status !== "phase_0_stub") {
          errors.push({
            moduleId,
            message: `Skipped ${adapter.label}: ${probe.detail}`,
            httpStatus: probe.httpStatus,
          });
        }
        continue;
      }

      let uniqueItems: EntityItemMeta[];

      // Fast path for "Export Current Chat / Current Project": skip full list pagination!
      if (options.currentEntityId && options.modules.length === 1) {
        uniqueItems = [
          {
            id: options.currentEntityId,
            title: options.currentEntityId,
          },
        ];
      } else {
        callbacks.onProgress?.({
          phase: "listing",
          moduleId,
          completed: 0,
          total: 0,
          message: `Listing ${adapter.label}...`,
        });

        const limitHint =
          !options.currentEntityId &&
          !hasSinceFilter &&
          options.maxItemsPerModule &&
          options.maxItemsPerModule > 0
            ? options.maxItemsPerModule
            : undefined;

        let listedItems = await adapter.list(signal, limitHint);
        if (options.currentEntityId) {
          listedItems = listedItems.filter(
            (item) => item.id === options.currentEntityId,
          );
        }

        if (hasSinceFilter) {
          listedItems = listedItems.filter((item) => {
            const ts = item.updatedAt || item.createdAt;
            if (!ts) return true; // Keep undated items rather than silently dropping
            const itemMs = Date.parse(ts);
            return !Number.isFinite(itemMs) || itemMs >= sinceMs;
          });
        }

        const seen = new Set<string>();
        uniqueItems = listedItems.filter((item) => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
      }

      const cappedItems =
        options.maxItemsPerModule && options.maxItemsPerModule > 0
          ? uniqueItems.slice(0, options.maxItemsPerModule)
          : uniqueItems;

      const summary: ExportModuleSummary = {
        moduleId,
        probeStatus: probe.status,
        listed: cappedItems.length,
        exported: 0,
        skippedUnchanged: 0,
        failed: 0,
      };

      if (options.dryRun) {
        moduleSummaries.push(summary);
        continue;
      }

      let rollingAvgMs = 0;

      for (let i = 0; i < cappedItems.length; i += 1) {
        if (signal?.aborted) {
          cancelled = true;
          break;
        }

        const item = cappedItems[i];
        if (!item) continue;

        const indexKey = `${moduleId}:${item.id}`;
        const prev = nextIndex[indexKey];
        if (
          options.incremental &&
          !options.currentEntityId &&
          prev &&
          item.updatedAt &&
          prev.updatedAt === item.updatedAt
        ) {
          summary.skippedUnchanged += 1;
          callbacks.onProgress?.({
            phase: "exporting",
            moduleId,
            completed: i + 1,
            total: cappedItems.length,
            message: `Unchanged (${i + 1}/${cappedItems.length}): ${item.title}`,
          });
          continue;
        }

        const remaining = cappedItems.length - i;
        const etaSeconds =
          rollingAvgMs > 0 ? Math.max(1, Math.round((rollingAvgMs * remaining) / 1000)) : undefined;

        callbacks.onProgress?.({
          phase: "exporting",
          moduleId,
          completed: i + 1,
          total: cappedItems.length,
          message: `Exporting ${adapter.label} (${i + 1}/${cappedItems.length}): ${item.title}`,
          etaSeconds,
        });

        const itemStart = Date.now();
        try {
          const files = await adapter.exportItem(item, options, signal);
          for (const file of files) {
            await callbacks.onFile?.(file);
          }
          nextIndex[indexKey] = {
            updatedAt: item.updatedAt,
            exportedAt: new Date().toISOString(),
            files: files.map((f) => f.path),
          };
          summary.exported += 1;
          // Persist checkpoint after every succeeded item so a browser crash or cancel resumes cleanly.
          await callbacks.onSyncCheckpoint?.(nextIndex);

          const elapsed = Date.now() - itemStart;
          rollingAvgMs = rollingAvgMs === 0 ? elapsed : rollingAvgMs * 0.7 + elapsed * 0.3;
        } catch (err) {
          if (signal?.aborted) {
            cancelled = true;
            break;
          }
          if (isFatalFileSystemError(err)) {
            abortedByFatalError = err instanceof Error ? err.message : String(err);
            errors.push({
              moduleId,
              itemId: item.id,
              message: `Fatal storage error: ${abortedByFatalError}`,
            });
            break;
          }
          summary.failed += 1;
          errors.push({
            moduleId,
            itemId: item.id,
            message: err instanceof Error ? err.message : String(err),
          });
        }
      }

      moduleSummaries.push(summary);
    }

    const report: ExportReport = {
      startedAt,
      finishedAt: new Date().toISOString(),
      dryRun: options.dryRun,
      cancelled,
      abortedByFatalError,
      appRelease,
      modules: moduleSummaries,
      errors,
    };

    callbacks.onProgress?.({
      phase: cancelled ? "cancelled" : "done",
      completed: 1,
      total: 1,
      message: abortedByFatalError
        ? `Stopped on storage error: ${abortedByFatalError}`
        : cancelled
          ? "Export cancelled."
          : "Export complete.",
    });

    return { report, syncIndex: nextIndex };
  }
}
