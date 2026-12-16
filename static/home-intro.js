/* Home intro: draws the club crest as an inline SVG (from window.PC_CREST, made by tools/crest_trace.py)
   and animates it, the welcome title and the lede in once per page load.

   The SVG uses currentColor, so CSS picks red or white per theme. The intro is pure rAF + inline styles:
   finish() removes every inline style, overlay and mask it added, so the end state is the static page.
   State lives on <html data-home-intro="pending|playing|done">; the head script sets "pending" on `/`
   so nothing flashes before the first frame. `homeIntroDone` keeps it to one run per page load. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const root = document.documentElement;
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  function el(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  /* A ring as two half-arcs starting at its top point. Both halves draw at once (dash period = half
     the length): the first continues the left lead-in along the top, the second the right one along
     the bottom, so the ring closes on both sides together. */
  function ringPath(c) {
    const t = c.cy - c.r, b = c.cy + c.r;
    return `M${c.cx} ${t}A${c.r} ${c.r} 0 0 1 ${c.cx} ${b}A${c.r} ${c.r} 0 0 1 ${c.cx} ${t}`;
  }

  function mount(host) {
    const C = window.PC_CREST;
    if (!host || !C) return null;
    const old = host.querySelector("svg.crest-svg");
    if (old) return old;
    const svg = el("svg", { class: "crest-svg", viewBox: C.viewBox, focusable: "false", "aria-hidden": "true" });
    const rings = el("g", { class: "cr-rings", fill: "none", stroke: "currentColor" }, svg);
    C.rings.forEach(c => el("path", { class: "cr-ring", d: ringPath(c), "stroke-width": c.w }, rings));
    const fill = el("g", { class: "cr-fill", fill: "currentColor", "fill-rule": "evenodd" }, svg);
    C.fills.forEach(d => el("path", { d }, fill));
    // The line stage strokes the real edges of the art: every fill contour except the first, which is
    // the inner-ring circle the evenodd compound starts from (crest_trace.py build()).
    const lines = el("g", { class: "cr-lines", fill: "none", stroke: "currentColor", "stroke-width": "1.6",
      "stroke-linecap": "round", "stroke-linejoin": "round" }, svg);
    C.fills.forEach(d => d.split(/(?=M)/).slice(1).forEach(sub => el("path", { class: "cr-edge", d: sub }, lines)));
    const letters = el("g", { class: "cr-letters", fill: "currentColor", "fill-rule": "evenodd" }, svg);
    C.letters.forEach((g, i) => el("path", { class: "cr-glyph", d: g.d, "data-i": i }, letters));
    host.appendChild(svg);
    return svg;
  }

  /* ----- timing */
  /* cubic-bezier(.2,.7,.2,1), solved for x by Newton steps. */
  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    return x => {
      if (x <= 0) return 0;
      if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const f = ((ax * t + bx) * t + cx) * t - x, d = (3 * ax * t + 2 * bx) * t + cx;
        if (Math.abs(f) < 1e-5 || !d) break;
        t -= f / d;
      }
      return ((ay * t + by) * t + cy) * t;
    };
  }
  const ease = bezier(0.2, 0.7, 0.2, 1);
  const clamp = v => (v < 0 ? 0 : v > 1 ? 1 : v);
  const BIG = 99999;

  let homeIntroDone = false, started = false, run = null;

  function home() {
    const v = document.getElementById("v-home");
    if (!v) return null;
    return { view: v, hero: v.querySelector(".home-hero"), copy: v.querySelector(".home-copy"),
      title: v.querySelector(".home-title"), lede: v.querySelector(".home-lede"),
      actions: v.querySelector(".home-actions"), svg: v.querySelector(".crest-svg") };
  }

  /* ----- crest */
  function crestTracks(H, tracks, cleanups) {
    const C = window.PC_CREST, svg = H.svg;
    if (!svg || !C) return;
    const box = svg.getBoundingClientRect(), hero = (H.hero || svg).getBoundingClientRect();
    const k = box.width / 560 || 1;                       // px per viewBox unit
    const toLeft = (box.left - hero.left) / k, toRight = (hero.right - box.right) / k;
    svg.style.overflow = "visible";
    const lines = svg.querySelector(".cr-lines");
    cleanups.push(() => svg.removeAttribute("style"));

    svg.querySelectorAll(".cr-ring").forEach((ring, ri) => {
      const c = C.rings[ri], half = Math.PI * c.r;
      // Lead-ins run along the ring's horizontal tangents from just past the hero's edges.
      const TL = c.cx + toLeft + 24, TR = 560 - c.cx + toRight + 24;
      // Butt caps: a round cap on a zero-length dash still paints a dot once the tail has passed.
      const tl = el("path", { class: "cr-tail", d: `M${c.cx - TL} ${c.cy - c.r}H${c.cx}`, fill: "none",
        stroke: "currentColor", "stroke-width": c.w, "stroke-linecap": "butt" }, svg);
      const tr = el("path", { class: "cr-tail", d: `M${c.cx + TR} ${c.cy + c.r}H${c.cx}`, fill: "none",
        stroke: "currentColor", "stroke-width": c.w, "stroke-linecap": "butt" }, svg);
      const trail = Math.max(160, Math.min(TL, TR) * 0.45);
      const hide = p => { p.style.strokeDasharray = `0 ${BIG}`; p.style.opacity = 0; };
      hide(tl); hide(tr);
      ring.style.strokeDasharray = `0 ${half}`;
      const t0 = ri * 80, dur = 900 - t0;
      tracks.push({ t0, dur, fn: p => {
        [[tl, TL], [tr, TR]].forEach(([path, T]) => {
          const s = p * (T + half);                        // head position along tangent + half arc
          const a = Math.max(0, s - trail), b = Math.min(s, T);
          if (b <= a) { hide(path); return; }
          path.style.strokeDasharray = `${b - a} ${BIG}`;
          path.style.strokeDashoffset = `${-a}`;
          path.style.opacity = s <= T ? 1 : clamp(1 - (s - T) / trail);
        });
        const arc = Math.min(half, Math.max(0, Math.max(p * (TL + half) - TL, p * (TR + half) - TR)));
        ring.style.strokeDasharray = arc >= half - 0.01 ? "none" : `${arc} ${half - arc}`;
      } });
    });

    // Triangle edges, the disc cut-out and the cap outline draw in, then hand over to the fills.
    lines.style.opacity = 1;
    lines.querySelectorAll("path").forEach((n, i) => {
      const L = n.getTotalLength();
      n.style.strokeDasharray = `${L} ${L}`;
      n.style.strokeDashoffset = L;
      tracks.push({ t0: 500 + i * 40, dur: 700 - i * 40, fn: p => { n.style.strokeDashoffset = L * (1 - p); } });
    });
    const fill = svg.querySelector(".cr-fill");
    fill.style.opacity = 0;
    tracks.push({ t0: 1300, dur: 600, fn: p => {
      fill.style.opacity = p;
      lines.style.opacity = 1 - p;
      const g = Math.sin(Math.PI * p) * 14;               // glow blooms and settles back to none
      svg.style.filter = g > 0.2 ? `drop-shadow(0 0 ${g.toFixed(1)}px currentColor)` : "";
    } });

    // Letter outlines trace along the ring, then fill.
    const glyphs = svg.querySelectorAll(".cr-glyph");
    glyphs.forEach((n, i) => {
      const L = n.getTotalLength();
      Object.assign(n.style, { stroke: "currentColor", strokeWidth: 1.6, strokeDasharray: `${L} ${L}`,
        strokeDashoffset: L, fillOpacity: 0 });
      tracks.push({ t0: 700 + i * 18, dur: 500, fn: p => { n.style.strokeDashoffset = L * (1 - p); } });
      tracks.push({ t0: 1300 + i * 10, dur: 500, fn: p => { n.style.fillOpacity = p; n.style.strokeOpacity = 1 - p; } });
    });
    cleanups.push(() => {
      svg.querySelectorAll(".cr-tail").forEach(n => n.remove());
      svg.querySelectorAll("[style]").forEach(n => n.removeAttribute("style"));
    });
  }

  /* ----- title: an aria-hidden SVG copy of each character, stroked then filled, then swapped out */
  function titleTracks(H, tracks, text) {
    const h1 = H.title, host = H.copy;
    if (!h1 || !host) return;
    const base = host.getBoundingClientRect();
    const svg = el("svg", { class: "hi-overlay", "aria-hidden": "true", focusable: "false" });
    Object.assign(svg.style, { position: "absolute", left: 0, top: 0, width: base.width + "px",
      height: base.height + "px", overflow: "visible", pointerEvents: "none" });
    const ctx = document.createElement("canvas").getContext("2d");
    // System fonts are variable fonts whose glyphs overlap their own contours (the bar inside an "e"),
    // so a plain stroke shows those seams. Each character is drawn twice: a fill copy, and a stroke copy
    // at double width under a mask that blanks every glyph's interior, leaving only the outer edge.
    const mid = "hi-m" + Math.random().toString(36).slice(2, 8);
    const mask = el("mask", { id: mid, maskUnits: "userSpaceOnUse", x: -2000, y: -2000, width: 6000, height: 6000 },
      el("defs", {}, svg));
    el("rect", { x: -2000, y: -2000, width: 6000, height: 6000, fill: "#fff" }, mask);
    const fills = el("g", {}, svg), strokes = el("g", { mask: `url(#${mid})` }, svg);
    const chars = [];
    const walk = document.createTreeWalker(h1, NodeFilter.SHOW_TEXT);
    for (let node; (node = walk.nextNode());) {
      const src = node.parentElement, cs = getComputedStyle(src);
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const up = cs.textTransform === "uppercase", low = cs.textTransform === "lowercase";
      ctx.font = font;
      for (let i = 0; i < node.data.length; i++) {
        let ch = node.data[i];
        if (!ch.trim()) continue;
        const r = document.createRange();
        r.setStart(node, i); r.setEnd(node, i + 1);
        const b = r.getBoundingClientRect();
        if (!b.width) continue;
        ch = up ? ch.toUpperCase() : low ? ch.toLowerCase() : ch;
        const m = ctx.measureText(ch);
        const asc = m.fontBoundingBoxAscent || parseFloat(cs.fontSize) * 0.8;
        const a = { x: (b.left - base.left).toFixed(2), y: (b.top - base.top + asc).toFixed(2),
          "font-family": cs.fontFamily, "font-size": cs.fontSize, "font-weight": cs.fontWeight,
          "font-style": cs.fontStyle };
        const f = el("text", a, fills), t = el("text", { ...a, fill: "none", "stroke-linejoin": "round" }, strokes);
        el("text", { ...a, fill: "#000" }, mask).textContent = ch;
        f.textContent = t.textContent = ch;
        chars.push({ f, t, src, size: parseFloat(cs.fontSize) });
      }
    }
    // Colours follow the real text, re-read when the theme flips mid-intro.
    const paint = () => {
      h1.classList.remove("hi-ink");
      const cols = chars.map(c => getComputedStyle(c.src).color);
      h1.classList.add("hi-ink");
      chars.forEach((c, i) => { c.f.setAttribute("fill", cols[i]); c.t.setAttribute("stroke", cols[i]); });
    };
    paint();
    host.appendChild(svg);
    const n = chars.length;
    chars.forEach((c, i) => {
      const D = Math.round(c.size * 8);
      // Double width: the mask hides the inner half, so the visible line stays size/50 wide.
      Object.assign(c.t.style, { strokeWidth: 2 * Math.max(1, c.size / 50), strokeDasharray: `${D} ${D}`,
        strokeDashoffset: D });
      c.f.style.fillOpacity = 0;
      const s0 = 200 + (n > 1 ? (i * 500) / (n - 1) : 0);
      tracks.push({ t0: s0, dur: 400, text: 1, fn: p => { c.t.style.strokeDashoffset = D * (1 - p); } });
      tracks.push({ t0: 1100 + (n > 1 ? (i * 200) / (n - 1) : 0), dur: 300, text: 1,
        fn: p => { c.f.style.fillOpacity = p; c.t.style.strokeOpacity = 1 - p; } });
    });
    tracks.push({ t0: 1600, dur: 1, text: 1, fn: p => { if (p >= 1) text.title(); } });
    text.paint = paint;
    text.titleClean = () => { svg.remove(); h1.classList.remove("hi-ink"); };
  }

  /* ----- lede: a soft-edged mask wipes each rendered line in, left to right */
  function ledeTracks(H, tracks, text) {
    const p = H.lede;
    if (!p) return;
    const cs = getComputedStyle(p);
    const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    const W = p.clientWidth, lines = Math.max(1, Math.round(p.clientHeight / lh)), soft = 40;
    const xs = new Array(lines).fill(0);
    const set = () => {
      const img = xs.map(x => `linear-gradient(90deg,#000 ${x - soft}px,transparent ${x}px)`).join(",");
      const size = xs.map(() => `100% ${lh + 1}px`).join(",");
      const pos = xs.map((_, i) => `0 ${(i * lh).toFixed(2)}px`).join(",");
      for (const pre of ["", "-webkit-"]) {
        p.style.setProperty(pre + "mask-image", img);
        p.style.setProperty(pre + "mask-size", size);
        p.style.setProperty(pre + "mask-position", pos);
        p.style.setProperty(pre + "mask-repeat", "no-repeat");
      }
    };
    set();
    for (let i = 0; i < lines; i++)
      tracks.push({ t0: 900 + i * 120, dur: 700, text: 1, fn: v => { xs[i] = v * (W + soft); set(); } });
    text.ledeClean = () => {
      for (const pre of ["", "-webkit-"]) ["image", "size", "position", "repeat"].forEach(k => p.style.removeProperty(`${pre}mask-${k}`));
      if (!p.getAttribute("style")) p.removeAttribute("style");
    };
  }

  /* ----- run */
  function begin() {
    const H = home();
    if (!H || !run) return finish();
    const tracks = [], cleanups = [], text = {};
    // Leave "pending" first: its CSS hides the text, and the overlays read the real colours.
    root.dataset.homeIntro = "playing";
    text.title = () => { if (text.titleClean) { text.titleClean(); text.titleClean = null; } };
    try {
      crestTracks(H, tracks, cleanups);
      titleTracks(H, tracks, text);
      ledeTracks(H, tracks, text);
    } catch (e) {
      run.tracks = tracks; run.cleanups = cleanups; run.text = text;
      return finish();
    }
    if (H.actions) {
      Object.assign(H.actions.style, { opacity: 0, transform: "translateY(8px)" });
      tracks.push({ t0: 2100, dur: 500, fn: p => {
        H.actions.style.opacity = p; H.actions.style.transform = `translateY(${(8 * (1 - p)).toFixed(2)}px)`;
      } });
      cleanups.push(() => { H.actions.style.removeProperty("opacity"); H.actions.style.removeProperty("transform");
        if (!H.actions.getAttribute("style")) H.actions.removeAttribute("style"); });
    }
    Object.assign(run, { tracks, cleanups, text, t0: performance.now(),
      end: Math.max(...tracks.map(t => t.t0 + t.dur), 0) });
    // A width change or a late font moves the real text, so the text overlays stop and the crest carries on.
    const w = innerWidth;
    run.onResize = () => { if (innerWidth !== w) finishText(); };
    run.onFonts = () => finishText();
    addEventListener("resize", run.onResize);
    if (document.fonts) document.fonts.addEventListener("loadingdone", run.onFonts);
    run.mo = new MutationObserver(() => text.paint && text.paint());
    run.mo.observe(root, { attributes: true, attributeFilter: ["class", "data-theme"] });
    // Backstop: even if frames stop arriving, the page ends up finished shortly after the timeline.
    run.guard = setTimeout(finish, run.end + 1500);
    try { tracks.forEach(t => t.fn(0)); } catch (e) { return finish(); }
    const frame = now => {
      if (!run) return;
      const t = now - run.t0;
      // A frame that throws would strand the hidden text, so any error ends the intro at once.
      try {
        for (const tr of run.tracks) if (!(tr.text && run.textDone)) tr.fn(ease(clamp((t - tr.t0) / tr.dur)));
      } catch (e) { return finish(); }
      if (t >= run.end) return finish();
      run.raf = requestAnimationFrame(frame);
    };
    run.raf = requestAnimationFrame(frame);
  }

  function finishText() {
    if (!run || run.textDone) return;
    run.textDone = true;
    const x = run.text || {};
    if (x.titleClean) { x.titleClean(); x.titleClean = null; }
    if (x.ledeClean) { x.ledeClean(); x.ledeClean = null; }
    x.paint = null;
  }

  function play() {
    if (homeIntroDone) return;
    homeIntroDone = started = true;
    api.runs++;
    run = {};
    if (reduced()) return finish();
    root.dataset.homeIntro = "pending";
    // Keyboard focus landing on a still-hidden button shows everything at once.
    run.onFocus = e => { const v = document.getElementById("v-home"); if (v && v.contains(e.target)) finish(); };
    document.addEventListener("focusin", run.onFocus);
    const go = () => {
      if (!run) return;
      // Wait (briefly) for the web fonts so the title overlay matches the real text.
      const fonts = document.fonts ? document.fonts.ready : Promise.resolve();
      Promise.race([fonts, new Promise(r => setTimeout(r, 700))]).then(() => run && !run.raf && !run.t0 && begin());
    };
    if (document.hidden) {
      run.onVis = () => { if (!document.hidden) { document.removeEventListener("visibilitychange", run.onVis); run.onVis = null; go(); } };
      document.addEventListener("visibilitychange", run.onVis);
    } else go();
  }

  /* Jump to the finished state: the page is exactly the static one. Safe to call any time; a no-op
     before the intro has started. */
  function finish() {
    if (!started || !run) return;
    const r = run;
    run = null;
    if (r.raf) cancelAnimationFrame(r.raf);
    if (r.guard) clearTimeout(r.guard);
    if (r.onFocus) document.removeEventListener("focusin", r.onFocus);
    if (r.onVis) document.removeEventListener("visibilitychange", r.onVis);
    if (r.onResize) removeEventListener("resize", r.onResize);
    if (r.onFonts && document.fonts) document.fonts.removeEventListener("loadingdone", r.onFonts);
    if (r.mo) r.mo.disconnect();
    const x = r.text || {};
    if (x.titleClean) x.titleClean();
    if (x.ledeClean) x.ledeClean();
    (r.cleanups || []).forEach(f => { try { f(); } catch (e) {} });
    root.dataset.homeIntro = "done";
  }

  /* If the dashboard script never starts the intro (an error at boot), don't leave Home hidden. */
  addEventListener("load", () => setTimeout(() => {
    if (!started && root.dataset.homeIntro === "pending") delete root.dataset.homeIntro;
  }, 1500));

  const api = { mount, play, finish, runs: 0 };
  window.PCHomeIntro = api;
})();
