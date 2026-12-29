// Floating "open in app" button on YouTube video pages — sends the current
// page to the TubeGrab desktop app via the tubegrab:// protocol.
(() => {
  const BTN_ID = "tubegrab-fab";
  const STYLE_ID = "tubegrab-style";

  // /watch has no trailing slash (?v=… follows); /shorts/<id>, /embed/<id>
  // and /live/<id> do. music.youtube.com uses the same /watch path.
  const isVideoPage = () => /^\/(watch|shorts|live|embed)(\/|$)/.test(location.pathname);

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
    if (!isVideoPage()) { removeButton(); return; }
    if (document.getElementById(BTN_ID)) return;
    injectStyle();
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.title = "Open in TubeGrab app";
    btn.setAttribute("aria-label", "Open in TubeGrab app");
    btn.textContent = "🖥";
    btn.addEventListener("click", () => {
      location.href = "tubegrab://open?url=" + encodeURIComponent(location.href);
    });
    document.body.appendChild(btn);
  }

  ensureButton();
  // YouTube is a single-page app: re-check on navigation and DOM changes.
  document.addEventListener("yt-navigate-finish", ensureButton);
  let t = null;
  new MutationObserver(() => {
    clearTimeout(t);
    t = setTimeout(ensureButton, 800);
  }).observe(document.documentElement, { childList: true, subtree: true });
})();
