// MV3 background service worker / Firefox event script.
// Opens the persistent Side Panel (Chrome/Brave/Edge) or Sidebar (Firefox) on toolbar click.

interface FirefoxSidebarGlobal {
  browser?: {
    sidebarAction?: {
      open?: () => Promise<void>;
    };
  };
}

if (chrome.sidePanel?.setPanelBehavior) {
  void chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
}

chrome.action?.onClicked?.addListener(async (tab) => {
  if (chrome.sidePanel?.open && tab.windowId !== undefined) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
    return;
  }
  const firefoxSidebar = (globalThis as unknown as FirefoxSidebarGlobal).browser?.sidebarAction;
  if (firefoxSidebar?.open) {
    await firefoxSidebar.open();
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "FORWARD_TO_LANGDOCK_TAB") {
    void (async () => {
      try {
        const tabs = await chrome.tabs.query({
          active: true,
          currentWindow: true,
        });
        const target = tabs.find((t) =>
          t.url?.startsWith("https://app.langdock.com/"),
        );
        if (!target?.id) {
          sendResponse({
            ok: false,
            error: "Open an authenticated https://app.langdock.com tab first.",
          });
          return;
        }
        const reply = await chrome.tabs.sendMessage(target.id, message.payload);
        sendResponse({ ok: true, data: reply });
      } catch (err) {
        sendResponse({
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : "Could not reach the Langdock tab. Try refreshing the page.",
        });
      }
    })();
    return true;
  }

  return false;
});
