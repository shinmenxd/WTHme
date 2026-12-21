(function () {
  /* One normal download per platform; the Mac build is universal. */
  var assetPatterns = {
    "win-setup": /-win-x64-setup\.exe$/i,
    "mac-universal": /-mac-universal\.dmg$/i,
    "linux-appimage": /-linux-x86_64\.AppImage$/i
  };

  function formatSize(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return "";
    return Math.round(bytes / 1024 / 1024) + " MB";
  }

  /* Platform selector: tap Windows / macOS / Linux, see that platform's downloads. */
  var tabs = Array.prototype.slice.call(document.querySelectorAll("[data-platform-tab]"));
  var panels = Array.prototype.slice.call(document.querySelectorAll("[data-platform-panel]"));

  function selectPlatform(platform, focusTab) {
    tabs.forEach(function (tab) {
      var selected = tab.getAttribute("data-platform-tab") === platform;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) tab.focus();
    });
    panels.forEach(function (panel) {
      panel.hidden = panel.getAttribute("data-platform-panel") !== platform;
    });
  }

  tabs.forEach(function (tab, index) {
    tab.addEventListener("click", function () {
      selectPlatform(tab.getAttribute("data-platform-tab"), false);
    });
    tab.addEventListener("keydown", function (event) {
      var next = null;
      if (event.key === "ArrowRight") next = tabs[(index + 1) % tabs.length];
      else if (event.key === "ArrowLeft") next = tabs[(index - 1 + tabs.length) % tabs.length];
      else if (event.key === "Home") next = tabs[0];
      else if (event.key === "End") next = tabs[tabs.length - 1];
      if (next) {
        event.preventDefault();
        selectPlatform(next.getAttribute("data-platform-tab"), true);
      }
    });
  });

  async function detectPlatform() {
    var ua = navigator.userAgent || "";
    var platform = "";

    if (navigator.userAgentData) {
      platform = navigator.userAgentData.platform || "";
      try {
        var details = await navigator.userAgentData.getHighEntropyValues(["architecture", "platform"]);
        platform = details.platform || platform;
      } catch {
        // The normal platform value is enough for the main download choice.
      }
    }

    var value = (platform + " " + ua).toLowerCase();
    if (/windows|win32|win64/.test(value)) {
      selectPlatform("windows", false);
    } else if (/macintosh|mac os|macintel|macppc/.test(value)) {
      selectPlatform("macos", false);
    } else if (/linux|x11/.test(value) && !/android/.test(value)) {
      selectPlatform("linux", false);
    }
  }

  async function refreshLatestRelease() {
    try {
      var response = await fetch("https://api.github.com/repos/shinmenxd/WTHme/releases/latest", {
        headers: { Accept: "application/vnd.github+json" }
      });
      if (!response.ok) return;
      var release = await response.json();
      if (!release || !Array.isArray(release.assets)) return;

      if (release.tag_name) {
        var version = release.tag_name.replace(/^v/i, "");
        document.querySelectorAll("[data-release-version]").forEach(function (item) {
          item.textContent = "Version " + version;
        });
      }

      Object.keys(assetPatterns).forEach(function (key) {
        var asset = release.assets.find(function (item) {
          return assetPatterns[key].test(item.name || "");
        });
        if (!asset || !asset.browser_download_url) return;

        document.querySelectorAll('[data-asset="' + key + '"]').forEach(function (link) {
          link.href = asset.browser_download_url;
          var size = link.querySelector("[data-asset-size]");
          if (size && asset.size) size.textContent = formatSize(asset.size);
        });
      });
    } catch {
      // The verified download links already in the page remain available.
    }
  }

  function initHeaderScroll() {
    var header = document.querySelector(".site-header");
    if (!header) return;
    function sync() {
      header.setAttribute("data-scrolled", window.scrollY > 12 ? "true" : "false");
    }
    sync();
    window.addEventListener("scroll", sync, { passive: true });
  }

  function initShowcaseTabs() {
    var shotTabs = Array.prototype.slice.call(document.querySelectorAll("[data-shot-tab]"));
    var shotPanels = Array.prototype.slice.call(document.querySelectorAll("[data-shot-panel]"));
    if (!shotTabs.length) return;

    shotTabs.forEach(function (tab) {
      tab.addEventListener("click", function () {
        var key = tab.getAttribute("data-shot-tab");
        shotTabs.forEach(function (item) {
          item.setAttribute("aria-selected", item === tab ? "true" : "false");
        });
        shotPanels.forEach(function (panel) {
          panel.hidden = panel.getAttribute("data-shot-panel") !== key;
        });
      });
    });
  }

  function initScrollReveal() {
    if (
      typeof IntersectionObserver === "undefined" ||
      (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    ) {
      return;
    }

    var targets = document.querySelectorAll(
      ".section-heading, .showcase-stage, .glass-tile, .privacy-grid, .final"
    );
    if (!targets.length) return;

    document.documentElement.classList.add("js", "has-reveal");

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -36px 0px" }
    );

    targets.forEach(function (el) {
      observer.observe(el);
    });
  }


  /* Hand-drawn underline doodles draw themselves when they scroll in. */
  function initDoodleDraw() {
    var items = Array.prototype.slice.call(document.querySelectorAll("[data-draw]"));
    if (!items.length) return;
    var reduced =
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (reduced || typeof IntersectionObserver === "undefined") {
      items.forEach(function (item) {
        item.classList.add("is-drawn");
      });
      return;
    }

    document.documentElement.classList.add("js-draw");
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-drawn");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.4 }
    );
    items.forEach(function (item) {
      observer.observe(item);
    });
  }

  /* Porcelain light / Midnight dark toggle; choice remembered. */
  function initThemeToggle() {
    var buttons = Array.prototype.slice.call(document.querySelectorAll("[data-theme-choice]"));
    var firstApply = true;
    function apply(theme, save) {
      var root = document.documentElement;
      var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!firstApply && !reduced && root.getAttribute("data-theme") !== theme) {
        root.classList.add("theme-animating");
        window.setTimeout(function () { root.classList.remove("theme-animating"); }, 420);
      }
      firstApply = false;
      root.setAttribute("data-theme", theme);
      buttons.forEach(function (button) {
        button.setAttribute("aria-pressed", button.getAttribute("data-theme-choice") === theme ? "true" : "false");
      });
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", theme === "dark" ? "#0c0c0e" : "#fbfbfa");
      if (save) {
        try { localStorage.setItem("wthme-theme", theme); } catch (e) {}
      }
    }
    apply(document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light", false);
    buttons.forEach(function (button) {
      button.addEventListener("click", function () {
        apply(button.getAttribute("data-theme-choice"), true);
      });
    });
  }

  /* Keep the hero identical to the approved preview: notes sit below the app window. */
  (function moveHeroNotes() {
    var mock = document.querySelector(".app-mock");
    if (!mock) return;
    var box = document.createElement("div");
    box.className = "hero-notes";
    document.querySelectorAll(".panel-note").forEach(function (note) { box.appendChild(note); });
    var release = document.querySelector(".release-line");
    if (release) box.appendChild(release);
    mock.after(box);
    function syncNotes() {
      box.querySelectorAll(".panel-note").forEach(function (note, i) {
        var panel = document.querySelectorAll("[data-platform-panel]")[i];
        note.hidden = !panel || panel.hidden;
      });
    }
    document.querySelectorAll("[data-platform-tab]").forEach(function (tab) {
      tab.addEventListener("click", function () { setTimeout(syncNotes, 0); });
    });
    setTimeout(syncNotes, 0);
    setTimeout(syncNotes, 600);
    new MutationObserver(syncNotes).observe(document.querySelector(".download-box"), { attributes: true, subtree: true, attributeFilter: ["hidden"] });
  })();

  /* App-window mock: timer quietly counts down; pauses off-screen,
     when the tab is hidden, and under reduced motion. */
  function initMockTimer() {
    var el = document.querySelector(".app-mock-time");
    if (!el) return;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var seconds = 25 * 60;
    var visible = true;
    function render() {
      var m = Math.floor(seconds / 60);
      var s = seconds % 60;
      el.textContent = (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s;
    }
    if (typeof IntersectionObserver !== "undefined") {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting;
      }, { threshold: 0.15 }).observe(el);
    }
    window.setInterval(function () {
      if (!visible || document.hidden) return;
      seconds = seconds > 0 ? seconds - 1 : 25 * 60;
      render();
    }, 1000);
  }

  function initPhysicalHover() {
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia && !window.matchMedia("(hover: hover)").matches) return;

    var stack = document.querySelector(".glass-stack");
    var front = document.querySelector(".glass-frame-front");
    var back = document.querySelector(".glass-frame-back");
    if (stack && front && back) {
      stack.addEventListener("pointermove", function (e) {
        var r = stack.getBoundingClientRect();
        var nx = (e.clientX - r.left) / r.width - 0.5;
        var ny = (e.clientY - r.top) / r.height - 0.5;
        front.style.setProperty("--mx", ((nx + 0.5) * 100).toFixed(1) + "%");
        front.style.setProperty("--my", ((ny + 0.5) * 100).toFixed(1) + "%");
        front.style.transform =
          "translateY(-4px) rotateX(" + (-ny * 5).toFixed(2) + "deg) rotateY(" + (nx * 5).toFixed(2) + "deg)";
        back.style.transform =
          "translate(" + (-nx * 8).toFixed(1) + "px, " + (-ny * 8).toFixed(1) + "px) rotate(3.5deg)";
      });
      stack.addEventListener("pointerleave", function () {
        front.style.transform = "rotate(-1.5deg)";
        back.style.transform = "rotate(3.5deg)";
      });
    }

    document.querySelectorAll(".glass-tile").forEach(function (tile) {
      tile.addEventListener("pointermove", function (e) {
        var r = tile.getBoundingClientRect();
        tile.style.setProperty("--mx", (((e.clientX - r.left) / r.width) * 100).toFixed(1) + "%");
        tile.style.setProperty("--my", (((e.clientY - r.top) / r.height) * 100).toFixed(1) + "%");
      });
    });
  }

  initThemeToggle();
  initMockTimer();
  initPhysicalHover();
  detectPlatform();
  refreshLatestRelease();
  initHeaderScroll();
  initShowcaseTabs();
  initScrollReveal();
  initDoodleDraw();
})();
