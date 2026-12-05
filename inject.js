/*
 * Audio Mode - page-world script (runs in the page's own JS context).
 *
 * Idea: modern players (HLS / DASH / MSE) keep audio and video in separate
 * tracks. If we never download the video segments, we save most of the data
 * while the audio keeps playing.
 *
 *  1. Network layer: fetch() / XHR requests that look like VIDEO-ONLY media
 *     segments get an instant empty answer instead of going to the network.
 *  2. MSE layer: when the player asks for a video-only SourceBuffer we hand
 *     it a harmless stand-in, so empty video appends never break the player.
 *
 * Plain <video src="file.mp4"> (progressive MP4) mixes audio and video in one
 * file, so nothing can be skipped there. That is a browser limit, not a bug.
 *
 * State is read from <html data-vao-block="1"> which content.js sets.
 */
(() => {
  if (window.__vaoInjected) return;
  window.__vaoInjected = true;

  const root = document.documentElement;
  if (!root) return;

  const isOn = () => root.dataset.vaoBlock === "1";
  let count = 0;

  const notify = () => {
    count += 1;
    root.dataset.vaoCount = String(count);
    document.dispatchEvent(new Event("vao-blocked"));
  };

  /* ---------- 1. Which requests are video-only segments? ---------- */

  const SEGMENT_EXT = /\.(m4s|m4v|m4f|cmfv|mp4|webm)(\?|#|$)/i;
  const VIDEO_HINT =
    /(^|[\/_\-.=&?])(video|vid|avc1|avc3|h264|hevc|h265|vp9|vp09|av01|cmfv|m4v)([\/_\-.=&?0-9]|$)|mime=video|type=video|content-type=video/i;
  const AUDIO_HINT =
    /(audio|aud|mp4a|aac|opus|vorbis|sound|mime=audio|type=audio|\/a\/|_a[0-9]|-a[0-9])/i;

  function shouldBlock(rawUrl) {
    if (!isOn()) return false;
    let url = "";
    try {
      url = decodeURIComponent(String(rawUrl));
    } catch (e) {
      url = String(rawUrl);
    }
    let path = url;
    try {
      path = new URL(url, location.href).pathname + new URL(url, location.href).search;
    } catch (e) {}
    if (!SEGMENT_EXT.test(path) && !/mime=video/i.test(path)) return false;
    if (AUDIO_HINT.test(path)) return false;
    return VIDEO_HINT.test(path);
  }

  /* ---------- fetch ---------- */

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (input, init) {
      try {
        const url = typeof input === "string" ? input : (input && input.url) || String(input);
        if (shouldBlock(url)) {
          notify();
          return Promise.resolve(
            new Response(new ArrayBuffer(0), {
              status: 200,
              headers: { "content-type": "video/mp4", "content-length": "0" },
            })
          );
        }
      } catch (e) {}
      return origFetch.apply(this, arguments);
    };
  }

  /* ---------- XMLHttpRequest ---------- */

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      this.__vaoUrl = url;
    } catch (e) {}
    return origOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function () {
    let block = false;
    try {
      block = shouldBlock(this.__vaoUrl);
    } catch (e) {}
    if (!block) return origSend.apply(this, arguments);

    notify();
    const xhr = this;
    const type = xhr.responseType;
    const body =
      type === "arraybuffer" ? new ArrayBuffer(0) : type === "blob" ? new Blob([]) : "";
    const def = (k, v) => {
      try {
        Object.defineProperty(xhr, k, { configurable: true, value: v });
      } catch (e) {}
    };
    setTimeout(() => {
      def("readyState", 4);
      def("status", 200);
      def("statusText", "OK");
      def("response", body);
      def("responseURL", String(xhr.__vaoUrl || ""));
      if (type === "" || type === "text") def("responseText", "");
      xhr.getResponseHeader = (h) => (/content-length/i.test(h) ? "0" : null);
      xhr.getAllResponseHeaders = () => "content-length: 0\r\n";
      const fire = (name) => {
        const ev = new ProgressEvent(name, { lengthComputable: true, loaded: 0, total: 0 });
        try {
          xhr.dispatchEvent(ev);
        } catch (e) {}
        const h = xhr["on" + name];
        if (typeof h === "function") {
          try {
            h.call(xhr, ev);
          } catch (e) {}
        }
      };
      fire("readystatechange");
      fire("load");
      fire("loadend");
    }, 0);
  };

  /* ---------- 2. MSE: stand-in for video-only SourceBuffers ---------- */

  if (typeof MediaSource !== "undefined" && MediaSource.prototype.addSourceBuffer) {
    const emptyRanges = {
      length: 0,
      start() {
        throw new DOMException("No ranges", "IndexSizeError");
      },
      end() {
        throw new DOMException("No ranges", "IndexSizeError");
      },
    };

    class FakeSourceBuffer extends EventTarget {
      constructor(ms) {
        super();
        this._ms = ms;
        this.mode = "segments";
        this.timestampOffset = 0;
        this.appendWindowStart = 0;
        this.appendWindowEnd = Infinity;
        this.updating = false;
        this.onupdatestart = this.onupdate = this.onupdateend = null;
        this.onerror = this.onabort = null;
      }
      get buffered() {
        // Mirror the real (audio) buffer so the player sees a healthy buffer.
        try {
          const real = this._ms.sourceBuffers[0];
          if (real) return real.buffered;
        } catch (e) {}
        return emptyRanges;
      }
      _finish() {
        this.updating = true;
        setTimeout(() => {
          this.updating = false;
          ["update", "updateend"].forEach((n) => {
            const ev = new Event(n);
            this.dispatchEvent(ev);
            const h = this["on" + n];
            if (typeof h === "function") {
              try {
                h.call(this, ev);
              } catch (e) {}
            }
          });
        }, 0);
      }
      appendBuffer() {
        this._finish();
      }
      remove() {
        this._finish();
      }
      abort() {
        this.updating = false;
      }
      changeType() {}
    }

    const fakes = new WeakSet();
    const origAdd = MediaSource.prototype.addSourceBuffer;
    const origRemove = MediaSource.prototype.removeSourceBuffer;

    const isVideoOnly = (mime) => {
      const m = String(mime || "");
      if (!/^video\//i.test(m)) return false;
      const c = /codecs\s*=\s*["']?([^"']+)/i.exec(m);
      if (!c) return false;
      const codecs = c[1].toLowerCase();
      const hasVideo = /(avc1|avc3|hev1|hvc1|vp8|vp9|vp09|av01|theora)/.test(codecs);
      const hasAudio = /(mp4a|opus|vorbis|flac|ac-3|ec-3)/.test(codecs);
      return hasVideo && !hasAudio;
    };

    MediaSource.prototype.addSourceBuffer = function (mime) {
      try {
        if (isOn() && isVideoOnly(mime)) {
          const fake = new FakeSourceBuffer(this);
          fakes.add(fake);
          return fake;
        }
      } catch (e) {}
      return origAdd.apply(this, arguments);
    };

    MediaSource.prototype.removeSourceBuffer = function (sb) {
      if (fakes.has(sb)) return;
      return origRemove.apply(this, arguments);
    };
  }
})();
