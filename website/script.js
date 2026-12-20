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
      var response = await fetch("https://api.github.com/repos/shinmenxd/wthme/releases/latest", {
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

  detectPlatform();
  refreshLatestRelease();
})();
