/*
 * Audio Mode - content script (isolated world).
 * Reads settings, tells inject.js whether to skip video streams,
 * trims preloading, shows a small badge and counts skipped requests.
 */
(() => {
  const DEFAULTS = {
    enabled: false,
    blockVideo: true,
    preloadNone: true,
    showBadge: true,
    disabledHosts: [],
    lang: "ar",
  };
  const BUILTIN_SKIP = ["youtube.com", "youtu.be", "youtube-nocookie.com"];
  const TEXT = {
    ar: (n) => `وضع الصوت · تم تخطي ${n} طلب فيديو`,
    en: (n) => `Audio mode · ${n} video requests skipped`,
  };

  const root = document.documentElement;
  const host = location.hostname.replace(/^www\./, "");
  let cfg = { ...DEFAULTS };
  let badge = null;
  let pageCount = 0;
  let pendingDelta = 0;
  let flushTimer = null;

  const skipped = () =>
    BUILTIN_SKIP.some((h) => host === h || host.endsWith("." + h));
  const active = () =>
    cfg.enabled && !skipped() && !cfg.disabledHosts.includes(host);

  /* ---------- state shared with inject.js ---------- */

  function apply() {
    root.dataset.vaoBlock = active() && cfg.blockVideo ? "1" : "0";
    if (active()) {
      document.querySelectorAll("video").forEach(tame);
    } else if (badge) {
      badge.remove();
      badge = null;
    }
  }

  function loadConfig() {
    try {
      chrome.storage.local.get(null, (stored) => {
        if (chrome.runtime.lastError) return;
        cfg = { ...DEFAULTS, ...(stored || {}) };
        apply();
      });
    } catch (e) {}
  }

  // Set a safe default immediately, then load the real settings.
  root.dataset.vaoBlock = "0";
  loadConfig();

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      for (const k in changes) {
        if (k in DEFAULTS) cfg[k] = changes[k].newValue ?? DEFAULTS[k];
      }
      apply();
      refreshBadge();
    });
  } catch (e) {}

  /* ---------- preload control ---------- */

  function tame(video) {
    if (!active() || !cfg.preloadNone) return;
    if (video.dataset.vaoTamed) return;
    video.dataset.vaoTamed = "1";
    if (video.paused && !video.autoplay && video.readyState === 0) {
      video.preload = "none";
    }
  }

  const observer = new MutationObserver((mutations) => {
    if (!active()) return;
    for (const m of mutations) {
      m.addedNodes.forEach((node) => {
        if (node.nodeType !== 1) return;
        if (node.tagName === "VIDEO") tame(node);
        else if (node.querySelectorAll) node.querySelectorAll("video").forEach(tame);
      });
    }
  });
  observer.observe(root, { childList: true, subtree: true });

  /* ---------- badge ---------- */

  function ensureBadge() {
    if (badge || !document.body) return badge;
    badge = document.createElement("div");
    badge.className = "vao-badge";
    badge.setAttribute("role", "status");
    document.body.appendChild(badge);
    return badge;
  }

  function refreshBadge() {
    if (!badge) return;
    const t = TEXT[cfg.lang] || TEXT.en;
    badge.textContent = t(pageCount);
    badge.dir = cfg.lang === "ar" ? "rtl" : "ltr";
  }

  document.addEventListener(
    "playing",
    (e) => {
      if (!(e.target instanceof HTMLVideoElement)) return;
      if (!active() || !cfg.showBadge) return;
      if (ensureBadge()) {
        refreshBadge();
        badge.classList.add("vao-show");
      }
    },
    true
  );

  ["pause", "ended"].forEach((name) =>
    document.addEventListener(
      name,
      (e) => {
        if (badge && e.target instanceof HTMLVideoElement) badge.classList.remove("vao-show");
      },
      true
    )
  );

  /* ---------- counting ---------- */

  function flush() {
    flushTimer = null;
    if (!pendingDelta) return;
    const delta = pendingDelta;
    pendingDelta = 0;
    try {
      chrome.storage.local.get("blocked", (r) => {
        if (chrome.runtime.lastError) return;
        chrome.storage.local.set({ blocked: (r.blocked || 0) + delta });
      });
    } catch (e) {}
  }

  document.addEventListener("vao-blocked", () => {
    pageCount = Number(root.dataset.vaoCount || 0);
    pendingDelta += 1;
    refreshBadge();
    if (!flushTimer) flushTimer = setTimeout(flush, 1500);
  });

  /* ---------- popup status ---------- */

  try {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (msg && msg.type === "status") {
        sendResponse({
          host,
          skipped: skipped(),
          videos: document.querySelectorAll("video").length,
          blockedOnPage: pageCount,
        });
      }
    });
  } catch (e) {}
})();
