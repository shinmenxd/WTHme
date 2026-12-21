// Set the saved theme before first paint so there is no light flash.
// Kept as an external file because the server CSP blocks inline scripts.
(function () {
  try {
    var saved = localStorage.getItem('wthme-theme');
    var theme = saved === 'light' || saved === 'dark' ? saved : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
  } catch {
    // Storage can be blocked; the app falls back to light on mount.
  }
})();
