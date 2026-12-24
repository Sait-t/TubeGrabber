// Preload — exposes a minimal, safe API to the renderer + file drag-out.
const { contextBridge, ipcRenderer } = require("electron");
const fs = require("fs");
const path = require("node:path");

contextBridge.exposeInMainWorld("tubeGrab", {
  bootstrap: () => ipcRenderer.invoke("bootstrap"),
  info: (url) => ipcRenderer.invoke("info", url),
  fastChapters: (url) => ipcRenderer.invoke("fast-chapters", url),
  quickInfo: (url) => ipcRenderer.invoke("quick-info", url),
  download: (payload) => ipcRenderer.invoke("download", payload),
  progress: (id) => ipcRenderer.invoke("progress", id),
  playlistControl: (id, action) => ipcRenderer.invoke("playlist-control", { id, action }),
  openFile: (p) => ipcRenderer.invoke("open-file", p),
  showInFolder: (p) => ipcRenderer.invoke("show-in-folder", p),
  winControl: (action) => {
    if (["minimize", "maximize", "close"].includes(action)) {
      ipcRenderer.send("tb-" + action);
    }
  },
  setTheme: (t) => ipcRenderer.send("set-theme-icon", t),
  getAbout: () => ipcRenderer.invoke("get-about"),
  setSetting: (k, v) => ipcRenderer.send("set-setting", k, v),
  checkNow: () => ipcRenderer.invoke("update-check-now"),
  installUpdate: () => ipcRenderer.send("tb-install-update"),
  onUpdateReady: (cb) => ipcRenderer.on("update-ready", (_e, info) => cb(info || {})),
  onUpdateProgress: (cb) => ipcRenderer.on("update-progress", (_e, info) => cb(info || {})),
  onUpdateError: (cb) => ipcRenderer.on("update-error", (_e, info) => cb(info || {})),
  pickFolder: () => ipcRenderer.invoke("pick-folder"),
  pickTab: () => ipcRenderer.invoke("pick-tab"),
  onOpenUrl: (cb) => ipcRenderer.on("open-url", (_e, url) => cb(url)),
  openExternal: (url) => ipcRenderer.send("tb-open-external", url),
});

// Drag history files out of the window (to Explorer, desktop, other apps…).
// Files >200 MB are skipped (memory); users can use "Show in folder" instead.
const MAX_DRAG_BYTES = 200 * 1024 * 1024;

document.addEventListener("dragstart", (e) => {
  const src = e.target && e.target.closest ? e.target.closest("[data-file]") : null;
  if (!src) return;
  try {
    const p = src.dataset.file;
    const st = fs.statSync(p);
    if (st.size > MAX_DRAG_BYTES) {
      e.preventDefault();
      return;
    }
    const file = new File([fs.readFileSync(p)], path.basename(p));
    e.dataTransfer.items.add(file);
    e.dataTransfer.effectAllowed = "copy";
  } catch {
    /* file gone or unreadable — let the default happen */
  }
});
