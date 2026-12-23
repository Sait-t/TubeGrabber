# TubeGrab desktop app (Electron)

Native-window YouTube downloader: MP3 (128–320 kbps) and MP4 (240p–4K / Max).
Themes: **Bubblegum** (default, pink/baby-blue), **Terminal** (OLED + glass + CLI),
**Paper**, **Mint** — pick via the 🎨 button.

## Dev

```powershell
npm install
npm start        # run from source
```

## Build portable exe

```powershell
npm run dist     # → dist\TubeGrab.exe
```

## Layout

- `main.js` — main process: window, IPC, yt-dlp/ffmpeg bootstrap + job runner
- `preload.js` — contextBridge API (`window.tubeGrab.*`)
- `pick-tab.ps1` — Windows UIA helper for the 🎯 "pick tab from browser" button
  (watches for a browser window gaining focus, reads its address bar)
- `renderer/` — UI (vanilla JS, no frameworks); shares the theme CSS with the extension
- `icon.ico` — app/exe icon (regenerate via `../tools/make_icons.py`)

## Bundled tools (zero-setup for end users)

`bin/yt-dlp.exe`, `bin/ffmpeg.exe`, `bin/ffprobe.exe`, `bin/qjs.exe` + ffmpeg DLLs
ship inside the package and are used **in place** (`resources\app.asar.unpacked\bin`
in the packaged app, `bin\` in dev) — no first-run copy, no internet setup.
A copy-to-`%APPDATA%\TubeGrab\bin` fallback only runs if the unpack step ever fails.

`qjs.exe` (QuickJS) powers yt-dlp's EJS challenge solving (`--js-runtimes quickjs`);
without a JS runtime YouTube extraction is deprecated and some formats go missing.

If a binary is missing from the bundle, the app falls back to downloading it
(yt-dlp latest from GitHub, ffmpeg from gyan.dev).

To update the bundled tools: replace the files in `bin/` and repackage.
