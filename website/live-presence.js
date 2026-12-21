/* Live presence chips and doodles — additive touches only.
   Live presence timer on the hero chip + pause animations when hidden.
   OS detection, platform selector and release updating stay in script.js. */
(function () {
  var reduced =
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* Pause CSS animations while the tab is hidden. */
  document.addEventListener("visibilitychange", function () {
    document.documentElement.classList.toggle("v3-paused", document.hidden);
  });

  /* "Tracking (GTA logo) · 24:31" counting up, one second at a time.
     Pauses when the tab is hidden or the chip is off-screen;
     stays static under prefers-reduced-motion. */
  var timeEl = document.querySelector("[data-v3-presence-time]");
  if (!timeEl || reduced) return;

  var seconds = 24 * 60 + 31;
  var onScreen = true;

  function render() {
    var m = Math.floor(seconds / 60);
    var s = seconds % 60;
    timeEl.textContent =
      (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
  }

  if (typeof IntersectionObserver !== "undefined") {
    new IntersectionObserver(
      function (entries) {
        onScreen = entries[0].isIntersecting;
      },
      { threshold: 0.1 }
    ).observe(timeEl);
  }

  window.setInterval(function () {
    if (document.hidden || !onScreen) return;
    seconds += 1;
    render();
  }, 1000);
})();
