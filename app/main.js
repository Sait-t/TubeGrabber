// TubeGrab — Electron main process.
// Native window + local yt-dlp/ffmpeg bridge. No external server, no browser tab.
const { app, BrowserWindow, ipcMain, dialog, shell, screen, nativeImage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { spawn, spawnSync } = require("node:child_process");
const http = require("node:http");

const VERSION = "1.1.3";
const BUILD_DATE = "Dec 29, 2026";
// Stable taskbar identity on Windows (icon updates + grouping).
// NOTE: removing this was tried in an unreleased experiment and made things
// worse — keep it. Taskbar button icon follows the Start Menu shortcut (see
// syncShortcutIcons); do not re-attempt AUMID removal.
app.setAppUserModelId("com.tubegrab.app");
const ALLOWED_HOSTS = new Set([
  "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
  "youtu.be", "www.youtu.be",
  "youtube-nocookie.com", "www.youtube-nocookie.com",
]);
const BITRATES = new Set([96, 128, 160, 192, 224, 256, 320]);
const HEIGHTS = new Set([144, 240, 360, 480, 720, 1080, 1440, 2160, 4320]);
const FPS = new Set([30, 48, 60, "any", "min"]);
const PCT_RE = /\[download\]\s+(\d+(?:\.\d+)?)%/;

let BIN_DIR = "";
let YTDLP = "";
let FFMPEG = "";
let FFPROBE = "";
let win = null;
let pickBusy = false;
let lastTheme = "bubblegum"; // exposed to the extension at /theme.json
const THEME_LIST = ["bubblegum", "terminal", "paper", "mint", "lavender", "sunset", "ocean", "synthwave", "nord", "gold", "crimson", "sapphire", "berry"];
const activeProcs = new Set();

function trackProc(proc) {
  activeProcs.add(proc);
  proc.on("close", () => activeProcs.delete(proc));
  return proc;
}
app.on("will-quit", () => {
  for (const p of activeProcs) {
    // Tree-kill: yt-dlp spawns ffmpeg as a child, and proc.kill() would orphan it.
    try { spawnSync("taskkill.exe", ["/T", "/F", "/PID", String(p.pid)], { windowsHide: true }); } catch { /* gone */ }
    try { p.kill(); } catch { /* gone */ }
  }
});

function jsRuntimeArg() {
  const qjs = path.join(BIN_DIR, "qjs.exe");
  return fs.existsSync(qjs) ? "quickjs:" + qjs : "quickjs";
}

/* ---------------- first-run bootstrap ---------------- */

const boot = { done: false, stage: "checking tools…", error: "" };

async function ensureTools() {
  try {
    // Use the binaries in place — no copying, instant start. Candidates:
    //   packaged: resources\app.asar.unpacked\bin (if asar+unpack) or resources\app\bin (no asar)
    //   dev:      app\bin as-is. Never exec from inside an asar — it can't be spawned.
    const candidates = [];
    if (!process.env.TUBGRAB_BIN) {
      candidates.push(path.join(process.resourcesPath, "app.asar.unpacked", "bin"));
      if (!app.isPackaged || !__dirname.includes("app.asar")) {
        candidates.push(path.join(__dirname, "bin"));
      }
    }
    const inPlace = candidates.find((d) => fs.existsSync(path.join(d, "yt-dlp.exe")));
    if (inPlace) {
      BIN_DIR = inPlace;
    } else {
      // Fallback (dev override via TUBGRAB_BIN, or unpack missing): copy to userData.
      BIN_DIR = process.env.TUBGRAB_BIN || path.join(app.getPath("userData"), "bin");
      fs.mkdirSync(BIN_DIR, { recursive: true });
      const bundled = path.join(__dirname, "bin");
      const fsp = fs.promises;
      for (const name of await fsp.readdir(bundled)) {
        const src = path.join(bundled, name);
        if (!(await fsp.stat(src)).isFile()) continue;
        const dest = path.join(BIN_DIR, name);
        const size = (await fsp.stat(src)).size;
        let need = true;
        try {
          const dst = await fsp.stat(dest);
          need = dst.size !== size;
        } catch { /* missing */ }
        if (need) await fsp.copyFile(src, dest);
      }
    }
    YTDLP = path.join(BIN_DIR, "yt-dlp.exe");
    FFMPEG = path.join(BIN_DIR, "ffmpeg.exe");
    FFPROBE = path.join(BIN_DIR, "ffprobe.exe");

    boot.done = true;
    boot.stage = "ready";
    console.log("tools ready in", BIN_DIR);
  } catch (e) {
    boot.error = String((e && e.message) || e);
    boot.stage = "error";
    console.error("bootstrap failed:", boot.error);
  }
}

/* ---------------- download jobs ---------------- */

const jobs = new Map();
// In-session reservation of deduped base names ("Title (2)") so two jobs for
// the same video started back-to-back don't both claim the same suffix before
// either file lands on disk.
const nameRes = new Map();

// Best effort: clear path files left behind by crashed/killed runs (>1h old,
// so a concurrent instance's live files are untouched).
try {
  for (const f of fs.readdirSync(os.tmpdir())) {
    if (!f.startsWith("tubegrab-path-")) continue;
    const fp = path.join(os.tmpdir(), f);
    try {
      if (Date.now() - fs.statSync(fp).mtimeMs > 3600e3) fs.unlinkSync(fp);
    } catch { /* gone */ }
  }
} catch { /* ignore */ }

function fmtSec(s) {
  // Integer H:MM:SS — the form yt-dlp's --download-sections documents.
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return h + ":" + String(m).padStart(2, "0") + ":" + String(t % 60).padStart(2, "0");
}

function buildCmd(url, type, quality, outdir, playlist, fps, hdr, idSuffix, clip, pathFile, name, cover) {
  // `name` is a pre-resolved literal base name (dedup suffixes already applied);
  // otherwise fall back to the title template.
  const base = name ? String(name).replace(/%/g, "%%")
    : (idSuffix ? "%(title)s [%(id)s]" : "%(title)s");
  const out = path.join(outdir, base + ".%(ext)s");
  const args = [
    url,
    "--js-runtimes", jsRuntimeArg(),
    // NOTE: no player_client pin. The `web` client was tried first for speed,
    // but measurements killed that idea: it serves 0 formats for Shorts, and
    // for normal videos it can serve a crippled ladder (dQw4w9WgXcQ: web = 5
    // formats maxing at 360p vs default = 49 formats up to 2160p) — and since
    // it "succeeds", nothing retries. The default client is the full ladder at
    // the same extraction speed.
    playlist ? "--yes-playlist" : "--no-playlist",
    // --print quiets yt-dlp's console output; --progress turns the progress
    // lines back on so the UI can track the download.
    "--newline", "--progress", "--windows-filenames",
    // Resume partial downloads from .part files — playlist pause/stop kills
    // the process mid-flight, and the entry must continue where it left off.
    "--continue",
    "--ffmpeg-location", FFMPEG,
    // Multi-connection fragment downloads = much faster on YouTube.
    "--concurrent-fragments", "8",
    // Never hang forever on a stuck connection (a silent stall once left a
    // job "queued" with zero output for minutes).
    "--socket-timeout", "15",
    // Bound yt-dlp's own retry loops. Defaults: retries=10 but
    // fragment-retries=INFINITE — a challenged/throttled response can spin
    // forever, chattering on stderr (silencing the stall watchdog) while
    // never emitting a single progress line. Observed live on a 4K HDR video.
    "--retries", "3",
    "--fragment-retries", "5",
    "-o", out,
    "--print", "after_move:filepath",
  ];
  // yt-dlp's stdout drops non-ASCII (titles with emoji come back mangled),
  // which corrupts the printed path. --print-to-file writes proper UTF-8 —
  // that's the authoritative channel; stdout stays as a fallback.
  if (pathFile) args.push("--print-to-file", "after_move:filepath", pathFile);
  const sdrF = "[dynamic_range!=HDR10][dynamic_range!=HDR][dynamic_range!=PQ]";
  // HLS (m3u8) formats break --download-sections: yt-dlp delegates the cut to
  // ffmpeg against the manifest, YouTube serves empty segments, and the merged
  // file comes out AUDIO-ONLY (verified: format 616 vp09 premium -> video:0KiB).
  // When trimming, stick to plain-HTTPS DASH formats instead.
  const noHls = clip ? "[protocol!=m3u8][protocol!=m3u8_native]" : "";
  if (type === "mp3") {
    args.push("-f", `bestaudio${noHls}/best`, "-x", "--audio-format", "mp3", "--audio-quality", quality + "K");
    // Album art: embed the video's thumbnail as cover art in the MP3.
    if (cover) args.push("--embed-thumbnail");
  } else if (quality === "max") {
    args.push("-f", hdr === false ? `bestvideo${sdrF}${noHls}+bestaudio${noHls}/best` : `bestvideo${noHls}+bestaudio${noHls}/best`, "--merge-output-format", "mp4");
  } else {
    const q = Number(quality);
    // "any" = no cap (best available), "min" = floor at 30 fps, numbers = cap.
    const fpsF = !fps || fps === "any" ? "" : fps === "min" ? "[fps>=?30]" : `[fps<=?${fps}]`;
    // The chip value means the SHORT side: 1080p portrait is 1080x1920, so the
    // width branch (width<=q AND height>q) catches vertical videos while the
    // height branch catches landscape. Each branch is a no-op for the other
    // orientation, so ordering is safe either way.
    args.push("-f", hdr === false
      ? `bestvideo${sdrF}${noHls}[width<=?${q}][height>?${q}]${fpsF}+bestaudio${noHls}/bestvideo${sdrF}${noHls}[height<=?${q}]${fpsF}+bestaudio${noHls}/best`
      : `bestvideo${noHls}[width<=?${q}][height>?${q}]${fpsF}+bestaudio${noHls}/bestvideo${noHls}[height<=?${q}]${fpsF}+bestaudio${noHls}/best`,
      "--merge-output-format", "mp4");
  }
  if (type === "mp4" && hdr !== false) args.push("--format-sort", "hdr");
  if (clip) args.push("--download-sections", `*${fmtSec(clip.start)}-${fmtSec(clip.end)}`);
  return args;
}

function parseLine(job, line) {
  const s = line.trim();
  const m = PCT_RE.exec(s);
  if (m) {
    job.percent = Number(m[1]);
    if (job.status === "queued") job.status = "running";
    if (!job.stage) job.stage = "Downloading";
    return;
  }
  if (s.startsWith("[Merger]")) job.stage = "Merging streams";
  else if (s.startsWith("[ExtractAudio]")) job.stage = "Converting to MP3";
  else if (s.startsWith("[ffmpeg]")) job.stage = "Processing (ffmpeg)";
  else if (s.startsWith("[info]")) job.stage = "Fetching info";
  // yt-dlp `--print after_move:filepath` emits the final path as a bare line.
  if (!s.startsWith("[") && job.status === "running" && s.includes(".") && s.length < 400) {
    job.filename = s;
  }
}

function syncProgress(job) {
  if (!win || win.isDestroyed()) return;
  if (job.status === "running" || job.status === "queued") {
    win.setProgressBar(Math.min(1, Math.max(0, (job.percent || 0) / 100)));
  } else {
    win.setProgressBar(-1);
  }
}

function runJob(job) {
  const pathFile = path.join(os.tmpdir(), "tubegrab-path-" + job.id + ".txt");
  const tag = "job " + job.id.slice(0, 8);
  const argv = buildCmd(job.url, job.type, job.quality, job.outdir, job.playlist, job.fps, job.hdr, job.idSuffix, job.clip, pathFile, job.name, job.cover);
  console.log(tag + ": spawn argv=" + argv.join(" "));
  const proc = trackProc(spawn(YTDLP, argv, { windowsHide: true }));
  console.log(tag + ": spawned pid=" + proc.pid);
  job.status = "running";
  const tail = [];
  // Visibility: a job once sat at 0% for 4+ minutes with its yt-dlp chattering
  // (watchdog quiet) yet nothing was logged, so we couldn't see what it said.
  // Heartbeat + capped capture of suspicious lines fix that for good.
  const t0 = Date.now();
  let lineCount = 0;
  let lastLine = "";
  let flagged = 0;
  const heart = setInterval(() => {
    if (job.status === "done" || job.status === "error") { clearInterval(heart); return; }
    console.log(tag + ": alive " + Math.round((Date.now() - t0) / 1000) + "s lines=" + lineCount + " last=" + lastLine.slice(0, 160));
  }, 30000);
  // Stall/spawn watchdog: a job that produces no output for 2 minutes is
  // dead in the water (throttled extraction, stuck challenge) — kill it and
  // surface an error instead of sitting "queued" forever.
  let lastFeed = Date.now();
  const watch = setInterval(() => {
    if (job.status === "done" || job.status === "error") { clearInterval(watch); return; }
    if (Date.now() - lastFeed > 120000) {
      clearInterval(watch);
      job.status = "error";
      job.error = "No response from YouTube — the download stalled. Try again.";
      // Kill the whole tree: yt-dlp spawns qjs/ffmpeg children that survive a
      // bare proc.kill() on Windows.
      try { spawnSync("taskkill.exe", ["/T", "/F", "/PID", String(proc.pid)], { windowsHide: true }); } catch { try { proc.kill(); } catch { /* gone */ } }
      syncProgress(job);
    }
  }, 5000);
  proc.on("error", (e) => {
    clearInterval(watch);
    console.error(tag + ": spawn error " + String((e && e.stack) || e));
    job.status = "error";
    job.error = "Could not start yt-dlp: " + String((e && e.message) || e);
    syncProgress(job);
  });
  proc.on("close", () => { clearInterval(watch); clearInterval(heart); });
  const handle = (chunk, parse) => {
    lastFeed = Date.now();
    let text = tail._buf ? tail._buf + chunk.toString("utf8") : chunk.toString("utf8");
    const lines = text.split("\n");
    tail._buf = lines.pop();
    for (const line of lines) {
      tail.push(line);
      if (tail.length > 30) tail.shift();
      lineCount++;
      lastLine = line;
      if (flagged < 20 && /error|warn|retr|challenge|429|unable|fragments|skipping/i.test(line)) {
        flagged++;
        console.log(tag + ": yd> " + line.slice(0, 200));
      }
      if (parse) {
        parseLine(job, line);
        syncProgress(job);
      }
    }
  };
  proc.stdout.on("data", (c) => handle(c, true));
  proc.stderr.on("data", (c) => handle(c, false));
  proc.on("close", (rc) => {
    console.log(tag + ": exit rc=" + rc);
    // Prefer the UTF-8 print-to-file path; stdout parsing is the fallback.
    let printed = null;
    try {
      const lines = fs.readFileSync(pathFile, "utf8").split(/\r?\n/).filter((l) => l.trim());
      printed = lines.length ? lines[lines.length - 1].trim() : null;
    } catch { /* no file — use stdout */ }
    if (printed) job.filename = printed;
    // Success = clean exit OR the final file made it to disk. Observed in the
    // wild: progress hit 100%, the path printed, yet rc != 0 — the download
    // itself was complete, so don't call it a failure.
    let artifact = false;
    try { artifact = !!job.filename && fs.statSync(job.filename).size > 0; } catch { /* gone */ }
    if (rc === 0 || artifact) {
      if (rc !== 0) console.log(tag + ": rc=" + rc + " but final file exists — treating as success");
      job.status = "done";
      job.percent = 100;
      job.stage = "Done";
      try { if (job.filename) job.size = fs.statSync(job.filename).size; } catch { /* gone? */ }
      fs.unlink(pathFile, () => { /* best effort */ });
      console.log(`job ${job.id.slice(0, 8)}: done -> ${job.filename || "(file?)"}`);
      syncProgress(job);
      return;
    }
    const msg = tail.slice(-6).join(" ");
    fs.unlink(pathFile, () => { /* best effort */ });
    job.status = "error";
    job.error = "yt-dlp failed: " + msg.slice(0, 400);
    console.error(`job ${job.id.slice(0, 8)}: ${job.error}`);
    syncProgress(job);
  });
}

/* ---------------- playlist downloads ---------------- */

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// Flat (-J --flat-playlist) playlist read: one quick pass that returns every
// entry id/title without extracting formats per video. Deleted/private/hidden
// entries still show up here — they're handled at download time.
async function fetchPlaylistEntries(url) {
  const { rc, out, err } = await runCapture([
    "--js-runtimes", jsRuntimeArg(),
    "--socket-timeout", "15", "--retries", "2",
    "--flat-playlist", "-J", url,
  ], 90_000);
  if (rc !== 0) {
    return { error: ("Could not read the playlist: " + (err.trim().split("\n").pop() || "yt-dlp failed")).slice(0, 300) };
  }
  try {
    const data = JSON.parse(out);
    const list = Array.isArray(data.entries) ? data.entries : [];
    return {
      title: data.title || "",
      entries: list.map((e) => {
        const thumbs = (e && Array.isArray(e.thumbnails) && e.thumbnails.length) ? e.thumbnails : [];
        let thumb = thumbs.length ? thumbs[thumbs.length - 1].url : ((e && e.thumbnail) || null);
        if (thumb && !String(thumb).startsWith("http")) thumb = null;
        return {
          id: e && e.id ? String(e.id) : null,
          title: String((e && (e.title || "")) || (e && e.url) || ""),
          thumb: thumb || null,
          duration: (e && Number(e.duration)) || null,
        };
      }),
    };
  } catch {
    return { error: "Could not parse the playlist response." };
  }
}

// Playlist downloads run this many entries in parallel.
const PLAYLIST_CONCURRENCY = 5;

// Overall percent = finished items + the live fraction of in-flight ones.
function recomputeOverall(job) {
  if (!job.items || !job.items.length) return;
  let sum = 0;
  for (const it of job.items) {
    if (it.state === "done" || it.state === "skipped") sum += 1;
    else if (it.state === "downloading") sum += (it.percent || 0) / 100;
  }
  job.percent = Math.min(100, Math.round((sum / job.items.length) * 100));
}

// Download ONE playlist entry as its own yt-dlp process. Returns a result
// object; never throws. `setProc(proc, ref)` registers/unregisters the child
// so the playlist loop can tree-kill every in-flight entry on pause/stop.
function runEntry(job, entry, idx, setProc) {
  return new Promise((resolve) => {
    const pathFile = path.join(os.tmpdir(), "tubegrab-path-" + job.id + "-" + idx + ".txt");
    const url = "https://www.youtube.com/watch?v=" + encodeURIComponent(entry.id);
    const argv = buildCmd(url, job.type, job.quality, job.outdir, false,
      job.fps, job.hdr, job.idSuffix, job.clip, pathFile, null, job.cover);
    let proc = null;
    try {
      proc = trackProc(spawn(YTDLP, argv, { windowsHide: true }));
    } catch (e) {
      resolve({ ok: false, err: "Could not start yt-dlp: " + String((e && e.message) || e) });
      return;
    }
    setProc(proc, proc);
    job.status = "running";
    const sub = { status: "running", percent: 0, stage: "", filename: "" };
    const tail = [];
    let lastFeed = Date.now();
    let settled = false;
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearInterval(watch);
      try { fs.unlinkSync(pathFile); } catch { /* best effort */ }
      setProc(null, proc);
      resolve(r);
    };
    const handle = (chunk, parse) => {
      lastFeed = Date.now();
      let text = tail._buf ? tail._buf + chunk.toString("utf8") : chunk.toString("utf8");
      const lines = text.split("\n");
      tail._buf = lines.pop();
      for (const line of lines) {
        tail.push(line);
        if (tail.length > 30) tail.shift();
        if (!parse) continue;
        parseLine(sub, line);
        const it = job.items && job.items[idx];
        if (it) { it.percent = sub.percent || 0; it.stage = sub.stage || ""; }
        recomputeOverall(job);
        syncProgress(job);
      }
    };
    proc.stdout.on("data", (c) => handle(c, true));
    proc.stderr.on("data", (c) => handle(c, false));
    proc.on("error", (e) => finish({ ok: false, err: "Could not start yt-dlp: " + String((e && e.message) || e) }));
    // Per-entry stall watchdog (same reasoning as the single-video job).
    const watch = setInterval(() => {
      if (Date.now() - lastFeed > 120_000) {
        try { spawnSync("taskkill.exe", ["/T", "/F", "/PID", String(proc.pid)], { windowsHide: true }); } catch { /* gone */ }
        finish({ ok: false, err: "Stalled — no response from YouTube for 2 minutes." });
      }
    }, 5000);
    proc.on("close", (rc) => {
      clearInterval(watch);
      let printed = null;
      try {
        const lines = fs.readFileSync(pathFile, "utf8").split(/\r?\n/).filter((l) => l.trim());
        printed = lines.length ? lines[lines.length - 1].trim() : null;
      } catch { /* no file */ }
      const file = printed || sub.filename || null;
      let size = 0;
      try { size = file ? fs.statSync(file).size : 0; } catch { size = 0; }
      // Success first — a pause/stop kill of an already-complete download
      // must not throw the file away.
      if (rc === 0 || size > 0) {
        finish({ ok: true, file: size > 0 ? file : null, size });
        return;
      }
      if (job.ctl && job.ctl.stopped) { finish({ stoppedAbort: true }); return; }
      if (job.ctl && job.ctl.paused) { finish({ pausedAbort: true }); return; }
      const msg = tail.slice(-6).join(" ");
      const unavailable = /unavailable|private|removed|deleted|premium|members|region|not available/i.test(msg);
      finish({ ok: false, unavailable, err: ("yt-dlp: " + msg).slice(0, 200) || "download failed" });
    });
  });
}

async function runPlaylistJob(job) {
  job.ctl = { paused: false, stopped: false };
  job.status = "running";
  job.stage = "Reading playlist…";
  syncProgress(job);
  const info = await fetchPlaylistEntries(job.url);
  if (info.error) {
    job.status = "error";
    job.error = info.error;
    syncProgress(job);
    return;
  }
  const entries = info.entries || [];
  job.itemTotal = entries.length;
  // Per-item state for the UI dropdown: pending → downloading → done/skipped/failed.
  job.items = entries.map((e) => ({ title: e.title, thumb: e.thumb, duration: e.duration, state: "pending" }));
  if (!entries.length) {
    job.status = "error";
    job.error = "The playlist is empty or unreadable.";
    syncProgress(job);
    return;
  }
  job.itemIndex = 0;
  job.doneCount = 0;
  job.skipCount = 0;
  job.failCount = 0;
  job._procs = new Set();
  const problems = [];

  const setStage = () => {
    const active = job._procs.size;
    job.stage = "Downloading — " + job.doneCount + "/" + job.itemTotal + " done" +
      (active ? " · " + active + " in parallel" : "");
  };

  const processEntry = async (i) => {
    const entry = entries[i];
    const item = job.items[i];
    job.itemIndex = i + 1;
    job.itemTitle = entry.title || "Item " + (i + 1);
    if (!entry.id) {
      // Deleted/private/hidden entries surface without an id — skip, don't stall.
      item.state = "skipped";
      job.skipCount++;
      problems.push({ title: job.itemTitle, why: "unavailable (no id)" });
      syncProgress(job);
      return "done";
    }
    item.state = "downloading";
    setStage();
    syncProgress(job);
    const res = await runEntry(job, entry, i,
      (p, ref) => { if (p) job._procs.add(ref); else job._procs.delete(ref); });
    if (res.pausedAbort) { item.state = "paused"; return "requeue"; }
    if (res.stoppedAbort) { item.state = "pending"; return "stop"; }
    if (res.ok) {
      item.state = "done";
      job.doneCount++;
      if (res.file) { job.filename = res.file; job.size = res.size || 0; }
    } else if (res.unavailable) {
      item.state = "skipped";
      job.skipCount++;
      problems.push({ title: entry.title || entry.id, why: res.err });
    } else {
      item.state = "failed";
      job.failCount++;
      problems.push({ title: entry.title || entry.id, why: res.err });
    }
    setStage();
    syncProgress(job);
    return "done";
  };

  // Pause/stop act immediately: tree-kill every in-flight entry; each resumes
  // from its .part file (or restarts) when a worker picks it up again.
  let finished = false;
  const killWatch = setInterval(() => {
    if (finished) { clearInterval(killWatch); return; }
    if (job.ctl.paused || job.ctl.stopped) {
      for (const p of job._procs) {
        try { spawnSync("taskkill.exe", ["/T", "/F", "/PID", String(p.pid)], { windowsHide: true }); } catch { /* gone */ }
      }
    }
  }, 300);

  try {
    // Workers pull indices from a shared cursor; paused entries go on a retry
    // stack (never cursor--: that could re-claim an index another worker holds).
    const retry = [];
    let cursor = 0;
    const worker = async () => {
      while (!job.ctl.stopped) {
        if (job.ctl.paused) {
          job.status = "paused";
          job.stage = "Paused — " + job.doneCount + "/" + job.itemTotal + " done";
          syncProgress(job);
          while (job.ctl.paused && !job.ctl.stopped) await sleep(250);
          if (job.ctl.stopped) return;
          job.status = "running";
          syncProgress(job);
        }
        const i = retry.length ? retry.pop() : cursor++;
        if (i >= entries.length) return;
        const outcome = await processEntry(i);
        if (outcome === "requeue") retry.push(i);
        if (outcome === "stop") return;
      }
    };
    const n = Math.max(1, Math.min(entries.length, PLAYLIST_CONCURRENCY));
    await Promise.all(Array.from({ length: n }, worker));
  } finally {
    finished = true;
    clearInterval(killWatch);
    job._procs.clear();
  }

  const total = job.itemTotal;
  if (job.ctl.stopped) {
    job.status = "stopped";
    job.percent = Math.round((job.doneCount / total) * 100);
    job.stage = "Stopped — " + job.doneCount + " of " + total + " downloaded";
  } else if (job.doneCount === 0) {
    job.status = "error";
    job.error = "Nothing downloaded: " + job.skipCount + " unavailable, " + job.failCount + " failed.";
  } else {
    job.status = "done";
    job.percent = 100;
    job.stage = "Done — " + job.doneCount + " of " + total +
      (job.skipCount ? ", " + job.skipCount + " skipped" : "") +
      (job.failCount ? ", " + job.failCount + " failed" : "");
  }
  if (problems.length) {
    console.log("job " + job.id.slice(0, 8) + " playlist problems:", JSON.stringify(problems.slice(0, 12)));
  }
  syncProgress(job);
}

/* ---------------- IPC ---------------- */

function allowedUrl(raw) {
  try {
    const u = new URL(String(raw));
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const h = u.hostname.toLowerCase();
    return ALLOWED_HOSTS.has(h) || ALLOWED_HOSTS.has(h.replace(/^(www|m)\./, ""));
  } catch {
    return false;
  }
}

function runCapture(args, timeoutMs) {
  return new Promise((resolve) => {
    const proc = trackProc(spawn(YTDLP, args, { windowsHide: true }));
    let out = "";
    let err = "";
    // Tree-kill on timeout: proc.kill() alone orphans the qjs/ffmpeg children.
    const timer = setTimeout(() => {
      try { spawnSync("taskkill.exe", ["/T", "/F", "/PID", String(proc.pid)], { windowsHide: true }); } catch { /* gone */ }
      try { proc.kill(); } catch { /* gone */ }
    }, timeoutMs);
    proc.stdout.on("data", (c) => { out += c.toString("utf8"); });
    proc.stderr.on("data", (c) => { err += c.toString("utf8"); });
    proc.on("error", (e) => { clearTimeout(timer); resolve({ rc: 127, out, err: String(e) }); });
    proc.on("close", (rc) => { clearTimeout(timer); resolve({ rc, out, err }); });
  });
}

// Metadata-only yt-dlp pass for the opt-in artist-prefix file naming: title +
// artist (yt-dlp falls back artist → channel/uploader). This is a full
// extraction (~5-15s), so it only runs when the user enabled the prefix —
// everything else keeps using the fast oEmbed title lookup.
async function ytMeta(videoId) {
  try {
    const { rc, out } = await runCapture([
      "--js-runtimes", jsRuntimeArg(),
      "--socket-timeout", "15", "--retries", "2",
      "--no-playlist",
      "--print", "%(title)s",
      "--print", "%(artist,uploader)s",
      "https://www.youtube.com/watch?v=" + videoId,
    ], 45_000);
    if (rc !== 0) return null;
    const lines = out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (!lines.length) return null;
    const clean = (v) => (v && v !== "NA" ? v : "");
    return { title: clean(lines[0]), artist: clean(lines[1]) };
  } catch {
    return null;
  }
}

ipcMain.handle("bootstrap", () => ({ ...boot, defaultOutdir: path.join(os.homedir(), "Downloads"), version: VERSION }));

ipcMain.handle("pick-tab", () => new Promise((resolve) => {
  if (pickBusy) { resolve({ error: "A pick is already running — click a browser window." }); return; }
  pickBusy = true;
  const script = path.join(__dirname, "pick-tab.ps1");
  const proc = spawn("powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-TimeoutSeconds", "10"],
    { windowsHide: true });
  let out = "";
  let settled = false;
  const finish = (r) => { if (!settled) { settled = true; pickBusy = false; resolve(r); } };
  const timer = setTimeout(() => {
    try { proc.kill(); } catch { /* already gone */ }
    finish({ error: "Timed out — no browser window was clicked." });
  }, 12_000);
  proc.stdout.on("data", (c) => { out += c.toString("utf8"); });
  proc.stderr.on("data", () => { /* noise */ });
  proc.on("error", (e) => { clearTimeout(timer); finish({ error: String((e && e.message) || e) }); });
  proc.on("close", () => {
    clearTimeout(timer);
    try {
      const data = JSON.parse(out.trim().split("\n").pop());
      if (data && data.url) finish({ url: data.url, browser: data.browser || "browser" });
      else finish({ error: "Couldn't read an address from that window." });
    } catch {
      finish({ error: "Couldn't read an address from that window." });
    }
  });
}));

ipcMain.handle("pick-folder", async () => {
  const r = await dialog.showOpenDialog(win, {
    title: "Choose download folder",
    properties: ["openDirectory", "createDirectory"],
  });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});

// Fast chapter source: YouTube generates chapters from timestamped lines in
// the description. One innertube POST (~0.5s) returns description + duration
// with no yt-dlp extraction at all.
ipcMain.handle("fast-chapters", async (_e, url) => {
  if (!allowedUrl(url)) return { chapters: [], duration: null };
  const m = String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
  if (!m) return { chapters: [], duration: null };
  try {
    const r = await fetch("https://www.youtube.com/youtubei/v1/player", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: "2.20240101.00.00" } },
        videoId: m[1],
      }),
    });
    if (!r.ok) return { chapters: [], duration: null };
    const j = await r.json();
    const vd = (j && j.videoDetails) || {};
    const desc = String(vd.shortDescription || vd.description || "");
    const duration = Number(vd.lengthSeconds) || 0;
    const rows = [];
    for (const line of desc.split(/\r?\n/)) {
      const mm = line.match(/^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})\s+(.+?)\s*$/);
      if (!mm) continue;
      const start = (mm[1] ? Number(mm[1]) * 3600 : 0) + Number(mm[2]) * 60 + Number(mm[3]);
      rows.push({ start, title: String(mm[4]).replace(/^[-–—:•\s]+/, "").trim() });
    }
    // YouTube's own chapter rules: first entry at 0:00, at least 3, ascending.
    const chapters = [];
    if (rows.length >= 3 && rows[0].start === 0) {
      for (let i = 0; i < rows.length; i++) {
        if (i > 0 && rows[i].start <= rows[i - 1].start) continue;
        chapters.push({ title: rows[i].title, start: rows[i].start, end: 0 });
      }
      for (let i = 0; i < chapters.length - 1; i++) chapters[i].end = chapters[i + 1].start;
      const last = chapters[chapters.length - 1];
      if (last) last.end = duration || last.start + 3600;
    }
    return { chapters, duration: duration || null };
  } catch {
    return { chapters: [], duration: null };
  }
});

// Fast, extraction-free lookup: video id + title via YouTube oEmbed.
ipcMain.handle("quick-info", async (_e, url) => {
  if (!allowedUrl(url)) return { error: "Only YouTube URLs are allowed." };
  const m = String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
  if (!m) return { error: "Not a recognizable YouTube link." };
  const id = m[1];
  try {
    const r = await fetch("https://www.youtube.com/oembed?url="
      + encodeURIComponent("https://www.youtube.com/watch?v=" + id) + "&format=json");
    if (!r.ok) return { id };
    const j = await r.json();
    return { id, title: j.title || null, uploader: j.author_name || null };
  } catch {
    return { id };
  }
});

ipcMain.handle("info", async (_e, url) => {
  if (!allowedUrl(url)) return { error: "Only YouTube URLs are allowed." };
  // Default client only. The `web` pin is a trap here: it serves 0 formats for
  // Shorts and crippled ladders for normal videos (360p caps where default has
  // 2160p), so height chips and HDR detection would both be wrong — and the
  // "web first, fallback" dance just doubled the wait for the same answer.
  const { rc, out, err } = await runCapture([
    "--js-runtimes", jsRuntimeArg(),
    "--socket-timeout", "10", "--retries", "3",
    "-J", url,
  ], 60_000);
  const hdrish = (f) => /HDR|PQ/i.test(String(f.dynamic_range || "")) || /HDR/i.test(String(f.format_note || ""));
  if (rc !== 0) {
    const msg = (err.trim().split("\n").pop() || "yt-dlp failed").slice(0, 300);
    return { error: msg };
  }
  try {
    const data = JSON.parse(out);
    if (data._type === "playlist") {
      return {
        isPlaylist: true,
        title: data.title,
        uploader: data.uploader,
        count: (data.entries || []).length,
        thumbnail: (data.entries && data.entries[0] && data.entries[0].thumbnail) || null,
      };
    }
    const heights = [...new Set((data.formats || []).map((f) => f.height).filter(Boolean))].sort((a, b) => a - b);
    const frs = [...new Set((data.formats || []).map((f) => f.fps).filter(Boolean))].sort((a, b) => a - b);
    const hasHdr = (data.formats || []).some(hdrish);
    const chapters = (data.chapters || []).map((c) => ({
      title: c.title, start: c.start_time, end: c.end_time,
    }));
    return {
      isPlaylist: false,
      id: data.id, title: data.title, uploader: data.uploader,
      duration: data.duration, thumbnail: data.thumbnail, heights, fps: frs, chapters, hasHdr,
    };
  } catch {
    return { error: "Could not parse yt-dlp output." };
  }
});

ipcMain.handle("download", async (_e, payload) => {
  const { url, type, quality } = payload || {};
  if (!allowedUrl(url)) return { error: "Only YouTube URLs are allowed." };
  if (type === "mp3") {
    if (!BITRATES.has(Number(quality))) return { error: "Bad bitrate." };
  } else if (type === "mp4") {
    if (quality !== "max" && !HEIGHTS.has(Number(quality))) return { error: "Bad resolution." };
    const fps = payload.fps == null ? "any" : payload.fps;
    if (!FPS.has(fps)) return { error: "Bad frame rate." };
  } else {
    return { error: "type must be 'mp3' or 'mp4'." };
  }
  let outdir = payload.outdir;
  if (typeof outdir !== "string" || !path.isAbsolute(outdir)) {
    outdir = path.join(os.homedir(), "Downloads");
  }
  let clip = null;
  if (payload.clip && typeof payload.clip === "object") {
    const cs = Number(payload.clip.start);
    const ce = Number(payload.clip.end);
    if (!Number.isFinite(cs) || !Number.isFinite(ce) || cs < 0 || ce <= cs) {
      return { error: "Bad clip range." };
    }
    clip = { start: cs, end: ce };
  }
  // Windows-style duplicate naming: if "Title.ext" already exists in the
  // target folder, name this download "Title (1).ext", "Title (2).ext", …
  // Best-effort — any failure here just means the plain title template.
  let name = null;
  if (!payload.playlist) {
    try {
      const tm = String(url).match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
      if (tm) {
        // Artist prefix (opt-in): one yt-dlp metadata pass supplies title +
        // artist. Anything that fails falls back to the fast oEmbed title
        // (no prefix) — naming must never block the download itself.
        let title = "";
        let artist = "";
        if (payload.artistPrefix) {
          const meta = await ytMeta(tm[1]);
          if (meta) { title = meta.title; artist = meta.artist; }
        }
        if (!title) {
          // Bounded: a hanging oembed request must never wedge a download in
          // "queued" forever (the job wouldn't even spawn).
          const tr = await fetch("https://www.youtube.com/oembed?url="
            + encodeURIComponent("https://www.youtube.com/watch?v=" + tm[1]) + "&format=json",
            { signal: AbortSignal.timeout(5000) });
          if (tr.ok) title = String((await tr.json()).title || "");
        }
        if (title) {
          // Mirror yt-dlp's --windows-filenames sanitization closely enough
          // that the pre-check finds the file it would write.
          let stem = ((artist ? artist + " - " : "") + title)
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "");
          if (payload.idSuffix) stem += " [" + tm[1] + "]";
          let files = [];
          try { files = fs.readdirSync(outdir); } catch { /* dir not there yet */ }
          const taken = (s) => files.some((f) => f === s || f.startsWith(s + "."));
          let n = 0;
          while (taken(stem + (n ? " (" + n + ")" : ""))) n++;
          const prev = nameRes.get(stem);
          if (prev != null && prev >= n) n = prev + 1;
          nameRes.set(stem, n);
          // n > 0 → dedup suffix; artist prefix → literal name (the bare
          // "%(title)s" template couldn't produce it).
          if (n > 0) name = stem + " (" + n + ")";
          else if (artist) name = stem;
        }
      }
    } catch { /* naming is best-effort */ }
  }
  const job = {
    id: require("node:crypto").randomUUID(), url, type, quality, outdir, name,
    fps: type === "mp4" ? (payload.fps == null ? "any" : payload.fps) : undefined,
    hdr: type === "mp4" ? payload.hdr !== false : undefined,
    idSuffix: !!payload.idSuffix,
    // On by default: only an explicit false turns album art off.
    cover: payload.cover !== false,
    clip,
    playlist: !!payload.playlist,
    status: "queued", percent: 0, stage: "", filename: "", size: 0, error: "",
  };
  jobs.set(job.id, job);
  // One-line truth for bug reports: did this job actually carry a clip?
  console.log(`job ${job.id.slice(0, 8)}: ${clip ? "clip " + clip.start + "-" + clip.end + "s" : "full video"}${job.playlist ? " · playlist" : ""}`);
  if (job.playlist) { runPlaylistJob(job); } else { runJob(job); }
  return { id: job.id, status: job.status };
});

ipcMain.handle("progress", (_e, id) => {
  const job = jobs.get(id);
  // Include status so the renderer stops polling a vanished job instead of
  // waiting on an "Unknown job." error object forever.
  if (!job) return { status: "error", error: "Unknown job." };
  return {
    status: job.status, percent: job.percent, stage: job.stage,
    filename: job.filename, size: job.size || 0, error: job.error,
    isPlaylist: !!job.playlist,
    itemIndex: job.itemIndex || 0, itemTotal: job.itemTotal || 0, itemTitle: job.itemTitle || "",
    doneCount: job.doneCount || 0, skipCount: job.skipCount || 0, failCount: job.failCount || 0,
    items: job.items || null,
  };
});

// Playlist transport: pause / resume / stop (stop keeps what's already saved).
ipcMain.handle("playlist-control", (_e, payload) => {
  const job = jobs.get(payload && payload.id);
  if (!job || !job.ctl) return { error: "This job isn't a playlist download." };
  const action = payload && payload.action;
  if (action === "pause") job.ctl.paused = true;
  else if (action === "resume") job.ctl.paused = false;
  else if (action === "stop") { job.ctl.stopped = true; job.ctl.paused = false; }
  else return { error: "Unknown action." };
  syncProgress(job);
  return { ok: true };
});

ipcMain.handle("open-file", async (_e, p) => {
  if (typeof p !== "string" || !path.isAbsolute(p)) return { error: "Invalid path." };
  if (!fs.existsSync(p)) return { error: "File no longer exists." };
  const err = await shell.openPath(p);
  return err ? { error: err } : { ok: true };
});

ipcMain.handle("show-in-folder", (_e, p) => {
  if (typeof p !== "string" || !path.isAbsolute(p)) return { error: "Invalid path." };
  shell.showItemInFolder(p);
  return { ok: true };
});

/* ---------------- window controls (frameless titlebar) ---------------- */

ipcMain.on("tb-minimize", () => { if (win) win.minimize(); });
ipcMain.on("tb-maximize", () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on("tb-close", () => { if (win) win.close(); });

// Fun bit: the window/taskbar icon follows the selected theme.
function iconLog(msg) {
  try { fs.appendFileSync(path.join(app.getPath("userData"), "icon-debug.log"), new Date().toISOString() + " " + msg + "\n"); } catch { /* best effort */ }
}
function applyThemeIcon(theme) {
  if (!win || win.isDestroyed()) return;
  // asar-proof: fs reads asar fine and PNG decodes from a buffer.
  // (ICO can't decode from a buffer and createFromPath can't read asar —
  // that combination froze the icon in installed/portable builds.)
  try {
    const img = nativeImage.createFromBuffer(
      fs.readFileSync(path.join(__dirname, "renderer", "icons", theme + ".png"))
    );
    iconLog(theme + " " + JSON.stringify(img.getSize()) + " empty=" + img.isEmpty());
    if (!img.isEmpty()) win.setIcon(img);
  } catch (e) { iconLog("ERR " + theme + " " + ((e && e.message) || e)); }
}

function themeIconNative(theme) {
  try {
    const img = nativeImage.createFromBuffer(
      fs.readFileSync(path.join(__dirname, "renderer", "icons", (theme || "bubblegum") + ".png"))
    );
    return img.isEmpty() ? path.join(__dirname, "icon.ico") : img;
  } catch { return path.join(__dirname, "icon.ico"); }
}

// The taskbar button's icon is resolved from the Start Menu/desktop shortcut at
// launch (verified: the live win.setIcon() loses to the shortcut's icon in
// installed builds). So to get a themed taskbar button, the shortcut itself has
// to carry the theme icon: copy the theme's .ico out of the asar and repoint
// the shortcuts at it. Best effort - a shortcut failure must never break launch.
function syncShortcutIcons(theme) {
  if (process.platform !== "win32" || !app.isPackaged) return;
  if (!THEME_LIST.includes(theme)) return;
  try {
    const dir = path.join(app.getPath("userData"), "shortcut-icons");
    fs.mkdirSync(dir, { recursive: true });
    // Unique path per switch: Windows caches taskbar icons per icon path, so
    // re-pointing the shortcut at an already-resolved .ico returns the stale
    // entry. A never-used path always resolves fresh.
    const ico = path.join(dir, theme + "-" + Date.now() + ".ico");
    fs.copyFileSync(path.join(__dirname, "icons", theme + ".ico"), ico);
    // prune: keep the 3 newest .ico files, drop the rest
    try {
      const old = fs.readdirSync(dir).filter((f) => f.endsWith(".ico"))
        .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => b.t - a.t);
      for (const o of old.slice(3)) { try { fs.unlinkSync(path.join(dir, o.f)); } catch { } }
    } catch { }
    const lnks = [];
    const walk = (d, depth) => {
      if (depth > 3) return;
      let ents;
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p, depth + 1);
        else if (e.isFile() && e.name.toLowerCase() === "tubegrab.lnk") lnks.push(p);
      }
    };
    walk(path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs"), 0);
    const desk = path.join(app.getPath("desktop"), "TubeGrab.lnk");
    if (fs.existsSync(desk)) lnks.push(desk);
    const pinnedDir = path.join(app.getPath("appData"), "Microsoft", "Internet Explorer", "Quick Launch", "User Pinned", "TaskBar");
    try {
      for (const e of fs.readdirSync(pinnedDir, { withFileTypes: true })) {
        if (e.isFile() && e.name.toLowerCase() === "tubegrab.lnk") lnks.push(path.join(pinnedDir, e.name));
      }
    } catch { /* pinned-taskbar folder may not exist */ }
    for (const l of lnks) {
      shell.writeShortcutLink(l, "update", { target: process.execPath, icon: ico, iconIndex: 0 });
      iconLog("lnk-icon " + theme + " -> " + l);
    }
  } catch (e) { iconLog("lnk-sync ERR " + ((e && e.message) || e)); }
}

// Live taskbar-icon swap: Windows reads a window's icon only when its taskbar
// button is first created, and caches it for the process. Recreating the window
// under a FRESH (unregistered) AppUserModelID makes Windows allocate a new slot
// and read the icon straight off the window - no shortcut cache involved. The
// renderer reloads with the new theme; bounds are carried over.
let winTheme = null;
let windowSwapping = false;
let rendererUrl = "";

async function swapWindowForTheme(theme) {
  if (windowSwapping || !win || win.isDestroyed()) return;
  windowSwapping = true;
  try {
    app.setAppUserModelId("com.tubegrab.app." + Date.now());
    const b = win.getBounds();
    const wasMax = win.isMaximized();
    const old = win;
    const nw = new BrowserWindow({
      x: b.x, y: b.y, width: b.width, height: b.height,
      minWidth: 420, minHeight: 520,
      frame: false,
      show: false,
      backgroundColor: "#fff7fb",
      icon: themeIconNative(theme),
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    win = nw;
    const reassert = () => applyThemeIcon(loadSettings().theme || lastTheme);
    nw.webContents.on("did-finish-load", reassert);
    nw.on("show", reassert);
    nw.on("focus", reassert);
    nw.webContents.once("did-finish-load", () => setTimeout(reassert, 1500));
    nw.on("close", saveBounds);
    let saveTimer = 0;
    const queueSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveBounds, 500); };
    nw.on("resize", queueSave);
    nw.on("move", queueSave);
    nw.loadURL(rendererUrl + "?swap=1");
    // Show only once the new window is FULLY loaded (skeleton first-paint would
    // read as a "reload"); ready-to-show guarantees a painted frame, the 3s cap
    // guarantees the swap can never hang on a slow load.
    const loaded = new Promise((res) => nw.webContents.once("did-finish-load", res));
    await Promise.race([
      Promise.all([loaded, new Promise((res) => nw.once("ready-to-show", res))]),
      new Promise((res) => setTimeout(res, 3000)),
    ]);
    if (wasMax) nw.maximize();
    nw.show();
    nw.focus();
    // show() is async at the OS level - destroy the old window only after the
    // new one has had time to composite on top, otherwise there is a visible
    // gap (the "flash") between them.
    await new Promise((res) => setTimeout(res, 250));
    old.destroy();
  } catch (e) { iconLog("swap ERR " + ((e && e.message) || e)); }
  finally { windowSwapping = false; }
}

// Live taskbar-button refresh WITHOUT touching the window: the shortcut icon
// was just rewritten, so broadcast the change and recreate the button (skip
// on -> off). Single-flight: overlapping requests coalesce into one cycle.
let tbToggling = false;
let tbPending = false;

function refreshTaskbarButton() {
  if (tbToggling) { tbPending = true; return; }
  tbToggling = true;
  iconLog("tb-cycle start " + lastTheme);
  try {
    spawn("powershell.exe", ["-NoProfile", "-Command",
      "Add-Type -MemberDefinition '[DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int a, int b, IntPtr c, IntPtr d);' -Name N -Namespace W; [W.N]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)"],
      { stdio: "ignore", windowsHide: true }).on("error", () => { });
  } catch { }
  setTimeout(() => {
    if (!win || win.isDestroyed()) { tbToggling = false; return; }
    win.setSkipTaskbar(true);
    setTimeout(() => {
      if (win && !win.isDestroyed()) {
        win.setSkipTaskbar(false);
        iconLog("tb-cycle off " + lastTheme);
      }
      setTimeout(() => {
        tbToggling = false;
        if (tbPending) { tbPending = false; refreshTaskbarButton(); }
      }, 150);
    }, 120);
  }, 350);
}


ipcMain.on("set-theme-icon", (_e, theme) => {
  if (THEME_LIST.includes(theme)) {
    lastTheme = theme;
    const s = loadSettings();
    s.theme = theme;
    saveSettings(s);
    applyThemeIcon(theme);
    syncShortcutIcons(theme);
    if (theme !== winTheme) {
      const first = winTheme === null; // renderer re-sends its theme on load; don't act for that
      winTheme = theme;
      if (!first) refreshTaskbarButton();
    }
  }
});

ipcMain.on("tb-open-external", (_e, url) => {
  // Whitelist: only the donation page — never open arbitrary URLs from the renderer.
  if (typeof url === "string" && (url.startsWith("https://buymeacoffee.com/") || url.startsWith("https://github.com/Sait-t/TubeGrabber"))) shell.openExternal(url);
});

/* ---------------- update check ---------------- */

const LATEST_RELEASE_API = "https://api.github.com/repos/Sait-t/TubeGrabber/releases/latest";

function isNewer(latest, current) {
  const a = String(latest).split(".").map(Number);
  const b = String(current).split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return false;
}

let updateCheckBusy = false;
// Snapshot of update progress for the renderer: the about card can repaint
// its progress bar even when the download started before the card was open.
const updateState = { phase: "idle", percent: 0, version: "" }; // idle | checking | downloading | downloaded

async function fetchRelease() {
  const r = await fetch(LATEST_RELEASE_API, { headers: { "User-Agent": "TubeGrab", Accept: "application/vnd.github+json" } });
  if (!r.ok) throw new Error("GitHub responded HTTP " + r.status);
  const j = await r.json();
  const tag = String(j.tag_name || "").replace(/^v/, "");
  if (!tag) throw new Error("no tag in the API response");
  return { tag, url: j.html_url };
}

// manual=true (about overlay): returns a result object, shows no dialogs.
// Packaged builds go through electron-updater: a newer version downloads
// silently in the background (autoDownload) — no browser, no release page.
// The update-downloaded handler decides how it installs. Unpacked dev runs
// can't use electron-updater, so fall back to an informational API check.
async function runUpdateCheck(manual) {
  if (updateCheckBusy) return { state: "busy" };
  updateCheckBusy = true;
  updateState.phase = "checking";
  try {
    if (app.isPackaged) {
      setupAutoUpdater();
      const res = await autoUpdater.checkForUpdates();
      const latest = res && res.updateInfo && res.updateInfo.version;
      // electron-updater reports updateInfo even when the installed version
      // IS the latest — compare before claiming an update exists.
      if (!latest || !isNewer(String(latest), VERSION)) {
        updateState.phase = "idle";
        return { state: "up-to-date", version: VERSION };
      }
      updateState.phase = "downloading";
      updateState.percent = 0;
      return { state: "available", tag: latest };
    }
    const rel = await fetchRelease();
    if (!isNewer(rel.tag, VERSION)) {
      updateState.phase = "idle";
      return { state: "up-to-date", version: VERSION };
    }
    updateState.phase = "idle"; // dev builds don't auto-download
    return { state: "available", tag: rel.tag, dev: true };
  } catch (err) {
    updateState.phase = "idle";
    return { state: "error", detail: manual ? String((err && err.message) || err) : "" };
  } finally {
    updateCheckBusy = false;
  }
}

/* ---------------- settings + silent auto-update ---------------- */

const { autoUpdater } = require("electron-updater");

function settingsFile() { return path.join(app.getPath("userData"), "settings.json"); }
function loadSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), "utf8")); } catch { return {}; } }
function saveSettings(s) { try { fs.writeFileSync(settingsFile(), JSON.stringify(s)); } catch { /* non-fatal */ } }

// Used by every update check (startup + manual) in packaged builds; the
// download itself is silent (autoDownload above).
let autoUpdaterReady = false;
function setupAutoUpdater() {
  if (!app.isPackaged || autoUpdaterReady) return;
  autoUpdaterReady = true;
  autoUpdater.autoDownload = true;
  // Update on close when the user said "Later" (prompt flow default).
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("progress", (p) => {
    updateState.phase = "downloading";
    updateState.percent = p.percent || 0;
    if (win && !win.isDestroyed()) win.webContents.send("update-progress", { percent: p.percent || 0 });
  });
  autoUpdater.on("update-downloaded", (info) => {
    updateState.phase = "downloaded";
    updateState.percent = 100;
    updateState.version = String((info && info.version) || "");
    if (loadSettings().autoInstall) { autoUpdater.quitAndInstall(false, true); return; }
    // In-app screen — no native Windows dialog.
    if (win) win.webContents.send("update-ready", { version: updateState.version });
  });
  autoUpdater.on("error", (e) => {
    updateState.phase = "idle";
    updateState.percent = 0;
    if (win && !win.isDestroyed()) win.webContents.send("update-error", { message: String((e && e.message) || e) });
  });
}

ipcMain.handle("get-about", () => ({
  version: VERSION, buildDate: BUILD_DATE, author: "Sait Yavuz", settings: loadSettings(),
  updateState: { ...updateState },
}));
ipcMain.on("set-setting", (_e, key, val) => {
  if (key !== "autoCheck" && key !== "autoInstall") return;
  const s = loadSettings();
  s[key] = !!val;
  saveSettings(s);
});
ipcMain.handle("update-check-now", () => runUpdateCheck(true));
ipcMain.on("tb-install-update", () => { autoUpdater.quitAndInstall(false, true); });

/* ---------------- window geometry memory ---------------- */

function boundsFile() {
  return path.join(app.getPath("userData"), "window-bounds.json");
}

function loadSavedBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), "utf8"));
    if (![b.x, b.y, b.width, b.height].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
    if (b.width < 420 || b.height < 520) return null; // below minWidth/minHeight
    // Only restore if the rect overlaps some display — otherwise it's unreachable.
    const onScreen = screen.getAllDisplays().some((d) => {
      const r = d.bounds;
      return b.x < r.x + r.width && b.x + b.width > r.x && b.y < r.y + r.height && b.y + b.height > r.y;
    });
    return onScreen ? b : null;
  } catch { return null; }
}

function saveBounds() {
  try {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const b = win.getBounds();
    fs.writeFileSync(boundsFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch { /* non-fatal */ }
}

/* ---------------- window ---------------- */

// Serve the renderer over 127.0.0.1 so the page has a real http origin.
// From file://, the YouTube IFrame API bakes origin=null into the embed URL
// and YouTube rejects the player with "Error 153: video player configuration
// error" — a localhost origin fixes the clip preview embeds.
const RENDER_MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
function startRendererServer() {
  const root = path.join(__dirname, "renderer");
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      try {
        const urlPath = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
        // The extension polls this to sync its theme with the app's.
        if (urlPath === "/theme.json") {
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify({ theme: lastTheme }));
          return;
        }
        const file = path.normalize(path.join(root, urlPath === "/" ? "index.html" : urlPath));
        if (file !== root && !file.startsWith(root + path.sep)) { res.writeHead(403); res.end(); return; }
        res.writeHead(200, {
          "Content-Type": RENDER_MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
          "Cache-Control": "no-store",
        });
        fs.createReadStream(file).on("error", () => { res.writeHead(404); res.end(); }).pipe(res);
      } catch { res.writeHead(400); res.end(); }
    });
    // Fixed port on purpose: localStorage (history, theme, settings) is
    // origin-scoped, and an ephemeral port meant a fresh origin — and empty
    // storage — on every launch.
    const tryListen = (port) => {
      srv.once("error", (err) => {
        if (err.code === "EADDRINUSE" && port !== 0) tryListen(0);
        else reject(err);
      });
      srv.listen(port, "127.0.0.1", () => resolve(srv));
    };
    tryListen(43117);
  });
}

/* ---------------- tubegrab:// protocol (browser hand-off) ---------------- */
// The extension launches/focuses the app with the current page:
//   tubegrab://open?url=<encoded page url>
// Windows delivers the URL in process.argv (cold start) or via the
// second-instance event's argv (warm start).
const PROTOCOL = "tubegrab";
function protocolUrl(args) {
  return (args || []).find((a) => typeof a === "string" && a.toLowerCase().startsWith(PROTOCOL + "://")) || null;
}
let pendingProtoUrl = protocolUrl(process.argv);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Only packaged builds claim the protocol: a dev run (bare electron.exe)
  // would hijack tubegrab:// and fail with "Unable to find Electron app".
  if (app.isPackaged) {
    // Portable exes run from a random temp dir that is deleted on exit —
    // registering process.execPath there breaks the protocol the moment the
    // app closes. electron-builder's portable target exposes the real file
    // via PORTABLE_EXECUTABLE_FILE; prefer it, fall back to execPath.
    app.setAsDefaultProtocolClient(PROTOCOL, process.env.PORTABLE_EXECUTABLE_FILE || process.execPath);
  }
  app.on("second-instance", (_e, argv) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
      const u = protocolUrl(argv);
      if (u) win.webContents.send("open-url", u);
    }
  });

  app.whenReady().then(async () => {
    const saved = loadSavedBounds();
    const st0 = loadSettings();
    winTheme = st0.theme || "bubblegum";
    win = new BrowserWindow({
      width: saved ? saved.width : 1180,
      height: saved ? saved.height : 780,
      ...(saved ? { x: saved.x, y: saved.y } : {}),
      minWidth: 420,
      minHeight: 520,
      frame: false,
      backgroundColor: "#fff7fb",
      icon: themeIconNative(st0.theme),
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });
    if (saved && saved.maximized) win.maximize();
    // Theme icon re-asserted after show/focus/load: some Windows builds only
    // refresh the taskbar icon once the window is fully visible.
    if (st0.theme) applyThemeIcon(st0.theme);
    syncShortcutIcons(st0.theme || "bubblegum");
    const reassert = () => applyThemeIcon(loadSettings().theme || lastTheme);
    win.webContents.on("did-finish-load", reassert);
    win.on("show", reassert);
    win.on("focus", reassert);
    win.webContents.once("did-finish-load", () => setTimeout(reassert, 1500));
    // Remember geometry: snapshot on close, debounce drags/resizes.
    let saveTimer = 0;
    const queueSave = () => { clearTimeout(saveTimer); saveTimer = setTimeout(saveBounds, 500); };
    win.on("close", saveBounds);
    win.on("resize", queueSave);
    win.on("move", queueSave);
    rendererUrl = "http://127.0.0.1:" + (await startRendererServer()).address().port + "/index.html";
    win.loadURL(rendererUrl);
    ensureTools();
    setTimeout(() => {
      const s = loadSettings();
      // Silent: a newer version downloads in the background; the
      // update-downloaded handler installs (auto or with a restart prompt).
      if (s.autoCheck !== false) runUpdateCheck(false);
    }, 4000); // don't compete with startup
    // Cold-start protocol hand-off: deliver the URL once the renderer is up.
    win.webContents.once("did-finish-load", () => {
      if (pendingProtoUrl) {
        win.webContents.send("open-url", pendingProtoUrl);
        pendingProtoUrl = null;
      }
    });

    if (process.env.TUBGRAB_SMOKE) {
      win.webContents.on("console-message", (_e, _level, message) => console.log("[renderer]", message));
      win.webContents.on("did-fail-load", (_e, code, desc) => {
        console.error("[renderer] load failed:", code, desc);
      });
      setTimeout(async () => {
        try {
          const r = await win.webContents.executeJavaScript(
            `JSON.stringify({ overlayHidden: document.getElementById("bootstrap").classList.contains("hidden"), stage: document.getElementById("boot-stage").textContent, ver: document.getElementById("app-ver").textContent })`
          );
          console.log("SMOKE UI:", r);
        } catch { /* window already gone */ }
        console.log("SMOKE OK — boot:", JSON.stringify(boot));
        app.quit();
      }, 4000);
    }
  });
}
