/* Wedding-card layer engine (plain JavaScript port of the reference effects).
   Data comes from window.__WEDDING (customer details), window.__LAYOUTS (phone/tablet/desktop trees),
   window.__CFG (site options) and window.__URL(path) (asset resolver). */
      (function () {
        "use strict";
        var W = window.__WEDDING,
          LAYOUTS = window.__LAYOUTS,
          CFG = window.__CFG || {},
          U = window.__URL;
        var P = CFG.prefix || "kd";
        var reduced =
          window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        var touchPrimary =
          window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
        var finePointer =
          window.matchMedia && window.matchMedia("(pointer: fine)").matches;
        var NS = "http://www.w3.org/2000/svg";
        var Engine = null; // set after the engine classes are declared

        /* ---------- small helpers ---------- */
        function h(tag, attrs, kids) {
          var e = document.createElement(tag);
          if (attrs)
            for (var k in attrs) {
              var v = attrs[k];
              if (v == null || v === false) continue;
              if (k === "class") e.className = v;
              else if (k === "style") e.style.cssText = v;
              else if (k === "html") e.innerHTML = v;
              else if (k === "text") e.textContent = v;
              else if (k.slice(0, 2) === "on")
                e.addEventListener(k.slice(2), v);
              else e.setAttribute(k, v === true ? "" : v);
            }
          if (kids)
            [].concat(kids).forEach(function (c) {
              if (c != null)
                e.appendChild(
                  typeof c === "string" ? document.createTextNode(c) : c,
                );
            });
          return e;
        }
        function svgEl(markup) {
          var d = document.createElement("div");
          d.innerHTML = markup;
          return d.firstElementChild;
        }
        var clamp01 = function (v) {
          return Math.min(1, Math.max(0, v));
        };
        var lerp = function (a, b, t) {
          return a + (b - a) * t;
        };
        function bezier(x1, y1, x2, y2) {
          return function (x) {
            if (x <= 0) return 0;
            if (x >= 1) return 1;
            var lo = 0,
              hi = 1,
              t = x;
            for (var i = 0; i < 30; i++) {
              var cx =
                3 * x1 * t * (1 - t) * (1 - t) +
                3 * x2 * t * t * (1 - t) +
                t * t * t;
              if (Math.abs(cx - x) < 1e-5) break;
              if (cx < x) lo = t;
              else hi = t;
              t = (lo + hi) / 2;
            }
            return (
              3 * y1 * t * (1 - t) * (1 - t) +
              3 * y2 * t * t * (1 - t) +
              t * t * t
            );
          };
        }
        /* progress (0 -> 1, overshooting for bounce > 0) of a perceptual spring {bounce, duration} */
        function springProgress(bounce, duration, t) {
          var w = (2 * Math.PI) / duration,
            z = 1 - bounce,
            x;
          if (z < 1) {
            var wd = w * Math.sqrt(1 - z * z);
            x =
              Math.exp(-z * w * t) *
              (Math.cos(wd * t) + ((z * w) / wd) * Math.sin(wd * t));
          } else x = (1 + w * t) * Math.exp(-w * t);
          return 1 - x;
        }
        /* a generic animation value helper: tween a number with a bezier ease */
        function tweenTo(from, to, ms, ease, onUpdate, onDone) {
          var f = bezier.apply(null, ease || [0.2, 0.8, 0.2, 1]),
            t0 = performance.now(),
            id = 0,
            dead = false;
          function step(now) {
            if (dead) return;
            var k = Math.min(1, (now - t0) / ms);
            onUpdate(from + (to - from) * f(k));
            if (k < 1) id = requestAnimationFrame(step);
            else if (onDone) onDone();
          }
          id = requestAnimationFrame(step);
          return function () {
            dead = true;
            cancelAnimationFrame(id);
          };
        }
        var UA = function (p) {
          return U(p);
        };
        var srcUrl = function (s) {
          if (s.indexOf("photos/") === 0) return U(s);
          return /\.svg$/i.test(s) ? U("svg/" + s) : U("images/" + s);
        };

        /* ---------- calendar (.ics) ---------- */
        var pad = function (n) {
          return String(n).padStart(2, "0");
        };
        var utc = function (iso) {
          var d = new Date(iso);
          return (
            d.getUTCFullYear() +
            pad(d.getUTCMonth() + 1) +
            pad(d.getUTCDate()) +
            "T" +
            pad(d.getUTCHours()) +
            pad(d.getUTCMinutes()) +
            "00Z"
          );
        };
        var esc = function (s) {
          return String(s)
            .replace(/\\/g, "\\\\")
            .replace(/;/g, "\\;")
            .replace(/,/g, "\\,")
            .replace(/\n/g, "\\n");
        };
        function buildIcs(events) {
          var l = [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//Wedding Invitation//EN",
            "CALSCALE:GREGORIAN",
            "METHOD:PUBLISH",
          ];
          events.forEach(function (e) {
            l.push(
              "BEGIN:VEVENT",
              "UID:" + e.uid + "@wedding-invitation",
              "DTSTAMP:" + utc(new Date().toISOString()),
              "DTSTART:" + utc(e.startISO),
              "DTEND:" + utc(e.endISO),
              "SUMMARY:" + esc(e.title),
            );
            if (e.location) l.push("LOCATION:" + esc(e.location));
            if (e.description) l.push("DESCRIPTION:" + esc(e.description));
            l.push(
              "BEGIN:VALARM",
              "TRIGGER:-P1D",
              "ACTION:DISPLAY",
              "DESCRIPTION:" + esc(e.title),
              "END:VALARM",
              "END:VEVENT",
            );
          });
          l.push("END:VCALENDAR");
          return l.join("\r\n");
        }
        function downloadIcs(events, filename) {
          // Opens the guest's own calendar instead of downloading a file.
          var e = events[0],
            ua = navigator.userAgent || "";
          var ios =
            /iPad|iPhone|iPod/.test(ua) ||
            (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
          if (ios) {
            // iPhone: the event's calendar file on this site. Only Safari itself (and Safari views inside apps)
            // shows "Add to Calendar" for it; every other iPhone browser (Chrome, Firefox, Edge, the Google app,
            // Instagram, Facebook) downloads it instead, so they get the webcal:// address, which the Calendar app opens.
            var file = new URL(
              U("calendar/" + (filename || "wedding.ics")),
              location.href,
            ).href;
            var safari =
              /Version\/[\d.]+.*Safari\//.test(ua) &&
              !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\/|FBAN|FBAV|Instagram|Line\/|Snapchat|Twitter/.test(
                ua,
              );
            location.href = safari ? file : file.replace(/^https?:/, "webcal:");
            return;
          }
          // Android and computers: Google Calendar's own "add event" page (the Calendar app on Android).
          var q =
            "action=TEMPLATE&text=" +
            encodeURIComponent(e.title) +
            "&dates=" +
            utc(e.startISO) +
            "/" +
            utc(e.endISO);
          if (e.location) q += "&location=" + encodeURIComponent(e.location);
          if (e.description)
            q += "&details=" + encodeURIComponent(e.description);
          var a = document.createElement("a");
          a.href = "https://calendar.google.com/calendar/render?" + q;
          a.target = "_blank";
          a.rel = "noopener";
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
        var slug = function (s) {
          return String(s).toLowerCase();
        };

        /* ---------- state ---------- */
        var S = 0; // unrolled height of the invitation scroll (stage px)
        var zoom = 1,
          scrollY = 0,
          layout = null,
          layoutKey = "";
        var dyn = [],
          wordRev = []; // layers that move every frame
        var growers = []; // ancestors of the arch
        var archNodes = [];
        var holder, stageEl, wrap;
        var audioUnlocked = false,
          bellChime = null;
        var heroBanner = null;
        var pendingTg = [];

        /* ---------- audio unlock + bell chime ---------- */
        function unlockAudio() {
          if (audioUnlocked || CFG.silentBells) return;
          audioUnlocked = true;
          try {
            var a = new Audio(U("audio/bell-chime.mp3"));
            a.muted = true;
            a.play()
              .then(function () {
                a.pause();
              })
              .catch(function () {});
          } catch (e) {}
        }
        ["pointerdown", "keydown"].forEach(function (e) {
          window.addEventListener(e, unlockAudio, {
            once: true,
            passive: true,
          });
        });
        var lastChime = 0;
        function chime() {
          if (CFG.silentBells) return;
          var now = performance.now();
          if (now - lastChime < 500) return;
          lastChime = now;
          try {
            var a = new Audio(U("audio/bell-chime.mp3"));
            a.volume = 0.6;
            a.play().catch(function () {});
          } catch (e) {}
        }

        /* ---------- text measuring ---------- */
        var mctx = document.createElement("canvas").getContext("2d");
        function measure(text, t, fs) {
          mctx.font =
            (t.fst ? t.fst + " " : "") + t.fw + " " + fs + "px '" + t.ff + "'";
          var w = mctx.measureText(text).width;
          if (t.ls) w += t.ls * text.length;
          return w;
        }

        /* ---------- layer rendering ---------- */
        function boxCss(n) {
          var b = n.b,
            s = {
              position: "absolute",
              left: b[0] + "px",
              top: b[1] + "px",
              width: b[2] + "px",
              height: b[3] + "px",
              boxSizing: "border-box",
              pointerEvents: n.comp && !n.pe ? "auto" : "none",
            };
          if (n.z != null) s.zIndex = n.z;
          if (n.ov) s.overflow = n.ov === "clip" ? "clip" : n.ov;
          if (n.br) s.borderRadius = n.br;
          if (n.bg) s.background = n.bg;
          if (n.bs) s.boxShadow = n.bs;
          if (n.mix) s.mixBlendMode = n.mix;
          if (n.filter) s.filter = n.filter;
          if (n.bd) s.border = n.bd;
          if (n.cur) s.cursor = n.cur;
          return s;
        }
        function applyStyle(el, s) {
          for (var k in s) el.style[k] = s[k];
        }
        function textCss(n) {
          var t = n.ty;
          return {
            margin: "0",
            fontFamily: "'" + t.ff + "', sans-serif",
            fontSize: t.fs + "px",
            fontWeight: t.fw,
            lineHeight: t.lh === "normal" ? "normal" : t.lh + "px",
            letterSpacing: t.ls != null ? t.ls + "px" : "",
            color: t.c,
            textAlign: t.ta === "start" ? "left" : t.ta,
            textTransform: t.tt || "",
            fontStyle: t.fst || "",
            textWrap: t.tw || "",
            fontFeatureSettings: t.ffs || "",
            overflowWrap: "break-word",
            whiteSpace: n.nw ? "pre" : "pre-wrap",
          };
        }
        var staticT = function (n) {
          var b = n.bt;
          return b
            ? "translate(" +
                b[0] +
                "px," +
                b[1] +
                "px) rotate(" +
                b[3] +
                "deg) scale(" +
                b[2] +
                ")"
            : "";
        };

        function glowKids(wrap, n) {
          (n.gl || []).forEach(function (g, i) {
            wrap.appendChild(
              h("span", {
                class: P + "-glow",
                style:
                  "left:" +
                  (g[0] - g[2]) +
                  "px;top:" +
                  (g[1] - g[2]) +
                  "px;width:" +
                  2 * g[2] +
                  "px;height:" +
                  2 * g[2] +
                  "px;animation-delay:" +
                  ((i * 0.37) % 2).toFixed(2) +
                  "s;animation-duration:" +
                  (2.4 + ((i * 0.53) % 1.8)).toFixed(2) +
                  "s",
              }),
            );
          });
          (n.tw || []).forEach(function (g, i) {
            if (typeof g !== "object" || g.length !== 3) return;
            wrap.appendChild(
              h("span", {
                class: P + "-twinkle",
                style:
                  "left:" +
                  (g[0] - g[2]) +
                  "px;top:" +
                  (g[1] - g[2]) +
                  "px;width:" +
                  2 * g[2] +
                  "px;height:" +
                  2 * g[2] +
                  "px;animation-delay:" +
                  ((i * 1.37) % 6).toFixed(2) +
                  "s;animation-duration:" +
                  (3.6 + ((i * 0.71) % 3)).toFixed(2) +
                  "s",
              }),
            );
          });
        }

        function renderContent(n, el, path, anc) {
          if (n.ba) {
            var a = n.ba;
            var arch = h("div", {
              "aria-hidden": "true",
              style:
                "width:100%;height:100%;box-sizing:border-box;border-style:solid;border-width:" +
                a.bw.join("px ") +
                "px;border-image-source:url(" +
                srcUrl(n.src) +
                ");border-image-slice:" +
                a.sl.join(" ") +
                " fill;border-image-repeat:stretch;pointer-events:none",
            });
            el.appendChild(arch);
            el.__arch = arch;
            archNodes.push({ node: n, el: el, arch: arch, path: path });
            return;
          }
          if (n.comp) {
            var f = COMPS[n.comp];
            if (f) f(n, el);
            return;
          }
          if (n.t === "img") {
            var img = h("img", {
              src: srcUrl(n.src),
              alt: n.alt || "",
              draggable: "false",
              decoding: "async",
            });
            if (n.lz && !window.__DATA) img.loading = "lazy";
            img.style.cssText =
              "display:block;width:100%;height:100%;object-fit:" +
              (n.of || "fill") +
              ";" +
              (n.opos ? "object-position:" + n.opos + ";" : "") +
              "border-radius:inherit";
            if (!(n.gl && n.gl.length) && !(n.tw && n.tw.length) && !n.fxm) {
              el.appendChild(img);
              return;
            }
            var w = h("div", {
              "aria-hidden": "true",
              class:
                n.fxm === "drift"
                  ? P + "-drift"
                  : n.fxm === "sway"
                    ? P + "-sway"
                    : "",
              style:
                n.fxm === "drift"
                  ? "position:absolute;top:0;left:-7%;width:114%;height:100%"
                  : "position:relative;width:100%;height:100%",
            });
            w.appendChild(img);
            glowKids(w, n);
            if (n.fxm === "nandi")
              w.appendChild(
                h("span", { class: P + "-breath", "aria-hidden": "true" }, [
                  h("i"),
                  h("i"),
                  h("i"),
                ]),
              );
            el.appendChild(w);
            return;
          }
          if (n.t === "text") {
            el.textContent = n.tx;
            if (n.__wr != null) {
              el.style.opacity = "0.001";
              el.style.filter = "blur(12px)";
              el.style.transform = "scale(1.5)";
              wordRev.push({ el: el, idx: n.__wr, anc: anc, done: false });
            }
            return;
          }
          if (n.k)
            n.k.forEach(function (k) {
              renderNode(k, el, path.concat([n.n || ""]), anc);
            });
        }

        function renderNode(n, parent, path, anc) {
          var fx = n.fx || {};
          var ap = fx.ap || n.ap || null,
            par = fx.par || null,
            st = fx.st || null;
          var isDy = !!n.dy;
          var dynamic = ap || par || st || isDy;
          var outer,
            vis,
            L = null;
          if (dynamic) {
            var bs = boxCss(n);
            outer = h("div", { style: "pointer-events:" + bs.pointerEvents });
            applyStyle(outer, {
              position: "absolute",
              left: bs.left,
              top: bs.top,
              width: bs.width,
              height: bs.height,
            });
            if (bs.zIndex != null) outer.style.zIndex = bs.zIndex;
            vis = h("div", { "data-layer": n.n || "" });
            applyStyle(vis, bs);
            vis.style.left = "0";
            vis.style.top = "0";
            vis.style.width = "100%";
            vis.style.height = "100%";
            vis.style.zIndex = "";
            vis.style.willChange = "transform, opacity";
            if (n.t === "text") applyStyle(vis, textCss(n));
            if (n.op != null && !(ap || st)) vis.style.opacity = n.op;
            outer.appendChild(vis);
            parent.appendChild(outer);
          } else {
            vis = h("div", { "data-layer": n.n || "" });
            applyStyle(vis, boxCss(n));
            if (n.t === "text") applyStyle(vis, textCss(n));
            var tr = staticT(n);
            if (tr) vis.style.transform = tr;
            if (n.op != null) vis.style.opacity = n.op;
            parent.appendChild(vis);
            outer = vis;
          }
          n.__el = vis;
          vis.__bh = n.b[3];
          vis.__ov = n.ov;
          if (dynamic) {
            L = {
              n: n,
              outer: outer,
              el: vis,
              bt: n.bt || [0, 0, 1, 0],
              par: par,
              st: st,
              ap: ap,
              dy: isDy,
              started: !ap,
              t0: 0,
              done: !ap,
              last: "",
              lastO: "",
            };
            if (ap) {
              var tr2 = ap.tr || {};
              L.delay = (tr2.delay || 0) * 1000;
              L.tr = tr2;
              L.ease =
                tr2.type === "tween"
                  ? Array.isArray(tr2.ease)
                    ? bezier.apply(null, tr2.ease)
                    : bezier(0.42, 0, 0.58, 1)
                  : null;
              L.dur = (tr2.duration || 0.6) * 1000;
              if (ap.tg) pendingTg.push(L);
              else observe(L, outer);
            }
            dyn.push(L);
          }
          renderContent(n, vis, path, L || anc);
          return vis;
        }
        function observe(L, target) {
          if (typeof IntersectionObserver === "undefined") {
            L.started = true;
            L.t0 = performance.now();
            return;
          }
          var io = new IntersectionObserver(
            function (es) {
              if (es[0].isIntersecting) {
                L.started = true;
                L.t0 = performance.now();
                io.disconnect();
              }
            },
            { threshold: L.ap.th || 0 },
          );
          io.observe(target);
        }

        /* text fit rule (single-line text is centred on its box centre line and shrinks, never grows) */
        function fitText(n, el, path) {
          n.__fitDone = false;
        }
        function runFit() {
          var stageW = layout.stage.w;
          var narrow =
            layoutKey === "desktop"
              ? Math.min(stageW, 1280)
              : layoutKey === "tablet"
                ? stageW
                : stageW;
          (function walk(n, archW) {
            if (n.ba) archW = n.b[2] - n.ba.bw[1] - n.ba.bw[3];
            if (n.t === "text" && n.__fit && n.__el) {
              var t = Object.assign({}, n.ty),
                bw = n.b[2];
              var maxW =
                n.__fit === "arch"
                  ? layout.__archW || bw
                  : n.__fit === "wide"
                    ? bw
                    : 0.94 * narrow;
              if (n.nw) {
                var w = measure(n.tx, t, t.fs),
                  fs = t.fs;
                if (w > maxW) {
                  fs = Math.floor(t.fs * (maxW / w) * 10) / 10;
                  w = measure(n.tx, t, fs);
                }
                var cx = n.b[0] + bw / 2;
                n.__el.style.fontSize = fs + "px";
                n.__el.style.left = cx - w / 2 + "px";
                n.__el.style.width = Math.ceil(w + 2) + "px";
                n.__el.style.textAlign = "center";
              } else {
                n.__el.style.fontSize = t.fs + "px";
                var maxH = n.__fitH || n.b[3],
                  fs2 = t.fs,
                  g = 0;
                while (n.__el.scrollHeight > maxH + 1 && fs2 > 7 && g++ < 40) {
                  fs2 -= 0.5;
                  n.__el.style.fontSize = fs2 + "px";
                }
              }
            }
            (n.k || []).forEach(function (k) {
              walk(k, archW);
            });
          })(layout.root, 0);
          bumpMin();
        }
        function bumpMin() {
          var minPx = CFG.minPx;
          if (!minPx) return;
          (function walk(n) {
            if (n.t === "text" && n.__el && n.__el.offsetWidth) {
              var el = n.__el,
                rc = el.getBoundingClientRect(),
                ratio = rc.width / el.offsetWidth || 1;
              var fs = parseFloat(getComputedStyle(el).fontSize),
                eff = fs * ratio * (1 / (zoom || 1)) * (zoom || 1);
              if (eff < minPx - 0.05) {
                var nfs = Math.ceil((minPx / ratio) * 10) / 10;
                el.style.fontSize = nfs + "px";
                if (n.nw) {
                  var t = Object.assign({}, n.ty),
                    w = measure(n.tx, t, nfs),
                    cx = n.b[0] + n.b[2] / 2;
                  el.style.left = cx - w / 2 + "px";
                  el.style.width = Math.ceil(w + 2) + "px";
                  el.style.textAlign = "center";
                }
              }
            }
            (n.k || []).forEach(walk);
          })(layout.root);
        }
        /* every other text on the page (component text too): never below minPx on screen */
        function bumpAll() {
          var minPx = CFG.minPx;
          if (!minPx || !stageEl) return;
          var els = stageEl.querySelectorAll("*");
          for (var i = 0; i < els.length; i++) {
            var el = els[i];
            if (el.namespaceURI === NS || !el.childNodes.length) continue;
            var own = false;
            for (var k = 0; k < el.childNodes.length; k++)
              if (
                el.childNodes[k].nodeType === 3 &&
                el.childNodes[k].textContent.trim()
              ) {
                own = true;
                break;
              }
            if (!own || !el.offsetWidth) continue;
            if (
              el.closest('[aria-hidden="true"]') ||
              el.closest(".leaflet-container") ||
              el.closest('[role="listbox"]')
            )
              continue;
            var rc = el.getBoundingClientRect(),
              ratio = rc.width / el.offsetWidth || 1,
              fs = parseFloat(getComputedStyle(el).fontSize);
            if (fs * ratio < minPx - 0.05) {
              var cur = parseFloat(el.dataset.minfs || "0"),
                nfs = Math.ceil((minPx / ratio) * 10) / 10;
              if (nfs > cur) {
                el.style.fontSize = nfs + "px";
                el.dataset.minfs = String(nfs);
              }
            }
          }
        }
        function tagFit(n, archW, parentH) {
          if (n.ba) archW = n.b[2] - n.ba.bw[1] - n.ba.bw[3];
          if (n.__fit === "arch") n.__archW = archW;
          (n.k || []).forEach(function (k) {
            tagFit(k, archW, n.b[3]);
          });
        }

        /* ---------- layout selection ---------- */
        function pick() {
          var w = window.innerWidth;
          if (w < 768) return { key: "phone", z: w / LAYOUTS.phone.stage.w };
          if (w < 834) return { key: "tablet", z: w / LAYOUTS.tablet.stage.w };
          if (w < 1280) return { key: "tablet", z: 1 };
          if (w <= 1440) return { key: "desktop", z: 1 };
          if (w <= 1920) return { key: "desktop", z: w / 1440 };
          return { key: "desktop", z: 1920 / 1440 };
        }

        function build() {
          var pk = pick();
          layoutKey = pk.key;
          zoom = pk.z;
          layout = LAYOUTS[pk.key];
          var old = document.getElementById("stage-wrap");
          if (old) old.remove();
          dyn = [];
          wordRev = [];
          growers = [];
          archNodes = [];
          pendingTg = [];
          heroBanner = null;
          COMPCLEAN.forEach(function (f) {
            try {
              f();
            } catch (e) {}
          });
          COMPCLEAN = [];
          wrap = h("div", {
            id: "stage-wrap",
            style:
              "position:relative;width:100%;overflow-x:clip;overflow-y:visible",
          });
          holder = h("div", {
            style: "position:relative;left:50%;transform:translateX(-50%);",
          });
          stageEl = h("div", {
            id: "stage",
            class: "site-root " + (CFG.rootClass || ""),
            style:
              "position:absolute;left:0;top:0;width:" +
              layout.stage.w +
              "px;zoom:" +
              zoom +
              ";overflow:visible",
          });
          holder.appendChild(stageEl);
          wrap.appendChild(holder);
          document.getElementById("app").appendChild(wrap);
          layout.__archW = 0;
          (function f(n) {
            if (n.ba)
              layout.__archW = n.b[2] * (layoutKey === "phone" ? 0.68 : 0.8);
            (n.k || []).forEach(f);
          })(layout.root);
          var rootEl = h("div", {
            style:
              "position:relative;width:" +
              layout.stage.w +
              "px;height:" +
              layout.stage.h +
              "px;overflow:clip;z-index:1",
          });
          stageEl.appendChild(rootEl);
          (layout.root.k || []).forEach(function (k) {
            renderNode(k, rootEl, [], null);
          });
          // arch ancestors: grow with the unrolled scroll
          growers = [{ el: rootEl, h: layout.stage.h }];
          archNodes.forEach(function (a) {
            var e = a.el.parentElement;
            while (e && e !== rootEl) {
              if (
                e.__ov === "clip" &&
                e.__bh > 0 &&
                !growers.some(function (g) {
                  return g.el === e;
                })
              )
                growers.push({ el: e, h: e.__bh });
              e = e.parentElement;
            }
          });
          heroBanner = stageEl.querySelector('[data-layer="Hero Banner"]');
          pendingTg.forEach(function (L) {
            observe(L, heroBanner || L.outer);
          });
          sizeHolder();
          document.fonts &&
            document.fonts.ready.then(function () {
              runFit();
            });
          runFit();
        }
        function sizeHolder() {
          holder.style.width = layout.stage.w * zoom + "px";
          holder.style.height = (layout.stage.h + S) * zoom + "px";
          wrap.style.height = (layout.stage.h + S) * zoom + "px";
          growers.forEach(function (g) {
            g.el.style.height = g.h + S + "px";
          });
          archNodes.forEach(function (a) {
            a.el.style.height = a.node.b[3] + S + "px";
          });
        }
        function setShift(v) {
          S = v;
          if (!layout) return;
          sizeHolder();
          dirtyAll = true;
        }
        var dirtyAll = true;

        /* ---------- per-frame loop ---------- */
        function frame(now) {
          scrollY = window.scrollY / zoom;
          for (var i = 0; i < dyn.length; i++) {
            var L = dyn[i],
              ap = L.ap,
              x = 0,
              y = 0,
              r = 0,
              s = 1,
              o = 1;
            if (ap && L.started && !L.done) {
              var t = now - L.t0 - L.delay,
                p;
              if (t <= 0) p = 0;
              else if (L.ease) {
                var k = Math.min(1, t / L.dur);
                p = L.ease(k);
                if (k >= 1) L.done = true;
              } else {
                p = springProgress(
                  L.tr.bounce || 0,
                  L.tr.duration || 0.8,
                  t / 1000,
                );
                if (t / 1000 > (L.tr.duration || 0.8) * 3.2) {
                  p = 1;
                  L.done = true;
                }
              }
              L.p = p;
            }
            if (ap) {
              var pp = L.started ? (L.done ? 1 : L.p || 0) : 0;
              x = ap.en.x * (1 - pp);
              y = ap.en.y * (1 - pp);
              r = ap.en.r * (1 - pp);
              s = lerp(ap.en.s, 1, pp);
              o = clamp01(lerp(ap.en.o, 1, pp));
            }
            var needs = L.par || L.st || L.dy || (ap && (!L.done || !L.fin));
            if (!needs) continue;
            var bt = L.bt,
              tx = bt[0] + x,
              ty = bt[1] + y,
              rot = bt[3] + r,
              sc = bt[2] * s,
              op = o;
            if (L.par) ty += (1 - L.par.sp / 100) * scrollY;
            if (L.st) {
              var st = L.st,
                pr = clamp01(scrollY / (st.range[1] || 1));
              tx += lerp(st.from.x, st.to.x, pr);
              ty += lerp(st.from.y, st.to.y, pr);
              rot += lerp(st.from.r, st.to.r, pr) - st.from.r;
              sc *= lerp(st.from.s, st.to.s, pr) / st.from.s;
              op *= lerp(st.from.o, st.to.o, pr) / st.from.o;
            }
            if (L.dy) ty += S;
            if (L.n.op != null && (ap || L.st)) op *= L.n.op;
            var str =
              "translate(" +
              tx.toFixed(2) +
              "px," +
              ty.toFixed(2) +
              "px) rotate(" +
              rot.toFixed(3) +
              "deg) scale(" +
              sc.toFixed(4) +
              ")";
            if (str !== L.last) {
              L.el.style.transform = str;
              L.last = str;
            }
            var os = ap || L.st ? op.toFixed(3) : "";
            if (os !== L.lastO) {
              if (os !== "") L.el.style.opacity = os;
              L.lastO = os;
            }
            if (ap && L.done) L.fin = true;
          }
          for (var q = 0; q < wordRev.length; q++) {
            var wv = wordRev[q];
            if (!wv.done && wv.anc && wv.anc.started) {
              wv.done = true;
              wv.el.style.transition =
                "opacity .9s ease " +
                (0.2 + wv.idx * 0.18) +
                "s, filter .9s ease " +
                (0.2 + wv.idx * 0.18) +
                "s, transform .9s cubic-bezier(.2,.8,.2,1) " +
                (0.2 + wv.idx * 0.18) +
                "s";
              wv.el.style.opacity = "1";
              wv.el.style.filter = "blur(0px)";
              wv.el.style.transform = "scale(1)";
            }
          }
          for (var j = 0; j < rafHooks.length; j++) rafHooks[j](now);
          requestAnimationFrame(frame);
        }
        var rafHooks = [];
        var COMPCLEAN = [];

        /* ======================= COMPONENTS ======================= */
        var COMPS = {};
        var themeStar = CFG.themeStar || "snow";

        COMPS.smoothScroll = function () {
          if (window.__lenis || typeof Lenis === "undefined") return;
          var dur = layoutKey === "phone" ? 6 : layoutKey === "tablet" ? 3 : 1;
          try {
            var lenis = new Lenis({ duration: dur });
            window.__lenis = lenis;
            rafHooks.push(function (t) {
              lenis.raf(t);
            });
          } catch (e) {
            console.warn("lenis", e);
          }
        };

        /* ----- hero flurries (snow / petals engine host) ----- */
        COMPS.birds = function (n, el) {
          var host = h("div", {
            style:
              "position:relative;width:100%;height:100%;overflow:hidden;pointer-events:none",
          });
          el.appendChild(host);
          var count = layoutKey === "desktop" ? 70 : 46;
          var canvas = h("canvas", {
            "aria-hidden": "true",
            style: "position:absolute;inset:0;pointer-events:none",
          });
          host.appendChild(canvas);
          var eng = new Engine(
            canvas,
            Object.assign(
              {
                count: count,
                size:
                  CFG.particles === "petals" && layoutKey !== "desktop"
                    ? 1
                    : 1.25,
                fall: 46,
                drift: 26,
                turbulence: 1.7,
                scrollStreak: 0,
                pointerRadius: touchPrimary ? 0 : 130,
                bands: [0.28, 0.4, 0.32],
              },
              CFG.flurries || {},
            ),
          );
          eng.reduced = reduced;
          var fit = function () {
            eng.resize(
              host.clientWidth || 400,
              host.clientHeight || 400,
              window.devicePixelRatio || 1,
            );
          };
          fit();
          var ro = new ResizeObserver(fit);
          ro.observe(host);
          var onMove = function (e) {
            var r = host.getBoundingClientRect();
            var z = r.width / (host.clientWidth || r.width) || 1;
            eng.setPointer((e.clientX - r.left) / z, (e.clientY - r.top) / z);
          };
          window.addEventListener("pointermove", onMove, { passive: true });
          var io = new IntersectionObserver(
            function (es) {
              es[0].isIntersecting ? eng.start() : eng.stop();
            },
            { rootMargin: "100px" },
          );
          io.observe(host);
          COMPCLEAN.push(function () {
            eng.destroy();
            io.disconnect();
            ro.disconnect();
            window.removeEventListener("pointermove", onMove);
          });
        };

        /* ----- hanging bells ----- */
        COMPS.bell = function (n, el) {
          var img = h("img", {
            src: U(
              "images/" +
                (CFG.bellImgs
                  ? CFG.bellImgs[n.bell <= 2 ? 0 : 1]
                  : n.bell <= 2
                    ? "bell-1.webp"
                    : "bell-2.webp"),
            ),
            alt: "",
            draggable: "false",
            style:
              "width:100%;height:100%;object-fit:contain;transform-origin:50% 0;display:block;will-change:transform",
          });
          el.appendChild(img);
          var R = (n.cp && n.cp.proximityRadius) || 220;
          var ang = 0,
            v1 = 0,
            a1 = 0,
            v2 = 0,
            push = 0,
            pointer = null,
            inside = false,
            visible = true,
            last = performance.now();
          var io = new IntersectionObserver(function (es) {
            visible = es[0].isIntersecting;
          });
          io.observe(el);
          var onMove = function (e) {
            if (e.pointerType && e.pointerType !== "mouse") return;
            pointer = { x: e.clientX, y: e.clientY };
          };
          window.addEventListener("pointermove", onMove, { passive: true });
          el.addEventListener("pointerdown", function (e) {
            var r = el.getBoundingClientRect(),
              dir = e.clientX >= r.left + r.width / 2 ? 1 : -1;
            push = dir * 18;
            if (!CFG.silentBells) chime();
            setTimeout(function () {
              push = 0;
            }, 180);
          });
          var k = 40,
            c = 6,
            m = (n.cp && n.cp.mass) || 1.5;
          function step(now) {
            var dt = Math.min(0.05, (now - last) / 1000);
            last = now;
            if (!visible || dt <= 0) return;
            var idle = Math.sin((2 * Math.PI * ((now / 1000) % 5)) / 5) * 2.5;
            var pv = 0;
            if (pointer && finePointer) {
              var r = el.getBoundingClientRect(),
                cx = r.left + r.width / 2,
                cy = r.top + r.height * 0.55;
              var rad = R * zoom,
                d = Math.hypot(pointer.x - cx, pointer.y - cy);
              if (d < rad) {
                pv = (pointer.x >= cx ? 1 : -1) * (1 - d / rad) * 18;
                if (!inside) {
                  inside = true;
                  if (!CFG.silentBells) chime();
                }
              } else inside = false;
            }
            var target = idle + pv + (Math.abs(push) > 0 ? push : 0);
            if (CFG.bellChain === false) {
              var f0 = (k * (target - ang) - c * v1) / m;
              v1 += f0 * dt;
              ang += v1 * dt;
            } else {
              var f1 = (k * (target - a1) - c * v1) / m;
              v1 += f1 * dt;
              a1 += v1 * dt;
              var f2 = (k * (a1 - ang) - c * v2) / m;
              v2 += f2 * dt;
              ang += v2 * dt;
            }
            img.style.transform = "rotate(" + ang.toFixed(2) + "deg)";
          }
          rafHooks.push(step);
          COMPCLEAN.push(function () {
            rafHooks.splice(rafHooks.indexOf(step), 1);
            window.removeEventListener("pointermove", onMove);
            io.disconnect();
          });
        };

        /* ----- waving flag ----- */
        COMPS.flag = function (n, el) {
          var FL = CFG.flag || {};
          var sc0 = (n.bt && n.bt[2]) || 1,
            onW = n.b[2] * sc0,
            minW = FL.minW || 0,
            grow = minW && onW < minW ? minW / onW : 1;
          var cw = Math.max(2, Math.round(n.b[2] * 2 * grow)),
            ch = Math.max(2, Math.round(n.b[3] * 2 * grow));
          var cv = h("canvas", {
            width: cw,
            height: ch,
            "aria-hidden": "true",
            style:
              grow > 1
                ? "position:absolute;left:0;top:0;width:" +
                  n.b[2] * grow +
                  "px;height:" +
                  n.b[3] * grow +
                  "px;display:block"
                : "width:100%;height:100%;display:block",
          });
          el.appendChild(cv);
          var ctx = cv.getContext("2d");
          var tex = document.createElement("canvas");
          tex.width = 700;
          tex.height = 413;
          var tctx = tex.getContext("2d"),
            image = new Image(),
            ready = false,
            texH = 413,
            visible = true;
          image.onload = function () {
            var draw = function () {
              tctx.clearRect(0, 0, 700, 413);
              tctx.drawImage(image, 0, 0, 700, 413);
              tctx.font = FL.font || "600 74px 'Noto Serif Devanagari'";
              tctx.fillStyle = CFG.flagTextColor || "#FFF4D6";
              tctx.textAlign = "center";
              tctx.textBaseline = "middle";
              tctx.shadowColor = FL.shadow || "rgba(120,40,0,.35)";
              tctx.shadowBlur = 6;
              tctx.shadowOffsetY = 3;
              tctx.fillText(
                W.flagText || "",
                FL.x != null ? FL.x : 350,
                FL.y != null ? FL.y : 300,
              );
              ready = true;
            };
            if (document.fonts && document.fonts.load)
              document.fonts
                .load(
                  FL.font || "600 74px 'Noto Serif Devanagari'",
                  W.flagText || "",
                )
                .then(draw, draw);
            else draw();
          };
          image.src = U("images/flag-blank.png");
          var io = new IntersectionObserver(function (es) {
            visible = es[0].isIntersecting;
          });
          io.observe(el);
          var N = 48,
            gust = 0,
            gustNext = 3,
            t0 = performance.now();
          function step(now) {
            if (!ready || !visible) return;
            var t = (now - t0) / 1000;
            if (t > gustNext) {
              gust = 1;
              gustNext = t + 3 + Math.random() * 4;
            }
            gust *= 0.985;
            ctx.clearRect(0, 0, cw, ch);
            var sw = 700 / N,
              dw = cw / N,
              hh = ch * 0.86,
              base = ch * 0.07;
            for (var i = 0; i < N; i++) {
              var x = i / (N - 1);
              var wave =
                Math.sin(x * 7 - t * 3) * 0.045 * hh * x * (2 / 2) +
                Math.sin(x * 13 - t * 4.1) * 0.018 * hh * x +
                gust * Math.sin(x * 4 - t * 5) * 0.05 * hh * x;
              var slope = Math.cos(x * 7 - t * 3) * 0.045 * 7 * x + 0.1;
              var fold = 1 - Math.abs(slope) * 0.05;
              ctx.drawImage(
                tex,
                i * sw,
                0,
                sw + 1,
                texH,
                i * dw,
                base + wave,
                dw + 0.8,
                hh * fold,
              );
              var shade = Math.max(0, -slope) * 0.51 * 0.7,
                sheen = Math.max(0, Math.sin(x * 7 - t * 3 + 1.2)) * 0.12 * x;
              if (shade > 0.01) {
                ctx.fillStyle = "rgba(60,20,0," + Math.min(0.5, shade) + ")";
                ctx.fillRect(i * dw, base + wave, dw + 0.8, hh * fold);
              }
              if (sheen > 0.01) {
                ctx.fillStyle = "rgba(255,255,255," + sheen + ")";
                ctx.fillRect(i * dw, base + wave, dw + 0.8, hh * fold);
              }
            }
          }
          if (reduced) {
            var once = function () {
              if (ready) {
                step(performance.now());
                rafHooks.splice(rafHooks.indexOf(once), 1);
              }
            };
            rafHooks.push(once);
          } else {
            rafHooks.push(step);
            COMPCLEAN.push(function () {
              var i = rafHooks.indexOf(step);
              if (i >= 0) rafHooks.splice(i, 1);
              io.disconnect();
            });
          }
        };

        /* ----- message that fills word by word ----- */
        COMPS.scrollFill = function (n, el) {
          var ty = n.cty,
            trig = (n.fx && n.fx.ap && n.fx.ap.en.y) || 0;
          var box = h("p", {
            style:
              "margin:0;font-family:'" +
              ty.ff +
              "',sans-serif;font-size:" +
              ty.fs +
              "px;line-height:" +
              ty.lh +
              "px;font-weight:" +
              ty.fw +
              ";text-align:" +
              ty.ta +
              ";",
          });
          var words = String(W.message).split(/\s+/).filter(Boolean);
          var spans = words.map(function (w) {
            var s = h(
              "span",
              {
                style:
                  "display:inline-block;margin-right:.25em;color:rgba(27,36,64,.24);transition:color .3s linear;" +
                  (CFG.msgFilled ? "" : ""),
              },
              w,
            );
            box.appendChild(s);
            return s;
          });
          el.appendChild(box);
          // shrink to fit the frame when the text is longer than the sample
          requestAnimationFrame(function () {
            var fs = ty.fs,
              lh = ty.lh,
              g = 0,
              maxH = n.b[3] * 1.12;
            var doFit = function () {
              while (box.offsetHeight > maxH && fs > 8 && g++ < 60) {
                fs -= 0.5;
                lh = lh * (fs / (fs + 0.5));
                box.style.fontSize = fs + "px";
                box.style.lineHeight = lh + "px";
              }
            };
            doFit();
            if (document.fonts) document.fonts.ready.then(doFit);
          });
          var shown = 0,
            last = performance.now(),
            filledCount = -1,
            filledColor = CFG.msgFilled || "#1B2440",
            dim = CFG.msgDim || "rgba(27,36,64,.24)";
          function step(now) {
            var dt = Math.min(0.1, (now - last) / 1000);
            last = now;
            var r = el.getBoundingClientRect(),
              vh = window.innerHeight,
              z = zoom;
            var startPx = r.top + trig * z - vh * 0.85,
              endPx = r.bottom + trig * z - vh * 0.3;
            var raw =
              startPx >= 0 ? 0 : endPx <= 0 ? 1 : -startPx / (endPx - startPx);
            shown += (raw - shown) * Math.min(1, dt / 0.3);
            var idx = Math.floor(shown * words.length + 1e-6);
            if (shown > 0.995 && raw === 1) idx = words.length;
            if (idx !== filledCount) {
              filledCount = idx;
              for (var i = 0; i < spans.length; i++)
                spans[i].style.color = i < idx ? filledColor : dim;
            }
          }
          rafHooks.push(step);
          COMPCLEAN.push(function () {
            rafHooks.splice(rafHooks.indexOf(step), 1);
          });
        };

        /* ----- countdown ----- */
        COMPS.countdown = function (n, el) {
          var target = new Date(W.wedding.startISO).getTime();
          var row = h("div", {
            style:
              "width:100%;height:100%;display:flex;justify-content:center;align-items:flex-start;gap:22px;font-family:'Jost',sans-serif;font-weight:700;color:" +
              (CFG.digitColor || "#8F5B0F"),
          });
          var units = ["Days", "Hours", "Minutes", "Seconds"],
            boxes = [],
            holders = [],
            animations = [],
            pendingTimeouts = [];
          function mkBox() {
            var b = h("div", {
              style:
                "position:relative;width:" +
                0.65 * 41 +
                "px;height:" +
                1.1 * 41 +
                "px;overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:41px;line-height:1",
            });
            b.__cur = null;
            return b;
          }
          units.forEach(function (u) {
            var wrapD = h("div", { style: "display:flex" }),
              digs = [mkBox(), mkBox()];
            digs.forEach(function (d) {
              wrapD.appendChild(d);
            });
            boxes.push(digs);
            holders.push(wrapD);
            row.appendChild(
              h(
                "div",
                {
                  style:
                    "display:flex;flex-direction:column;align-items:center",
                },
                [
                  wrapD,
                  h(
                    "div",
                    {
                      style:
                        "margin-top:6px;font-size:" +
                        (CFG.minPx
                          ? Math.max(
                              10,
                              Math.round(
                                ((CFG.minPx * 1.04) /
                                  ((n.bt && n.bt[2]) || 1)) *
                                  10,
                              ) / 10,
                            )
                          : 10) +
                        "px;font-weight:600;letter-spacing:1px;text-transform:uppercase;text-align:center;color:" +
                        (CFG.labelColor || "#3A4763"),
                    },
                    u,
                  ),
                ],
              ),
            );
          });
          el.appendChild(row);
          function setDigit(b, d, animate) {
            if (b.__cur === d) return;
            var nu = h("span", { style: "position:absolute;display:block" }, d);
            if (b.__cur !== null && animate && !reduced) {
              var old = b.firstElementChild;
              if (old) {
                var oldAnimation = old.animate(
                  [
                    {
                      transform: "translateY(0)",
                      opacity: 1,
                      filter: "blur(0)",
                    },
                    {
                      transform: "translateY(60%)",
                      opacity: 0,
                      filter: "blur(6px)",
                    },
                  ],
                  {
                    duration: 320,
                    easing: "cubic-bezier(.2,.8,.3,1)",
                    fill: "forwards",
                  },
                );
                animations.push(oldAnimation);
                oldAnimation.onfinish = function () {
                  old.remove();
                  var finishedIndex = animations.indexOf(oldAnimation);
                  if (finishedIndex >= 0) animations.splice(finishedIndex, 1);
                };
                var oldTimeout = setTimeout(function () {
                  if (old.parentNode) old.remove();
                  var timeoutIndex = pendingTimeouts.indexOf(oldTimeout);
                  if (timeoutIndex >= 0) pendingTimeouts.splice(timeoutIndex, 1);
                }, 450);
                pendingTimeouts.push(oldTimeout);
              }
              b.appendChild(nu);
              var newAnimation = nu.animate(
                [
                  {
                    transform: "translateY(-60%)",
                    opacity: 0,
                    filter: "blur(6px)",
                  },
                  { transform: "translateY(0)", opacity: 1, filter: "blur(0)" },
                ],
                { duration: 320, easing: "cubic-bezier(.2,.8,.3,1)" },
              );
              animations.push(newAnimation);
              newAnimation.onfinish = function () {
                var finishedIndex = animations.indexOf(newAnimation);
                if (finishedIndex >= 0) animations.splice(finishedIndex, 1);
              };
            } else {
              b.innerHTML = "";
              b.appendChild(nu);
            }
            b.__cur = d;
          }
          var first = true,
            id;
          function tick() {
            var ms = Math.max(0, target - Date.now());
            var vals = [
              Math.floor(ms / 86400000),
              Math.floor((ms % 86400000) / 3600000),
              Math.floor((ms % 3600000) / 60000),
              Math.floor((ms % 60000) / 1000),
            ];
            vals.forEach(function (v, i) {
              var s = String(v).padStart(2, "0");
              while (boxes[i].length < s.length) {
                var nb = mkBox();
                boxes[i].unshift(nb);
                holders[i].insertBefore(nb, holders[i].firstChild);
              }
              s = s.padStart(boxes[i].length, "0");
              for (var k = 0; k < s.length; k++)
                setDigit(boxes[i][k], s[k], !first);
            });
            first = false;
            if (ms <= 0) clearInterval(id);
          }
          tick();
          if (target > Date.now()) id = setInterval(tick, 1000);
          COMPCLEAN.push(function () {
            if (id) clearInterval(id);
            pendingTimeouts.forEach(function (timeout) {
              clearTimeout(timeout);
            });
            animations.forEach(function (animation) {
              if (animation.cancel) animation.cancel();
            });
            pendingTimeouts = [];
            animations = [];
          });
        };


        /* ----- map block ----- */
        COMPS.map = function (n, el) {
          var desktop =
            (n.b[2] >= 768 && (n.cp && n.cp.fam) === "d") || n.b[2] >= 768;
          var venues = W.venues || [];
          var main = {
            name: W.wedding.venueName,
            address: W.wedding.address,
            coordinates: W.wedding.coordinates,
            mapsLink: W.wedding.mapsLink,
            landmark: (venues[0] && venues[0].landmark) || "",
          };
          var activeV = W.activeVenue != null ? W.activeVenue : 0,
            cur = activeV;
          function entry(i) {
            var v = venues[i] || {};
            if (i === activeV)
              return {
                name: main.name,
                address: main.address || v.address,
                coordinates: main.coordinates || v.coordinates,
                mapsLink: main.mapsLink || v.mapsLink,
                landmark: v.landmark || "",
              };
            return {
              name: v.label,
              address: v.address,
              coordinates: v.coordinates || main.coordinates,
              mapsLink: v.mapsLink || "",
              landmark: v.landmark || "",
            };
          }
          var root = h("div", {
            style:
              "width:100%;height:100%;display:flex;gap:" +
              (desktop ? 24 : 16) +
              "px;" +
              (desktop ? "flex-direction:row" : "flex-direction:column") +
              ";font-family:'Jost',sans-serif;box-sizing:border-box",
          });
          var mapBox = h("div", {
            style: desktop
              ? "flex:1 1 50%;min-height:320px;border-radius:16px;overflow:hidden;position:relative"
              : CFG.mapFlex
                ? "flex:1 1 0;min-height:180px;border-radius:16px;overflow:hidden;position:relative"
                : "height:320px;flex:none;border-radius:16px;overflow:hidden;position:relative",
          });
          var mapEl = h("div", {
            style: "position:absolute;inset:0;background:#E9F1F8",
          });
          mapBox.appendChild(mapEl);
          var ov =
            "background:rgba(0,0,0,.55);color:#fff;border-radius:8px;font:600 13px 'Jost',sans-serif;z-index:500;position:absolute;text-decoration:none;";
          var tapHint = h(
            "div",
            {
              style:
                "position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:rgba(0,0,0,.6);color:#fff;font:600 12px 'Jost',sans-serif;border-radius:20px;padding:8px 14px;z-index:500;pointer-events:none;white-space:nowrap",
            },
            "Tap to interact with map",
          );
          var landmark = h("div", {
            style:
              ov +
              "top:10px;right:10px;max-width:45%;padding:8px 14px;text-align:center;line-height:1.3;pointer-events:none",
          });
          var arrowSvg =
            '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="margin-left:4px;vertical-align:-1px"><path d="M7 17L17 7M8 7h9v9"/></svg>';
          var dirBtn = h("a", {
            target: "_blank",
            rel: "noopener",
            style:
              ov +
              "top:10px;left:54px;padding:8px 12px;display:inline-flex;align-items:center",
          });
          var gmBtn = h("a", {
            target: "_blank",
            rel: "noopener",
            style:
              ov +
              "bottom:10px;right:10px;padding:8px 12px;display:inline-flex;align-items:center",
          });
          var recBtn = h("button", {
            type: "button",
            "aria-label": "Recentre map",
            style:
              ov +
              "bottom:10px;left:10px;width:34px;height:34px;border:0;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0",
          });
          recBtn.innerHTML =
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
          [landmark, dirBtn, gmBtn, recBtn, tapHint].forEach(function (x) {
            mapBox.appendChild(x);
          });
          // panel
          var panel = h("div", {
            style:
              "background:" +
              (CFG.mapPanel || "#C9DAEA") +
              ";color:" +
              (CFG.mapInk || "#1B2440") +
              ";border-radius:16px;padding:20px 20px 20px 24px;display:flex;justify-content:space-between;align-items:flex-end;gap:12px;" +
              (desktop ? "flex:1" : ""),
          });
          var pName = h("div", {
              style:
                "font-size:18px;font-weight:700;margin-bottom:6px;" +
                (CFG.mapFlex && !desktop ? "" : ""),
            }),
            pAddr = h("div", { style: "font-size:14px;opacity:.8" });
          var copyBtn = h("button", {
            type: "button",
            style:
              "flex:none;height:32px;padding:0 12px;border-radius:16px;border:1px solid " +
              (CFG.mapCopyBorder || "rgba(27,36,64,.35)") +
              ";background:rgba(255,255,255,.45);font:600 12.5px 'Jost',sans-serif;color:" +
              (CFG.mapInk || "#1B2440") +
              ";cursor:pointer;display:inline-flex;align-items:center;gap:6px",
          });
          var copyIcon =
            '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
          copyBtn.innerHTML = copyIcon + "<span>Copy address</span>";
          panel.appendChild(h("div", {}, [pName, pAddr]));
          panel.appendChild(copyBtn);
          var btnWrap = h("div", {
            style: desktop
              ? "display:flex;flex-direction:column;gap:12px"
              : "display:grid;grid-template-columns:1fr 1fr;gap:12px",
          });
          var vBtns = venues.map(function (v, i) {
            var b = h(
              "button",
              {
                type: "button",
                style:
                  "padding:14px 16px;border-radius:16px;font:600 14px 'Jost',sans-serif;border:1px solid;cursor:pointer;" +
                  (!desktop &&
                  venues.length % 2 === 1 &&
                  i === venues.length - 1
                    ? "grid-column:1 / -1;"
                    : ""),
              },
              v.label,
            );
            b.addEventListener("click", function () {
              pick(i);
            });
            btnWrap.appendChild(b);
            return b;
          });
          btnWrap.style.display = "none"; // venue tabs removed
          if (desktop) {
            panel.style.flex = "none";
            // center the address details and the copy button
            panel.style.flexDirection = "column";
            panel.style.alignItems = "center";
            panel.style.textAlign = "center";
          }
          if (desktop) {
            var col = h(
              "div",
              {
                style:
                  "flex:1 1 50%;display:flex;flex-direction:column;justify-content:center;gap:16px;min-width:0",
              },
              [panel, btnWrap],
            );
            root.appendChild(mapBox);
            root.appendChild(col);
          } else {
            root.appendChild(mapBox);
            root.appendChild(panel);
            root.appendChild(btnWrap);
          }
          if (!desktop && CFG.mapFlex) {
            panel.style.flex = "none";
            btnWrap.style.flex = "none";
          }
          el.appendChild(root);
          // Leaflet
          var map = null,
            marker = null;
          function ll(c) {
            return [c[0], c[1]];
          }
          function pick(i) {
            cur = i;
            var e = entry(i),
              c = e.coordinates || main.coordinates;
            pName.textContent = e.name || "";
            pAddr.textContent = e.address || "";
            landmark.textContent = e.landmark || "";
            landmark.style.display = e.landmark ? "" : "none";
            dirBtn.href =
              "https://www.google.com/maps/dir/?api=1&destination=" +
              c[0] +
              "," +
              c[1];
            dirBtn.innerHTML = "Get directions" + arrowSvg;
            gmBtn.href =
              e.mapsLink ||
              "https://www.google.com/maps/search/?api=1&query=" +
                c[0] +
                "," +
                c[1];
            gmBtn.innerHTML = "Open in Google Maps" + arrowSvg;
            vBtns.forEach(function (b, k) {
              var on = k === i;
              b.style.background = on ? CFG.mapActive || "#1D2740" : "#fff";
              b.style.color = on ? "#fff" : "#111";
              b.style.borderColor = on
                ? CFG.mapActive || "#1D2740"
                : "rgb(208,208,208)";
            });
            if (map) {
              marker.setLatLng(ll(c));
              map.setView(ll(c), 14);
            }
            copyBtn.__addr = [e.name, e.address].filter(Boolean).join(", ");
          }
          var pinSvg =
            '<svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 0C6.716 0 0 6.716 0 15c0 10.5 15 25 15 25s15-14.5 15-25C30 6.716 23.284 0 15 0z" fill="' +
            (CFG.pinColor || "#B8692E") +
            '"/><circle cx="15" cy="15" r="5.5" fill="#fff"/></svg>';
          function initMap() {
            if (typeof L === "undefined") {
              mapEl.textContent = "Map unavailable offline";
              return;
            }
            var c = entry(cur).coordinates || main.coordinates;
            map = L.map(mapEl, {
              attributionControl: false,
              zoomControl: true,
              dragging: false,
              scrollWheelZoom: false,
              touchZoom: false,
              doubleClickZoom: false,
              boxZoom: false,
              keyboard: false,
              tap: false,
            }).setView(ll(c), 14);
            L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
              maxZoom: 19,
            }).addTo(map);
            marker = L.marker(ll(c), {
              icon: L.divIcon({
                html: pinSvg,
                className: "",
                iconSize: [30, 40],
                iconAnchor: [15, 40],
              }),
              keyboard: false,
            }).addTo(map);
            var enable = function () {
              if (tapHint.parentNode) tapHint.remove();
              map.dragging.enable();
              map.scrollWheelZoom.enable();
              map.touchZoom.enable();
              map.doubleClickZoom.enable();
            };
            mapEl.addEventListener("pointerdown", enable, { once: true });
            recBtn.addEventListener("click", function () {
              var cc = entry(cur).coordinates || main.coordinates;
              map.setView(ll(cc), 14);
            });
            map.getContainer().style.zIndex = 0;
            setTimeout(function () {
              map.invalidateSize();
            }, 400);
            var ro = new ResizeObserver(function () {
              map.invalidateSize();
            });
            ro.observe(mapBox);
            COMPCLEAN.push(function () {
              ro.disconnect();
              map.remove();
            });
          }
          pick(activeV);
          initMap();
          var cT;
          copyBtn.addEventListener("click", function () {
            var txt = copyBtn.__addr || "";
            var done = function () {
              copyBtn.innerHTML =
                '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12l5 5 9-10"/></svg><span>Copied</span>';
              clearTimeout(cT);
              cT = setTimeout(function () {
                copyBtn.innerHTML = copyIcon + "<span>Copy address</span>";
              }, 1500);
            };
            try {
              navigator.clipboard.writeText(txt).then(done, function () {
                fallbackCopy(txt);
                done();
              });
            } catch (e) {
              fallbackCopy(txt);
              done();
            }
          });
          function fallbackCopy(t) {
            var ta = h("textarea", { style: "position:fixed;opacity:0" });
            ta.value = t;
            document.body.appendChild(ta);
            ta.select();
            try {
              document.execCommand("copy");
            } catch (e) {}
            ta.remove();
          }
        };

        /* ----- 3D carousel (shared by events and story) ----- */
        function Carousel3D(host, o) {
          var count = o.count,
            index = 0,
            drag = 0,
            dragging = false,
            box = { w: 360, h: 520 },
            st = { id: -1, x0: 0, y0: 0, moved: false, t0: 0, locked: false };
          var root = h("div", {
            role: "region",
            "aria-roledescription": "carousel",
            "aria-label": o.label,
            tabindex: "0",
            style:
              "position:relative;width:100%;height:100%;touch-action:pan-y;outline:none;user-select:none",
          });
          var stage = h("div", {
            style:
              "position:relative;width:100%;perspective:1100px;perspective-origin:50% 40%",
          });
          var inner = h("div", {
            style: "position:absolute;inset:0;transform-style:preserve-3d",
          });
          stage.appendChild(inner);
          var prev = h("button", {
            "data-nodrag": "",
            "aria-label": "Previous",
            class: P + "-car-arrow",
            style: "left:4px",
            html: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
          });
          var next = h("button", {
            "data-nodrag": "",
            "aria-label": "Next",
            class: P + "-car-arrow",
            style: "right:4px",
            html: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
          });
          stage.appendChild(prev);
          stage.appendChild(next);
          var dotsEl = h("div", {
            "data-nodrag": "",
            style:
              "position:absolute;left:0;right:0;display:flex;justify-content:center;gap:8px",
          });
          var live = h("span", {
            "aria-live": "polite",
            style:
              "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)",
          });
          var cards = [],
            dots = [];
          for (var i = 0; i < count; i++) {
            (function (i) {
              var c = h("div", {
                role: "group",
                "aria-roledescription": "slide",
                "aria-label": i + 1 + " of " + count,
                style: "position:absolute;left:50%;top:0;will-change:transform",
              });
              c.__content = o.render(i);
              c.appendChild(c.__content);
              c.addEventListener("click", function () {
                if (c.__side && !st.moved) go(i);
              });
              inner.appendChild(c);
              cards.push(c);
              var d = h("button", {
                "aria-label": o.dotLabel ? o.dotLabel(i) : "Slide " + (i + 1),
                class: P + "-dot",
              });
              d.addEventListener("click", function () {
                go(i);
              });
              dotsEl.appendChild(d);
              dots.push(d);
            })(i);
          }
          root.appendChild(stage);
          root.appendChild(dotsEl);
          root.appendChild(live);
          host.appendChild(root);
          var geo = { cw: 300, ch: 400, spacing: 200 };
          function geometry() {
            var cw = Math.min(o.maxCardW || 330, box.w * (o.fill || 0.64)),
              availH = Math.max(200, box.h - (o.footer || 54));
            if (cw * o.aspect > availH) cw = availH / o.aspect;
            geo = { cw: cw, ch: cw * o.aspect, spacing: cw * 0.66 };
          }
          function layoutCards() {
            geometry();
            var cw = geo.cw,
              ch = geo.ch,
              sp = geo.spacing,
              half = count / 2;
            stage.style.height = ch + "px";
            dotsEl.style.top = ch + 14 + "px";
            cards.forEach(function (c, i) {
              var d = ((((i - index + half) % count) + count) % count) - half;
              var f = d + (dragging ? drag / sp : 0),
                a = Math.abs(f),
                hidden = a > 2.45,
                side = Math.abs(d) >= 1;
              c.__side = side;
              var s = c.style;
              s.width = cw + "px";
              s.height = ch + "px";
              s.marginLeft = -cw / 2 + "px";
              s.transform =
                "translate3d(" +
                f * sp +
                "px,0," +
                -Math.min(a, 2) * 120 +
                "px) rotateY(" +
                -f * 26 +
                "deg) scale(" +
                (1 - Math.min(a, 2) * 0.12) +
                ")";
              s.opacity = hidden ? 0 : Math.max(0.35, 1 - a * 0.3);
              s.visibility = hidden ? "hidden" : "visible";
              s.filter = side ? "blur(1.6px)" : "none";
              s.transition = dragging
                ? "none"
                : "transform .55s cubic-bezier(.2,.8,.2,1), opacity .4s ease";
              s.zIndex = 10 - Math.round(a * 2);
              s.pointerEvents = hidden ? "none" : "auto";
              s.cursor = side ? "pointer" : "grab";
              c.setAttribute("aria-hidden", side ? "true" : "false");
              c.__content.style.setProperty("--u", cw / 300);
              if (o.onCardSize) o.onCardSize(i, cw, ch, d === 0);
            });
            dots.forEach(function (d, i) {
              d.style.background =
                i === index ? o.accent || "#C98A2B" : "rgba(27,36,64,.22)";
              d.style.width = i === index ? "22px" : "8px";
              d.setAttribute("aria-current", i === index ? "true" : "false");
            });
            live.textContent = "Slide " + (index + 1) + " of " + count;
          }
          function go(to) {
            index = ((to % count) + count) % count;
            if (o.onChange) o.onChange(index);
            layoutCards();
          }
          root.addEventListener("pointerdown", function (e) {
            if (e.target.closest && e.target.closest("[data-nodrag]")) return;
            st = {
              id: e.pointerId,
              x0: e.clientX,
              y0: e.clientY,
              moved: false,
              t0: performance.now(),
              locked: false,
            };
          });
          root.addEventListener("pointermove", function (e) {
            if (st.id !== e.pointerId) return;
            var dx = (e.clientX - st.x0) / zoom,
              dy = (e.clientY - st.y0) / zoom;
            if (!st.locked) {
              if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                st.locked = true;
                st.moved = true;
                try {
                  root.setPointerCapture(e.pointerId);
                } catch (x) {}
                dragging = true;
              } else if (Math.abs(dy) > 10) {
                st.id = -1;
                return;
              }
            }
            if (st.locked) {
              drag = Math.max(
                -geo.spacing * 1.2,
                Math.min(geo.spacing * 1.2, dx),
              );
              layoutCards();
            }
          });
          function finish(e) {
            if (st.id !== e.pointerId) return;
            var dx = (e.clientX - st.x0) / zoom,
              v = Math.abs(dx) / Math.max(1, performance.now() - st.t0);
            var go2 =
              st.locked && (Math.abs(dx) > geo.spacing * 0.28 || v > 0.45);
            st.id = -1;
            drag = 0;
            dragging = false;
            if (go2) go(index + (dx < 0 ? 1 : -1));
            else layoutCards();
            setTimeout(function () {
              st.moved = false;
            }, 0);
          }
          root.addEventListener("pointerup", finish);
          root.addEventListener("pointercancel", finish);
          /* iPhone browsers ignore touch-action: pan-y, take a sideways swipe as a page scroll and cancel the
       drag. Once a swipe is clearly sideways, stop the page from scrolling so the carousel gets it. */
          var tch = { x: 0, y: 0, dir: 0 };
          root.addEventListener(
            "touchstart",
            function (e) {
              if (e.touches.length !== 1) return;
              tch = {
                x: e.touches[0].clientX,
                y: e.touches[0].clientY,
                dir: 0,
              };
            },
            { passive: true },
          );
          root.addEventListener(
            "touchmove",
            function (e) {
              if (e.touches.length !== 1) return;
              var dx = e.touches[0].clientX - tch.x,
                dy = e.touches[0].clientY - tch.y;
              if (!tch.dir && (Math.abs(dx) > 4 || Math.abs(dy) > 4))
                tch.dir = Math.abs(dx) > Math.abs(dy) ? 1 : 2;
              if (tch.dir === 1 && e.cancelable) e.preventDefault();
            },
            { passive: false },
          );
          root.addEventListener("keydown", function (e) {
            if (e.key === "ArrowRight") {
              e.preventDefault();
              go(index + 1);
            }
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              go(index - 1);
            }
          });
          prev.addEventListener("click", function () {
            go(index - 1);
          });
          next.addEventListener("click", function () {
            go(index + 1);
          });
          var ro = new ResizeObserver(function () {
            box = { w: root.clientWidth, h: root.clientHeight };
            layoutCards();
          });
          ro.observe(root);
          box = { w: root.clientWidth || 360, h: root.clientHeight || 520 };
          layoutCards();
          COMPCLEAN.push(function () {
            ro.disconnect();
          });
          return { go: go, root: root };
        }

        /* ----- event carousel ----- */
        var MOTIFS = {
          marigold: function () {
            var s = "";
            for (var i = 0; i < 10; i++)
              s +=
                '<ellipse cx="24" cy="11" rx="4" ry="8" fill="#F2B544" fill-opacity=".85" transform="rotate(' +
                i * 36 +
                ' 24 24)"/>';
            return [
              "spin",
              s + '<circle cx="24" cy="24" r="5" fill="#E09A3E"/>',
            ];
          },
          henna: function () {
            return [
              "sway",
              '<path d="M24 42c-8-4-12-11-8-19 2-4 7-6 9-10 3 4 4 8 2 12-1 3-5 4-4 8"/><path d="M24 42c8-4 12-11 8-19"/><circle cx="24" cy="12" r="2" fill="#C98A2B"/><circle cx="16" cy="30" r="1.6" fill="#C98A2B"/><circle cx="33" cy="30" r="1.6" fill="#C98A2B"/>',
            ];
          },
          music: function () {
            return [
              "bob",
              '<path d="M18 34V12l18-4v22"/><ellipse cx="14" cy="34" rx="5" ry="4" fill="#C98A2B"/><ellipse cx="32" cy="30" rx="5" ry="4" fill="#C98A2B"/>',
            ];
          },
          lamps: function () {
            return [
              "",
              '<path d="M8 34h32l-4 6H12z" fill="#C98A2B" fill-opacity=".35"/><path class="' +
                P +
                '-ico-flame" d="M24 10c6 7 6 12 0 16-6-4-6-9 0-16z" fill="#F2B544" stroke="#E09A3E"/><path d="M12 30c4-3 8-3 12 0 4-3 8-3 12 0"/>',
            ];
          },
          fire: function () {
            return [
              "",
              '<path class="' +
                P +
                '-ico-flame" d="M24 6c8 8 12 14 8 22-2 4-6 7-8 7s-6-3-8-7c-4-8 0-14 8-22z" fill="#E09A3E" fill-opacity=".9" stroke="#C98A2B"/><path class="' +
                P +
                '-ico-flame" style="animation-delay:.4s" d="M24 20c4 5 5 8 3 11-1 2-2 3-3 3s-2-1-3-3c-2-3-1-6 3-11z" fill="#F7E2A0" stroke="none"/><path d="M10 42h28"/>',
            ];
          },
          peak: function () {
            return [
              "",
              '<path d="M4 38l12-20 8 12 6-9 14 17z" fill="#A9C7DE" fill-opacity=".55"/><path class="' +
                P +
                '-ico-twinkle" d="M36 10l1.6 4.4L42 16l-4.4 1.6L36 22l-1.6-4.4L30 16l4.4-1.6z" fill="#F2B544" stroke="none"/>',
            ];
          },
          lotus: function () {
            return [
              "",
              '<path d="M24 38c-9-3-14-10-14-17 6 1 11 5 14 11 3-6 8-10 14-11 0 7-5 14-14 17z" fill="#F2B544" fill-opacity=".8"/><path class="' +
                P +
                '-ico-twinkle" d="M24 10c4 5 4 12 0 20-4-8-4-15 0-20z" fill="#E09A3E" stroke="#C98A2B"/><path d="M8 40h32"/>',
            ];
          },
        };
        window.__MOTIFS = MOTIFS;
        function motif(kind, size) {
          var m = (MOTIFS[kind] || MOTIFS.peak)(),
            cls = m[0] ? P + "-ico-" + m[0] : "";
          var e = svgEl(
            '<svg width="' +
              size +
              '" height="' +
              size +
              '" viewBox="0 0 48 48" fill="none" stroke="#C98A2B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><g class="' +
              cls +
              '" style="transform-origin:50% 50%;transform-box:fill-box">' +
              m[1] +
              "</g></svg>",
          );
          e.style.width = "calc(var(--u) * 46px)";
          e.style.height = "calc(var(--u) * 46px)";
          return e;
        }
        COMPS.eventCarousel = function (n, el) {
          var fns = W.functions;
          var car = Carousel3D(el, {
            count: fns.length,
            aspect: 1.4,
            maxCardW: 340,
            fill: 0.66,
            footer: 50,
            label: "Wedding functions",
            dotLabel: function (i) {
              return fns[i].title;
            },
            accent: CFG.accent || "#C98A2B",
            render: function (i) {
              var f = fns[i];
              var art = h("article", { class: P + "-ev" }, [
                h(
                  "div",
                  {
                    class: P + "-ev-img",
                    style:
                      "background-image:url(" +
                      U("photos/event-" + f.id + ".jpg") +
                      ")",
                  },
                  [h("span", { class: P + "-ev-icon" }, [motif(f.motif, 46)])],
                ),
                h("div", { class: P + "-ev-body" }, [
                  h(
                    "h3",
                    {
                      class: P + "-ev-title",
                      style: "color:" + (CFG.evTitle || "#9C531F"),
                    },
                    f.title,
                  ),
                  h(
                    "p",
                    { class: P + "-ev-line " + P + "-ev-day" },
                    [f.day, f.dateLabel].filter(Boolean).join(" \u00b7 "),
                  ),
                  h("p", { class: P + "-ev-line" }, f.time),
                  h("p", { class: P + "-ev-line " + P + "-ev-place" }, f.place),
                ]),
              ]);
              return art;
            },
          });
        };

        /* ----- grand reception ----- */
        COMPS.reception = function (n, el) {
          var r = W.reception,
            seen = false;
          var SP = [];
          for (var i = 0; i < 16; i++)
            SP.push({
              x: (i * 53 + 11) % 97,
              y: (i * 37 + 7) % 91,
              s: 3 + (i % 4),
              d: (i * 0.43) % 3.2,
            });
          var root = h("div", { class: P + "-recv" });
          root.appendChild(
            h("span", { class: P + "-recv-frame", "aria-hidden": "true" }),
          );
          SP.forEach(function (p) {
            root.appendChild(
              h("i", {
                class: P + "-star",
                "aria-hidden": "true",
                style:
                  "left:" +
                  p.x +
                  "%;top:" +
                  p.y +
                  "%;width:" +
                  p.s +
                  "px;height:" +
                  p.s +
                  "px;animation-delay:" +
                  p.d +
                  "s",
              }),
            );
          });
          var bloom = CFG.bloomImg || "kamal-flower.webp";
          root.appendChild(
            h("img", {
              class: P + "-bloom " + P + "-bloom-a",
              src: U("images/" + bloom),
              alt: "",
              "aria-hidden": "true",
              draggable: "false",
            }),
          );
          root.appendChild(
            h("img", {
              class: P + "-bloom " + P + "-bloom-b",
              src: U("images/" + bloom),
              alt: "",
              "aria-hidden": "true",
              draggable: "false",
            }),
          );
          root.appendChild(
            h("div", { class: P + "-recv-body" }, [
              h("p", { class: P + "-recv-kicker" }, r.kicker),
              h("h3", { class: P + "-recv-title" }, r.title),
              h("span", { class: P + "-recv-rule", "aria-hidden": "true" }),
              h("p", { class: P + "-recv-date" }, r.dateLabel),
              h("p", { class: P + "-recv-line" }, r.time),
              h("p", { class: P + "-recv-line" }, r.place),
            ]),
          );
          el.appendChild(root);
          var io = new IntersectionObserver(
            function (es) {
              if (es[0].isIntersecting) {
                root.classList.add("is-in");
                io.disconnect();
              }
            },
            { threshold: 0.25 },
          );
          io.observe(root);
          COMPCLEAN.push(function () {
            io.disconnect();
          });
        };

        /* ----- closing ----- */
        COMPS.closing = function (n, el) {
          var c = W.closing;
          var kids = [
            h("img", {
              src: U("svg/" + (CFG.closingEmblem || "emblem.svg")),
              alt: "",
              "aria-hidden": "true",
              width: 34,
              height: 47,
              draggable: "false",
            }),
            h("h3", {}, c.line),
          ];
          if (c.families) kids.push(h("p", {}, c.families));
          if (c.wishes) kids.push(h("p", { class: P + "-close-w" }, c.wishes));
          var nm = (c.names || [])
            .map(function (x) {
              return String(x).trim();
            })
            .filter(Boolean);
          var joined =
            nm.length <= 1
              ? nm[0] || ""
              : nm.slice(0, -1).join(", ") + " & " + nm[nm.length - 1];
          if (joined) kids.push(h("p", { class: P + "-close-n" }, joined));
          el.appendChild(h("div", { class: P + "-close" }, kids));
        };

        /* ----- pull-to-reveal invitation scroll ----- */
        var GOLD = CFG.gold || "#C98A2B",
          PETALS = CFG.petals || [
            "#F2B544",
            "#E09A3E",
            "#FFFFFF",
            "#A9C7DE",
            "#C98A2B",
          ];
        COMPS.pullScroll = function (n, el) {
          var root = h("div", { class: P + "-scroll" });
          var box = { w: n.b[2], h: n.b[3] },
            open = false,
            touched = false,
            sheetH = 0,
            natH = 0,
            cancelAnim = null;
          var u = Math.min(1.3, Math.max(0.85, box.w / 300));
          root.style.setProperty("--u", u);
          var rod = h(
            "div",
            { class: P + "-rod", style: "height:" + 24 * u + "px" },
            [
              h("i", { class: P + "-cap", style: "left:" + -4 * u + "px" }),
              h("i", { class: P + "-cap", style: "right:" + -4 * u + "px" }),
            ],
          );
          var sheet = h("div", {
            class: P + "-sheet",
            id: P + "-sheet",
            "aria-hidden": "true",
            style: "height:0px",
          });
          var wd = W.wedding,
            cp = W.couple,
            countEl = h(
              "p",
              { class: P + "-s-count", "aria-live": "off" },
              " ",
            );
          var calBtn = h("button", {
            type: "button",
            class: P + "-pill " + P + "-pill-solid",
            tabindex: "-1",
            html: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M12 14v4M10 16h4"/></svg> Add to calendar',
          });
          calBtn.addEventListener("click", function () {
            downloadIcs(
              [
                {
                  uid: slug(cp.groom.name + "-" + cp.bride.name + "-vivah"),
                  title:
                    "Wedding of " + cp.groom.name + " and " + cp.bride.name,
                  startISO: wd.startISO,
                  endISO: wd.endISO,
                  location: wd.venueName + ", " + wd.address,
                  description: W.invitationLine + ".",
                },
              ],
              "wedding.ics",
            );
          });
          var paper = h("div", { class: P + "-paper" }, [
            h("p", { class: P + "-s-kicker" }, "Save the Date"),
            h("p", { class: P + "-s-invite" }, W.invitationLine + "."),
            h("p", { class: P + "-s-parents" }, [
              h("b", {}, cp.groom.name),
              " " + cp.groom.relation + " " + cp.groom.parents,
            ]),
            h("p", { class: P + "-s-parents" }, [
              h("b", {}, cp.bride.name),
              " " + cp.bride.relation + " " + cp.bride.parents,
            ]),
            h("span", { class: P + "-s-rule", "aria-hidden": "true" }),
            h("p", { class: P + "-s-date" }, wd.dateLabel),
            h("p", { class: P + "-s-venue" }, [
              h("b", {}, wd.venueName),
              h("br"),
              wd.address,
            ]),
            countEl,
            h("div", { class: P + "-s-actions" }, [calBtn]),
          ]);
          sheet.appendChild(paper);
          sheet.appendChild(
            h("span", { class: P + "-sheet-shade", "aria-hidden": "true" }),
          );
          var roller = h(
            "div",
            { class: P + "-roller", style: "height:" + 40 * u + "px" },
            [
              h("i", { class: P + "-cap", style: "left:" + -2 * u + "px" }),
              h("i", { class: P + "-cap", style: "right:" + -2 * u + "px" }),
            ],
          );
          var tassel = h("button", {
            type: "button",
            class: P + "-tassel",
            "aria-expanded": "false",
            "aria-controls": P + "-sheet",
            "aria-label": "Pull the tassel to unroll the invitation scroll",
            style: "height:" + 70 * u + "px;width:" + 54 * u + "px",
          });
          tassel.appendChild(
            h("span", {
              "aria-hidden": "true",
              style:
                "position:absolute;left:-22px;right:-22px;top:-14px;bottom:-14px",
            }),
          );
          var tc = CFG.tassel || {
            cord: GOLD,
            knot: "#E09A3E",
            body: "#F2A33C",
            stroke: "#C97A18",
          };
          tassel.innerHTML =
            '<svg viewBox="0 0 54 70" width="100%" height="100%" aria-hidden="true"><line x1="27" y1="0" x2="27" y2="26" stroke="' +
            tc.cord +
            '" stroke-width="2.4"/><circle cx="27" cy="29" r="5" fill="' +
            tc.knot +
            '" stroke="' +
            tc.cord +
            '"/><path d="M27 34c-9 0-12 9-11 18 1 6 3 12 5 16h12c2-4 4-10 5-16 1-9-2-18-11-18z" fill="' +
            tc.body +
            '" stroke="' +
            tc.stroke +
            '" stroke-width="1.4"/>' +
            [18, 23, 28, 33, 38]
              .map(function (x) {
                return (
                  '<path d="M' +
                  x +
                  ' 46v22" stroke="' +
                  tc.stroke +
                  '" stroke-width="1" opacity=".6"/>'
                );
              })
              .join("") +
            "</svg>";
          var finger = h("span", {
            class: P + "-finger",
            "aria-hidden": "true",
            html:
              '<svg viewBox="0 0 24 24" width="' +
              26 * u +
              '" height="' +
              26 * u +
              '" fill="#F4F8FC" stroke="#1D2740" stroke-width="1.4" stroke-linejoin="round"><path d="M9 11V5a1.6 1.6 0 0 1 3.2 0v5l3 .7a2 2 0 0 1 1.6 2l-.4 5.4A3 3 0 0 1 13.4 21H11a3 3 0 0 1-2.4-1.2L5.8 16a1.5 1.5 0 0 1 2.3-1.9L9 15z"/></svg><em>Pull</em>',
          });
          tassel.appendChild(finger);
          var nextEl = h(
            "div",
            { class: P + "-next", style: "height:" + 78 * u + "px" },
            [
              h("p", {}, CFG.nextText || "On the following events"),
              svgEl(
                '<svg width="' +
                  20 * u +
                  '" height="' +
                  20 * u +
                  '" viewBox="0 0 24 24" fill="none" stroke="#1B2440" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="' +
                  P +
                  '-chev"><path d="M6 9l6 6 6-6"/></svg>',
              ),
            ],
          );
          [rod, sheet, roller, tassel, nextEl].forEach(function (x) {
            root.appendChild(x);
          });
          el.appendChild(root);
          var target = new Date(wd.startISO).getTime();
          var tick = function () {
            var ms = Math.max(0, target - Date.now());
            var d = Math.floor(ms / 86400000),
              hr = Math.floor((ms % 86400000) / 3600000),
              mn = Math.floor((ms % 3600000) / 60000),
              sc = Math.floor((ms % 60000) / 1000);
            countEl.textContent =
              d + " days \u00b7 " + hr + " hrs \u00b7 " + mn + " min \u00b7 " + sc + " sec";
            if (ms <= 0 && cid) {
              clearInterval(cid);
              cid = null;
            }
          };
          var cid = null;
          tick();
          if (target > Date.now()) cid = setInterval(tick, 1000);
          var measure = function () {
            natH = paper.offsetHeight;
          };
          var ro = new ResizeObserver(measure);
          ro.observe(paper);
          measure();
          var max = function () {
            return natH || 400 * u;
          };
          function setSheet(v) {
            sheetH = v;
            sheet.style.height = v + "px";
            setShift(v);
          }
          function settle(to) {
            if (cancelAnim) cancelAnim();
            cancelAnim = tweenTo(
              sheetH,
              to,
              reduced ? 10 : 850,
              [0.2, 0.8, 0.2, 1],
              setSheet,
            );
            var now = to > 0;
            open = now;
            tassel.setAttribute("aria-expanded", String(now));
            sheet.setAttribute("aria-hidden", String(!now));
            calBtn.tabIndex = now ? 0 : -1;
            tassel.setAttribute(
              "aria-label",
              now
                ? "Roll up the invitation scroll"
                : "Pull the tassel to unroll the invitation scroll",
            );
            if (now && !reduced) burstNow();
          }
          function burstNow() {
            var b = h("span", { class: P + "-burst", "aria-hidden": "true" });
            for (var k = 0; k < 30; k++) {
              var a = (k / 30) * Math.PI * 2 + Math.random() * 0.4,
                r = 90 + Math.random() * 170;
              var it = h("i", {
                style:
                  "--dx:" +
                  Math.cos(a) * r * u +
                  "px;--dy:" +
                  (Math.sin(a) * r * 0.8 - 40) * u +
                  "px;--rot:" +
                  (Math.random() * 540 - 270) +
                  "deg;background:" +
                  PETALS[k % PETALS.length] +
                  ";animation-delay:" +
                  Math.random() * 0.12 +
                  "s",
              });
              b.appendChild(it);
            }
            root.appendChild(b);
            setTimeout(function () {
              b.remove();
            }, 1900);
          }
          var g = { id: -1, y0: 0, h0: 0, moved: false, t0: 0 };
          var dragEls = [tassel, roller];
          roller.style.touchAction = "none";
          roller.style.cursor = "grab";
          roller.style.pointerEvents = "auto";
          var downH = function (e) {
            try {
              e.currentTarget.setPointerCapture(e.pointerId);
            } catch (x) {}
            g = {
              id: e.pointerId,
              y0: e.clientY,
              h0: sheetH,
              moved: false,
              t0: performance.now(),
            };
            touched = true;
            finger.style.display = "none";
            if (cancelAnim) cancelAnim();
          };
          dragEls.forEach(function (d) {
            d.addEventListener("pointerdown", downH);
          });
          var moveH = function (e) {
            if (g.id !== e.pointerId) return;
            var dyV = e.clientY - g.y0;
            if (Math.abs(dyV) > 6) g.moved = true;
            /* the paper follows the finger at 1.6x so a short pull already shows a clear preview */
            if (g.moved)
              setSheet(Math.max(0, Math.min(max(), g.h0 + (dyV / zoom) * 1.6)));
          };
          dragEls.forEach(function (d) {
            d.addEventListener("pointermove", moveH);
          });
          var up = function (e) {
            if (g.id !== e.pointerId) return;
            g.id = -1;
            if (!g.moved) return settle(sheetH > max() * 0.5 ? 0 : max());
            /* a deliberate pull (more than 24 px, or a quick flick) always finishes; it never snaps back */
            var dyV = e.clientY - g.y0,
              v = dyV / Math.max(1, performance.now() - g.t0);
            if (g.h0 > 0) settle(dyV < -24 || v < -0.35 ? 0 : max());
            else settle(dyV > 24 || v > 0.35 ? max() : 0);
          };
          dragEls.forEach(function (d) {
            d.addEventListener("pointerup", up);
            d.addEventListener("pointercancel", up);
          });
          tassel.addEventListener("keydown", function (e) {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              touched = true;
              finger.style.display = "none";
              settle(sheetH > max() * 0.5 ? 0 : max());
            }
          });
          window.__pullScroll = {
            settle: function (o2) {
              settle(o2 ? max() : 0);
            },
          };
          COMPCLEAN.push(function () {
            clearInterval(cid);
            ro.disconnect();
            if (cancelAnim) cancelAnim();
            S = 0;
          });
        };

        /* ======================= SNOW ENGINE ======================= */
        function makeSprite(size, kind) {
          var c = document.createElement("canvas");
          c.width = c.height = size;
          var g = c.getContext("2d"),
            m = size / 2;
          if (kind === "soft") {
            var gr = g.createRadialGradient(m, m, 0, m, m, m);
            gr.addColorStop(0, "rgba(255,255,255,.95)");
            gr.addColorStop(0.45, "rgba(250,253,255,.55)");
            gr.addColorStop(0.8, "rgba(205,224,245,.18)");
            gr.addColorStop(1, "rgba(205,224,245,0)");
            g.fillStyle = gr;
            g.fillRect(0, 0, size, size);
          } else {
            g.beginPath();
            g.arc(m, m, m * 0.62, 0, Math.PI * 2);
            g.fillStyle = "rgba(255,255,255,.97)";
            g.fill();
            g.lineWidth = Math.max(1, size * 0.07);
            g.strokeStyle = "rgba(110,145,190,.42)";
            g.stroke();
          }
          return c;
        }
        function SnowEngine(canvas, o) {
          this.canvas = canvas;
          this.o = o;
          this.ctx = canvas.getContext("2d", { alpha: true });
          this.flakes = [];
          this.w = 0;
          this.h = 0;
          this.dpr = 1;
          this.raf = 0;
          this.last = 0;
          this.t = 0;
          this.quality = 1;
          this.slow = 0;
          this.intensity = 1;
          this.scrollVel = 0;
          this.lastScroll = 0;
          this.prevScroll = 0;
          this.px = -9999;
          this.py = -9999;
          this.gust = { x: -2000, active: 0, dir: 1, strength: 0, next: 6 };
          this.reduced = false;
          var sprites = o.sprites || SPRITES();
          this.sprites = sprites;
        }
        var SPRITE_CACHE = null;
        function SPRITES() {
          if (!SPRITE_CACHE)
            SPRITE_CACHE = {
              soft: makeSprite(64, "soft"),
              crisp: makeSprite(32, "crisp"),
            };
          return SPRITE_CACHE;
        }
        SnowEngine.prototype.resize = function (w, h2, dpr) {
          this.w = w;
          this.h = h2;
          this.dpr = Math.min(dpr, 2);
          this.canvas.width = Math.round(w * this.dpr);
          this.canvas.height = Math.round(h2 * this.dpr);
          this.canvas.style.width = w + "px";
          this.canvas.style.height = h2 + "px";
          this.seed();
          if (this.reduced) this.drawStatic();
        };
        SnowEngine.prototype.seed = function () {
          var n = this.o.count,
            bw = this.o.bands || [0.1, 0.3, 0.6],
            size = this.o.size || 1,
            self = this;
          this.flakes = [];
          for (var i = 0; i < n; i++) {
            var u = Math.random(),
              band = u < bw[0] ? 0 : u < bw[0] + bw[1] ? 1 : 2;
            var z =
              band === 0
                ? 0.75 + Math.random() * 0.25
                : band === 1
                  ? 0.4 + Math.random() * 0.3
                  : 0.08 + Math.random() * 0.25;
            var r =
              (band === 0
                ? 3.6 + Math.random() * 3.6
                : band === 1
                  ? 1.5 + Math.random() * 1.2
                  : 0.7 + Math.random() * 0.7) * size;
            this.flakes.push({
              x: Math.random() * this.w,
              y: Math.random() * this.h,
              z: z,
              r: r,
              ph: Math.random() * 6.283,
              sp: 0.6 + Math.random() * 0.8,
              a: band === 0 ? 0.55 : band === 1 ? 0.85 : 0.75,
              band: band,
            });
          }
          this.flakes.sort(function (a, b) {
            return a.z - b.z;
          });
        };
        SnowEngine.prototype.setIntensity = function (v) {
          this.intensity = v;
        };
        SnowEngine.prototype.setPointer = function (x, y) {
          this.px = x;
          this.py = y;
        };
        SnowEngine.prototype.setScroll = function (y) {
          this.lastScroll = y;
        };
        SnowEngine.prototype.start = function () {
          var self = this;
          if (this.reduced) return this.drawStatic();
          if (this.raf) return;
          this.last = performance.now();
          var loop = function (now) {
            self.raf = requestAnimationFrame(loop);
            var dt = Math.min(0.05, (now - self.last) / 1000);
            self.last = now;
            self.step(dt);
          };
          this.raf = requestAnimationFrame(loop);
        };
        SnowEngine.prototype.stop = function () {
          cancelAnimationFrame(this.raf);
          this.raf = 0;
        };
        SnowEngine.prototype.destroy = function () {
          this.stop();
        };
        SnowEngine.prototype.step = function (dt) {
          if (dt <= 0) return;
          this.t += dt;
          var t = this.t;
          if (dt > 0.024) this.slow++;
          else this.slow = Math.max(0, this.slow - 1);
          if (this.slow > 24) {
            this.quality = Math.max(0.35, this.quality * 0.85);
            this.slow = 0;
          }
          var sv = (this.lastScroll - this.prevScroll) / dt;
          this.prevScroll = this.lastScroll;
          this.scrollVel += (sv - this.scrollVel) * Math.min(1, dt * 6);
          var turb = this.o.turbulence != null ? this.o.turbulence : 1,
            g = this.gust;
          g.next -= dt;
          if (g.next <= 0 && !g.active) {
            g.active = 1;
            g.dir = Math.random() < 0.7 ? 1 : -1;
            g.x = g.dir > 0 ? -300 : this.w + 300;
            g.strength = (60 + Math.random() * 70) * turb;
            g.next = 7 + Math.random() * 9;
          }
          if (g.active) {
            g.x += g.dir * 520 * dt;
            if (g.x < -400 || g.x > this.w + 400) g.active = 0;
          }
          var ctx = this.ctx;
          ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
          ctx.clearRect(0, 0, this.w, this.h);
          var active = Math.min(
            this.flakes.length,
            Math.round(
              this.flakes.length *
                Math.min(1.25, this.intensity) *
                this.quality,
            ),
          );
          var fall = this.o.fall != null ? this.o.fall : 70,
            drift = this.o.drift != null ? this.o.drift : 14,
            streak = this.o.scrollStreak != null ? this.o.scrollStreak : 0.35,
            pr = this.o.pointerRadius || 0;
          var base = (0.55 + 0.45 * Math.sin(t * 0.17)) * drift,
            stride = this.flakes.length / Math.max(1, active);
          var rise = this.o.rise ? -1 : 1,
            sway = this.o.sway != null ? this.o.sway : 1;
          for (var k = 0; k < active; k++) {
            var f =
              this.flakes[
                Math.min(this.flakes.length - 1, Math.floor(k * stride))
              ];
            var sx = f.x * 0.0042,
              sy = f.y * 0.0038;
            var wx =
              Math.sin(sy * 1.7 + t * 0.35 + f.ph * 0.05) +
              0.6 * Math.sin(sy * 3.1 - t * 0.5 + sx);
            var wy =
              Math.cos(sx * 1.9 - t * 0.3) * 0.5 +
              0.3 * Math.cos(sx * 3.3 + sy * 2.0 + t * 0.4);
            var vx =
              base * (0.5 + f.z) +
              wx * 22 * turb * (0.4 + f.z) * sway +
              Math.sin(t * f.sp + f.ph) * 9 * (0.3 + f.z);
            var vy =
              rise * (fall * (0.28 + f.z * 0.9) * f.sp * 0.9) + wy * 12 * turb;
            if (g.active) {
              var d = (f.x - g.x) / 260,
                gg = Math.exp(-d * d);
              vx += g.dir * g.strength * gg * (0.4 + f.z);
              vy -= g.strength * 0.18 * gg * (0.4 + f.z);
            }
            vy -= this.scrollVel * streak * (0.12 + f.z * 0.55);
            if (pr) {
              var dx = f.x - this.px,
                dy = f.y - this.py,
                d2 = dx * dx + dy * dy;
              if (d2 < pr * pr) {
                var dd = Math.sqrt(d2) + 0.001,
                  p = (1 - dd / pr) * 260 * (0.3 + f.z);
                vx += (dx / dd) * p;
                vy += (dy / dd) * p;
              }
            }
            f.x += vx * dt;
            f.y += vy * dt;
            if (f.rs !== undefined) f.rot += f.rs * dt * (0.5 + f.z);
            var m = 40;
            if (f.y > this.h + m) {
              f.y = -m;
              f.x = Math.random() * this.w;
            } else if (f.y < -m * 2) {
              f.y = this.h + m;
              f.x = Math.random() * this.w;
            }
            if (f.x > this.w + m) f.x = -m;
            else if (f.x < -m) f.x = this.w + m;
            this.draw(f);
          }
        };
        SnowEngine.prototype.draw = function (f) {
          var ctx = this.ctx,
            near = f.band === 0,
            spr = near ? this.sprites.soft : this.sprites.crisp,
            s = f.r * (near ? 2.6 : 2.1);
          ctx.globalAlpha = f.a * (near ? 0.9 : 1);
          ctx.drawImage(spr, f.x - s / 2, f.y - s / 2, s, s);
        };
        SnowEngine.prototype.drawStatic = function () {
          var ctx = this.ctx;
          ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
          ctx.clearRect(0, 0, this.w, this.h);
          var n = Math.min(this.flakes.length, 90);
          for (var i = 0; i < n; i++)
            this.draw(
              this.flakes[i * Math.floor(this.flakes.length / n)] ||
                this.flakes[i],
            );
          ctx.globalAlpha = 1;
        };
        window.SnowEngine = SnowEngine;

        /* ----- petal engine (marigold / rose petals + gold sparkles) : same simulation as the snow engine, different sprites ----- */
        var PETAL_CELLS = 8;
        function makePetalSprite(size, kind) {
          var c = document.createElement("canvas");
          c.width = c.height = size;
          var g = c.getContext("2d"),
            m = size / 2;
          var gr = g.createRadialGradient(m, m, 0, m, m, m);
          if (kind === "glow") {
            gr.addColorStop(0, "rgba(255,236,190,.9)");
            gr.addColorStop(0.5, "rgba(255,196,96,.35)");
            gr.addColorStop(1, "rgba(255,170,60,0)");
          } else {
            gr.addColorStop(0, "rgba(255,248,220,1)");
            gr.addColorStop(0.35, "rgba(255,205,110,.85)");
            gr.addColorStop(1, "rgba(235,160,50,0)");
          }
          g.fillStyle = gr;
          g.fillRect(0, 0, size, size);
          if (kind === "gold") {
            g.strokeStyle = "rgba(255,240,200,.9)";
            g.lineWidth = Math.max(1, size * 0.06);
            g.beginPath();
            g.moveTo(m, size * 0.08);
            g.lineTo(m, size * 0.92);
            g.moveTo(size * 0.08, m);
            g.lineTo(size * 0.92, m);
            g.stroke();
          }
          return c;
        }
        var PETAL_IMG = null,
          PETAL_SPR = null;
        function PetalEngine(canvas, o) {
          SnowEngine.call(this, canvas, o);
          if (!PETAL_SPR)
            PETAL_SPR = {
              glow: makePetalSprite(64, "glow"),
              gold: makePetalSprite(32, "gold"),
            };
          this.sprites = PETAL_SPR;
          var self = this;
          if (!PETAL_IMG) {
            PETAL_IMG = new Image();
            PETAL_IMG.src = U("images/petals.webp");
          }
          this.petals = PETAL_IMG;
          if (!PETAL_IMG.complete)
            PETAL_IMG.addEventListener("load", function () {
              if (self.reduced) self.drawStatic();
            });
        }
        PetalEngine.prototype = Object.create(SnowEngine.prototype);
        PetalEngine.prototype.constructor = PetalEngine;
        PetalEngine.prototype.seed = function () {
          var n = this.o.count,
            bw = this.o.bands || [0.1, 0.3, 0.6],
            size = this.o.size || 1;
          this.flakes = [];
          for (var i = 0; i < n; i++) {
            var u = Math.random(),
              band = u < bw[0] ? 0 : u < bw[0] + bw[1] ? 1 : 2;
            var z =
              band === 0
                ? 0.75 + Math.random() * 0.25
                : band === 1
                  ? 0.4 + Math.random() * 0.3
                  : 0.08 + Math.random() * 0.25;
            var r =
              (band === 0
                ? 3.6 + Math.random() * 2.4
                : band === 1
                  ? 2.0 + Math.random() * 1.2
                  : 0.9 + Math.random() * 0.8) * size;
            this.flakes.push({
              x: Math.random() * this.w,
              y: Math.random() * this.h,
              z: z,
              r: r,
              ph: Math.random() * 6.283,
              sp: 0.6 + Math.random() * 0.8,
              a: band === 0 ? 0.92 : band === 1 ? 0.9 : 0.8,
              band: band,
              pi: Math.floor(Math.random() * PETAL_CELLS),
              rot: Math.random() * 6.283,
              rs: (Math.random() - 0.5) * 2.4,
            });
          }
          this.flakes.sort(function (a, b) {
            return a.z - b.z;
          });
        };
        PetalEngine.prototype.draw = function (f) {
          var ctx = this.ctx;
          if (f.band === 2) {
            var tw = 0.55 + 0.45 * Math.sin(this.t * 2.2 + f.ph * 3),
              s = f.r * 5;
            ctx.globalAlpha = f.a * tw;
            ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            ctx.drawImage(this.sprites.gold, f.x - s / 2, f.y - s / 2, s, s);
            return;
          }
          var sz = f.r * (f.band === 0 ? 6.2 : 4.6);
          ctx.globalAlpha = f.a;
          var c = Math.cos(f.rot) * this.dpr,
            sn = Math.sin(f.rot) * this.dpr,
            flip = 0.65 + 0.35 * Math.abs(Math.cos(f.rot * 1.7 + f.ph));
          ctx.setTransform(
            c,
            sn,
            -sn * flip,
            c * flip,
            f.x * this.dpr,
            f.y * this.dpr,
          );
          if (this.petals && this.petals.complete && this.petals.naturalWidth) {
            var cw = this.petals.naturalWidth / PETAL_CELLS;
            ctx.drawImage(
              this.petals,
              f.pi * cw,
              0,
              cw,
              this.petals.naturalHeight,
              -sz / 2,
              -sz / 2,
              sz,
              sz,
            );
          } else {
            ctx.fillStyle =
              f.pi % 3 === 0
                ? "#F2A63B"
                : f.pi % 3 === 1
                  ? "#EFB6BE"
                  : "#FFF1D6";
            ctx.beginPath();
            ctx.ellipse(0, 0, sz * 0.35, sz * 0.22, 0, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        };

        Engine = CFG.particles === "petals" ? PetalEngine : SnowEngine;
        /* ----- global snow field ----- */
        var CURVE = [
          [0, 0.5],
          [0.08, 0.6],
          [0.16, 0.8],
          [0.3, 0.85],
          [0.42, 0.5],
          [0.55, 0.55],
          [0.62, 1.0],
          [0.72, 0.95],
          [0.82, 0.65],
          [0.92, 1.0],
          [0.96, 1.3],
          [1, 1.1],
        ];
        function intensityAt(p) {
          for (var i = 1; i < CURVE.length; i++)
            if (p <= CURVE[i][0]) {
              var a = CURVE[i - 1],
                b = CURVE[i];
              return (
                a[1] +
                ((b[1] - a[1]) * (p - a[0])) / Math.max(1e-6, b[0] - a[0])
              );
            }
          return CURVE[CURVE.length - 1][1];
        }
        function snowField() {
          var canvas = h("canvas", {
            "aria-hidden": "true",
            "data-layer":
              CFG.particles === "petals" ? "fx-petal-field" : "fx-snow-field",
            style:
              "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:40",
          });
          document.body.appendChild(canvas);
          var area = window.innerWidth * window.innerHeight,
            fc = CFG.fieldCount || {
              min: 260,
              max: 1400,
              div: 1000,
              touchDiv: 950,
            },
            count = Math.round(
              Math.min(
                fc.max,
                Math.max(fc.min, area / (touchPrimary ? fc.touchDiv : fc.div)),
              ),
            );
          var eng = new Engine(
            canvas,
            Object.assign(
              {
                count: count,
                size: touchPrimary ? 0.9 : 1,
                fall: 78,
                drift: 15,
                turbulence: 1,
                scrollStreak: reduced ? 0 : 0.35,
                pointerRadius: touchPrimary ? 0 : 110,
              },
              CFG.field || {},
            ),
          );
          eng.reduced = reduced;
          var fit = function () {
            eng.resize(
              window.innerWidth,
              window.innerHeight,
              window.devicePixelRatio || 1,
            );
          };
          fit();
          var onScroll = function () {
            var max = Math.max(
              1,
              document.documentElement.scrollHeight - window.innerHeight,
            );
            eng.setScroll(window.scrollY);
            eng.setIntensity(intensityAt(window.scrollY / max));
          };
          onScroll();
          window.addEventListener("resize", fit);
          window.addEventListener("scroll", onScroll, { passive: true });
          window.addEventListener(
            "pointermove",
            function (e) {
              eng.setPointer(e.clientX, e.clientY);
            },
            { passive: true },
          );
          window.addEventListener("pointerleave", function () {
            eng.setPointer(-9999, -9999);
          });
          document.addEventListener("visibilitychange", function () {
            document.hidden ? eng.stop() : eng.start();
          });
          eng.start();
        }

        /* ----- cursor sparkle ----- */
        function cursorSparkle() {
          if (!finePointer || reduced) return;
          var canvas = h("canvas", {
            "aria-hidden": "true",
            "data-layer": "fx-cursor-sparkle",
            style: "position:fixed;inset:0;pointer-events:none;z-index:41",
          });
          document.body.appendChild(canvas);
          var ctx = canvas.getContext("2d"),
            dpr = Math.min(window.devicePixelRatio || 1, 2),
            w = 0,
            hh = 0,
            raf = 0,
            last = 0,
            lx = -1,
            ly = -1,
            acc = 0,
            ps = [];
          var fit = function () {
            w = window.innerWidth;
            hh = window.innerHeight;
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(hh * dpr);
            canvas.style.width = w + "px";
            canvas.style.height = hh + "px";
          };
          fit();
          window.addEventListener("resize", fit);
          var star = function (x, y, r, rot) {
            ctx.beginPath();
            for (var i = 0; i < 8; i++) {
              var a = rot + (i * Math.PI) / 4,
                rr = i % 2 ? r * 0.28 : r;
              ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
            }
            ctx.closePath();
          };
          var frameS = function (now) {
            var dt = Math.min(0.05, (now - last) / 1000 || 0.016);
            last = now;
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            ctx.clearRect(0, 0, w, hh);
            for (var i = ps.length - 1; i >= 0; i--) {
              var p = ps[i];
              p.life += dt;
              if (p.life >= p.max) {
                ps.splice(i, 1);
                continue;
              }
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              p.vy += 38 * dt;
              p.rot += p.spin * dt;
              var t = p.life / p.max,
                a = (1 - t) * (1 - t);
              ctx.globalAlpha = a;
              ctx.shadowBlur = 8;
              ctx.shadowColor = p.hue
                ? "rgba(242,181,68,.9)"
                : CFG.sparkleB || "rgba(169,199,222,.95)";
              ctx.fillStyle = p.hue ? "#FFE3A0" : "#FFFFFF";
              star(p.x, p.y, p.size * (1 - t * 0.5), p.rot);
              ctx.fill();
            }
            ctx.globalAlpha = 1;
            if (ps.length) raf = requestAnimationFrame(frameS);
            else {
              raf = 0;
              ctx.clearRect(0, 0, w, hh);
            }
          };
          window.addEventListener(
            "pointermove",
            function (e) {
              if (e.pointerType && e.pointerType !== "mouse") return;
              if (lx >= 0) acc += Math.hypot(e.clientX - lx, e.clientY - ly);
              lx = e.clientX;
              ly = e.clientY;
              while (acc > 26 && ps.length < 60) {
                acc -= 26;
                ps.push({
                  x: lx + (Math.random() - 0.5) * 8,
                  y: ly + (Math.random() - 0.5) * 8,
                  vx: (Math.random() - 0.5) * 34,
                  vy: -8 + Math.random() * 12,
                  life: 0,
                  max: 0.55 + Math.random() * 0.5,
                  size: 3 + Math.random() * 3.5,
                  hue: Math.random() < 0.3 ? 1 : 0,
                  rot: Math.random() * 3,
                  spin: (Math.random() - 0.5) * 4,
                });
              }
              if (!raf && ps.length) {
                last = performance.now();
                raf = requestAnimationFrame(frameS);
              }
            },
            { passive: true },
          );
        }

        /* ----- ambience: wind + music ----- */
        function ambience() {
          var fades = {};
          function fade(a, key, to, ms, done) {
            if (!a) return;
            cancelAnimationFrame(fades[key]);
            var from = a.volume,
              t0 = performance.now();
            var step = function (now) {
              var k = Math.min(1, (now - t0) / ms);
              a.volume = Math.max(0, Math.min(1, from + (to - from) * k));
              if (k < 1) fades[key] = requestAnimationFrame(step);
              else if (done) done();
            };
            fades[key] = requestAnimationFrame(step);
          }
          var base = (W.ambience && W.ambience.windVolume) || 0.08,
            musicVol = (W.music && W.music.volume) || 0.45;
          var wind = new Audio(U("audio/wind-soft.mp3"));
          wind.loop = true;
          wind.volume = 0;
          wind.preload = "auto";
          var started = false;
          var evs = ["pointerdown", "touchend", "keydown", "click"];
          var detach = function () {
            evs.forEach(function (e) {
              window.removeEventListener(e, start);
            });
          };
          function start() {
            if (started) return;
            wind
              .play()
              .then(function () {
                started = true;
                fade(wind, "wind", base, 5000);
                detach();
              })
              .catch(function () {});
          }
          evs.forEach(function (e) {
            window.addEventListener(e, start, { passive: true });
          });
          document.addEventListener("visibilitychange", function () {
            if (document.hidden) wind.pause();
            else if (started) wind.play().catch(function () {});
          });
          if (W.music && W.music.src) {
            var mus = new Audio(U(W.music.src));
            mus.loop = true;
            mus.volume = 0;
            mus.preload = "none";
            var playing = false,
              muted = false;
            var cap = h("div", {
              class: P + "-music",
              "data-layer": "fx-music",
              role: "group",
              "aria-label": "Music",
            });
            var play = h("button", {
              type: "button",
              "aria-pressed": "false",
              "aria-label": "Play the music",
              title: W.music.title || "Our song",
            });
            var playSvg =
                '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
              pauseSvg =
                '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
            play.innerHTML = playSvg;
            var muteBtn = h("button", {
              type: "button",
              "aria-pressed": "false",
              "aria-label": "Mute the music",
              style: "display:none",
            });
            var mutedSvg =
                '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/>',
              onSvg =
                mutedSvg +
                '<path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
              offSvg = mutedSvg + '<path d="M17 9l5 6M22 9l-5 6"/></svg>';
            muteBtn.innerHTML = onSvg;
            play.addEventListener("click", function () {
              if (!playing) {
                mus.muted = muted;
                mus
                  .play()
                  .then(function () {
                    playing = true;
                    play.innerHTML = pauseSvg;
                    play.setAttribute("aria-pressed", "true");
                    play.setAttribute("aria-label", "Pause the music");
                    muteBtn.style.display = "";
                    fade(mus, "music", musicVol, 2500);
                    fade(wind, "wind", base * 0.5, 1500);
                  })
                  .catch(function () {});
              } else {
                playing = false;
                play.innerHTML = playSvg;
                play.setAttribute("aria-pressed", "false");
                play.setAttribute("aria-label", "Play the music");
                muteBtn.style.display = "none";
                fade(mus, "music", 0, 1200, function () {
                  mus.pause();
                });
                fade(wind, "wind", base, 2500);
              }
            });
            muteBtn.addEventListener("click", function () {
              muted = !muted;
              mus.muted = muted;
              muteBtn.innerHTML = muted ? offSvg : onSvg;
              muteBtn.setAttribute("aria-pressed", String(muted));
              muteBtn.setAttribute(
                "aria-label",
                muted ? "Unmute the music" : "Mute the music",
              );
            });
            cap.appendChild(play);
            cap.appendChild(muteBtn);
            document.body.appendChild(cap);
          } else if (W.music && W.music.youtube) {
            /* handled by site extras */
          }
        }

        /* ======================= HERO POLISH (from the prompt: components-spec "Hero polish routines") ======================= */
        function equalizeHeroNames() {
          var leaf = function (n) {
            var l = document.querySelector(
              '[data-layer="Hero Title — ' + n + '"]',
            );
            return l && l.querySelector("div,span");
          };
          if (!leaf("Groom") || !leaf("weds") || !leaf("Bride")) return;
          var top = function (el) {
            var y = 0;
            for (var e = el; e && e !== document.body; e = e.offsetParent)
              y += e.offsetTop;
            return y;
          };
          var c2d = document.createElement("canvas").getContext("2d");
          var ink = function (el) {
            var cs = getComputedStyle(el);
            c2d.font =
              cs.fontStyle +
              " " +
              cs.fontWeight +
              " " +
              cs.fontSize +
              " " +
              cs.fontFamily;
            var m = c2d.measureText(el.textContent.trim()),
              lh = parseFloat(cs.lineHeight) || el.offsetHeight;
            var base =
              top(el) +
              (lh - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 +
              m.fontBoundingBoxAscent;
            return {
              top: base - m.actualBoundingBoxAscent,
              bottom: base + m.actualBoundingBoxDescent,
              fs: parseFloat(cs.fontSize),
            };
          };
          ["Groom", "weds", "Bride"].forEach(function (n) {
            leaf(n).style.translate = "";
          });
          var a = ink(leaf("Groom")),
            b = ink(leaf("weds")),
            c = ink(leaf("Bride"));
          var T = 0.17 * a.fs,
            dB = a.bottom + T - b.top,
            dC = b.bottom + dB + T - c.top;
          leaf("weds").style.translate = "0 " + dB + "px";
          leaf("Bride").style.translate = "0 " + dC + "px";
        }
        function attachFlag() {
          var pole = document.querySelector('[data-layer="Corner Decoration"]'),
            flag = document.querySelector('[data-layer="Waving Flag"]');
          if (!pole || !flag) return;
          var img = pole.querySelector("img");
          if (!img) return;
          var go = function () {
            var nw = img.naturalWidth,
              nh = img.naturalHeight;
            if (!nw) return;
            var cv = document.createElement("canvas");
            cv.width = nw;
            cv.height = nh;
            var g = cv.getContext("2d", { willReadFrequently: true });
            g.drawImage(img, 0, 0);
            var d = g.getImageData(0, 0, nw, nh).data,
              rows = [];
            for (var y = 0; y < nh; y++) {
              var a = -1,
                b = -1;
              for (var x = 0; x < nw; x++)
                if (d[(y * nw + x) * 4 + 3] > 128) {
                  if (a < 0) a = x;
                  b = x;
                }
              if (a >= 0) rows.push({ a: a, b: b, w: b - a + 1 });
            }
            var ws = rows
                .map(function (r) {
                  return r.w;
                })
                .sort(function (p, q) {
                  return p - q;
                }),
              narrow = ws[Math.floor(ws.length * 0.3)];
            var mids = rows
              .filter(function (r) {
                return r.w <= narrow * 1.6;
              })
              .map(function (r) {
                return (r.a + r.b) / 2;
              })
              .sort(function (p, q) {
                return p - q;
              });
            var sx = mids[Math.floor(mids.length / 2)];
            var br = img.getBoundingClientRect(),
              fit = getComputedStyle(img).objectFit;
            var sc =
              fit === "fill"
                ? br.width / nw
                : fit === "cover"
                  ? Math.max(br.width / nw, br.height / nh)
                  : Math.min(br.width / nw, br.height / nh);
            var shaftX = br.left + (br.width - nw * sc) / 2 + sx * sc;
            var cloth = flag.querySelector("canvas") || flag;
            flag.style.translate = "";
            var t = 0;
            for (var i = 0; i < 6; i++) {
              flag.style.translate = t + "px 0";
              var err = shaftX - 2 - cloth.getBoundingClientRect().left;
              if (Math.abs(err) < 0.3) break;
              t += err;
            }
          };
          if (img.complete && img.naturalWidth) go();
          else img.addEventListener("load", go, { once: true });
        }
        function heroPolish() {
          try {
            equalizeHeroNames();
            attachFlag();
          } catch (e) {
            console.error(e);
          }
        }

        /* ======================= BOOT ======================= */
        window.__EXTRAS = window.__EXTRAS || [];
        function boot() {
          document.title = W.pageTitle || document.title;
          build();
          requestAnimationFrame(frame);
          snowField();
          cursorSparkle();
          ambience();
          if (CFG.minPx) {
            [500, 1500, 3500].forEach(function (ms) {
              setTimeout(bumpAll, ms);
            });
            if (document.fonts)
              document.fonts.ready.then(function () {
                setTimeout(bumpAll, 100);
              });
          }
          window.__EXTRAS.forEach(function (f) {
            try {
              f({ h: h, W: W, U: U, P: P, CFG: CFG, downloadIcs: downloadIcs });
            } catch (e) {
              console.error(e);
            }
          });
          var cur = pick().key + ":" + pick().z.toFixed(3),
            tm;
          window.addEventListener("resize", function () {
            clearTimeout(tm);
            tm = setTimeout(function () {
              var p = pick();
              if (p.key !== layoutKey) {
                S = 0;
                build();
              } else {
                zoom = p.z;
                stageEl.style.zoom = zoom;
                sizeHolder();
              }
              if (CFG.minPx) setTimeout(bumpAll, 400);
            }, 120);
          });
          heroPolish();
          if (document.fonts) document.fonts.ready.then(heroPolish);
          [1500, 4000, 8500].forEach(function (ms) {
            setTimeout(heroPolish, ms);
          });
          window.addEventListener("resize", function () {
            setTimeout(heroPolish, 250);
            setTimeout(heroPolish, 900);
          });
          window.__ready = true;
        }
        var fontsOk = Promise.resolve();
        if (document.fonts && document.fonts.load) {
          var fl = (CFG.fonts || []).map(function (f) {
            return document.fonts.load(f, "AaBb\u0905\u0915");
          });
          fontsOk = Promise.race([
            Promise.all(fl).catch(function () {}),
            new Promise(function (r) {
              setTimeout(r, 2500);
            }),
          ]);
        }
        fontsOk.then(boot);
      })();
