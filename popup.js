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
  ar: {
    title: "وضع الصوت",
    sub: "وفّر النت، واسمع الصوت بس.",
    siteLabel: "الموقع ده",
    siteUnsupported: "الصفحة دي مش مدعومة.",
    siteYoutube: "يوتيوب ليه إضافات مخصوصة، فمستثنى هنا.",
    optBlock: "تخطي بث الفيديو",
    optBlockHint: "تجريبي. بيشتغل على مواقع HLS / DASH.",
    optPreload: "منع التحميل المسبق",
    optPreloadHint: "الفيديو مش بيتحمل قبل ما تشغله.",
    optBadge: "إظهار الشارة على الصفحة",
    statsLabel: "طلب فيديو اتخطى (الإجمالي)",
    pageLabel: "في الصفحة دي",
    reloadHint: "أعد تحميل الصفحة عشان التغيير يشتغل.",
    reload: "إعادة تحميل",
    foot: "الـ MP4 العادي بيجمع الصوت والصورة في ملف واحد، فمفيش توفير فيه.",
  },
  en: {
    title: "Audio Mode",
    sub: "Save data, keep the audio.",
    siteLabel: "This site",
    siteUnsupported: "This page isn't supported.",
    siteYoutube: "YouTube has dedicated extensions, so it's excluded here.",
    optBlock: "Skip video streams",
    optBlockHint: "Experimental. Works on HLS / DASH sites.",
    optPreload: "Block preloading",
    optPreloadHint: "Videos don't download until you press play.",
    optBadge: "Show badge on page",
    statsLabel: "video requests skipped (total)",
    pageLabel: "on this page",
    reloadHint: "Reload the page for the change to apply.",
    reload: "Reload",
    foot: "A plain MP4 keeps audio and video in one file, so nothing can be saved there.",
  },
};

const $ = (id) => document.getElementById(id);
let cfg = { ...DEFAULTS };
let blocked = 0;
let tab = null;
let host = "";

const isSkipped = (h) => BUILTIN_SKIP.some((s) => h === s || h.endsWith("." + s));

function setText() {
  const t = TEXT[cfg.lang] || TEXT.en;
  document.documentElement.lang = cfg.lang;
  document.documentElement.dir = cfg.lang === "ar" ? "rtl" : "ltr";
  $("lang").value = cfg.lang;
  [
    ["title", "title"],
    ["sub", "sub"],
    ["siteLabel", "siteLabel"],
    ["optBlock", "optBlock"],
    ["optBlockHint", "optBlockHint"],
    ["optPreload", "optPreload"],
    ["optPreloadHint", "optPreloadHint"],
    ["optBadge", "optBadge"],
    ["statsLabel", "statsLabel"],
    ["pageLabel", "pageLabel"],
    ["reloadHint", "reloadHint"],
    ["reloadBtn", "reload"],
    ["foot", "foot"],
  ].forEach(([id, key]) => ($(id).textContent = t[key]));
}

function render() {
  setText();
  const t = TEXT[cfg.lang] || TEXT.en;

  $("enabled").checked = cfg.enabled;
  $("blockVideo").checked = cfg.blockVideo;
  $("preloadNone").checked = cfg.preloadNone;
  $("showBadge").checked = cfg.showBadge;
  $("total").textContent = blocked.toLocaleString(cfg.lang === "ar" ? "ar-EG" : "en-US");

  const note = $("siteNote");
  const siteOn = $("siteOn");
  if (!host) {
    $("siteHost").textContent = "—";
    siteOn.disabled = true;
    siteOn.checked = false;
    note.hidden = false;
    note.textContent = t.siteUnsupported;
  } else if (isSkipped(host)) {
    $("siteHost").textContent = host;
    siteOn.disabled = true;
    siteOn.checked = false;
    note.hidden = false;
    note.textContent = t.siteYoutube;
  } else {
    $("siteHost").textContent = host;
    siteOn.disabled = false;
    siteOn.checked = !cfg.disabledHosts.includes(host);
    note.hidden = true;
  }
}

function save(patch) {
  Object.assign(cfg, patch);
  chrome.storage.local.set(patch);
  render();
}

function needReload() {
  if (tab && host) $("reloadBar").hidden = false;
}

async function refreshPageStat() {
  $("pageNum").textContent = "0";
  if (!tab || !host) return;
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: "status" });
    if (res) $("pageNum").textContent = String(res.blockedOnPage || 0);
  } catch (e) {}
}

async function init() {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  tab = active || null;
  try {
    const u = new URL((tab && tab.url) || "");
    if (u.protocol === "http:" || u.protocol === "https:") {
      host = u.hostname.replace(/^www\./, "");
    }
  } catch (e) {}

  const stored = await chrome.storage.local.get(null);
  cfg = { ...DEFAULTS, ...stored };
  blocked = stored.blocked || 0;
  render();
  refreshPageStat();

  $("lang").addEventListener("change", (e) => save({ lang: e.target.value }));
  $("enabled").addEventListener("change", (e) => {
    save({ enabled: e.target.checked });
    needReload();
  });
  $("blockVideo").addEventListener("change", (e) => {
    save({ blockVideo: e.target.checked });
    needReload();
  });
  $("preloadNone").addEventListener("change", (e) => {
    save({ preloadNone: e.target.checked });
    needReload();
  });
  $("showBadge").addEventListener("change", (e) => save({ showBadge: e.target.checked }));
  $("siteOn").addEventListener("change", (e) => {
    const list = cfg.disabledHosts.filter((h) => h !== host);
    if (!e.target.checked) list.push(host);
    save({ disabledHosts: list });
    needReload();
  });
  $("reloadBtn").addEventListener("click", () => {
    if (tab) chrome.tabs.reload(tab.id);
    window.close();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.blocked) {
      blocked = changes.blocked.newValue || 0;
      render();
      refreshPageStat();
    }
  });
}

init();
