(function () {
  var assetPatterns = {
    "win-setup": /-win-x64-setup\.exe$/i,
    "win-portable": /-win-x64-portable\.exe$/i,
    "mac-arm64": /-mac-arm64\.dmg$/i,
    "mac-x64": /-mac-x64\.dmg$/i,
    "linux-appimage": /-linux-x86_64\.AppImage$/i,
    "linux-deb": /-linux-amd64\.deb$/i
  };

  function formatSize(bytes) {
    if (!bytes || !Number.isFinite(bytes)) return "";
    return Math.round(bytes / 1024 / 1024) + " MB";
  }

  function cloneDownload(asset, label) {
    var source = document.querySelector('[data-asset="' + asset + '"]');
    if (!source) return null;
    var link = source.cloneNode(true);
    link.removeAttribute("data-asset");
    link.className = "button button-primary";
    link.setAttribute("data-primary-asset", asset);
    if (label) {
      var size = link.querySelector("[data-asset-size]");
      link.textContent = label + " ";
      if (size) link.appendChild(size);
    }
    return link;
  }

  function markRecommended(platform) {
    document.querySelectorAll("[data-platform-card]").forEach(function (card) {
      card.classList.toggle("recommended", card.getAttribute("data-platform-card") === platform);
    });
  }

  function setPrimary(links) {
    var holder = document.getElementById("primary-download");
    if (!holder || !links.length) return;
    holder.replaceChildren.apply(holder, links);
  }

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
      markRecommended("windows");
      setPrimary([cloneDownload("win-setup", "Download for Windows")].filter(Boolean));
    } else if (/macintosh|mac os|macintel|macppc/.test(value)) {
      markRecommended("macos");
      if (/arm|aarch64/.test(architecture.toLowerCase())) {
        setPrimary([cloneDownload("mac-arm64", "Download for Mac")].filter(Boolean));
      } else if (/x86|intel/.test(architecture.toLowerCase())) {
        setPrimary([cloneDownload("mac-x64", "Download for Mac")].filter(Boolean));
      } else {
        setPrimary([
          cloneDownload("mac-arm64", "Mac · Apple Silicon"),
          cloneDownload("mac-x64", "Mac · Intel")
        ].filter(Boolean));
      }
    } else if (/linux|x11/.test(value) && !/android/.test(value)) {
      markRecommended("linux");
      setPrimary([cloneDownload("linux-appimage", "Download for Linux")].filter(Boolean));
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

        document.querySelectorAll('[data-asset="' + key + '"], [data-primary-asset="' + key + '"]').forEach(function (link) {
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
