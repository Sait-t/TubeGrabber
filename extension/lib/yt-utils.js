// YouTube URL parsing helpers shared by the popup and the fullscreen view.

const ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Parse a YouTube link of any common shape and return its canonical watch URL.
 * Accepts: watch?v=, youtu.be/, /shorts/, /embed/, /live/, /v/, and bare IDs
 * (with or without scheme). Returns { id, canonical } or null.
 */
export function parseYouTubeUrl(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  if (!s) return null;

  // Bare video ID?
  if (ID_RE.test(s)) {
    return { id: s, canonical: "https://www.youtube.com/watch?v=" + s };
  }

  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }

  const host = u.hostname.toLowerCase().replace(/^(www|m)\./, "");
  const okHosts = ["youtube.com", "youtu.be", "youtube-nocookie.com", "music.youtube.com"];
  if (!okHosts.includes(host)) return null;

  let id = null;
  if (host === "youtu.be") {
    id = u.pathname.split("/").filter(Boolean)[0] || null;
  } else {
    const v = u.searchParams.get("v");
    if (v) {
      id = v;
    } else {
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})/);
      if (m) id = m[1];
    }
  }
  if (!id || !ID_RE.test(id)) return null;
  return { id, canonical: "https://www.youtube.com/watch?v=" + id };
}

export function isYouTubeVideoUrl(raw) {
  return parseYouTubeUrl(raw) !== null;
}
