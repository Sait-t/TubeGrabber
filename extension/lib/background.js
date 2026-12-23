// Background worker: keeps the toolbar icon in sync with the app's theme even
// when the popup is closed (runs on install / browser start / popup request).
const APP_THEMES = ["bubblegum", "terminal", "paper", "mint", "lavender", "sunset",
  "ocean", "synthwave", "nord", "gold", "crimson", "sapphire", "berry"];

async function syncIcon(theme) {
  const name = APP_THEMES.includes(theme) ? theme : "bubblegum";
  const rel = "icons/themes/" + name + ".png";
  try {
    const bytes = new Uint8Array(await (await fetch(chrome.runtime.getURL(rel))).arrayBuffer());
    for (const form of [
      { imageData: { 16: bytes, 32: bytes, 48: bytes, 128: bytes } },
      { imageData: bytes },
      { path: rel },
      { path: chrome.runtime.getURL(rel) },
    ]) {
      try { await chrome.action.setIcon(form); return; } catch { /* next form */ }
    }
  } catch { /* icon is cosmetic — never crash the worker */ }
}

async function syncFromApp() {
  try {
    const j = await (await fetch("http://127.0.0.1:43117/theme.json")).json();
    syncIcon(j.theme);
  } catch {
    syncIcon("bubblegum");
  }
}

chrome.runtime.onInstalled.addListener(syncFromApp);
chrome.runtime.onStartup.addListener(syncFromApp);
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "sync-theme") {
    syncIcon(msg.theme);
    if (sendResponse) sendResponse({ ok: true });
  }
});
