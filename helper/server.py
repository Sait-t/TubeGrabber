#!/usr/bin/env python3
"""TubeGrab helper — local HTTP bridge to yt-dlp / ffmpeg.

Serves a tiny JSON API on 127.0.0.1 so the TubeGrab browser extension can
fetch YouTube metadata and download MP3/MP4 files. Uses only the Python
standard library; yt-dlp and ffmpeg must be installed (on PATH, or passed
via --yt-dlp / --ffmpeg).

Usage:
    python server.py [--port 8765] [--outdir DIR] [--yt-dlp PATH] [--ffmpeg PATH]

Endpoints:
    GET  /ping
    GET  /info?url=<youtube-url>
    POST /download   {"url": "...", "type": "mp3"|"mp4", "quality": 192|240..2160|"max"}
    GET  /progress?job=<id>
"""

import argparse
import json
import re
import shutil
import subprocess
import sys
import threading
import uuid
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

VERSION = "1.0.0"

ALLOWED_HOSTS = {
    "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com",
    "youtu.be", "www.youtu.be",
    "youtube-nocookie.com", "www.youtube-nocookie.com",
}
BITRATES = {96, 128, 160, 192, 224, 256, 320}
HEIGHTS = {240, 360, 480, 720, 1080, 1440, 2160, 4320}

PCT_RE = re.compile(r"\[download\]\s+(\d+(?:\.\d+)?)%")

JOBS = {}  # id -> job dict
JOBS_LOCK = threading.Lock()
CONFIG = {}  # filled from CLI args


def log(msg):
    ts = datetime.now().strftime("%H:%M:%S")
    print(f"[{ts}] {msg}", flush=True)


def allowed_url(url):
    try:
        p = urlparse(url)
    except ValueError:
        return False
    return p.scheme in ("http", "https") and p.hostname in ALLOWED_HOSTS


def ytdlp_run(args, timeout=None):
    """Run yt-dlp; returns (returncode, stdout, stderr)."""
    try:
        proc = subprocess.run(
            [CONFIG["ytdlp"]] + args,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
        return proc.returncode, proc.stdout, proc.stderr
    except FileNotFoundError:
        return 127, "", "yt-dlp executable not found: " + CONFIG["ytdlp"]
    except subprocess.TimeoutExpired:
        return 124, "", "yt-dlp timed out"


def build_cmd(url, mtype, quality):
    out = str(Path(CONFIG["outdir"]) / "%(title)s [%(id)s].%(ext)s")
    cmd = [
        CONFIG["ytdlp"], url,
        "--no-playlist",
        "--newline",
        "--windows-filenames",
        "--ffmpeg-location", CONFIG["ffmpeg"],
        "-o", out,
        "--print", "after_move:filepath",
    ]
    if mtype == "mp3":
        cmd += ["-f", "bestaudio/best", "-x", "--audio-format", "mp3",
                "--audio-quality", f"{quality}K"]
    elif quality == "max":
        cmd += ["-f", "bestvideo+bestaudio/best", "--merge-output-format", "mp4"]
    else:
        q = int(quality)
        cmd += ["-f", f"bestvideo[height<=?{q}]+bestaudio/best[height<=?{q}]",
                "--merge-output-format", "mp4"]
    return cmd


def parse_line(job, line):
    s = line.strip()
    m = PCT_RE.search(s)
    if m:
        job["percent"] = float(m.group(1))
        if job["status"] == "queued":
            job["status"] = "running"
        if not job["stage"]:
            job["stage"] = "Downloading"
        return
    if s.startswith("[Merger]"):
        job["stage"] = "Merging streams"
    elif s.startswith("[ExtractAudio]"):
        job["stage"] = "Converting to MP3"
    elif s.startswith("[ffmpeg]"):
        job["stage"] = "Processing (ffmpeg)"
    elif s.startswith("[info]"):
        job["stage"] = "Fetching info"
    # yt-dlp `--print after_move:filepath` emits the final path as a bare line.
    if not s.startswith("[") and job["status"] == "running" and "." in s and len(s) < 400:
        job["filename"] = s


def fail(job, msg):
    with JOBS_LOCK:
        job["status"] = "error"
        job["error"] = msg
    log(f"job {job['id'][:8]}: error -> {msg[:200]}")


def run_job(job):
    cmd = build_cmd(job["url"], job["type"], job["quality"])
    log(f"job {job['id'][:8]}: {job['type']} quality={job['quality']}")
    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
    except FileNotFoundError as e:
        fail(job, f"Cannot start yt-dlp: {e}")
        return
    job["status"] = "running"
    tail = []
    try:
        for line in proc.stdout:
            tail.append(line)
            del tail[:-30]
            with JOBS_LOCK:
                parse_line(job, line)
        rc = proc.wait()
    except Exception as e:  # noqa: BLE001
        fail(job, f"Unexpected error: {e}")
        return
    if rc == 0:
        with JOBS_LOCK:
            job["status"] = "done"
            job["percent"] = 100
            job["stage"] = "Done"
        log(f"job {job['id'][:8]}: done -> {job.get('filename') or '(file?)'}")
    else:
        fail(job, "yt-dlp failed: " + " ".join(tail[-6:]).strip()[:500])


class Handler(BaseHTTPRequestHandler):
    server_version = "TubeGrabHelper/" + VERSION

    def log_message(self, fmt, *args):
        pass  # keep the console quiet

    # ---- plumbing ----

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send(self, code, obj):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ---- routes ----

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if u.path == "/ping":
            self._send(200, {"ok": True, "version": VERSION,
                             "yt_dlp": CONFIG["ytdlp"], "ffmpeg": CONFIG["ffmpeg"]})
        elif u.path == "/info":
            self._info((q.get("url") or [""])[0])
        elif u.path == "/progress":
            self._progress((q.get("job") or [""])[0])
        elif u.path == "/":
            self._send(200, {"name": "TubeGrab helper", "version": VERSION,
                             "endpoints": ["/ping", "/info?url=...", "/progress?job=...",
                                           "POST /download"]})
        else:
            self._send(404, {"error": "not found"})

    def _info(self, url):
        if not allowed_url(url):
            self._send(400, {"error": "Only YouTube URLs are allowed."})
            return
        rc, out, err = ytdlp_run(["-J", "--no-playlist", url], timeout=90)
        if rc != 0:
            msg = (err.strip().splitlines() or ["yt-dlp failed"])[-1]
            self._send(502, {"error": msg[:300]})
            return
        try:
            data = json.loads(out)
        except json.JSONDecodeError:
            self._send(502, {"error": "Could not parse yt-dlp output."})
            return
        heights = sorted({f["height"] for f in data.get("formats", []) if f.get("height")})
        self._send(200, {
            "id": data.get("id"),
            "title": data.get("title"),
            "uploader": data.get("uploader"),
            "duration": data.get("duration"),
            "thumbnail": data.get("thumbnail"),
            "heights": heights,
        })

    def _progress(self, job_id):
        with JOBS_LOCK:
            job = JOBS.get(job_id)
            if not job:
                self._send(404, {"error": "Unknown job."})
                return
            snap = {k: job[k] for k in ("status", "percent", "stage", "filename", "error")}
        self._send(200, snap)

    def do_POST(self):
        u = urlparse(self.path)
        if u.path != "/download":
            self._send(404, {"error": "not found"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            body = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            self._send(400, {"error": "Invalid JSON body."})
            return

        url = body.get("url") or ""
        mtype = body.get("type")
        quality = body.get("quality")

        if not allowed_url(url):
            self._send(400, {"error": "Only YouTube URLs are allowed."})
            return
        if mtype == "mp3":
            if quality not in BITRATES:
                self._send(400, {"error": "Bitrate must be one of: "
                                          + ", ".join(map(str, sorted(BITRATES)))})
                return
        elif mtype == "mp4":
            if quality != "max" and quality not in HEIGHTS:
                self._send(400, {"error": "Resolution must be one of: max, "
                                          + ", ".join(map(str, sorted(HEIGHTS)))})
                return
        else:
            self._send(400, {"error": "type must be 'mp3' or 'mp4'."})
            return

        job = {"id": uuid.uuid4().hex, "url": url, "type": mtype, "quality": quality,
               "status": "queued", "percent": 0, "stage": "", "filename": "", "error": ""}
        with JOBS_LOCK:
            JOBS[job["id"]] = job
        threading.Thread(target=run_job, args=(job,), daemon=True).start()
        self._send(202, {"id": job["id"], "status": job["status"]})


def main():
    ap = argparse.ArgumentParser(description="TubeGrab helper (yt-dlp HTTP bridge)")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--outdir", default=str(Path.home() / "Downloads"))
    ap.add_argument("--yt-dlp", dest="ytdlp", default=shutil.which("yt-dlp") or "yt-dlp")
    ap.add_argument("--ffmpeg", default=shutil.which("ffmpeg") or "ffmpeg")
    args = ap.parse_args()

    CONFIG.update(ytdlp=args.ytdlp, ffmpeg=args.ffmpeg, outdir=args.outdir)
    Path(args.outdir).mkdir(parents=True, exist_ok=True)

    if not shutil.which(args.ytdlp):
        log("WARNING: yt-dlp not found (" + args.ytdlp + "). "
            "Downloads will fail until it is installed: winget install --id yt-dlp.yt-dlp")
    if not shutil.which(args.ffmpeg):
        log("WARNING: ffmpeg not found (" + args.ffmpeg + "). "
            "MP3 conversion / merging will fail until it is installed: winget install --id Gyan.FFmpeg")

    srv = ThreadingHTTPServer((args.host, args.port), Handler)
    srv.daemon_threads = True
    log(f"TubeGrab helper v{VERSION} on http://{args.host}:{args.port}  (output: {args.outdir})")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        log("bye")


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    main()
