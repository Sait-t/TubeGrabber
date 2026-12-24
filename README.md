# TubeGrab — YouTube MP3 / MP4 Downloader

A Chromium browser extension (Chrome, Edge, Brave, Opera, Vivaldi…) **and** a standalone
desktop app that download **MP3** (adjustable bitrate: 128 / 192 / 256 / 320 kbps) and
**MP4** (240p → 4K, or "Max quality") from YouTube links.

- **Auto-detects** the current page: the popup pre-fills with the YouTube video you're watching.
- **Paste any link** manually — works on any page.
- **Popup-only** is fully supported; there's also a **fullscreen view** and an
  optional **in-page download button** (toggleable in Settings).
- **Cute Bubblegum theme by default** (pink + baby blue) — plus **Terminal**
  (OLED-friendly, glassmorphic, CLI-styled), **Paper** and **Mint** themes. 🎨 picker in the header.
- **No external libraries** — vanilla JS/CSS in the extension, pure-stdlib Python for the helper;
  the desktop app uses Electron (window shell only, zero UI frameworks).

## Showcase

<p align="center"><img src="assets/store/hero.png" alt="TubeGrab hero" width="760"></p>

**Trim clips** — cut out the good part before you download (the trimmer works on any video):

<img src="assets/store/trimmer.png" alt="Trim clip panel with timeline" width="640">

**MP3 or MP4, your bitrate** — 128–320 kbps audio, 240p–4K video:

<img src="assets/store/download-ui.png" alt="Download panel with MP3/MP4 and bitrate chips" width="640">

**13 themes** — Bubblegum, Terminal, Paper, Mint and more:

<img src="assets/store/themes.png" alt="Theme picker showcase" width="640">

## Two ways to use it

### A. Desktop app (easiest — real native window, no extension needed)

Built with **Electron**. Build once (needs Node.js):

```powershell
cd app
npm install
npm run dist        # → app\dist\TubeGrab.exe (portable)
```

Then just double-click **`TubeGrab.exe`**:

1. A native window opens — no browser, no server, no tray clutter
2. **Nothing to download or install** — `yt-dlp` + `ffmpeg` are bundled inside the app.
   The only internet use is fetching the videos themselves.
3. Paste a YouTube link → pick MP3/MP4 + quality → download. Files land in your Downloads folder.

Double-clicking again while it's running just focuses the existing window. (Unsigned exe →
Windows may show a SmartScreen prompt once.) For dev mode: `npm start`.

### B. Browser extension (in-browser integration)

Auto-detects the current tab, toolbar popup, fullscreen view, optional in-page button.
Needs the local helper below.

## Why a helper?

Browsers/extensions can't rip YouTube streams by themselves (encrypted signatures,
no audio transcoding). TubeGrab pairs the extension UI with a tiny local helper
that drives `yt-dlp` + `ffmpeg`. The helper listens **only on 127.0.0.1** and never
talks to anything but YouTube.

## Setup

### 1. Install the tools (one time)

```powershell
winget install --id Python.Python.3.12   # if you don't have Python yet
winget install --id yt-dlp.yt-dlp
winget install --id Gyan.FFmpeg
```

(Open a new terminal afterwards so PATH updates apply.)

### 2. Start the helper

Double-click **`helper/start-helper.bat`** — or run:

```powershell
python helper/server.py            # defaults: port 8765, output = your Downloads folder
python helper/server.py --outdir D:\Music --port 8765
```

Leave the window open while downloading.

### 3. Load the extension

1. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`…).
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** → select the **`extension/`** folder of this project.
4. Pin TubeGrab to the toolbar.

## Using it

1. Open any YouTube video (or not — the link field works anywhere).
2. Click the TubeGrab icon. The link is auto-detected; title + thumbnail load.
3. Pick **MP3** (choose a bitrate) or **MP4** (choose a resolution, or **Max**).
4. Click **Download**. Progress shows live; the file lands in your output folder
   (default: `Downloads`), named `Title [videoID].mp3/.mp4`.

Other ways in:

- **⛶ Fullscreen view** — bigger UI with a download queue.
- **⬇ floating button** on YouTube pages (toggle in **⚙ Settings**) — opens the
  fullscreen view pre-filled with the current video.
- **🎨 Theme picker** — Bubblegum (default), Terminal (OLED + glass + CLI), Paper, Mint.
- **⚙ Settings** — toggle the in-page button, change the helper port.

## Troubleshooting

| Problem | Fix |
|---|---|
| Red status dot / "Cannot reach the helper" | Start `helper/start-helper.bat`. Check the port in Settings matches. |
| "yt-dlp failed" on a video | Run `yt-dlp -U` (or `winget upgrade yt-dlp.yt-dlp`) — YouTube changes often. |
| No MP3 / merge errors | Install ffmpeg and make sure it's on PATH. |
| Downloads land in the wrong folder | Pass `--outdir "D:\Music"` to the helper. |
| Video is age/region restricted | yt-dlp may need cookies: run it once manually with `--cookies-from-browser chrome` — the helper reuses yt-dlp's defaults, so consider a `--cookies` flag via your own wrapper if needed. |

## Notes

- Downloads are for personal/offline use; respect YouTube's Terms of Service and
  copyright law in your jurisdiction.
- Files are named with `--windows-filenames`, so they're safe on Windows.
- Regenerate icons with `python tools/make_icons.py` if you tweak the design.
