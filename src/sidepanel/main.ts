import { LANGDOCK_MODULES } from "../adapters/langdock/index.js";
import type { EntityModuleId, ExportOptions } from "../core/types.js";

const moduleListEl = document.getElementById("module-list") as HTMLDivElement;
const statusOutputEl = document.getElementById("status-output") as HTMLPreElement;
const btnPreflight = document.getElementById("btn-preflight") as HTMLButtonElement;
const btnExport = document.getElementById("btn-export") as HTMLButtonElement;
const btnCancel = document.getElementById("btn-cancel") as HTMLButtonElement;
const optDryRun = document.getElementById("opt-dry-run") as HTMLInputElement;
const optIncremental = document.getElementById("opt-incremental") as HTMLInputElement;
const optRawJson = document.getElementById("opt-raw-json") as HTMLInputElement;
const optMaxItems = document.getElementById("opt-max-items") as HTMLInputElement;

function renderModules(): void {
  moduleListEl.innerHTML = "";
  for (const mod of LANGDOCK_MODULES) {
    const row = document.createElement("label");
    row.className = "module-item";

    const left = document.createElement("span");
    left.className = "toggle-row";

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = mod.id;
    checkbox.checked = mod.tier === 1;
    checkbox.dataset.moduleId = mod.id;

    const text = document.createElement("span");
    text.textContent = mod.label;

    left.appendChild(checkbox);
    left.appendChild(text);
    row.appendChild(left);

    if (mod.featureFlagged) {
      const badge = document.createElement("span");
      badge.className = "badge badge-optional";
      badge.textContent = "Optional";
      row.appendChild(badge);
    }

    moduleListEl.appendChild(row);
  }
}

function getSelectedModules(): EntityModuleId[] {
  const checked = moduleListEl.querySelectorAll<HTMLInputElement>(
    "input[type='checkbox']:checked",
  );
  return Array.from(checked).map((el) => el.value as EntityModuleId);
}

async function sendToLangdockTab(payload: unknown): Promise<unknown> {
  return chrome.runtime.sendMessage({
    type: "FORWARD_TO_LANGDOCK_TAB",
    payload,
  });
}

btnPreflight.addEventListener("click", async () => {
  statusOutputEl.textContent = "Running read-only preflight probe...";
  const res = await sendToLangdockTab({
    type: "PREFLIGHT",
    moduleIds: getSelectedModules(),
  });
  statusOutputEl.textContent = JSON.stringify(res, null, 2);
});

btnExport.addEventListener("click", async () => {
  const maxItemsVal = Number.parseInt(optMaxItems.value, 10);
  const options: ExportOptions = {
    modules: getSelectedModules(),
    dryRun: optDryRun.checked,
    incremental: optIncremental.checked,
    includeRawJson: optRawJson.checked,
    includeMarkdown: true,
    maxItemsPerModule: Number.isFinite(maxItemsVal) && maxItemsVal > 0 ? maxItemsVal : undefined,
  };

  btnExport.disabled = true;
  btnCancel.disabled = false;
  statusOutputEl.textContent = "Running read-only export...";

  try {
    const res = await sendToLangdockTab({
      type: "RUN_EXPORT",
      options,
    });
    statusOutputEl.textContent = JSON.stringify(res, null, 2);
  } finally {
    btnExport.disabled = false;
    btnCancel.disabled = true;
  }
});

btnCancel.addEventListener("click", async () => {
  await sendToLangdockTab({ type: "CANCEL_EXPORT" });
  statusOutputEl.textContent = "Cancellation requested.";
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "EXPORT_PROGRESS" && message.progress?.message) {
    statusOutputEl.textContent = `[${message.progress.phase}] ${message.progress.message}`;
  }
});

renderModules();
