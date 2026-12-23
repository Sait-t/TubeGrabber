// Optional in-page download button (toggle: popup → Settings → "Show download button").
// Adds a floating button on YouTube video pages that opens the fullscreen view
// pre-filled with the current URL.
(() => {
  const BTN_ID = "tubegrab-fab";
  const STYLE_ID = "tubegrab-style";
  let enabled = true;

  const isVideoPage = () => /^\/(watch|shorts|live|embed)\//.test(location.pathname);

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const st = document.createElement("style");
    st.id = STYLE_ID;
    st.textContent =
      "#" + BTN_ID + " {" +
      "position:fixed;right:18px;bottom:22px;z-index:2147483647;" +
      "width:46px;height:46px;border-radius:50%;border:0;cursor:pointer;" +
      "background:#ff4b4b;color:#fff;font-size:20px;line-height:1;" +
      "box-shadow:0 4px 14px rgba(0,0,0,.45);" +
      "display:flex;align-items:center;justify-content:center;}" +
      "#" + BTN_ID + ":hover{filter:brightness(1.12);}";
    (document.head || document.documentElement).appendChild(st);
  }

  function removeButton() {
    const b = document.getElementById(BTN_ID);
    if (b) b.remove();
  }

  function ensureButton() {
    if (!enabled || !isVideoPage()) return;
    if (document.getElementById(BTN_ID)) return;
    injectStyle();
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.title = "Download MP3 / MP4 (TubeGrab)";
    btn.setAttribute("aria-label", "Download MP3 / MP4");
    btn.textContent = "⬇";
    btn.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "open-fullscreen", url: location.href });
    });
    document.body.appendChild(btn);
  }

  function sync() {
    if (!enabled || !isVideoPage()) {
      removeButton();
      return;
    }
    ensureButton();
  }

  chrome.storage.local.get("settings").then((stored) => {
    const s = (stored && stored.settings) || {};
    enabled = s.injectButton !== false;
    sync();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings) return;
    const s = changes.settings.newValue || {};
    enabled = s.injectButton !== false;
    sync();
  });

  // YouTube is a single-page app: re-check on navigation and DOM changes.
  document.addEventListener("yt-navigate-finish", sync);
  let t = null;
  new MutationObserver(() => {
    clearTimeout(t);
    t = setTimeout(sync, 800);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
