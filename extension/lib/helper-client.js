// Thin client for the local helper HTTP API (see helper/server.py).
let port = 8765;

export function setPort(p) {
  const n = Number(p);
  port = Number.isFinite(n) && n > 0 && n < 65536 ? Math.floor(n) : 8765;
}

async function request(path, { method = "GET", body, timeout = 15000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch("http://127.0.0.1:" + port + path, {
      method,
      body,
      signal: ctrl.signal,
      headers: body ? { "Content-Type": "application/json" } : undefined,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* non-JSON response */
    }
    if (!res.ok) throw new Error((data && data.error) || "Helper returned HTTP " + res.status);
    return data;
  } catch (err) {
    if (err.name === "AbortError") throw new Error("The helper took too long to respond.");
    if (err instanceof TypeError) {
      throw new Error("Cannot reach the helper on port " + port + ". Start it with helper/start-helper.bat, then try again.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const ping = () => request("/ping", { timeout: 4000 });
export const fetchInfo = (url) => request("/info?url=" + encodeURIComponent(url), { timeout: 90000 });
export const startDownload = (payload) => request("/download", { method: "POST", body: JSON.stringify(payload) });
export const fetchProgress = (jobId) => request("/progress?job=" + encodeURIComponent(jobId), { timeout: 6000 });
