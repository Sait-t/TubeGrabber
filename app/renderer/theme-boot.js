// Runs before first paint: applies the saved theme so a swapped-in window
// never shows a frame of the default theme. CSP-safe (external, same-origin).
try {
  document.documentElement.dataset.theme = localStorage.getItem("tubegrab-theme") || "bubblegum";
} catch (e) { /* storage unavailable - default theme */ }
