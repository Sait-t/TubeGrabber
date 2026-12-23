// Minimal popup: show the current page's link + thumbnail, and hand it to the
// TubeGrab desktop app (which does the downloading). No settings, no helper.
const $ = (id) => document.getElementById(id);

// Mirrors the desktop app's theme list (app/renderer/app.css).
const APP_THEMES = ["bubblegum", "terminal", "paper", "mint", "lavender", "sunset",
  "ocean", "synthwave", "nord", "gold", "crimson", "sapphire", "berry"];

function applyTheme(t) {
  const name = APP_THEMES.includes(t) ? t : "bubblegum";
  document.documentElement.dataset.theme = name;
  // Keep the toolbar icon + popup logo in sync with the active theme.
  const src = "icons/themes/" + name + ".png";
  const logo = document.querySelector(".logo");
  if (logo) logo.src = "../" + src;
  syncToolbarIcon(src);
  try { chrome.runtime.sendMessage({ type: "sync-theme", theme: name }); } catch { /* no worker */ }
}

// Chrome and Firefox resolve setIcon paths differently (and silently ignore
// misses), so feed it raw bytes instead — imageData is unambiguous everywhere.
async function syncToolbarIcon(rel) {
  try {
    const bytes = new Uint8Array(await (await fetch(chrome.runtime.getURL(rel))).arrayBuffer());
    // Try the documented forms in order; silent misses can't be detected,
    // so the first that doesn't throw wins.
    for (const form of [
      { imageData: { 16: bytes, 32: bytes, 48: bytes, 128: bytes } },
      { imageData: bytes },
      { path: rel },
      { path: chrome.runtime.getURL(rel) },
    ]) {
      try { await chrome.action.setIcon(form); return; } catch { /* next form */ }
    }
  } catch { /* icon is cosmetic */ }
}

async function currentTabUrl() {
  try {
    const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
    return (t && t.url) || "";
  } catch { return ""; }
}

// Title + thumbnail via YouTube's public oEmbed (no helper process needed).
async function showVideoInfo(url) {
  try {
    const r = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(url));
    if (!r.ok) throw new Error();
    const j = await r.json();
    $("yt-title").textContent = j.title || "";
    $("yt-sub").textContent = j.author_name || "";
    if (j.thumbnail_url) {
      $("yt-thumb").src = j.thumbnail_url;
      $("yt-thumb").classList.remove("hidden");
    }
    $("yt-info").classList.remove("hidden");
  } catch {
    $("yt-info").classList.add("hidden");
  }
}

function openInDesktopApp(url) {
  const a = document.createElement("a");
  a.href = "tubegrab://open?url=" + encodeURIComponent(url);
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

// Update check: latest release tag vs. the one the user last saw. Silent
// no-op while the repo is private (API 404s) or offline.
const RELEASES_API = "https://api.github.com/repos/Sait-t/TubeGrabber/releases/latest";

async function checkForUpdate() {
  try {
    const r = await fetch(RELEASES_API, { headers: { Accept: "application/vnd.github+json" } });
    if (!r.ok) return;
    const j = await r.json();
    if (!j || !j.tag_name) return;
    const stored = await chrome.storage.local.get("lastSeenTag");
    if (j.tag_name === stored.lastSeenTag) return;
    $("update-row").classList.remove("hidden");
    $("update-ver").textContent = j.tag_name.replace(/^v/, "");
    $("update-ver").dataset.tag = j.tag_name;
    $("update-dl").href = j.html_url || "https://github.com/Sait-t/TubeGrabber/releases/latest";
  } catch { /* offline / blocked — stay silent */ }
}

async function init() {
  $("ext-ver").textContent = "v" + chrome.runtime.getManifest().version;
  // The desktop app serves /theme.json on a fixed port — reaching it means
  // the app is running: green dot + sync its theme. Otherwise: gray dot.
  const dot = $("app-dot");
  fetch("http://127.0.0.1:43117/theme.json")
    .then((r) => r.json())
    .then((j) => {
      applyTheme(j.theme);
      dot.className = "dot ok";
      dot.title = "TubeGrab app is running";
    })
    .catch(() => {
      applyTheme("bubblegum");
      dot.className = "dot";
      dot.title = "TubeGrab app not running — launch it for hand-off";
    });

  const url = await currentTabUrl();
  // Only real web pages are meaningful hand-offs (chrome:// and extension
  // pages would just confuse the desktop app).
  const page = /^https?:\/\//i.test(url) ? url : "";
  if (url) $("yt-url").value = url;
  if (page) {
    showVideoInfo(page);
    // Clicking the icon == "send this page to the app".
    openInDesktopApp(page);
  }
  $("btn-open-app").addEventListener("click", () => {
    const v = $("yt-url").value.trim();
    if (/^https?:\/\//i.test(v)) openInDesktopApp(v);
  });
  // Mark this release as seen once the user grabs it — the banner returns
  // automatically when a newer tag ships.
  $("update-dl").addEventListener("click", () => {
    const t = $("update-ver").dataset.tag;
    if (t) chrome.storage.local.set({ lastSeenTag: t });
  });
  checkForUpdate();
}

init();
