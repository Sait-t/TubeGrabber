# TubeGrab helper

Local HTTP bridge between the extension and `yt-dlp` / `ffmpeg`.
**Python standard library only** — no pip installs.

## Run

```bat
start-helper.bat
```

or manually:

```powershell
python server.py                          # 127.0.0.1:8765, output = ~/Downloads
python server.py --port 8765 --outdir "D:\Music"
python server.py --yt-dlp "C:\tools\yt-dlp.exe" --ffmpeg "C:\tools\ffmpeg.exe"
```

Keep the window open while the extension is downloading. It binds to **127.0.0.1
only** — nothing outside your machine can reach it.

## API

| Endpoint | Description |
|---|---|
| `GET /ping` | `{ok, version, yt_dlp, ffmpeg}` — liveness check |
| `GET /info?url=…` | `{title, uploader, duration, thumbnail, heights[]}` |
| `POST /download` | body `{url, type:"mp3"\|"mp4", quality:128..320 \| 240..2160 \| "max"}` → `{id}` |
| `GET /progress?job=…` | `{status, percent, stage, filename, error}` |

Only YouTube URLs are accepted. Output files: `%(title)s [%(id)s].mp3/.mp4`
in `--outdir` (default: your Downloads folder).

## Requirements

- Python 3.8+
- `yt-dlp` on PATH (`winget install --id yt-dlp.yt-dlp`) — keep it updated (`yt-dlp -U`)
- `ffmpeg` on PATH (`winget install --id Gyan.FFmpeg`) — needed for MP3 and merging
