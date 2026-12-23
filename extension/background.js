// TubeGrab service worker — opens the fullscreen view (optionally pre-filled with a URL).
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === "open-fullscreen") {
    const base = chrome.runtime.getURL("fullscreen/fullscreen.html");
    const url = msg.url ? base + "?url=" + encodeURIComponent(msg.url) : base;
    chrome.tabs.create({ url });
    sendResponse({ ok: true });
  }
  return false;
});
