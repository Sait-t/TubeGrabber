// Shared UI controller used by both the popup and the fullscreen view.
// Both pages expose the same element IDs; this file wires them together.
import { parseYouTubeUrl } from "./yt-utils.js";
import * as api from "./helper-client.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const el = (id) => document.getElementById(id);

const BITRATES = [128, 192, 256, 320];
const HEIGHTS = [
  { label: "Max", value: "max" },
  { label: "4K", value: 2160 },
  { label: "2K", value: 1440 },
  { label: "1080p", value: 1080 },
  { label: "720p", value: 720 },
  { label: "480p", value: 480 },
  { label: "360p", value: 360 },
  { label: "240p", value: 240 },
];

const S = {
  port: 8765,
  theme: "bubblegum",
  info: null,        // { title, uploader, duration, thumbnail, heights[] }
  type: "mp3",       // "mp3" | "mp4"
  bitrate: 192,
  height: 1080,      // number | "max"
  jobs: [],          // newest first
  pollTimer: null,
};

const THEMES = ["bubblegum", "terminal", "paper", "mint", "lavender", "sunset", "ocean", "synthwave", "nord", "gold", "crimson", "sapphire"];

function applyTheme(t) {
  const name = THEMES.includes(t) ? t : "bubblegum";
  document.documentElement.dataset.theme = name;
  S.theme = name;
  $$("#theme-swatches .swatch").forEach((s) => s.classList.toggle("sel", s.dataset.t === name));
}

function buildSwatches() {
  const wrap = el("theme-swatches");
  if (!wrap) return;
  wrap.innerHTML = "";
  THEMES.forEach((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.dataset.t = t;
    b.title = t;
    b.addEventListener("click", async () => {
      const stored = await chrome.storage.local.get("settings");
      const s = stored.settings || {};
      s.theme = t;
      await chrome.storage.local.set({ settings: s });
      applyTheme(t);
    });
    wrap.appendChild(b);
  });
}

/* ---------- banner ---------- */

function banner(msg, kind) {
  const b = el("banner");
  if (!b) return;
  if (!msg) {
    b.classList.add("hidden");
    b.textContent = "";
    return;
  }
  b.textContent = msg;
  b.className = "banner " + (kind || "info");
}

/* ---------- helper status ---------- */

async function checkHelper(quiet) {
  const dot = el("helper-dot");
  try {
    await api.ping();
    if (dot) dot.className = "dot ok";
    if (!quiet) banner("");
    return true;
  } catch (err) {
    if (dot) dot.className = "dot bad";
    if (!quiet) banner(err.message, "bad");
    return false;
  }
}

/* ---------- video info ---------- */

function fmtDur(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? h + ":" : "") + mm + ":" + String(sec).padStart(2, "0");
}

async function loadInfo(raw) {
  const parsed = parseYouTubeUrl(raw);
  const box = el("yt-info");
  S.info = null;
  if (!parsed) {
    if (box) box.classList.add("hidden");
    renderSelection();
    return;
  }
  try {
    const info = await api.fetchInfo(parsed.canonical);
    S.info = info;
    el("yt-title").textContent = info.title || "(untitled)";
    el("yt-sub").textContent = [info.uploader, info.duration ? fmtDur(info.duration) : ""]
      .filter(Boolean)
      .join(" · ");
    const img = el("yt-thumb");
    if (info.thumbnail) {
      img.src = info.thumbnail;
      img.classList.remove("hidden");
    } else {
      img.classList.add("hidden");
    }
    if (box) box.classList.remove("hidden");
  } catch (err) {
    if (box) box.classList.add("hidden");
    banner(err.message, "bad");
  }
  renderSelection();
}

/* ---------- quality options ---------- */

function buildOptions() {
  const bc = el("bitrates");
  if (bc) {
    BITRATES.forEach((b) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.textContent = b + "k";
      btn.dataset.b = String(b);
      btn.addEventListener("click", () => { S.bitrate = b; renderSelection(); saveSelection(); });
      bc.appendChild(btn);
    });
  }
  const hc = el("heights");
  if (hc) {
    HEIGHTS.forEach((h) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip";
      btn.textContent = h.label;
      btn.dataset.v = String(h.value);
      btn.addEventListener("click", () => { S.height = h.value; renderSelection(); saveSelection(); });
      hc.appendChild(btn);
    });
  }
}

function heightEnabled(value) {
  if (value === "max") return true;
  if (!S.info || !Array.isArray(S.info.heights) || !S.info.heights.length) return true;
  return S.info.heights.some((h) => h >= Number(value));
}

function renderSelection() {
  $$("#bitrates .chip").forEach((c) => c.classList.toggle("active", Number(c.dataset.b) === S.bitrate));
  $$("#heights .chip").forEach((c) => {
    const enabled = heightEnabled(c.dataset.v);
    c.classList.toggle("active", String(S.height) === c.dataset.v);
    c.classList.toggle("disabled", !enabled);
    c.disabled = !enabled;
  });
  // If the video can't provide the selected resolution, fall back to Max.
  if (S.type === "mp4" && !heightEnabled(S.height)) S.height = "max";

  const p3 = el("panel-mp3");
  const p4 = el("panel-mp4");
  if (p3) p3.classList.toggle("hidden", S.type !== "mp3");
  if (p4) p4.classList.toggle("hidden", S.type !== "mp4");
  $$("#fmt-seg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.fmt === S.type));

  const btn = el("btn-download");
  if (btn) {
    btn.textContent = S.type === "mp3"
      ? "Download MP3 · " + S.bitrate + " kbps"
      : "Download MP4 · " + (S.height === "max" ? "Max quality" : S.height + "p");
  }
}

/* ---------- downloads ---------- */

function jobLabel(type, quality) {
  return type === "mp3"
    ? "MP3 · " + quality + " kbps"
    : "MP4 · " + (quality === "max" ? "Max" : quality + "p");
}

function stageText(j) {
  if (j.status === "queued") return "Queued…";
  if (j.status === "running") return j.stage || "Downloading…";
  if (j.status === "done") return "Done";
  if (j.status === "error") return "Error";
  return j.status || "";
}

async function startDownload() {
  const parsed = parseYouTubeUrl(el("yt-url").value);
  if (!parsed) {
    banner("Enter a valid YouTube link first.", "bad");
    return;
  }
  const payload = {
    url: parsed.canonical,
    type: S.type,
    quality: S.type === "mp3" ? S.bitrate : (S.height === "max" ? "max" : S.height),
  };
  const btn = el("btn-download");
  btn.disabled = true;
  try {
    const job = await api.startDownload(payload);
    S.jobs.unshift({
      id: job.id,
      status: "queued",
      percent: 0,
      stage: "",
      filename: "",
      error: "",
      label: jobLabel(payload.type, payload.quality),
    });
    renderJobs();
    banner("Download started — keep this tab open until it finishes.", "ok");
    ensurePolling();
  } catch (err) {
    banner(err.message, "bad");
  } finally {
    btn.disabled = false;
  }
}

function ensurePolling() {
  if (S.pollTimer) return;
  const tick = async () => {
    const active = S.jobs.filter((j) => j.status === "queued" || j.status === "running");
    if (!active.length) {
      S.pollTimer = null;
      renderJobs();
      return;
    }
    await Promise.all(active.map(async (j) => {
      try {
        Object.assign(j, await api.fetchProgress(j.id));
      } catch {
        /* transient — retry on next tick */
      }
    }));
    renderJobs();
    S.pollTimer = setTimeout(tick, 900);
  };
  S.pollTimer = setTimeout(tick, 500);
}

function renderJobs() {
  const card = el("job");
  const list = el("jobs");
  if (!S.jobs.length) {
    if (card) card.classList.add("hidden");
    if (list) list.classList.add("hidden");
    return;
  }

  const j = S.jobs[0];
  if (card) {
    card.classList.remove("hidden");
    card.className = "card jobcard " + j.status;
    el("job-stage").textContent = j.label + " — " + stageText(j);
    const pct = j.status === "done" ? 100 : (j.percent || 0);
    el("job-pct").textContent = Math.round(pct) + "%";
    el("job-fill").style.width = pct + "%";
    el("job-file").textContent =
      j.status === "done" ? "Saved: " + (j.filename || "(see helper console)")
      : j.status === "error" ? (j.error || "Download failed.")
      : "";
  }

  if (list) {
    list.classList.remove("hidden");
    // Keep the label, replace the rows.
    $$(":scope > .jobrow", list).forEach((r) => r.remove());
    S.jobs.forEach((job) => {
      const pct = job.status === "done" ? 100 : (job.percent || 0);
      const row = document.createElement("div");
      row.className = "jobrow " + job.status;
      const top = document.createElement("div");
      top.className = "jobrow-top";
      const name = document.createElement("strong");
      name.textContent = job.label;
      const pctEl = document.createElement("span");
      pctEl.textContent = Math.round(pct) + "%";
      top.append(name, pctEl);
      const bar = document.createElement("div");
      bar.className = "bar";
      const fill = document.createElement("div");
      fill.className = "fill";
      fill.style.width = pct + "%";
      bar.appendChild(fill);
      const detail = document.createElement("div");
      detail.className = "jobrow-detail";
      detail.textContent =
        job.status === "done" ? (job.filename || "")
        : job.status === "error" ? (job.error || "Failed")
        : stageText(job);
      row.append(top, bar, detail);
      list.appendChild(row);
    });
  }
}

/* ---------- settings ---------- */

async function loadSettings() {
  const stored = await chrome.storage.local.get("settings");
  const s = stored.settings || {};
  S.port = Number(s.port) || 8765;
  // Remember the last format pick too — the popup resets otherwise.
  if (s.type === "mp3" || s.type === "mp4") S.type = s.type;
  if (BITRATES.includes(s.bitrate)) S.bitrate = s.bitrate;
  if (HEIGHTS.some((h) => h.value === s.height)) S.height = s.height;
  api.setPort(S.port);
  applyTheme(s.theme || "bubblegum");
  const p = el("set-port");
  if (p) p.value = S.port;
  const i = el("set-inject");
  if (i) i.checked = s.injectButton !== false;
}

async function saveSelection() {
  const stored = await chrome.storage.local.get("settings");
  const s = stored.settings || {};
  s.type = S.type; s.bitrate = S.bitrate; s.height = S.height;
  await chrome.storage.local.set({ settings: s });
}

async function saveSettings() {
  const p = Number(el("set-port").value) || 8765;
  const inject = el("set-inject").checked;
  await chrome.storage.local.set({ settings: { port: p, injectButton: inject, theme: S.theme } });
  S.port = p;
  api.setPort(p);
  await checkHelper(true);
  banner("Settings saved.", "ok");
}

/* ---------- current tab detection ---------- */

async function detectCurrentTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url) {
      el("yt-url").value = tab.url;
      onUrlInput(true);
    }
  } catch {
    /* tabs API unavailable — user can paste manually */
  }
}

let debounceTimer = null;
function onUrlInput(immediate) {
  clearTimeout(debounceTimer);
  if (immediate) {
    loadInfo(el("yt-url").value);
    return;
  }
  debounceTimer = setTimeout(() => loadInfo(el("yt-url").value), 450);
}

/* ---------- desktop-app hand-off ---------- */

// Launch (or focus) the TubeGrab desktop app with the current page via the
// tubegrab:// protocol handler the app registers on startup.
async function openInDesktopApp() {
  let url = el("yt-url").value.trim();
  if (!url) {
    try {
      const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
      url = (t && t.url) || "";
    } catch { /* tabs API unavailable */ }
  }
  if (!url) {
    banner("Nothing to send — open a YouTube page first.", "bad");
    return;
  }
  const a = document.createElement("a");
  a.href = "tubegrab://open?url=" + encodeURIComponent(url);
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  banner("Opening TubeGrab desktop app…", "ok");
}

/* ---------- wiring ---------- */

function wire() {
  el("yt-url").addEventListener("input", () => onUrlInput(false));
  el("yt-url").addEventListener("keydown", (e) => {
    if (e.key === "Enter") onUrlInput(true);
  });
  el("btn-detect").addEventListener("click", () => detectCurrentTab());
  $$("#fmt-seg .seg-btn").forEach((b) =>
    b.addEventListener("click", () => { S.type = b.dataset.fmt; renderSelection(); saveSelection(); }));
  el("btn-download").addEventListener("click", () => startDownload());

  const oa = el("btn-open-app");
  if (oa) oa.addEventListener("click", () => openInDesktopApp());

  const fs = el("btn-fullscreen");
  if (fs) {
    fs.addEventListener("click", () => {
      chrome.runtime.sendMessage({ type: "open-fullscreen", url: el("yt-url").value || undefined });
    });
  }
  const st = el("btn-settings");
  if (st) st.addEventListener("click", () => el("settings").classList.toggle("hidden"));
  const th = el("btn-theme");
  if (th) th.addEventListener("click", () => el("theme-row").classList.toggle("hidden"));
  const save = el("btn-save-settings");
  if (save) save.addEventListener("click", () => saveSettings());
}

async function init() {
  buildOptions();
  buildSwatches();
  await loadSettings();
  renderSelection();
  wire();

  const preset = new URLSearchParams(location.search).get("url");
  if (preset) {
    el("yt-url").value = preset;
    onUrlInput(true);
  } else {
    await detectCurrentTab();
  }
  // Popup opened = user wants the app: hand off the current page immediately,
  // then get out of the way — the popup is just a launch pad now. (The
  // "Open in app" button stays as a manual retry; downloads live in the
  // fullscreen view, reachable from the in-page ⬇ button on YouTube.)
  // (The fullscreen view must NOT auto-launch — it's opened deliberately.)
  if (el("btn-fullscreen")) {
    openInDesktopApp();
    setTimeout(() => window.close(), 400);
  }
  checkHelper(false);
}

init();
