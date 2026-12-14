import type {
  EntityAdapter,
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

export interface RunExportCallbacks {
  onProgress?: (progress: ExportProgress) => void;
  onFile?: (file: ExportFileEntry) => Promise<void> | void;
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

    for (const moduleId of options.modules) {
      if (signal?.aborted) {
        cancelled = true;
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

      callbacks.onProgress?.({
        phase: "listing",
        moduleId,
        completed: 0,
        total: 0,
        message: `Listing ${adapter.label}...`,
      });

      const limitHint =
        !options.currentEntityId &&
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

      // Deduplicate by ID to guard against pagination drift.
      const seen = new Set<string>();
      const uniqueItems = listedItems.filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });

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

        callbacks.onProgress?.({
          phase: "exporting",
          moduleId,
          completed: i + 1,
          total: cappedItems.length,
          message: `Exporting ${adapter.label} (${i + 1}/${cappedItems.length}): ${item.title}`,
        });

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
        } catch (err) {
          if (signal?.aborted) {
            cancelled = true;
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
      appRelease,
      modules: moduleSummaries,
      errors,
    };

    callbacks.onProgress?.({
      phase: cancelled ? "cancelled" : "done",
      completed: 1,
      total: 1,
      message: cancelled ? "Export cancelled." : "Export complete.",
    });

    return { report, syncIndex: nextIndex };
  }
}
