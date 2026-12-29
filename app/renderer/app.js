// TubeGrab desktop UI — talks to the local Bun server. No browser-extension APIs.
"use strict";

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
  { label: "144p", value: 144 },
];
const FPS_OPTS = [
  { label: "Max", value: "any", title: "No cap — best available frame rate" },
  { label: "60 fps", value: "60", title: "Up to 60 fps" },
  { label: "48 fps", value: "48", title: "Up to 48 fps" },
  { label: "30 fps", value: "30", title: "Up to 30 fps" },
  { label: "Min", value: "min", title: "At least 30 fps" },
];
const THEMES = ["bubblegum", "terminal", "paper", "mint", "lavender", "sunset", "ocean", "synthwave", "nord", "gold", "crimson", "sapphire", "berry"];

const S = {
  info: null,
  chapters: [],
  chapter: null,
  chapterTo: null,
  type: "mp3",
  bitrate: 192,
  height: 1080,
  fps: "any",
  hdr: true,
  idSuffix: false,
  artist: false,
  cover: true,
  clip: false,
  clipStart: 0,
  clipEnd: 0,
  clipDur: 0,
  zoom: 1,
  playUntil: null,
  followHead: false,
  rangeTouched: false,
  lastQuick: null,
  clipVid: null,
  loop: false,
  videoHasHdr: null,
  infoCache: null,
  jobs: [],
  jobToasts: {},
  pollTimer: null,
  toolsReady: false,
  outdir: "",
  quick: [],
  defaultOutdir: "",
  playlist: false,
};

/* ---------- persisted settings (theme + folder + quality) ---------- */

const SETTINGS_KEY = "tubegrab-settings";

function loadSaved() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {}; } catch { return {}; }
}

function saveSettings(patch) {
  try {
    const s = Object.assign(loadSaved(), patch);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(s));
  } catch { }
}

/* ---------- themes ---------- */

function applyTheme(t) {
  const name = THEMES.includes(t) ? t : "bubblegum";
  document.documentElement.dataset.theme = name;
  try { localStorage.setItem("tubegrab-theme", name); } catch { }
  $$("#theme-swatches .swatch").forEach((s) => s.classList.toggle("sel", s.dataset.t === name));
  // Keep the logos + window icon in sync with the theme.
  const src = "icons/" + name + ".png";
  const tb = el("tb-logo");
  const lg = el("header-logo");
  if (tb) tb.src = src;
  if (lg) lg.src = src;
  if (window.tubeGrab && window.tubeGrab.setTheme) window.tubeGrab.setTheme(name);
}

function buildSwatches() {
  const wrap = el("theme-swatches");
  wrap.innerHTML = "";
  THEMES.forEach((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "swatch";
    b.dataset.t = t;
    b.title = t;
    b.addEventListener("click", () => applyTheme(t));
    wrap.appendChild(b);
  });
}

/* ---------- toasts (overlay notifications) ---------- */

function toast(msg, kind, opts) {
  opts = opts || {};
  const wrap = el("toasts");
  if (!wrap || !msg) return null;
  const t = document.createElement("div");
  t.className = "toast " + (kind || "info");
  const span = document.createElement("span");
  span.className = "toast-msg";
  span.textContent = msg;
  const x = document.createElement("button");
  x.className = "toast-x";
  x.type = "button";
  x.title = "Close";
  x.textContent = "✕";
  t.append(span, x);
  wrap.appendChild(t);
  while (wrap.children.length > 4) wrap.removeChild(wrap.firstChild);

  let timer = null;
  let started = 0;
  let remain = opts.ttl != null ? opts.ttl : 5000;
  const dismiss = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    t.classList.add("out");
    setTimeout(() => t.remove(), 260);
  };
  const arm = () => { started = Date.now(); timer = setTimeout(dismiss, Math.max(400, remain)); };
  x.addEventListener("click", dismiss);
  if (!opts.sticky) arm();
  // Hovering pauses the auto-dismiss countdown.
  t.addEventListener("mouseenter", () => {
    if (timer) { clearTimeout(timer); timer = null; remain -= Date.now() - started; }
  });
  t.addEventListener("mouseleave", () => { if (!timer && remain > 0) arm(); });
  return { dismiss };
}

/* ---------- bootstrap (first-run tools) ---------- */

// Window-recreation theme swaps load with ?swap=1: tools are already ready,
// so never flash the boot overlay in that mode.
const SWAP_MODE = /[?&]swap=1/.test(location.search);

async function pollBoot() {
  try {
    const boot = await window.tubeGrab.bootstrap();
    const verEl = el("app-ver");
    if (verEl && boot.version && !verEl.textContent) verEl.textContent = "v" + boot.version;
    if (boot.defaultOutdir && !S.defaultOutdir) {
      S.defaultOutdir = boot.defaultOutdir;
      renderOutdir();
    }
    const box = el("bootstrap");
    if (boot.done) {
      box.classList.add("hidden");
      S.toolsReady = true;
      return;
    }
    if (!SWAP_MODE) box.classList.remove("hidden");
    el("boot-stage").textContent = boot.error
      ? "Setup problem: " + boot.error
      : "Preparing TubeGrab… " + boot.stage;
    el("boot-hint").textContent = boot.error
      ? "Check the files below, then restart TubeGrab."
      : "One-time setup — copying bundled tools (~135 MB).";
    setTimeout(pollBoot, boot.error ? 5000 : 900);
  } catch (err) {
    // window.tubeGrab missing / IPC broken — don't loop forever with a stale hint.
    console.error("pollBoot failed:", err);
    if (!SWAP_MODE) el("bootstrap").classList.remove("hidden");
    el("boot-stage").textContent = "Starting… (couldn't reach the app core)";
    el("boot-hint").textContent = "Restart TubeGrab. If this persists, the build is broken — repackage with npm run dist.";
  }
}

/* ---------- clip trim ---------- */

let ytPlayer = null;
let ytApiPromise = null;
let clipPlayTimer = null;

function loadYTApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = () => reject(new Error("Could not load the preview player."));
      window.onYouTubeIframeAPIReady = () => resolve(window.YT);
      document.head.appendChild(s);
    });
  }
  return ytApiPromise;
}

function parseTime(v) {
  const parts = String(v).trim().split(":");
  if (parts.length > 3 || parts.some((p) => p === "" || !/^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);
  const sec = nums.length === 1 ? nums[0]
    : nums.length === 2 ? nums[0] * 60 + nums[1]
    : nums[0] * 3600 + nums[1] * 60 + nums[2];
  return Number.isFinite(sec) ? sec : null;
}

function fmtTime(s) {
  s = Math.max(0, s || 0);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  return (h ? h + ":" : "") + (h ? String(m).padStart(2, "0") : m) + ":" + String(sec).padStart(2, "0");
}

function closeClip() {
  S.playUntil = null;
  if (clipPlayTimer) { clearInterval(clipPlayTimer); clipPlayTimer = null; }
  if (ytPlayer) { try { ytPlayer.destroy(); } catch { /* gone */ } ytPlayer = null; }
  el("clip-panel").classList.add("hidden");
}

async function openClipPanel(videoId, durHint) {
  S.rangeTouched = false;
  S.clipVid = videoId;
  const wrap = el("clip-frame-wrap");
  const inner = document.createElement("div");
  wrap.replaceChildren(inner);
  el("clip-panel").classList.remove("hidden");
  let ready = false;
  // If the embedded player can't load (some Shorts refuse embedding), fall
  // back to the known duration so the timeline stays usable without preview.
  const fallback = () => {
    if (ready || S.clipDur) return;
    if (durHint) { S.clipDur = durHint; renderTrack(); syncClipUI(); }
  };
  try {
    const YT = await loadYTApi();
    ytPlayer = new YT.Player(inner, {
      videoId,
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, iv_load_policy: 3 },
      events: {
        onError: () => {
          toast("Preview unavailable for this video — the timeline still works.", "bad", { ttl: 6000 });
          setTimeout(fallback, 200);
        },
        onReady: () => {
          ready = true;
          // Keep the preview light: suggest low-res playback (best effort —
          // YouTube may still adapt upward on fast connections).
          try {
            if (ytPlayer.setPlaybackQualityRange) ytPlayer.setPlaybackQualityRange("tiny", "small");
          } catch { /* not supported */ }
          S.clipDur = ytPlayer.getDuration() || durHint || 0;
          const chRange = chapterRange();
          S.clipStart = chRange ? chRange.start : 0;
          S.clipEnd = chRange ? chRange.end : S.clipDur;
          renderChapters();
          renderTrack();
          if (chRange) {
            syncClipUI();
            commitPlayback();
          }
          el("tl-time").textContent = fmtTime(0) + " / " + fmtTime(S.clipDur);
          if (clipPlayTimer) clearInterval(clipPlayTimer);
          clipPlayTimer = setInterval(() => {
            if (!ytPlayer || !ytPlayer.getCurrentTime) return;
            const t = ytPlayer.getCurrentTime() || 0;
            positionHead(t);
            el("tl-time").textContent = fmtTime(t) + " / " + fmtTime(S.clipDur);
            if (S.playUntil != null) {
              if (t >= S.playUntil - 0.05) {
                if (S.loop) {
                  try { ytPlayer.seekTo(S.clipStart, true); ytPlayer.playVideo(); } catch { /* gone */ }
                } else {
                  S.playUntil = null;
                  try { ytPlayer.pauseVideo(); } catch { /* gone */ }
                }
              } else if (S.followHead) {
                // keep the playhead in view while playing inside the clip —
                // until the user pans/zooms manually (wheel clears followHead)
                const vp = el("tl-viewport");
                const x = t * pxPerSec();
                if (x < vp.scrollLeft || x > vp.scrollLeft + vp.clientWidth) {
                  vp.scrollLeft = Math.max(0, x - vp.clientWidth / 2);
                }
              }
            }
          }, 250);
        },
      },
    });
    setTimeout(fallback, 8000); // no ready, no error → use the duration hint
  } catch (err) {
    toast((err && err.message) || "Preview failed.", "bad", { ttl: 8000 });
    closeClip();
  }
}

/* ---------- timeline geometry ---------- */

function pxPerSec() {
  return (el("tl-viewport").clientWidth * S.zoom) / (S.clipDur || 1);
}

function positionHead(t) {
  el("clip-head").style.left = (t * pxPerSec()) + "px";
}

function syncClipUI() {
  const p = pxPerSec();
  const l = S.clipStart * p;
  const r = S.clipEnd * p;
  const sel = el("clip-sel");
  sel.style.left = l + "px";
  sel.style.width = Math.max(0, r - l) + "px";
  el("clip-h-start").style.left = l + "px";
  el("clip-h-end").style.left = r + "px";
  el("clip-start").value = fmtTime(S.clipStart);
  el("clip-end").value = fmtTime(S.clipEnd);
  el("clip-len").textContent = "clip " + fmtTime(Math.max(0, S.clipEnd - S.clipStart));
}

function renderTrack() {
  const vp = el("tl-viewport");
  el("tl-track").style.width = Math.max(1, vp.clientWidth * S.zoom) + "px";
  renderTicks();
  syncClipUI();
  const t = ytPlayer && ytPlayer.getCurrentTime ? (ytPlayer.getCurrentTime() || 0) : 0;
  positionHead(t);
}

const TICK_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];

function renderTicks() {
  const box = el("tl-ticks");
  box.innerHTML = "";
  const dur = S.clipDur || 0;
  if (!dur) return;
  const p = pxPerSec();
  const trackW = el("tl-viewport").clientWidth * S.zoom;
  // Label every `lab` seconds (>=56px apart); minor ticks 1/5 of that when readable.
  const lab = TICK_STEPS.find((s) => s * p >= 56) || TICK_STEPS[TICK_STEPS.length - 1];
  let minor = lab / 5;
  while (minor * p < 9) minor *= 2;
  while (dur / minor > 400) minor *= 2;
  const frag = document.createDocumentFragment();
  for (let t = 0; t <= dur + 1e-6; t += minor) {
    const major = Math.abs(t / lab - Math.round(t / lab)) < 1e-6;
    const d = document.createElement("div");
    d.className = "tick " + (major ? "major" : "minor");
    d.style.left = (t * p) + "px";
    frag.appendChild(d);
    if (major) {
      const l = document.createElement("div");
      l.className = "tick-label";
      l.style.left = Math.max(12, Math.min(t * p, trackW - 16)) + "px";
      l.textContent = fmtTime(t);
      frag.appendChild(l);
    }
  }
  box.appendChild(frag);
}

// Smooth view transition: animates zoom + scroll together (ease-out cubic).
let viewAnim = 0;
function animateView(toZoom, toScroll, ms) {
  const vp = el("tl-viewport");
  if (viewAnim) cancelAnimationFrame(viewAnim);
  const fromZoom = S.zoom;
  const fromScroll = vp.scrollLeft;
  const dur = ms || 260;
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / dur);
    const e = 1 - Math.pow(1 - k, 3);
    S.zoom = Math.min(32, Math.max(1, fromZoom + (toZoom - fromZoom) * e));
    renderTrack();
    vp.scrollLeft = Math.max(0, fromScroll + (toScroll - fromScroll) * e);
    viewAnim = k < 1 ? requestAnimationFrame(step) : 0;
  };
  viewAnim = requestAnimationFrame(step);
}

/* ---------- selection behavior ---------- */

function commitPlayback() {
  if (!ytPlayer) return;
  try {
    ytPlayer.seekTo(S.clipStart, true);
    ytPlayer.playVideo();
    S.playUntil = S.clipEnd;
    S.followHead = true;
  } catch { /* player busy */ }
}

function clearChapterIfManual() {
  if (S.chapter == null) return;
  const r = chapterRange();
  if (!r || Math.abs(r.start - S.clipStart) > 0.25 || Math.abs(r.end - S.clipEnd) > 0.25) {
    S.chapter = null;
    S.chapterTo = null;
    renderChapters();
    renderSelection();
  }
}

function onClipNums() {
  const a = parseTime(el("clip-start").value);
  const b = parseTime(el("clip-end").value);
  if (a == null && b == null) { syncClipUI(); return; }
  S.rangeTouched = true;
  // Clamp only once the duration is known — for heavy videos the info probe
  // can take ~15s, and clamping against a still-0 duration would silently
  // collapse typed ranges to 0:00–0:00 (→ no clip → whole video downloaded).
  const dur = S.clipDur || 0;
  if (a != null) S.clipStart = dur ? Math.min(Math.max(0, a), dur) : Math.max(0, a);
  if (b != null) S.clipEnd = dur ? Math.min(Math.max(S.clipStart + 0.5, b), dur) : Math.max(S.clipStart + 0.5, b);
  if (S.clipEnd <= S.clipStart) S.clipEnd = dur ? Math.min(dur, S.clipStart + 1) : S.clipStart + 1;
  syncClipUI();
  clearChapterIfManual();
  commitPlayback();
}

function bindHandle(node, which) {
  node.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!S.clipDur) return;
    try { node.setPointerCapture(e.pointerId); } catch { /* ok */ }
    const track = el("tl-track");
    const move = (ev) => {
      S.rangeTouched = true;
      const r = track.getBoundingClientRect();
      const t = Math.min(S.clipDur, Math.max(0, (ev.clientX - r.left) / pxPerSec()));
      if (which === "s") S.clipStart = Math.min(t, S.clipEnd - 0.5);
      else S.clipEnd = Math.max(t, S.clipStart + 0.5);
      syncClipUI();
    };
    const up = () => {
      node.removeEventListener("pointermove", move);
      node.removeEventListener("pointerup", up);
      node.removeEventListener("pointercancel", up);
      clearChapterIfManual();
      commitPlayback();
    };
    node.addEventListener("pointermove", move);
    node.addEventListener("pointerup", up);
    node.addEventListener("pointercancel", up);
  });
}

function bindTimeline() {
  bindHandle(el("clip-h-start"), "s");
  bindHandle(el("clip-h-end"), "e");
  el("tl-track").addEventListener("pointerdown", (e) => {
    if (e.shiftKey && !e.ctrlKey) {
      // Shift+drag pans the view (mirror of shift+wheel) — pure view
      // manipulation, so it also works when the preview player never loaded.
      const vp = el("tl-viewport");
      const track = el("tl-track");
      const x0 = e.clientX, s0 = vp.scrollLeft;
      try { track.setPointerCapture(e.pointerId); } catch { /* ok */ }
      const move = (ev) => {
        S.followHead = false; // manual view control — stop auto-following
        vp.scrollLeft = s0 - (ev.clientX - x0);
      };
      const up = () => {
        track.removeEventListener("pointermove", move);
        track.removeEventListener("pointerup", up);
        track.removeEventListener("pointercancel", up);
      };
      track.addEventListener("pointermove", move);
      track.addEventListener("pointerup", up);
      track.addEventListener("pointercancel", up);
      e.preventDefault();
      return;
    }
    if (!ytPlayer || !S.clipDur) return;
    if (e.target.closest(".clip-handle") || e.target.closest(".chap-block")) return;
    const r = el("tl-track").getBoundingClientRect();
    const t = Math.min(S.clipDur, Math.max(0, (e.clientX - r.left) / pxPerSec()));
    if (e.ctrlKey) {
      // Ctrl+click&drag: rubber-band a region. No zooming, no auto-scroll.
      const track = el("tl-track");
      const toT = (ev) => {
        const r = track.getBoundingClientRect();
        return Math.min(S.clipDur, Math.max(0, (ev.clientX - r.left) / pxPerSec()));
      };
      const a = t;
      try { track.setPointerCapture(e.pointerId); } catch { /* ok */ }
      const move = (ev) => {
        const b = toT(ev);
        S.rangeTouched = true;
        const lo = Math.min(a, b);
        S.clipStart = lo;
        S.clipEnd = Math.max(lo + 0.5, Math.max(a, b));
        syncClipUI();
      };
      const up = () => {
        track.removeEventListener("pointermove", move);
        track.removeEventListener("pointerup", up);
        track.removeEventListener("pointercancel", up);
        clearChapterIfManual();
        commitPlayback();
      };
      track.addEventListener("pointermove", move);
      track.addEventListener("pointerup", up);
      track.addEventListener("pointercancel", up);
      e.preventDefault();
      return;
    }
    try { ytPlayer.seekTo(t, true); } catch { /* busy */ }
  });
  // All zooming is cursor-anchored and animated: wheel/pinch zooms around the
  // pointer, double-click zooms into the clicked spot (near max zoom it resets
  // to fit-all). animateView lerps zoom+scroll with ONE easing curve, which
  // keeps the pointer's timestamp pinned on screen every frame:
  //   scroll+d = lerp(s0+d, s1+d) = tMouse * lerp(pps0, pps1)
  const zoomAtClientX = (clientX, factor) => {
    const vp = el("tl-viewport");
    const d = clientX - vp.getBoundingClientRect().left; // pointer inside viewport
    const tMouse = (vp.scrollLeft + d) / pxPerSec();    // time under the pointer
    const z = Math.min(32, Math.max(1, S.zoom * factor));
    const pps = (vp.clientWidth * z) / (S.clipDur || 1);
    animateView(z, Math.max(0, tMouse * pps - d), 150);
  };
  el("tl-viewport").addEventListener("wheel", (e) => {
    if (!S.clipDur) return;
    e.preventDefault();
    S.followHead = false; // manual view control — stop auto-following
    const vp = el("tl-viewport");
    if (e.ctrlKey) { // trackpad pinch
      zoomAtClientX(e.clientX, Math.min(2, Math.max(0.5, Math.exp(-e.deltaY * 0.01))));
      return;
    }
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      vp.scrollLeft += (e.deltaX || e.deltaY);
      return;
    }
    zoomAtClientX(e.clientX, e.deltaY < 0 ? 1.25 : 0.8);
  }, { passive: false });
  el("tl-track").addEventListener("dblclick", (e) => {
    if (!S.clipDur) return;
    if (S.zoom >= 24) animateView(1, 0);
    else zoomAtClientX(e.clientX, 2);
  });
  const loopBtn = el("tl-loop");
  loopBtn.classList.toggle("active", !!S.loop);
  loopBtn.addEventListener("click", () => {
    S.loop = !S.loop;
    saveSettings({ loop: S.loop });
    loopBtn.classList.toggle("active", S.loop);
    loopBtn.setAttribute("aria-pressed", String(S.loop));
  });
  document.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k !== "c" && k !== "x" && k !== "i" && k !== "o") return;
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (!S.clip || el("clip-panel").classList.contains("hidden") || !ytPlayer || !S.clipDur) return;
    if (k === "c") {
      // Fit: whole video fills the viewport, scroll reset — smoothly.
      animateView(1, 0);
      return;
    }
    if (k === "x") {
      // Center: keep zoom, bring the playhead (or selection middle) to the middle.
      let cur = 0;
      try { cur = ytPlayer.getCurrentTime() || 0; } catch { cur = (S.clipStart + S.clipEnd) / 2; }
      const vp = el("tl-viewport");
      animateView(S.zoom, Math.max(0, cur * pxPerSec() - vp.clientWidth / 2));
      return;
    }
    let cur = 0;
    try { cur = ytPlayer.getCurrentTime() || 0; } catch { return; }
    if (k === "i") {
      // In-point at the playhead, then play the selection.
      S.clipStart = Math.min(Math.max(0, cur), S.clipEnd - 0.5);
      syncClipUI();
      clearChapterIfManual();
      commitPlayback();
    } else {
      // Out-point at the playhead; extend the current playback run if active.
      S.clipEnd = Math.min(S.clipDur, Math.max(S.clipStart + 0.5, cur));
      syncClipUI();
      clearChapterIfManual();
      if (S.playUntil != null) S.playUntil = S.clipEnd;
    }
  });
  window.addEventListener("resize", () => {
    if (S.clip && !el("clip-panel").classList.contains("hidden")) renderTrack();
  });
}

async function onClipToggle(e) {
  S.clip = e.target.checked;
  if (!S.clip) { closeClip(); return; }
  const value = el("yt-url").value.trim();
  if (!value) {
    toast("Paste a link first.", "bad", { ttl: 6000 });
    e.target.checked = false; S.clip = false; return;
  }
  if (el("pl-toggle").checked) {
    toast("Clips need a single video — turn the playlist switch off first.", "bad", { ttl: 6000 });
    e.target.checked = false; S.clip = false; return;
  }
  // Open the preview immediately with the id from the paste-time lookup;
  // chapters/duration arrive in the background (usually already cached).
  let vid = (S.lastQuick && S.lastQuick.url === value) ? S.lastQuick.id : null;
  if (!vid) {
    const q = await window.tubeGrab.quickInfo(value).catch(() => null);
    vid = q && q.id;
  }
  if (!vid) {
    const info = await ensureVideoInfo(value).catch(() => null);
    if (!info || info.error) {
      toast("Could not open the clip editor.", "bad", { ttl: 6000 });
      e.target.checked = false; S.clip = false; return;
    }
    if (info.isPlaylist) {
      toast("Clips need a single video, not a playlist.", "bad", { ttl: 6000 });
      e.target.checked = false; S.clip = false; return;
    }
    vid = info.id;
  }
  await openClipFor(value, vid);
}

async function openClipFor(value, vid) {
  S.chapters = [];
  S.chapter = null;
  S.chapterTo = null;
  S.rangeTouched = false;
  // Never block the open on the info probe (that's the slow HDR/quality
  // extraction). Use its duration only if it already resolved; otherwise the
  // panel opens instantly and duration/chapters arrive via the background
  // calls below.
  let hint = 0;
  if (S.infoCache && S.infoCache.url === value && S.infoCache.resolved) {
    hint = (S.infoCache.resolved.duration || 0);
  }
  await openClipPanel(vid, hint);
  // Fast path: description timestamps via one innertube call (~0.5s).
  window.tubeGrab.fastChapters(value).then((fc) => {
    if (!S.clip || !fc || fc.error) return;
    applyChapters(fc.chapters, fc.duration);
  }).catch(() => { /* no fast chapters — enrichment may still bring some */ });
  // Enrichment: full extraction for the HDR flag + official chapter list.
  ensureVideoInfo(value).then((full) => {
    if (!S.clip || !full || full.error || full.isPlaylist) return;
    applyVideoInfo(full);
  }).catch(() => { /* preview works without chapters */ });
}

function parseTParam(value) {
  try {
    const tv = new URL(value).searchParams.get("t");
    if (!tv) return null;
    const ms = tv.match(/^(?:(\d+)m)?(?:(\d+)s)?$/);
    const plain = parseTime(tv);
    return plain != null ? plain : ms && (ms[1] || ms[2]) ? Number(ms[1] || 0) * 60 + Number(ms[2] || 0) : null;
  } catch { return null; }
}

function applyChapters(list, dur) {
  if (!Array.isArray(list) || !list.length) return;
  S.chapters = list;
  if (!S.clipDur && dur) { S.clipDur = dur; renderTrack(); syncClipUI(); }
  if (S.chapter == null) {
    const auto = pickChapterForTime(parseTParam(el("yt-url").value.trim()));
    if (auto != null) { S.chapter = auto; S.chapterTo = auto; }
  }
  renderChapters();
  if (!S.rangeTouched) {
    const r = chapterRange();
    if (r) { S.clipStart = r.start; S.clipEnd = r.end; syncClipUI(); commitPlayback(); }
  }
}

function applyVideoInfo(info) {
  if (Array.isArray(info.chapters) && info.chapters.length) {
    applyChapters(info.chapters, info.duration);
    return;
  }
  if (!S.clipDur && info.duration) { S.clipDur = info.duration; renderTrack(); syncClipUI(); }
}

/* ---------- chapters (drawn on the timeline) ---------- */

function chapterRange() {
  if (S.chapter == null) return null;
  const a = S.chapters[S.chapter];
  const b = S.chapters[S.chapterTo != null ? S.chapterTo : S.chapter];
  if (!a || !b) return null;
  return { start: a.start, end: b.end };
}

// A manual timeline selection counts as a clip whenever it is a strict subset
// of the video — regardless of whether the trim toggle is still on. Without
// this, "select a part → Download MP4" silently downloaded the whole video.
function effectiveClipRange() {
  if (!(S.clipEnd - S.clipStart > 0.5)) return null;
  const dur = S.clipDur || 0;
  const full = dur > 0 && S.clipStart <= 0.2 && S.clipEnd >= dur - 0.2;
  // An explicitly touched range wins even while the duration is still unknown
  // (the untouched default = whole video is not a clip).
  if (S.rangeTouched && !full) return { start: S.clipStart, end: S.clipEnd };
  if (S.clipStart > 0.2 || (dur && S.clipEnd < dur - 0.2)) {
    return { start: S.clipStart, end: S.clipEnd };
  }
  return null;
}

function renderChapters() {
  const box = el("tl-chaps");
  if (!box) return;
  box.innerHTML = "";
  const dur = S.clipDur || 0;
  const list = Array.isArray(S.chapters) ? S.chapters : [];
  if (!dur || !list.length) return;
  const to = S.chapterTo != null ? S.chapterTo : S.chapter;
  list.forEach((ch, i) => {
    const b = document.createElement("button");
    b.type = "button";
    const on = S.chapter != null && to != null && i >= S.chapter && i <= to;
    b.className = "chap-block" + (on ? " active" : "");
    b.style.left = ((ch.start / dur) * 100) + "%";
    b.style.width = Math.max(0.5, ((ch.end - ch.start) / dur) * 100) + "%";
    b.title = ch.title + " · " + fmtTime(ch.start) + "–" + fmtTime(ch.end)
      + (on ? "" : "  (shift+click: select range)");
    b.addEventListener("click", (ev) => selectChapter(i, ev));
    box.appendChild(b);
  });
}

function selectChapter(i, ev) {
  if (!S.chapters[i]) return;
  const shift = !!(ev && ev.shiftKey) && S.chapter != null;
  const solo = !shift && S.chapter === i && (S.chapterTo == null || S.chapterTo === i);
  if (solo) {
    S.chapter = null; S.chapterTo = null;
    renderChapters(); renderSelection();
    return;
  }
  if (shift) {
    // Extend from the original anchor — capture it before mutating, or a
    // backwards shift-click collapses the range to one chapter.
    const anchor = S.chapter;
    S.chapter = Math.min(anchor, i);
    S.chapterTo = Math.max(anchor, i);
  } else {
    S.chapter = i;
    S.chapterTo = i;
  }
  const r = chapterRange();
  S.clipStart = r.start;
  S.clipEnd = r.end;
  renderChapters();
  renderSelection();
  syncClipUI();
  commitPlayback();
}

function pickChapterForTime(tSec) {
  if (tSec == null || !Array.isArray(S.chapters)) return null;
  const i = S.chapters.findIndex((c) => tSec >= c.start && tSec < c.end);
  return i >= 0 ? i : null;
}

/* ---------- full-video info (shared by HDR probe + clip panel) ---------- */

function ensureVideoInfo(value) {
  if (S.infoCache && S.infoCache.url === value) return S.infoCache.promise;
  const entry = { url: value, resolved: null };
  entry.promise = window.tubeGrab.info(value)
    .then((info) => { entry.resolved = info || { error: "no info" }; return entry.resolved; })
    .catch((e) => { entry.resolved = { error: String((e && e.message) || e) }; return entry.resolved; });
  S.infoCache = entry;
  return entry.promise;
}

function setHdrStatus(txt) {
  const s = el("hdr-status");
  if (!s) return;
  if (!txt) { s.textContent = ""; s.classList.add("hidden"); return; }
  s.textContent = txt;
  s.classList.remove("hidden");
}

async function probeHdr(value) {
  setHdrStatus("Checking HDR…");
  let info;
  try { info = await ensureVideoInfo(value); } catch { info = { error: "info failed" }; }
  // User moved on — a newer probe owns the status line now.
  if (el("yt-url").value.trim() !== value) return;
  setHdrStatus(null);
  S.videoHasHdr = !!(info && !info.error && !info.isPlaylist && info.hasHdr);
  renderSelection();
}

function applyHdrRow() {
  const row = el("hdr-row");
  if (row) row.classList.toggle("hidden", !(S.type === "mp4" && S.videoHasHdr === true));
}

/* ---------- video info ---------- */

function fmtDur(s) {
  s = Math.round(s || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return (h ? h + ":" : "") + mm + ":" + String(sec).padStart(2, "0");
}

// The artist prefix applies to single videos only — hide the row for playlists.
function syncArtistRow() {
  const row = el("artist-row");
  if (row) row.classList.toggle("hidden", !!S.playlist);
}

async function loadInfo(raw) {
  const box = el("yt-info");
  S.info = null;
  // Don't clobber chapters while the trim panel is live — openClipFor owns them.
  if (!S.clip || el("clip-panel").classList.contains("hidden")) {
    S.chapters = [];
    S.chapter = null;
    S.chapterTo = null;
    renderChapters();
  }
  S.videoHasHdr = null;
  setHdrStatus(null);
  const value = (raw || "").trim();
  if (!value) {
    box.classList.add("hidden");
    el("pl-row").classList.add("hidden");
    renderSelection();
    return;
  }
  // Show the card immediately so valid input always gives feedback.
  box.classList.remove("hidden");
  el("yt-thumb").classList.add("hidden");
  el("yt-title").textContent = "Loading…";
  el("yt-sub").textContent = value;
  // A ?list=... link is a playlist up front — show + pre-check the toggle.
  // Exception: a music.youtube.com watch URL carries an auto-generated radio
  // list (RD…) — the song that's open is what the user wants, so don't
  // pre-check (the toggle stays available if they really want the radio).
  const hasList = /[?&]list=/.test(value);
  const musicWatch = /music\.youtube\.com/i.test(value) && /[?&]v=[A-Za-z0-9_-]{11}(?:&|$)/.test(value);
  const isList = hasList && !musicWatch;
  el("pl-row").classList.toggle("hidden", !hasList);
  const plToggle = el("pl-toggle");
  if (plToggle) { plToggle.checked = isList; S.playlist = isList; }
  syncArtistRow();
  // Fast path: id + title via oEmbed — the heavy extraction only runs for clips.
  try {
    const q = await window.tubeGrab.quickInfo(value);
    if (q && q.id) {
      S.lastQuick = { url: value, id: q.id };
      loadYTApi().catch(() => { /* pre-warm the preview player */ });
      el("yt-thumb").src = "https://i.ytimg.com/vi/" + q.id + "/hqdefault.jpg";
      el("yt-thumb").classList.remove("hidden");
      el("yt-title").textContent = q.title || "(untitled)";
      el("yt-sub").textContent = q.uploader || q.error || "";
      probeHdr(value); // background: decides whether the HDR chip is worth showing
      // An open trim panel must follow the link: swap to the new video.
      if (S.clip && q.id !== S.clipVid) {
        closeClip();
        openClipFor(value, q.id);
      }
    } else {
      el("yt-title").textContent = "(untitled)";
      el("yt-sub").textContent = (q && q.error) || value;
    }
  } catch (err) {
    el("yt-title").textContent = "(untitled)";
    el("yt-sub").textContent = (err && err.message) || value;
  }
  renderSelection();
}

/* ---------- quality options ---------- */

function buildOptions() {
  BITRATES.forEach((b) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = b + "k";
    btn.dataset.b = String(b);
    btn.addEventListener("click", () => { S.bitrate = b; saveSettings({ bitrate: b }); renderSelection(); });
    el("bitrates").appendChild(btn);
  });
  HEIGHTS.forEach((h) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = h.label;
    btn.dataset.v = String(h.value);
    btn.addEventListener("click", () => { S.height = h.value; saveSettings({ height: h.value }); renderSelection(); });
    el("heights").appendChild(btn);
  });
  FPS_OPTS.forEach((f) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = f.label;
    btn.title = f.title || "";
    btn.dataset.f = f.value;
    btn.addEventListener("click", () => { S.fps = f.value; saveSettings({ fps: f.value }); renderSelection(); });
    el("fps-chips").appendChild(btn);
  });
  [["HDR", true, "Prefer HDR streams when the video has them"],
   ["SDR", false, "Download the SDR version instead"]].forEach(([label, val, tip]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = label;
    btn.title = tip;
    btn.dataset.hdr = String(val);
    btn.addEventListener("click", () => { S.hdr = val; saveSettings({ hdr: val }); renderSelection(); });
    el("hdr-chips").appendChild(btn);
  });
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
  if (S.type === "mp4" && !heightEnabled(S.height)) S.height = "max";
  // Frame-rate chips: caps need the video to reach them; Min needs ≥30 fps.
  const maxFps = S.info && Array.isArray(S.info.fps) && S.info.fps.length ? Math.max(...S.info.fps) : null;
  const fpsOk = (v) => {
    if (v === "any") return true;
    if (maxFps == null) return true;
    return v === "min" ? maxFps >= 30 : maxFps >= Number(v);
  };
  if (!fpsOk(S.fps)) S.fps = "any";
  $$("#fps-chips .chip").forEach((c) => {
    const ok = fpsOk(c.dataset.f);
    c.classList.toggle("active", String(S.fps) === c.dataset.f);
    c.classList.toggle("disabled", !ok);
    c.disabled = !ok;
  });
  $$("#hdr-chips .chip").forEach((c) => c.classList.toggle("active", (c.dataset.hdr === "true") === !!S.hdr));
  applyHdrRow();
  el("panel-mp3").classList.toggle("hidden", S.type !== "mp3");
  el("panel-mp4").classList.toggle("hidden", S.type !== "mp4");
  // Album art only makes sense for MP3 — hide the toggle for MP4.
  el("cover-row").classList.toggle("hidden", S.type !== "mp3");
  $$("#fmt-seg .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.fmt === S.type));
  const chR = chapterRange();
  const ch = chR || effectiveClipRange();
  el("btn-download").textContent = (S.type === "mp3"
    ? "Download MP3 · " + S.bitrate + " kbps"
    : "Download MP4 · " + (S.height === "max" ? "Max quality" : S.height + "p"))
    + (ch ? " · ▶ " + fmtTime(ch.start) + (chR && S.chapterTo == null ? "" : "–" + fmtTime(ch.end)) : "");
}

/* ---------- downloads ---------- */

function jobLabel(type, quality) {
  return type === "mp3" ? "MP3 · " + quality + " kbps" : "MP4 · " + (quality === "max" ? "Max" : quality + "p");
}

/* ---------- playlist dropdown ---------- */

const PL_STATE_TEXT = {
  pending: "waiting", downloading: "downloading", paused: "paused",
  done: "✓ saved", skipped: "skipped", failed: "failed",
};
let plOpen = false;
let plRenderedFor = null;

function plBadge(it) {
  if (it.state === "downloading") return it.percent != null ? Math.round(it.percent) + "%" : "…";
  return PL_STATE_TEXT[it.state] || it.state;
}

function plRow(it, idx) {
  const row = document.createElement("div");
  row.className = "pl-item " + it.state;
  row.dataset.state = it.state;
  const th = document.createElement("div");
  th.className = "pl-thumb";
  if (it.thumb) {
    const im = document.createElement("img");
    im.src = it.thumb;
    im.loading = "lazy";
    im.alt = "";
    th.appendChild(im);
  } else {
    th.textContent = String(idx + 1);
  }
  const ti = document.createElement("div");
  ti.className = "pl-title";
  ti.textContent = it.title || "Item " + (idx + 1);
  ti.title = ti.textContent;
  row.append(th, ti);
  if (it.duration) {
    const du = document.createElement("span");
    du.className = "pl-dur";
    du.textContent = fmtTime(it.duration);
    row.appendChild(du);
  }
  const st = document.createElement("span");
  st.className = "pl-state";
  st.textContent = plBadge(it);
  row.appendChild(st);
  return row;
}

// Rebuild only when the job/size changes; otherwise patch rows in place so
// lazy-loaded thumbnails don't reload on every 900ms poll.
function renderPlaylistList(j) {
  const list = el("pl-list");
  const key = j.id + ":" + j.items.length;
  if (plRenderedFor !== key) {
    list.textContent = "";
    const frag = document.createDocumentFragment();
    j.items.forEach((it, idx) => frag.appendChild(plRow(it, idx)));
    list.appendChild(frag);
    plRenderedFor = key;
  }
  const rows = list.children;
  for (let k = 0; k < rows.length && k < j.items.length; k++) {
    const it = j.items[k];
    const row = rows[k];
    if (row.dataset.state !== it.state) {
      row.dataset.state = it.state;
      row.className = "pl-item " + it.state;
      if (it.state === "downloading") row.scrollIntoView({ block: "nearest" });
    }
    const badge = row.querySelector(".pl-state");
    const txt = plBadge(it);
    if (badge.textContent !== txt) badge.textContent = txt;
  }
}

function stageText(j) {
  if (j.status === "queued") return "Queued…";
  if (j.status === "running") return j.stage || "Downloading…";
  if (j.status === "paused") return "Paused — item " + Math.max(1, j.itemIndex || 0) + " of " + (j.itemTotal || "?");
  if (j.status === "stopped") return "Stopped — " + (j.doneCount || 0) + " of " + (j.itemTotal || "?") + " saved";
  if (j.status === "done") return j.stage || "Done";
  if (j.status === "error") return "Error";
  return j.status || "";
}

async function startDownload() {
  if (!S.toolsReady) { toast("Still preparing tools — one moment ♡", "info"); return; }
  const value = el("yt-url").value.trim();
  if (!value) { toast("Paste a YouTube link first.", "bad", { ttl: 6000 }); return; }
  const chRange = chapterRange() || effectiveClipRange();
  const payload = {
    url: value,
    type: S.type,
    quality: S.type === "mp3" ? S.bitrate : (S.height === "max" ? "max" : S.height),
    fps: S.type === "mp4" ? (S.fps === "any" || S.fps === "min" ? S.fps : Number(S.fps)) : undefined,
    // undefined (not false) while detection is unknown: forcing SDR here
    // would strip HDR rungs — and with them the top qualities — from videos
    // whose info hasn't resolved yet.
    hdr: S.type === "mp4" ? (S.videoHasHdr ? !!S.hdr : undefined) : undefined,
    idSuffix: !!S.idSuffix,
    artistPrefix: !!S.artist,
    cover: !!S.cover,
    clip: chRange ? { start: chRange.start, end: chRange.end } : undefined,
    outdir: S.outdir || undefined,
    playlist: S.playlist || undefined,
  };
  const btn = el("btn-download");
  btn.disabled = true;
  // The artist-prefix lookup is a full yt-dlp metadata pass (~10s) — say why
  // the button is busy instead of looking frozen.
  const busy = (payload.artistPrefix && !payload.playlist)
    ? toast("Looking up the artist name…", "info", { ttl: 60000 })
    : null;
  try {
    const data = await window.tubeGrab.download(payload);
    if (data.error) throw new Error(data.error);
    S.jobs.unshift({
      id: data.id, status: "queued", percent: 0, stage: "", filename: "", size: 0, error: "",
      label: jobLabel(payload.type, payload.quality)
        + (payload.fps && payload.fps !== "any" ? " · " + (payload.fps === "min" ? "≥30fps" : payload.fps + "fps") : "")
        + (payload.playlist ? " · playlist" : "")
        + (chRange ? " · ▶ " + fmtTime(chRange.start) + (chapterRange() && S.chapterTo == null ? "" : "–" + fmtTime(chRange.end)) : ""),
      startedAt: Date.now(), durSec: null, recorded: false,
    });
    renderJobs();
    // Sticky: stays until this job finishes or the user closes it.
    S.jobToasts[data.id] = toast("Download started — keep TubeGrab open until it finishes.", "ok", { sticky: true });
    ensurePolling();
  } catch (err) {
    toast(err.message, "bad", { ttl: 9000 });
  } finally {
    btn.disabled = false;
    if (busy) busy.dismiss();
  }
}

function ensurePolling() {
  if (S.pollTimer) return;
  const tick = async () => {
    try {
      const active = S.jobs.filter((j) => j.status === "queued" || j.status === "running" || j.status === "paused");
      if (!active.length) { S.pollTimer = null; renderJobs(); return; }
      await Promise.all(active.map(async (j) => {
        try {
          const p = await window.tubeGrab.progress(j.id);
          // Always apply: an error response IS the update we need — skipping it
          // (the old `!p.error` guard) froze the card at "queued" forever and
          // left the sticky toast hanging when a job failed.
          if (p && typeof p === "object") Object.assign(j, p);
          if ((j.status === "done" || j.status === "error" || j.status === "stopped") && S.jobToasts[j.id]) {
            S.jobToasts[j.id].dismiss();
            delete S.jobToasts[j.id];
          }
          if ((j.status === "done" || j.status === "stopped") && !j.recorded) {
            j.recorded = true;
            j.durSec = j.startedAt ? Math.round((Date.now() - j.startedAt) / 1000) : null;
            addToHistory(j);
          }
        } catch (e) { console.log("[poll] progress failed:", (e && e.message) || e); }
      }));
      renderJobs();
    } catch (e) { console.log("[poll] tick failed:", (e && e.message) || e); }
    S.pollTimer = setTimeout(tick, 900);
  };
  S.pollTimer = setTimeout(tick, 500);
}

function timeSuffix(j) {
  if ((j.status === "running" || j.status === "queued") && j.startedAt) {
    return " · " + fmtCount((Date.now() - j.startedAt) / 1000);
  }
  if (j.status === "done" && j.durSec) return " · took " + fmtCount(j.durSec);
  return "";
}

function renderJobs() {
  const card = el("job");
  const list = el("jobs");
  if (!S.jobs.length) {
    card.classList.add("hidden");
    list.classList.add("hidden");
    return;
  }
  const j = S.jobs[0];
  card.classList.remove("hidden");
  card.className = "card jobcard " + j.status;
  el("job-stage").textContent = j.label + " — " + stageText(j) + timeSuffix(j);
  const pct = j.status === "done" ? 100 : (j.percent || 0);
  el("job-pct").textContent = Math.round(pct) + "%";
  el("job-fill").style.width = pct + "%";
  el("job-file").textContent =
    j.status === "done" ? "Saved: " + (j.filename || "(see app console)")
      : j.status === "stopped" ? "Stopped — " + (j.doneCount || 0) + " of " + (j.itemTotal || "?") + " saved" + (j.filename ? " · last: " + j.filename : "")
      : j.status === "error" ? (j.error || "Download failed.") : "";

  // Playlist transport: pause/resume + stop, and the item counter.
  const controls = el("job-controls");
  const showControls = !!j.isPlaylist && ["queued", "running", "paused"].includes(j.status);
  controls.classList.toggle("hidden", !showControls);
  if (showControls) {
    el("btn-pl-pause").textContent = j.status === "paused" ? "▶ Resume" : "⏸ Pause";
    let itemTxt = "";
    if (j.itemTotal) {
      itemTxt = "Item " + Math.max(1, j.itemIndex || 0) + " of " + j.itemTotal +
        (j.itemTitle ? " — " + j.itemTitle : "");
      const extra = [];
      if (j.skipCount) extra.push(j.skipCount + " skipped");
      if (j.failCount) extra.push(j.failCount + " failed");
      if (extra.length) itemTxt += "  ·  " + extra.join(", ");
    }
    el("job-item").textContent = itemTxt;
  }

  // Playlist dropdown: thumbnail + state for every entry.
  const drop = el("pl-drop");
  const showDrop = !!j.isPlaylist && Array.isArray(j.items) && j.items.length > 0;
  drop.classList.toggle("hidden", !showDrop);
  if (showDrop) {
    const doneN = j.items.reduce((n, x) => n + (x.state === "done" ? 1 : 0), 0);
    el("pl-drop-label").textContent = "Playlist · " + doneN + "/" + j.items.length + " saved";
    el("pl-list").classList.toggle("hidden", !plOpen);
    el("pl-drop-toggle").setAttribute("aria-expanded", plOpen ? "true" : "false");
    el("pl-drop-toggle").querySelector(".pl-caret").textContent = plOpen ? "▴" : "▾";
    if (plOpen) renderPlaylistList(j);
  } else {
    plRenderedFor = null;
  }

  list.classList.remove("hidden");
  $$(":scope > .jobrow", list).forEach((r) => r.remove());
  S.jobs.forEach((job) => {
    const pct2 = job.status === "done" ? 100 : (job.percent || 0);
    const row = document.createElement("div");
    row.className = "jobrow " + job.status;
    const top = document.createElement("div");
    top.className = "jobrow-top";
    const name = document.createElement("strong");
    name.textContent = job.label;
    const pctEl = document.createElement("span");
    pctEl.textContent = Math.round(pct2) + "%";
    top.append(name, pctEl);
    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("div");
    fill.className = "fill";
    fill.style.width = pct2 + "%";
    bar.appendChild(fill);
    const detail = document.createElement("div");
    detail.className = "jobrow-detail";
    detail.textContent = job.status === "done"
      ? ([job.filename, job.size ? fmtBytes(job.size) : "", job.durSec ? fmtCount(job.durSec) : ""].filter(Boolean).join("  ·  "))
      : job.status === "error" ? (job.error || "Failed") : stageText(job) + timeSuffix(job);
    row.append(top, bar, detail);
    list.appendChild(row);
  });
}

/* ---------- history ---------- */

const HIST_KEY = "tubegrab-history";

function fmtCount(s) {
  s = Math.max(0, Math.round(s || 0));
  return s < 60 ? s + "s" : Math.floor(s / 60) + "m " + String(s % 60).padStart(2, "0") + "s";
}

function fmtBytes(n) {
  if (!n && n !== 0) return "";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(1)) + " " + u[i];
}

function loadHist() {
  try {
    const h = JSON.parse(localStorage.getItem(HIST_KEY));
    return Array.isArray(h) ? h : [];
  } catch { return []; }
}

function saveHist(h) {
  try { localStorage.setItem(HIST_KEY, JSON.stringify(h.slice(0, 60))); } catch { }
}

function addToHistory(j) {
  const name = (j.filename || "").split(/[\\/]/).filter(Boolean).pop() || j.label;
  const h = loadHist();
  h.unshift({
    name,
    path: j.filename || "",
    kind: j.label + (j.status === "done" ? "" : ""),
    dur: j.durSec || null,
    size: j.size || null,
    ts: Date.now(),
  });
  saveHist(h);
  renderHistory();
}

function renderHistory() {
  const list = el("hist-list");
  if (!list) return;
  list.innerHTML = "";
  const h = loadHist();
  if (!h.length) {
    const d = document.createElement("div");
    d.className = "hist-empty";
    d.textContent = "No downloads yet ♡";
    list.appendChild(d);
    return;
  }
  h.forEach((e, i) => {
    const row = document.createElement("div");
    row.className = "hist-row";
    if (e.path) {
      row.draggable = true;
      row.dataset.file = e.path;
      row.title = "Drag me anywhere ↵\n" + e.path;
    }
    const meta = document.createElement("div");
    meta.className = "hist-meta";
    const nm = document.createElement("div");
    nm.className = "hist-name";
    nm.textContent = e.name;
    nm.title = e.path || e.name;
    const sub = document.createElement("div");
    sub.className = "hist-sub";
    const when = e.ts ? new Date(e.ts) : null;
    sub.textContent = [
      e.kind,
      e.size ? fmtBytes(e.size) : "",
      e.dur ? fmtCount(e.dur) : "",
      when ? when.toLocaleDateString() + " " + when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "",
    ].filter(Boolean).join(" · ");
    meta.append(nm, sub);
    row.appendChild(meta);
    if (e.path) {
      const open = document.createElement("button");
      open.className = "hist-btn";
      open.title = "Open file";
      open.textContent = "↗";
      open.addEventListener("click", async () => {
        const r = await window.tubeGrab.openFile(e.path);
        if (r && r.error) toast(r.error, "bad", { ttl: 6000 });
      });
      const fold = document.createElement("button");
      fold.className = "hist-btn";
      fold.title = "Show in folder";
      fold.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>';
      fold.addEventListener("click", () => window.tubeGrab.showInFolder(e.path));
      row.append(open, fold);
    }
    const del = document.createElement("button");
    del.className = "hist-btn";
    del.title = "Remove from history";
    del.textContent = "✕";
    del.addEventListener("click", () => {
      const hh = loadHist();
      hh.splice(i, 1);
      saveHist(hh);
      renderHistory();
    });
    row.appendChild(del);
    list.appendChild(row);
  });
}

/* ---------- save-to / quick locations ---------- */

function setOutdir(p) {
  if (!p) return;
  S.outdir = p;
  saveSettings({ outdir: p });
  renderOutdir();
}

function renderOutdir() {
  const box = el("outdir-path");
  if (!box) return;
  const cur = S.outdir || S.defaultOutdir || "Downloads";
  box.textContent = cur;
  box.title = cur;

  const row = el("quick-locs");
  row.innerHTML = "";
  const active = S.outdir || S.defaultOutdir;

  // Permanent shortcut: back to Downloads
  if (S.defaultOutdir) {
    const dl = document.createElement("button");
    dl.type = "button";
    dl.className = "chip" + (active === S.defaultOutdir ? " active" : "");
    dl.textContent = "⟲ Downloads";
    dl.title = S.defaultOutdir;
    dl.addEventListener("click", () => setOutdir(S.defaultOutdir));
    row.appendChild(dl);
  }

  // User quick locations — single click switches
  (S.quick || []).forEach((q) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip qchip" + (q === active ? " active" : "");
    chip.title = q;
    const label = document.createElement("span");
    label.textContent = q.split(/[\\/]/).filter(Boolean).pop() || q;
    const x = document.createElement("span");
    x.className = "qx";
    x.textContent = "✕";
    x.addEventListener("click", (e) => {
      e.stopPropagation();
      S.quick = S.quick.filter((v) => v !== q);
      saveSettings({ quick: S.quick });
      renderOutdir();
    });
    chip.append(label, x);
    chip.addEventListener("click", () => setOutdir(q));
    row.appendChild(chip);
  });

  // Add a new quick location (opens folder picker directly)
  const add = document.createElement("button");
  add.type = "button";
  add.className = "chip";
  add.textContent = "＋ Add…";
  add.title = "Add a download location";
  add.addEventListener("click", async () => {
    const p = await window.tubeGrab.pickFolder();
    if (!p) return;
    if (!(S.quick || []).includes(p)) {
      S.quick = [...(S.quick || []), p];
      saveSettings({ quick: S.quick });
    }
    setOutdir(p);
  });
  row.appendChild(add);

  // Offer to save the current folder (e.g. set via Browse) as a quick location
  if (S.outdir && !(S.quick || []).includes(S.outdir)) {
    const keep = document.createElement("button");
    keep.type = "button";
    keep.className = "chip";
    keep.textContent = "☆ Save this";
    keep.title = S.outdir;
    keep.addEventListener("click", () => {
      S.quick = [...(S.quick || []), S.outdir];
      saveSettings({ quick: S.quick });
      renderOutdir();
    });
    row.appendChild(keep);
  }
}

/* ---------- wiring ---------- */

let debounceTimer = null;
function onUrlInput() {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => loadInfo(el("yt-url").value), 450);
}

function wireTitlebar() {
  el("tb-min").addEventListener("click", () => window.tubeGrab.winControl("minimize"));
  el("tb-max").addEventListener("click", () => window.tubeGrab.winControl("maximize"));
  el("tb-close").addEventListener("click", () => window.tubeGrab.winControl("close"));
  el("titlebar").addEventListener("dblclick", (e) => {
    if (e.target.closest(".tb-btn")) return;
    window.tubeGrab.winControl("maximize");
  });
}

// Surface renderer crashes right on the boot overlay (debug aid).
function showFatal(msg) {
  try {
    const b = document.getElementById("boot-hint");
    if (b) b.textContent = "⚠ " + msg;
    const s = document.getElementById("boot-stage");
    if (s) s.textContent = "Renderer error";
    const box = document.getElementById("bootstrap");
    if (box) box.classList.remove("hidden");
  } catch { /* ignore */ }
}
window.addEventListener("error", (e) => showFatal(e.message || "unknown error"));
window.addEventListener("unhandledrejection", (e) => {
  showFatal((e.reason && (e.reason.message || e.reason)) || "unhandled rejection");
});

function init() {
  let saved = "bubblegum";
  try { saved = localStorage.getItem("tubegrab-theme") || "bubblegum"; } catch { }
  buildSwatches();
  applyTheme(saved);
  buildOptions();

  // Restore saved settings (folder + quality choices)
  const st = loadSaved();
  if (st.type === "mp3" || st.type === "mp4") S.type = st.type;
  if (BITRATES.includes(Number(st.bitrate))) S.bitrate = Number(st.bitrate);
  if (st.height === "max") S.height = "max";
  else if (HEIGHTS.some((h) => String(h.value) === String(st.height))) S.height = Number(st.height);
  if (FPS_OPTS.some((f) => f.value === String(st.fps))) S.fps = String(st.fps);
  if (typeof st.hdr === "boolean") S.hdr = st.hdr;
  if (typeof st.loop === "boolean") S.loop = st.loop;
  if (typeof st.idSuffix === "boolean") S.idSuffix = st.idSuffix;
  if (typeof st.artist === "boolean") S.artist = st.artist;
  if (typeof st.cover === "boolean") S.cover = st.cover;
  S.quick = Array.isArray(st.quick) ? st.quick : [];
  S.outdir = typeof st.outdir === "string" ? st.outdir : "";
  renderOutdir();

  el("btn-browse").addEventListener("click", async () => {
    const p = await window.tubeGrab.pickFolder();
    if (p) setOutdir(p);
  });
  el("pl-toggle").addEventListener("change", (e) => { S.playlist = e.target.checked; syncArtistRow(); });
  el("id-toggle").addEventListener("change", (e) => { S.idSuffix = e.target.checked; saveSettings({ idSuffix: e.target.checked }); });
  el("id-toggle").checked = S.idSuffix;
  el("artist-toggle").addEventListener("change", (e) => { S.artist = e.target.checked; saveSettings({ artist: e.target.checked }); });
  el("artist-toggle").checked = S.artist;
  el("cover-toggle").addEventListener("change", (e) => { S.cover = e.target.checked; saveSettings({ cover: e.target.checked }); });
  el("cover-toggle").checked = S.cover;
  el("clip-toggle").addEventListener("change", onClipToggle);
  el("clip-start").addEventListener("change", onClipNums);
  el("clip-end").addEventListener("change", onClipNums);
  bindTimeline();
  el("btn-clear-history").addEventListener("click", () => { saveHist([]); renderHistory(); });
  renderHistory();

  el("btn-theme").addEventListener("click", () => el("theme-row").classList.toggle("hidden"));
  // Outside click closes the theme row; picking a swatch keeps it open.
  document.addEventListener("click", (e) => {
    const row = el("theme-row");
    if (row.classList.contains("hidden")) return;
    if (row.contains(e.target) || e.target.closest("#btn-theme")) return;
    row.classList.add("hidden");
  });
  el("btn-coffee").addEventListener("click", () => window.tubeGrab.openExternal("https://buymeacoffee.com/saityavuz"));
  // Repaint the update progress bar from main-process state — the download
  // may have started (silently, at boot) before this card was ever opened.
  function renderUpdateState(us) {
    us = us || {};
    const bar = el("upd-bar");
    const fill = el("upd-fill");
    const status = el("about-status");
    if (us.phase === "downloading") {
      bar.classList.remove("hidden");
      fill.style.width = Math.max(2, Math.min(100, Math.round(us.percent || 0))) + "%";
      status.textContent = "Downloading update — " + Math.round(us.percent || 0) + "%";
    } else if (us.phase === "downloaded") {
      bar.classList.remove("hidden");
      fill.style.width = "100%";
      status.textContent = "v" + (us.version || "?") + " downloaded — restart to install";
    } else {
      bar.classList.add("hidden");
      fill.style.width = "0%";
      status.textContent = "";
    }
  }
  // Brand block (logo + name + version) opens the about / update overlay.
  const openAbout = async () => {
    const info = await window.tubeGrab.getAbout();
    el("about-meta").textContent = "v" + info.version + " · built " + info.buildDate;
    el("about-logo").src = "icons/" + (document.documentElement.dataset.theme || "bubblegum") + ".png";
    el("opt-autocheck").checked = info.settings.autoCheck !== false;
    el("opt-autoinstall").checked = !!info.settings.autoInstall;
    renderUpdateState(info.updateState);
    el("about-overlay").classList.remove("hidden");
  };
  el("tb-logo").addEventListener("click", openAbout);
  document.querySelector(".tb-name-wrap").addEventListener("click", openAbout);
  el("about-close").addEventListener("click", () => el("about-overlay").classList.add("hidden"));
  el("about-overlay").addEventListener("click", (e) => { if (e.target === el("about-overlay")) el("about-overlay").classList.add("hidden"); });
  el("about-check").addEventListener("click", async () => {
    el("about-status").textContent = "Checking…";
    el("upd-bar").classList.add("hidden");
    const r = await window.tubeGrab.checkNow();
    if (r.state === "available" && !r.dev) {
      el("about-status").textContent = "v" + r.tag + " found — downloading in the background…";
      el("upd-bar").classList.remove("hidden");
      el("upd-fill").style.width = "2%";
      return;
    }
    el("about-status").textContent =
      r.state === "up-to-date" ? "You're up to date ✓" :
      r.state === "available" ? "v" + r.tag + " is out (dev build — no auto-update)" :
      r.state === "busy" ? "Already checking…" :
      "Check failed: " + (r.detail || "unknown");
  });
  el("opt-autocheck").addEventListener("change", (e) => window.tubeGrab.setSetting("autoCheck", e.target.checked));
  el("opt-autoinstall").addEventListener("change", (e) => window.tubeGrab.setSetting("autoInstall", e.target.checked));
  // Update-ready screen (replaces the old native Windows dialog).
  window.tubeGrab.onUpdateReady((info) => {
    el("update-meta").textContent = "TubeGrab v" + (info.version || "?") + " is downloaded.";
    el("update-logo").src = "icons/" + (document.documentElement.dataset.theme || "bubblegum") + ".png";
    el("update-overlay").classList.remove("hidden");
  });
  el("update-restart").addEventListener("click", () => window.tubeGrab.installUpdate());
  el("update-later").addEventListener("click", () => el("update-overlay").classList.add("hidden"));
  window.tubeGrab.onUpdateProgress((p) => {
    el("upd-bar").classList.remove("hidden");
    el("upd-fill").style.width = Math.max(2, Math.min(100, Math.round(p.percent || 0))) + "%";
    el("about-status").textContent = "Downloading update — " + Math.round(p.percent || 0) + "%";
  });
  window.tubeGrab.onUpdateError((e) => {
    el("upd-bar").classList.add("hidden");
    el("about-status").textContent = "Update failed: " + (e.message || "unknown");
  });
  el("about-github").addEventListener("click", (e) => { e.preventDefault(); window.tubeGrab.openExternal("https://github.com/Sait-t/TubeGrabber"); });
  el("yt-url").addEventListener("input", onUrlInput);
  el("yt-url").addEventListener("keydown", (e) => { if (e.key === "Enter") onUrlInput(); });
  $$("#fmt-seg .seg-btn").forEach((b) =>
    b.addEventListener("click", () => { S.type = b.dataset.fmt; saveSettings({ type: b.dataset.fmt }); renderSelection(); }));
  el("btn-download").addEventListener("click", startDownload);
  el("btn-pl-pause").addEventListener("click", async () => {
    const j = S.jobs[0];
    if (!j) return;
    const action = j.status === "paused" ? "resume" : "pause";
    try {
      const r = await window.tubeGrab.playlistControl(j.id, action);
      if (r && r.error) toast(r.error, "bad");
      else { j.status = action === "pause" ? "paused" : "running"; renderJobs(); }
    } catch (e) { toast(String((e && e.message) || e), "bad"); }
  });
  el("pl-drop-toggle").addEventListener("click", () => { plOpen = !plOpen; renderJobs(); });
  el("btn-pl-stop").addEventListener("click", async () => {
    const j = S.jobs[0];
    if (!j) return;
    try {
      const r = await window.tubeGrab.playlistControl(j.id, "stop");
      if (r && r.error) toast(r.error, "bad");
    } catch (e) { toast(String((e && e.message) || e), "bad"); }
  });
  el("btn-pick").addEventListener("click", async () => {
    const btn = el("btn-pick");
    if (btn.disabled) return;
    btn.disabled = true;
    toast("Click any browser window — its tab's link lands here.", "info", { ttl: 6000 });
    try {
      const r = await window.tubeGrab.pickTab();
      if (r.error) throw new Error(r.error);
      el("yt-url").value = r.url;
      loadInfo(r.url);
      toast("Picked from " + r.browser + " ♡", "ok");
    } catch (err) {
      toast(err.message, "bad", { ttl: 8000 });
    } finally {
      btn.disabled = false;
    }
  });
  el("btn-paste").addEventListener("click", async () => {
    try {
      el("yt-url").value = await navigator.clipboard.readText();
      onUrlInput();
    } catch {
      toast("Clipboard not accessible — paste manually (Ctrl+V).", "info");
    }
  });
  // Browser-extension hand-off: tubegrab://open?url=… pre-fills + looks up,
  // same flow as the tab picker.
  if (window.tubeGrab.onOpenUrl) {
    window.tubeGrab.onOpenUrl((full) => {
      try {
        const target = new URL(full).searchParams.get("url");
        if (!target) return;
        el("yt-url").value = target;
        loadInfo(target);
        toast("Opened from your browser ♡", "ok");
      } catch { /* malformed hand-off URL */ }
    });
  }

  renderSelection();
  el("helper-dot").className = "dot ok";
  wireTitlebar();
  pollBoot();
}

init();

