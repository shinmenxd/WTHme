(function () {
  /* One normal download per platform. Intel Mac stays as a quiet text link. */
  var assetPatterns = {
    "win-setup": /-win-x64-setup\.exe$/i,
    "mac-arm64": /-mac-arm64\.dmg$/i,
    "mac-x64": /-mac-x64\.dmg$/i,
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
    var architecture = "";

    if (navigator.userAgentData) {
      platform = navigator.userAgentData.platform || "";
      try {
        var details = await navigator.userAgentData.getHighEntropyValues(["architecture", "platform"]);
        architecture = details.architecture || "";
        platform = details.platform || platform;
      } catch (error) {
        // The normal platform value is enough for the main download choice.
      }
    }

    var value = (platform + " " + ua).toLowerCase();
    if (/windows|win32|win64/.test(value)) {
      selectPlatform("windows", false);
    } else if (/macintosh|mac os|macintel|macppc/.test(value)) {
      selectPlatform("macos", false);
      // On an Intel Mac, make the Intel build the main button and
      // Apple Silicon the quiet text link instead.
      if (/x86|intel/.test(architecture.toLowerCase())) {
        var main = document.querySelector('[data-asset="mac-arm64"]');
        var alt = document.querySelector('[data-asset="mac-x64"]');
        if (main && alt) {
          var mainSize = main.querySelector("[data-asset-size]");
          var altSize = alt.querySelector("[data-asset-size]");
          main.setAttribute("data-asset", "mac-x64");
          main.href = alt.href;
          main.textContent = "Download for Mac ";
          if (altSize) main.appendChild(altSize);
          alt.setAttribute("data-asset", "mac-arm64");
          alt.textContent = "Apple Silicon Mac? Download here ";
          if (mainSize) alt.appendChild(mainSize);
          var note = document.querySelector('[data-platform-panel="macos"] .panel-note');
          if (note) note.firstChild.textContent = "For Intel Macs. ";
        }
      }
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

      // A universal Mac build replaces the separate chip builds with one button.
      var universal = release.assets.find(function (item) {
        return /-mac-universal\.dmg$/i.test(item.name || "");
      });
      if (universal && universal.browser_download_url) {
        var mainBtn = document.querySelector('[data-platform-panel="macos"] .button-primary');
        var altLink = document.querySelector('[data-platform-panel="macos"] .panel-note a');
        if (mainBtn) {
          mainBtn.removeAttribute("data-asset");
          mainBtn.href = universal.browser_download_url;
          var uSize = mainBtn.querySelector("[data-asset-size]");
          mainBtn.textContent = "Download for Mac ";
          if (uSize) {
            if (universal.size) uSize.textContent = formatSize(universal.size);
            mainBtn.appendChild(uSize);
          }
        }
        if (altLink) altLink.remove();
        var macNote = document.querySelector('[data-platform-panel="macos"] .panel-note');
        if (macNote) {
          macNote.innerHTML = "One app for every MacBook — Apple Silicon and Intel. First open may warn because the build is not code-signed yet — right-click Wthme, choose <strong>Open</strong>, then confirm.";
        }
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
    } catch (error) {
      // The verified download links already in the page remain available.
    }
  }

  detectPlatform();
  refreshLatestRelease();
})();
