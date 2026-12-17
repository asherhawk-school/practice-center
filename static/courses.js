/* Courses: the catalogue, a course's contents and topic pages, Review sessions and streaks.
   Uses window.PCUI for the shared shell helpers and PCCourses / PCReview (static/server/) for progress. */
(() => {
  "use strict";

  const ui = () => window.PCUI;
  const esc = (s) => ui().esc(s);
  /* Course text (notes, question stems, explanations): ``` fences become code blocks, `x` inline code,
     **x** bold, $x$ inline math and $$x$$ display math, and line breaks are kept. Everything is escaped
     first, so only <pre>, <code>, <b> and math placeholders are emitted; typesetMath() hands the
     placeholders to KaTeX after render. A $ only opens math when a non-space follows it and only closes
     when a non-space precedes it and no digit follows, so "$5 and $10" stays text; \$ is a literal $. */
  const MATH_RE = /\\\$|\$\$([^$]+?)\$\$|\$(?=[^\s$])((?:\\.|[^$\n\\])+?)(?<=[^\s\\])\$(?!\d)/g;
  const mathSpan = (tex, display) => `<span class="crs-math${display ? " crs-math-d" : ""}" data-tex="${tex}">${tex}</span>`;
  /** Math on already-escaped text: the TeX stays escaped in the attribute and the fallback text. */
  const withMath = (escaped, rest = (x) => x) => {
    let out = "", last = 0;
    for (const m of escaped.matchAll(MATH_RE)) {
      out += rest(escaped.slice(last, m.index));
      out += m[0] === "\\$" ? "$" : mathSpan(m[1] ?? m[2], m[1] != null);
      last = m.index + m[0].length;
    }
    return out + rest(escaped.slice(last));
  };
  const bold = (x) => x.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  const inlineCode = (s) => esc(s).split(/(`[^`\n]+`)/g).map((part, i) => i % 2
    ? `<code>${part.slice(1, -1)}</code>`
    : withMath(part, bold)).join("");
  /** Plain text plus math only (flashcards). */
  const mathText = (s) => withMath(esc(s));

  /* KaTeX draws math and MathLive is the typing box for math answers. Both are vendored and only
     fetched once a page shows math. MathLive reuses KaTeX's fonts, so KaTeX's stylesheet loads first. */
  const BASE = new URL("./", document.currentScript.src).href;   // …/static/, wherever the site is hosted
  const MATH_SRC = { css: BASE + "vendor/katex/katex.min.css", katex: BASE + "vendor/katex/katex.min.js",
    mathlive: BASE + "vendor/mathlive/mathlive.min.js", fonts: BASE + "vendor/katex/fonts" };
  const loads = {};
  const loadOnce = (key, make) => loads[key] || (loads[key] = new Promise(make).catch((e) => { delete loads[key]; throw e; }));
  const loadScript = (src) => loadOnce(src, (ok, fail) => {
    const el = document.createElement("script");
    el.src = src; el.onload = ok; el.onerror = () => fail(new Error("Couldn't load " + src));
    document.head.appendChild(el);
  });
  const loadKatex = () => loadOnce("katex", (ok, fail) => {
    if (!document.querySelector(`link[href="${MATH_SRC.css}"]`)) {
      const link = document.createElement("link");
      link.rel = "stylesheet"; link.href = MATH_SRC.css;
      document.head.appendChild(link);
    }
    loadScript(MATH_SRC.katex).then(() => ok(window.katex), fail);
  });
  const loadMathLive = () => loadOnce("mathlive", (ok, fail) => {
    loadKatex().then(() => {
      return loadScript(MATH_SRC.mathlive);
    }).then(() => {
      const MF = window.MathfieldElement || window.MathLive?.MathfieldElement;
      if (MF) { MF.fontsDirectory = MATH_SRC.fonts; MF.soundsDirectory = null; MF.keypressSound = null; MF.plonkSound = null; }
      ok(MF);
    }, fail);
  });
  /** Draw every math placeholder under `root`, and wake any math answer boxes. */
  function typesetMath(root) {
    if (!root) return;
    const spans = root.querySelectorAll(".crs-math:not([data-done])");
    if (spans.length) loadKatex().then((katex) => spans.forEach((el) => {
      if (!el.isConnected || el.dataset.done) return;
      try {
        katex.render(el.dataset.tex, el, { displayMode: el.classList.contains("crs-math-d"), throwOnError: false,
          strict: "ignore", trust: false, maxSize: 20, maxExpand: 300 });
        el.dataset.done = "1";
      } catch (e) {}
    })).catch(() => {});
    if (root.querySelector("math-field")) loadMathLive().catch(() => ui().toast("Couldn't load the math keyboard.", true));
  }
  function richText(s) {
    const parts = String(s || "").split(/```[A-Za-z]*\n?([\s\S]*?)```/g);
    return parts.map((part, i) => {
      if (i % 2) return `<pre class="crs-pre"><code>${esc(part.replace(/\n$/, ""))}</code></pre>`;
      const text = part.replace(i ? /^\n/ : /^$/, "").replace(i < parts.length - 1 ? /\n$/ : /^$/, "");
      return text ? `<span class="crs-txt">${inlineCode(text)}</span>` : "";
    }).join("");
  }
  const SIZES = { note: [12, 1], question: [6, 4], sandbox: [12, 5], cards: [6, 4], translate: [12, 4], heading: [12, 1], link: [6, 2] };
  const TRANSLATE_MAX = 1000;
  /* The language codes translate.google.com uses; a block names its pair. */
  const LANGS = [
    ["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["it", "Italian"],
    ["pt", "Portuguese"], ["ru", "Russian"], ["ja", "Japanese"], ["ko", "Korean"],
    ["zh-CN", "Chinese (Simplified)"], ["zh-TW", "Chinese (Traditional)"], ["ar", "Arabic"],
    ["hi", "Hindi"], ["bn", "Bengali"], ["ur", "Urdu"], ["fa", "Persian"], ["tr", "Turkish"],
    ["vi", "Vietnamese"], ["th", "Thai"], ["id", "Indonesian"], ["ms", "Malay"], ["tl", "Filipino"],
    ["nl", "Dutch"], ["sv", "Swedish"], ["no", "Norwegian"], ["da", "Danish"], ["fi", "Finnish"],
    ["is", "Icelandic"], ["pl", "Polish"], ["cs", "Czech"], ["sk", "Slovak"], ["ro", "Romanian"],
    ["hu", "Hungarian"], ["el", "Greek"], ["he", "Hebrew"], ["uk", "Ukrainian"], ["bg", "Bulgarian"],
    ["hr", "Croatian"], ["sr", "Serbian"], ["sl", "Slovenian"], ["et", "Estonian"], ["lv", "Latvian"],
    ["lt", "Lithuanian"], ["ca", "Catalan"], ["eu", "Basque"], ["gl", "Galician"], ["cy", "Welsh"],
    ["ga", "Irish"], ["sw", "Swahili"], ["af", "Afrikaans"],
    ["sq", "Albanian"], ["hy", "Armenian"], ["ka", "Georgian"], ["az", "Azerbaijani"],
    ["kk", "Kazakh"], ["uz", "Uzbek"], ["mn", "Mongolian"], ["ne", "Nepali"], ["si", "Sinhala"],
    ["ta", "Tamil"], ["te", "Telugu"], ["ml", "Malayalam"], ["kn", "Kannada"], ["mr", "Marathi"],
    ["gu", "Gujarati"], ["pa", "Punjabi"], ["km", "Khmer"], ["lo", "Lao"], ["my", "Burmese"],
  ];
  const langName = (code) => (LANGS.find((x) => x[0] === code) || [code, code || "Language"])[1];

  /* A course page is addressable: ?view=courses&course=<id> survives a reload.
     Fall back to the catalogue URL when the tab is not Courses. */
  const urlQuery = () => new URLSearchParams(location.search);
  const courseIdInURL = () => (urlQuery().get("view") === "courses" ? urlQuery().get("course") : null);

  const state = {
    items: [], ready: false, loading: false, error: null,
    courseId: courseIdInURL(), unit: {}, last: {},
    results: new Map(), busy: new Set(), drafts: new Map(), mathErr: new Map(), cardIndex: new Map(), qIndex: new Map(),
    translations: new Map(), progress: new Map(), progressFor: "",
    tocMode: (() => { try { return localStorage.getItem("pc.crs.toc") === "grid" ? "grid" : "list"; } catch (e) { return "list"; } })(),
    tocOpen: new Map(),   // course id -> Set of open top-level units in the list view
    off: new Map(),       // course id -> Set of units the member stopped reviewing
    rv: { summary: null, at: 0, busy: false },   // Review: the member's due counts per course and unit
    streak: new Map(),    // "<member>:<course>" -> {days, today, count}, from the server
    session: null,        // a running review: {items, i, streak, right, marked}
    sig: new Map(), shown: new Map(), activeQ: null,   // the anti-cheat: how each answer was given, and when its question appeared
  };
  /* An answer to a new or due question moves its level; the rest is practice. Coins are never promised on the page. */
  const memberId = () => ui().S.member?.id || null;
  const LEVELS = ["New", "Learning", "Proficient", "Mastered"];
  const progressOf = (c) => state.progress.get(c.id) || {};
  async function loadProgress(c) {
    const who = memberId();
    const key = who ? c.id + ":" + who : "";
    if (!who || state.progressFor === key) return;
    state.progressFor = key;
    try {
      const r = await window.PCCourses.progress(c.id);
      state.progress.set(c.id, r.q || {});
      state.off.set(c.id, new Set(r.off || []));
      setStreak(c.id, r.streak);
      // Today's answers come back on a reload, so the card still shows what was picked.
      for (const [k, v] of Object.entries(r.q || {})) {
        if (v.last && !state.results.has(k)) state.results.set(k, { ...v.last, level: v.level, from: v.level });
      }
      if (state.courseId === c.id) render(view());
    } catch (e) { state.progressFor = ""; }
  }
  /* The anti-cheat, as on the original site. While a question is being worked on, the page notes how: pointer moves
     and keys, the tab hidden (another tab or app), the window unfocused while still showing (Google Lens, Circle to
     Search, a screenshot tool, the address bar), a side panel opening (Lens results narrow the page while the window
     keeps its size), a right-click on it (where "Search with Google Lens" lives), copying it, or a screenshot
     shortcut. Each event counts once, on the question being worked on: the card last touched, else the first
     unanswered one on screen. It goes along with the answer (static/server/cheat.js scores it); nothing is shown to
     the member. Right-click, copy and drag are turned off on question cards. A phone camera can't be seen. */
  const SIG_COUNTS = ["away", "blur", "outms", "panel", "ctx", "copy", "shot"];
  function sigBump(key, field, n = 1) {
    const s = state.sig.get(key) || { moves: 0, keys: 0 };
    s[field] = (s[field] || 0) + n;
    state.sig.set(key, s);
  }
  function sigFor(key, ev) {
    const n = state.sig.get(key) || { moves: 0, keys: 0 };
    const extra = Object.fromEntries(SIG_COUNTS.filter((k) => n[k]).map((k) => [k, n[k]]));
    return { trusted: !!ev?.isTrusted, moves: n.moves, keys: n.keys, vis: !document.hidden, wd: !!navigator.webdriver, ...extra };
  }
  const cardKeyOf = (node) => {
    const el = node?.nodeType === 1 ? node : node?.parentElement;
    const card = el?.closest?.("[data-crs-qcard]");
    return card ? card.dataset.crsQcard + ":" + card.dataset.crsQi : null;
  };
  const cardShown = (key) => {
    const at = key ? key.lastIndexOf(":") : -1;
    if (at < 0) return false;
    const card = document.querySelector(`[data-crs-qcard="${CSS.escape(key.slice(0, at))}"][data-crs-qi="${CSS.escape(key.slice(at + 1))}"]`);
    return !!card && card.getClientRects().length > 0;
  };
  const watching = () => !!memberId() && !!view()?.classList.contains("on");
  function workingOn() {
    if (!watching()) return null;
    if (state.activeQ && !state.results.has(state.activeQ) && cardShown(state.activeQ)) return state.activeQ;
    for (const card of document.querySelectorAll("[data-crs-qcard]")) {
      const key = card.dataset.crsQcard + ":" + card.dataset.crsQi, r = card.getBoundingClientRect();
      if (!state.results.has(key) && r.height > 0 && r.bottom > 0 && r.top < innerHeight) return key;
    }
    return null;
  }
  const look = { key: null, t: 0, w: innerWidth, ow: outerWidth, dpr: devicePixelRatio, rs: 0 };
  const lookBase = () => Object.assign(look, { w: innerWidth, ow: outerWidth, dpr: devicePixelRatio });
  function lookLeave(kind) {
    if (look.key) return;
    const key = workingOn();
    if (!key) return;
    look.key = key; look.t = performance.now();
    sigBump(key, kind);
  }
  function lookBack() {
    if (!look.key) return;
    sigBump(look.key, "outms", Math.round(performance.now() - look.t));
    look.key = null;
  }
  document.addEventListener("visibilitychange", () => (document.hidden ? lookLeave("away") : lookBack()));
  // A tab switch also blurs the window, so wait to see whether the page was hidden. Focus moving into an iframe on
  // the page (a code sandbox) blurs the window too, but the page still has focus then.
  window.addEventListener("blur", () => setTimeout(() => {
    if (!document.hidden && !document.hasFocus() && document.activeElement?.tagName !== "IFRAME") lookLeave("blur");
  }, 250));
  window.addEventListener("focus", () => { if (!document.hidden) lookBack(); });
  // A side panel narrows the page but not the window; zoom changes devicePixelRatio, rotation the window.
  window.addEventListener("resize", () => {
    clearTimeout(look.rs);
    look.rs = setTimeout(() => {
      look.rs = 0;
      const w = innerWidth, ow = outerWidth, dpr = devicePixelRatio;
      if (!document.hidden && w < look.w * 0.85 && Math.abs(ow - look.ow) < 8 && dpr === look.dpr) {
        const key = workingOn();
        if (key) sigBump(key, "panel");
      }
      lookBase();
    }, 250);
  });
  const SHOT_KEYS = /^(?:PrintScreen|LaunchApplication1)$/;
  const shotKey = (e) => e.key === "PrintScreen" || (e.metaKey && e.shiftKey && /^(?:Digit[345]|KeyS)$/.test(e.code)) || (e.ctrlKey && SHOT_KEYS.test(e.key));
  let shotAt = 0;
  for (const type of ["keydown", "keyup"]) document.addEventListener(type, (e) => {
    // Windows only reports Print Screen on key up; count a press once.
    if (!shotKey(e) || performance.now() - shotAt < 1000) return;
    shotAt = performance.now();
    const key = workingOn();
    if (key) sigBump(key, "shot");
  }, true);
  const lockedCard = (target) => !target?.closest?.("input, textarea, math-field") && cardKeyOf(target);
  document.addEventListener("contextmenu", (e) => {
    const key = lockedCard(e.target);
    if (!key) return;
    e.preventDefault();
    if (watching()) sigBump(key, "ctx");
  });
  for (const type of ["copy", "cut"]) document.addEventListener(type, (e) => {
    const sel = document.getSelection();
    const key = (sel && !sel.isCollapsed && (lockedCard(sel.anchorNode?.parentElement) || lockedCard(sel.focusNode?.parentElement))) || lockedCard(e.target);
    if (!key) return;
    e.preventDefault();
    if (watching()) sigBump(key, "copy");
  });
  document.addEventListener("dragstart", (e) => { if (lockedCard(e.target)) e.preventDefault(); });

  async function answerQuestion(c, blockId, qi, answer, el, ev) {
    const key = blockId + ":" + qi;
    if (state.busy.has(key) || state.results.has(key)) return;
    const q = questionsOf((c.blocks || []).find((x) => x.id === blockId))[Number(qi)] || {};
    const at = el?.getBoundingClientRect?.() || null;
    state.busy.add(key);
    state.drafts.set(key, String(answer));
    state.mathErr.delete(key);
    render(view());
    let r = null;
    try {
      const shown = state.shown.has(key) ? Date.now() - state.shown.get(key) : null;
      r = await window.PCCourses.answer(c.id, blockId, Number(qi), answer, { sig: sigFor(key, ev), shown });
    } catch (e) {
      if (q.mode === "math") state.mathErr.set(key, e.message || "Couldn't check that answer.");
      else ui().toast(e.message || "Couldn't check that answer.", true);
    }
    state.busy.delete(key);
    if (r) {
      state.drafts.delete(key); state.sig.delete(key); state.shown.delete(key);
      state.results.set(key, { answer, correct: !!r.correct, key: r.key, exp: r.exp || "", level: r.level, from: r.level_from });
      if (r.graded) state.progress.set(c.id, { ...progressOf(c), [key]: { level: r.level, due: r.due, miss: !r.correct } });
    }
    const lit = r ? setStreak(c.id, r.streak) : false;
    if (r && state.session) sessionMark(key, !!r.correct);
    if (state.session || state.courseId === c.id) render(view());
    if (lit) document.querySelectorAll(`[data-crs-streak="${CSS.escape(c.id)}"]`).forEach((x) => x.classList.add("pop"));
    if (r && (q.mode || "mc") === "mc") answerFx(blockId, String(qi), Number(answer), !!r.correct);
    if (r?.coins > 0) {
      // Over the card as it now stands (render above replaced it), else where the answer was clicked.
      const card = document.querySelector(`[data-crs-qcard="${CSS.escape(blockId)}"]`);
      ui().courseReward(card?.getBoundingClientRect() || at, r.coins);
    }
    if (!r && q.mode === "math") {
      const mf = document.querySelector(`math-field[data-crs-math="${blockId}"][data-crs-qi="${qi}"]`);
      mf?.focus();
      try { mf?.executeCommand("moveToMathfieldEnd"); } catch (e) {}
    }
  }
  function checkMath(c, blockId, qi, value, el, ev) {
    value = String(value || "").trim();
    if (!value) {
      document.querySelector(`math-field[data-crs-math="${blockId}"][data-crs-qi="${qi}"]`)?.focus();
      return;
    }
    answerQuestion(c, blockId, qi, value, el, ev);
  }
  let grid = null;

  const view = () => document.getElementById("v-courses");
  const course = () => state.items.find((c) => c.id === state.courseId) || null;
  /* Keep the address bar in step with the open course. "push" adds a history
     entry so the browser Back button returns to the catalogue. */
  function syncURL(mode) {
    if (ui().S.tab !== "courses") return;
    const want = location.pathname + "?view=courses" + (state.courseId ? "&course=" + encodeURIComponent(state.courseId) : "");
    if (location.pathname + location.search === want) return;
    try {
      if (mode === "push") history.pushState(null, "", want);
      else history.replaceState(null, "", want);
    } catch (e) {}
  }
  const mark = (code) => {
    const words = String(code || "").toUpperCase().split(/\s+/).filter((w) => w && w !== "AP");
    if (!words.length) return "AP";
    return words.length === 1 ? words[0].slice(0, 2) : words.slice(0, 2).map((w) => w[0]).join("");
  };
  const unitList = (c) => (c && Array.isArray(c.units) ? c.units : []);
  const topUnits = (c) => unitList(c).filter((u) => !u.parent);
  const currentUnit = (c) => {
    const units = unitList(c);
    const saved = state.unit[c.id];
    return units.find((u) => u.id === saved) || topUnits(c)[0] || null;
  };

  /* ---------------- data ---------------- */
  async function load(force) {
    if (state.loading || (state.ready && !force)) return;
    state.loading = true;
    state.error = null;
    try {
      const r = await window.PCCourses.list();
      state.items = r.items || [];
      state.ready = true;
      /* A stale deep link (deleted course) falls back to the catalogue. */
      if (state.courseId && !state.items.some((c) => c.id === state.courseId)) {
        state.courseId = null;
        syncURL();
      }
    } catch (e) {
      state.error = e.message || "Couldn't load courses.";
    }
    state.loading = false;
    if (ui().S.tab === "courses") render(view());
  }

  /* ---------------- catalogue ---------------- */
  let query = "";
  const skelHTML = (n) => `<div class="crs-list">${Array.from({ length: n }, (_, i) => `<div class="skel" style="animation-delay:${i * 90}ms"></div>`).join("")}</div>`;

  function catalogueHTML() {
    const q = query.trim().toLowerCase();
    const list = state.items.filter((c) => !q || (c.name + " " + c.code).toLowerCase().includes(q))
      .sort((a, b) => (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base", numeric: true }));
    return `
      <div class="panel-h"><h2>Courses</h2><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
        <span class="label">${state.items.length} ${state.items.length === 1 ? "course" : "courses"}</span>
        ${memberId() && window.PCReview ? `<button type="button" class="crs-review-btn" data-crs-review>Review${rvDue() ? `<span class="crs-badge">${rvDue()}</span>` : ""}</button>` : ""}
      </div></div>
      <label class="crs-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>
        <input class="input" id="crsSearch" type="search" placeholder="Search by course name or code" value="${esc(query)}" autocomplete="off" aria-label="Search courses">
      </label>
      ${state.error ? `<div class="pd-error" style="margin-bottom:12px">${esc(state.error)}</div>` : ""}
      <div class="crs-list">
        ${list.length ? list.map((c) => `
          <button class="panel spot crs-row" style="--c:${esc(c.color || "#ff7a59")}" data-crs-course="${esc(c.id)}">
            <span class="m">${esc(mark(c.code))}</span>
            <span class="t"><b>${esc(c.name)}</b><span class="crs-code">${esc(c.code)}</span>
              <small>${esc(c.desc || "No description yet.")}</small></span>
            ${rowSide(c.id)}
            <svg class="go" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6l6 6-6 6"/></svg>
          </button>`).join("")
        : state.loading ? skelHTML(3)
        : query.trim() && state.items.length ? `<div class="panel empty"><b>Nothing matches</b>Try another course name or code.</div>`
        : `<div class="panel empty crs-empty"><b>No courses yet</b></div>`}
      </div>`;
  }

  /* ---------------- course page ---------------- */
  /* ---------------- course navigation (table of contents) ---------------- */
  /** Every unit in reading order: each top-level unit followed by its subunits. */
  function readingOrder(c) {
    return topUnits(c).flatMap((t) => [t, ...unitList(c).filter((x) => x.parent === t.id)]);
  }

  /** The Practice tab opens on this page: the course outline, one column per unit. Picking a unit or topic
   *  opens its page; a topic page links back here. (A persistent timeline or bar was too much once a course
   *  had dozens of topics.) A "Last opened" link lets students pick up where they left off. */
  /* Contents: one row (list) or card (grid) per top-level unit. A topic's dot and the unit's circle come
     from your levels (course-progress.js). */
  const ICON_LIST = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="1" y="2" width="14" height="3" rx="1"/><rect x="1" y="6.5" width="14" height="3" rx="1"/><rect x="1" y="11" width="14" height="3" rx="1"/></svg>`;
  const ICON_GRID = `<svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="1" y="1" width="6" height="6" rx="1"/><rect x="9" y="1" width="6" height="6" rx="1"/><rect x="1" y="9" width="6" height="6" rx="1"/><rect x="9" y="9" width="6" height="6" rx="1"/></svg>`;
  function topicInfo(c, unitId, prog, now) {
    const P = window.PCProgress;
    if (!P) return { status: "none", missed: 0 };
    const entries = P.topicQuestions(c, unitId).map((k) => prog[k]);
    return { status: P.topicStatus(entries, now), missed: entries.filter((e) => e?.miss).length };
  }
  function tocOpenSet(c) {
    let open = state.tocOpen.get(c.id);
    if (!open) {
      open = new Set();
      const last = unitList(c).find((x) => x.id === state.last[c.id]);
      if (last) open.add(last.parent || last.id);
      state.tocOpen.set(c.id, open);
    }
    return open;
  }
  function contentsHTML(c) {
    const P = window.PCProgress;
    const tops = topUnits(c);
    const total = readingOrder(c).length;
    const last = state.last[c.id];
    const prog = memberId() ? progressOf(c) : {};
    const now = Date.now() / 1000;
    const offs = state.off.get(c.id) || new Set();
    const isOff = (u) => offs.has(u.id) || (u.parent && offs.has(u.parent));
    const info = (u) => (isOff(u) && memberId() ? { ...topicInfo(c, u.id, {}, now), off: true } : topicInfo(c, u.id, prog, now));
    // One switch per unit. It reads "Review again" while the unit or any of its topics is stopped (a topic can be
    // stopped from a review session), and then turns all of them back on.
    const stoppedIn = (t) => [t, ...unitList(c).filter((x) => x.parent === t.id)].filter((u) => offs.has(u.id)).map((u) => u.id);
    const offBtn = (t) => memberId() && window.PCReview
      ? `<button type="button" class="crs-link-btn crs-rv-offbtn" data-crs-rv-off="${esc(t.id)}">${stoppedIn(t).length ? "Review again" : "Stop reviewing"}</button>` : "";
    const open = tocOpenSet(c);
    const grid = state.tocMode === "grid";
    const dot = (st, square) => st === "none" ? `<i class="crs-st crs-st-none" aria-hidden="true"></i>`
      : `<i class="crs-st crs-st-${st}${square ? " sq" : ""}" title="${{ new: "Not started", progress: "In progress", restudy: "Restudy", green: "Proficient" }[st]}"></i>`;
    const topicRow = (x, label, info) => {
      const [main, tail] = P ? P.splitDates(label) : [label, ""];
      const flag = info.status === "restudy" ? `<span class="crs-toc-flag">${info.missed ? `${info.missed} missed` : "due"}</span>` : "";
      return `<li><button type="button" class="crs-toc-item" data-crs-go="${esc(x.id)}">${dot(info.status)}
        <span class="crs-toc-name">${esc(main)}${tail ? ` <span class="crs-dim">${esc(tail)}</span>` : ""}</span>${flag}</button></li>`;
    };
    const units = tops.map((t, n) => {
      const subs = unitList(c).filter((x) => x.parent === t.id);
      const own = info(t);
      const topics = [...(own.status !== "none" || !subs.length ? [[t, "Overview", own]] : []),
        ...subs.map((x) => [x, x.title, info(x)])];
      const share = P ? P.unitShare(topics.map(([, , i]) => i.status)) : null;
      const { text, weight } = P ? P.splitWeight(t.title) : { text: t.title, weight: "" };
      const ring = `<span class="crs-ring${share === 1 ? " done" : ""}" style="--p:${Math.round((share || 0) * 100)}"><i>${n + 1}</i></span>`;
      const tag = weight ? `<span class="crs-wtag">${esc(weight)}</span>` : "";
      const list = `<ol class="crs-toc-list">${topics.map(([x, label, info]) => topicRow(x, label, info)).join("")}</ol>`;
      if (grid) {
        return `<section class="crs-toc-sec crs-toc-card" data-crs-sec="${esc(t.id)}">
          <button type="button" class="crs-toc-unit" data-crs-go="${esc(t.id)}">${ring}<span class="crs-toc-utitle">${esc(text)}</span>${tag}</button>
          ${subs.length ? list : ""}${offBtn(t) ? `<div class="crs-toc-foot">${offBtn(t)}</div>` : ""}</section>`;
      }
      const isOpen = open.has(t.id) && subs.length > 0;
      return `<section class="crs-toc-sec crs-toc-row" data-crs-sec="${esc(t.id)}">
        <button type="button" class="crs-toc-unit" ${subs.length ? `data-crs-toggle="${esc(t.id)}" aria-expanded="${isOpen}"` : `data-crs-go="${esc(t.id)}"`}>
          ${ring}<span class="crs-toc-utitle">${esc(text)}<span class="crs-toc-dots">${topics.map(([, , i]) => dot(i.status, true)).join("")}</span></span>
          ${tag}<span class="crs-chev" aria-hidden="true">${subs.length ? "›" : ""}</span></button>
        ${subs.length ? `<div class="crs-toc-body"${isOpen ? "" : " hidden"}>${list}${offBtn(t) ? `<div class="crs-toc-foot">${offBtn(t)}</div>` : ""}</div>` : ""}</section>`;
    }).join("");
    return `<section class="panel crs-contents" id="crsTop">
        <div class="crs-contents-head">
          <div><h3>Contents</h3><p>${tops.length} ${tops.length === 1 ? "unit" : "units"}${total > tops.length ? ` · ${total - tops.length} topics` : ""}</p></div>
          ${total > 12 ? `<input class="input crs-toc-find" id="crsFind" type="search" placeholder="Find a topic" aria-label="Find a topic" autocomplete="off">` : ""}
          <span class="crs-seg" role="group" aria-label="Layout">
            <button type="button" data-crs-toc="list" aria-pressed="${!grid}" title="List">${ICON_LIST}</button>
            <button type="button" data-crs-toc="grid" aria-pressed="${grid}" title="Grid">${ICON_GRID}</button></span>
        </div>
        <div class="${grid ? "crs-toc-grid" : "crs-toc-rows"}">${units}</div>
        <p class="crs-toc-none" hidden>No topic matches.</p>
        ${last && unitList(c).some((x) => x.id === last) ? `<p class="crs-resume">Last opened: <button type="button" class="crs-link-btn" data-crs-go="${esc(last)}">${esc(unitList(c).find((x) => x.id === last).title)}</button></p>` : ""}
      </section>`;
  }

  function questionsOf(b) {
    const p = b?.payload || {};
    return Array.isArray(p.questions) ? p.questions : (p.q ? [p] : []);
  }
  /* After answering: "Correct!" on a hit; on a miss the answer, the explanation and Try again (practice).
     A level change shows as a chip. */
  const feedbackHTML = (res, key, missLabel) => {
    const moved = res.level != null && res.from != null && res.level > res.from
      && res.correct ? `<span class="crs-lvchip">${LEVELS[res.from] || "New"} → ${LEVELS[res.level]}</span>` : "";
    return res.correct
      ? `<div class="crs-fb ok"><span class="crs-fb-row">Correct!${moved}</span></div>`
      : `<div class="crs-fb no"><span class="crs-fb-row"><b>${missLabel}</b>${moved}</span>
          ${res.exp ? `<div class="crs-rich">${richText(res.exp)}</div>` : ""}
          <button class="btn ghost sm crs-retry" data-crs-retry="${esc(key)}">Try again</button></div>`;
  };

  /* ---------------- translate ---------------- */
  /** Per-block working state: never saved to the course, so a reload starts clean. */
  function trState(b) {
    let s = state.translations.get(b.id);
    if (!s) {
      s = {
        from: b.payload?.from || "en", to: b.payload?.to || "es",
        text: "", out: "", error: "", busy: false, seq: 0, timer: 0
      };
      state.translations.set(b.id, s);
    }
    return s;
  }

  const trCard = (b) => document.querySelector(`.crs-xl[data-crs-xl="${b.id}"]`);

  function trPaint(b, s) {
    const box = trCard(b);
    if (!box) return;
    const out = box.querySelector("[data-crs-xl-out]");
    if (out) {
      out.innerHTML = s.busy
        ? `<span class="crs-xl-ph">Translating…</span>`
        : s.error
          ? `<span class="crs-xl-err">${esc(s.error)}</span>`
          : s.out ? esc(s.out) : `<span class="crs-xl-ph">Translation</span>`;
    }
    const count = box.querySelector("[data-crs-xl-count]");
    if (count) count.textContent = `${s.text.length}/${TRANSLATE_MAX}`;
    const input = box.querySelector("[data-crs-xl-input]");
    if (input && input.value !== s.text) input.value = s.text;
    const from = box.querySelector("[data-crs-xl-from]");
    const to = box.querySelector("[data-crs-xl-to]");
    if (from) from.value = s.from;
    if (to) to.value = s.to;
  }

  /** Translate after a short pause. Older replies are ignored by sequence number. */
  function trRun(b) {
    const s = trState(b);
    clearTimeout(s.timer);
    s.timer = 0;
    const text = s.text.trim();
    if (!text) {
      s.out = ""; s.error = ""; s.busy = false;
      s.seq += 1;
      trPaint(b, s);
      return;
    }
    s.busy = true;
    s.error = "";
    s.seq += 1;
    const seq = s.seq;
    trPaint(b, s);
    fetch("/api/courses/translate", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-PC": "1" },
      body: JSON.stringify({ q: text, from: s.from, to: s.to })
    }).then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || "Translation is unavailable right now.");
      return data;
    }).then((data) => {
      if (s.seq !== seq) return;
      s.busy = false;
      s.out = String(data.text || "");
      trPaint(b, s);
    }).catch((e) => {
      if (s.seq !== seq) return;
      s.busy = false;
      s.out = "";
      s.error = e.message || "Translation is unavailable right now.";
      trPaint(b, s);
    });
  }

  /** Swap input and output. The current translation becomes the new input, like Google Translate. */
  function trSwap(b, nextFrom) {
    const s = trState(b);
    if (nextFrom !== s.from && nextFrom !== s.to) return;
    const moved = s.out;
    s.seq += 1;                     // replies for the old direction are now stale
    s.to = nextFrom === s.from ? s.to : s.from;
    s.from = nextFrom;
    s.out = "";
    s.error = "";
    if (moved) s.text = moved;
    clearTimeout(s.timer);
    trPaint(b, s);
    if (s.text.trim()) {
      s.busy = true;
      trPaint(b, s);
      s.timer = setTimeout(() => trRun(b), 0);
    }
  }

  function translateHTML(b) {
    const s = trState(b);
    const pair = (selected) => [s.from, s.to].map((code) =>
      `<option value="${esc(code)}"${code === selected ? " selected" : ""}>${esc(langName(code))}</option>`).join("");
    return `<div class="crs-xl" data-crs-xl="${esc(b.id)}">
      <div class="crs-xl-bar">
        <label class="crs-xl-pick">
          <select class="crs-xl-select" data-crs-xl-from="${esc(b.id)}" aria-label="Input language">${pair(s.from)}</select></label>
        <button type="button" class="crs-xl-swap" data-crs-xl-swap="${esc(b.id)}" aria-label="Swap languages" title="Swap languages">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h14m0 0-4-4m4 4-4 4"/><path d="M20 16H6m0 0 4 4m-4-4 4-4"/></svg>
        </button>
        <label class="crs-xl-pick">
          <select class="crs-xl-select" data-crs-xl-to="${esc(b.id)}" aria-label="Output language">${pair(s.to)}</select></label>
      </div>
      <div class="crs-xl-panes">
        <div class="crs-xl-pane in">
          <textarea class="crs-xl-input" data-crs-xl-input="${esc(b.id)}" maxlength="${TRANSLATE_MAX}"
            placeholder="Enter text" aria-label="Enter text">${esc(s.text)}</textarea>
          <span class="crs-xl-count" data-crs-xl-count="${esc(b.id)}">${s.text.length}/${TRANSLATE_MAX}</span>
        </div>
        <div class="crs-xl-pane out">
          <div class="crs-xl-output" data-crs-xl-out="${esc(b.id)}" aria-live="polite">${s.busy
            ? `<span class="crs-xl-ph">Translating…</span>`
            : s.error ? `<span class="crs-xl-err">${esc(s.error)}</span>`
            : s.out ? esc(s.out) : `<span class="crs-xl-ph">Translation</span>`}</div>
        </div>
      </div>
    </div>`;
  }

  /* One question's stem and answer area (no deck arrows): topic pages and review sessions. */
  /* With split, the feedback comes back apart ({html, fb}) so a review can draw it under the card. */
  function questionHTML(c, b, i, split) {
    const q = questionsOf(b)[i] || {};
      const key = b.id + ":" + i;
      const res = state.results.get(key);
      const busy = state.busy.has(key);
      let answer = "", fb = "";
      if (q.mode === "math") {
        const err = state.mathErr.get(key);
        if (res) fb = feedbackHTML(res, key, `Answer: ${mathSpan(esc(String(res.key || "")), false)}`);
        answer = res
          ? `<div class="crs-math-ans">${mathSpan(esc(String(res.answer)), false)}</div>`
          : `<div class="crs-typed-row">
              <math-field class="crs-mathfield" data-crs-math="${esc(b.id)}" data-crs-qi="${i}" aria-label="Your answer"
                math-virtual-keyboard-policy="auto"${busy ? " read-only" : ""}>${esc(state.drafts.get(key) || "")}</math-field>
              <button class="btn mag sm" data-crs-mcheck="${esc(b.id)}" data-crs-qi="${i}"${busy ? " disabled" : ""}>${busy ? "Checking…" : "Check"}</button>
            </div>
            ${err ? `<div class="crs-math-err" role="status">${esc(err)}</div>` : ""}`;
      } else if (q.mode === "text") {
        const value = res ? String(res.answer) : (state.drafts.get(key) || "");
        answer = `<div class="crs-typed-row">
            <input class="input crs-typed" data-crs-typed="${esc(b.id)}" data-crs-qi="${i}" maxlength="120"
              value="${esc(value)}" placeholder="Type your answer" aria-label="Your answer"${res || busy ? " disabled" : ""}>
            ${res ? "" : `<button class="btn mag sm" data-crs-check="${esc(b.id)}" data-crs-qi="${i}"${busy ? " disabled" : ""}>${busy ? "Checking…" : "Check"}</button>`}
          </div>`;
        if (res) fb = feedbackHTML(res, key, `Answer: ${esc(String(res.key || ""))}`);
      } else {
        const picked = res ? Number(res.answer) : busy ? Number(state.drafts.get(key)) : null;
        answer = `<div class="crs-opts">${(q.options || []).map((o, n) => {
          let cls = "";
          if (res) cls = n === res.key ? " right" : (n === picked ? " wrong" : "");
          else if (busy && n === picked) cls = " picked";
          return `<button class="crs-opt${cls}" data-crs-answer="${esc(b.id)}" data-crs-qi="${i}" data-crs-opt="${n}"${res || busy ? " disabled" : ""}><span class="l">${"ABCDEF"[n] || n + 1}</span><span class="crs-rich">${inlineCode(o)}</span></button>`;
        }).join("")}</div>`;
        if (res) fb = feedbackHTML(res, key, "Incorrect");
      }
      const lvl = progressOf(c)[key]?.level || 0;
    const html = `${lvl ? `<span class="crs-lvl">${LEVELS[lvl]}</span>` : ""}<div class="crs-q crs-rich">${richText(q.q || "")}</div>${answer}`;
    return split ? { html, fb } : html + fb;
  }

  /* Opening a page starts each question deck on the first question that is new or due, skipping ones
     already answered today or still scheduled for later. Once per visit, after progress has loaded, so the
     arrows and fresh answers aren't overridden; going back to the contents starts a new visit. */
  function autoSkip(c, u, blocks) {
    const who = memberId();
    if (!who || state.progressFor !== c.id + ":" + who || !state.progress.has(c.id)) return;
    const visit = c.id + ":" + u.id;
    if (state.qAuto?.visit !== visit) state.qAuto = { visit, done: new Set() };
    const prog = progressOf(c), now = Date.now() / 1000;
    for (const b of blocks) {
      if (b.type !== "question" || state.qAuto.done.has(b.id)) continue;
      state.qAuto.done.add(b.id);
      const qs = questionsOf(b);
      const i = qs.findIndex((_, n) => {
        const key = b.id + ":" + n, e = prog[key];
        return !state.results.has(key) && (!e || e.due == null || e.due <= now);
      });
      if (i >= 0) state.qIndex.set(b.id, i);
    }
  }

  function blockHTML(c, b, u) {
    let body = "";
    if (b.type === "note") body = `<div class="crs-note crs-rich">${richText(b.payload?.text || "")}</div>`;
    else if (b.type === "heading") body = `<h3 class="crs-heading">${esc(b.payload?.text || "")}</h3>`;
    else if (b.type === "link") {
      const url = String(b.payload?.url || "");
      let host = url;
      try { host = new URL(url).hostname.replace(/^www\./, ""); } catch (e) {}
      const label = `<span class="crs-link-site">${esc(host)}<span aria-hidden="true">↗</span></span>
        <b>${esc(b.payload?.title || host)}</b>
        ${b.payload?.desc ? `<span class="crs-link-desc">${esc(b.payload.desc)}</span>` : ""}`;
      body = /^https?:\/\//i.test(url)
        ? `<a class="crs-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : `<div class="crs-link">${label}</div>`;
    }
    else if (b.type === "question") {
      const qs = questionsOf(b);
      const i = qs.length ? ((state.qIndex.get(b.id) || 0) % qs.length) : 0;
      body = `${questionHTML(c, b, i)}
        ${qs.length > 1 ? `<div style="display:flex;gap:6px;margin-top:8px"><button class="btn ghost sm" data-crs-qstep="-1" data-crs-qblock="${esc(b.id)}" aria-label="Previous question">←</button>
          <button class="btn ghost sm" data-crs-qstep="1" data-crs-qblock="${esc(b.id)}" aria-label="Next question">→</button>
          <span class="crs-dim" style="font-size:10px;align-self:center">${i + 1}/${qs.length}</span></div>` : ""}`;
    } else if (b.type === "sandbox") {
      /* The page reads its starter program and a per-block key from the hash; the key lets it keep a
         student's edits across the re-render that every answer click causes. */
      const code = String(b.payload?.code || "");
      const src = `${BASE}activities/code-sandbox.html#key=${encodeURIComponent(b.id)}&lang=${sandboxLang(b)}${code ? `&starter=${encodeURIComponent(code)}` : ""}`;
      body = `<div class="crs-sandbox"><iframe src="${esc(src)}" title="Code Sandbox" loading="lazy"></iframe></div>`;
    } else if (b.type === "translate") {
      body = translateHTML(b);
    } else if (b.type === "cards") {
      const cards = b.payload?.cards || [];
      const i = cards.length ? ((state.cardIndex.get(b.id) || 0) % cards.length) : 0;
      body = cards.length
        ? `<div style="display:grid;gap:8px"><div class="crs-q">${mathText(cards[i].term)}</div>
             <div class="crs-note">${mathText(cards[i].def)}</div>
             <div style="display:flex;gap:6px"><button class="btn ghost sm" data-crs-card="${esc(b.id)}" data-crs-step="-1">←</button>
             <button class="btn ghost sm" data-crs-card="${esc(b.id)}" data-crs-step="1">→</button>
             <span class="crs-dim" style="font-size:10px;align-self:center">${i + 1}/${cards.length}</span></div></div>`
        : `<div class="crs-dim" style="font-size:12px">No cards.</div>`;
    }
    return `<div class="grid-stack-item" data-crs-block="${esc(b.id)}" gs-id="${esc(b.id)}" ${(() => {
      const loc = b.layouts?.[u.id];
      const [dw, dh] = SIZES[b.type] || [6, 2];
      return `gs-w="${loc?.w || dw}" gs-h="${loc?.h || dh}"${loc ? ` gs-x="${loc.x}" gs-y="${loc.y}"` : ""}`;
    })()}>
      <div class="grid-stack-item-content">
        <article ${b.type === "question" && questionsOf(b).length ? `data-crs-qcard="${esc(b.id)}" data-crs-qi="${(state.qIndex.get(b.id) || 0) % questionsOf(b).length}" ` : ""}class="panel spot crs-card${b.type === "sandbox" ? " crs-card-sandbox" : ""}">
          <div class="body">${body}</div>
        </article>
      </div>
    </div>`;
  }

  function practiceHTML(c) {
    const u = currentUnit(c);
    // No unit is open until one is picked from the contents.
    if (!u || !unitList(c).some((x) => x.id === state.unit[c.id])) { state.qAuto = null; return contentsHTML(c); }
    const blocks = (c.blocks || []).filter((b) => (b.units || []).includes(u.id));
    autoSkip(c, u, blocks);
    const order = readingOrder(c);
    const i = order.findIndex((x) => x.id === u.id);
    const page = (x, cls, label) => x ? `<button type="button" class="panel spot crs-page ${cls}" data-crs-go="${esc(x.id)}"><small>${label}</small><b>${esc(x.title)}</b></button>` : "<span></span>";
    return `<span id="crsTop"></span>
      <div class="crs-practice"><div class="crs-main">
        ${blocks.length ? `<div class="grid-stack crs-grid" id="crsGrid">${blocks.map((b) => blockHTML(c, b, u)).join("")}</div>`
        : `<div class="panel empty crs-empty"><b>Nothing here yet</b></div>`}
        ${order.length > 1 ? `<div class="crs-pager">${page(order[i - 1], "prev", "‹ Previous")}${page(order[i + 1], "next", "Next ›")}</div>` : ""}
      </div></div>`;
  }

  function courseHTML(c) {
    // On a unit page the only way back is to the contents; from the contents it is to all courses.
    const inPage = unitList(c).some((x) => x.id === state.unit[c.id]);
    return `${inPage ? `<button class="btn ghost sm crs-back" data-crs-contents>← Contents</button>`
      : `<button class="btn ghost sm crs-back" data-crs-act="back">← All courses</button>`}
      <div class="panel crs-bar" style="--c:${esc(c.color || "#ff7a59")}">
        <span class="m">${esc(mark(c.code))}</span>
        <h2>${esc(c.name)}</h2>
        ${streakHTML(c.id)}
      </div>
      <div class="crs-body">${practiceHTML(c)}</div>`;
  }

  /* ---------------- render + wire ---------------- */
  function render(v) {
    if (!v) return;
    if (!state.ready) {
      if (!state.loading) load();
      v.innerHTML = `<div class="panel-h"><h2>Courses</h2></div>${skelHTML(3)}`;
      return;
    }
    const c = course();
    syncURL();
    // A review session is a focus mode: no site footer, so a growing answer doesn't tip the page into scrolling.
    document.body.classList.toggle("crs-review", !!state.session);
    if (state.session) {
      destroyGrid();
      v.innerHTML = sessionHTML();
      wireSession();
      typesetMath(v);
      return;
    }
    v.innerHTML = c ? courseHTML(c) : catalogueHTML();
    if (c) wireCourse(c); else wireCatalogue();
    destroyGrid();
    if (c) initGrid(c);
    typesetMath(v);
  }

  function wireCatalogue() {
    document.querySelectorAll("[data-crs-course]").forEach((b) => b.addEventListener("click", () => {
      state.courseId = b.dataset.crsCourse;
      delete state.unit[state.courseId];   // a course opens on its contents
      syncURL("push");
      render(view());
    }));
    document.querySelector("[data-crs-review]")?.addEventListener("click", () => reviewPicker());
    loadSummary();
    const input = document.getElementById("crsSearch");
    input?.addEventListener("input", () => {
      query = input.value;
      const pos = input.selectionStart;
      render(view());
      const next = document.getElementById("crsSearch");
      if (next) { next.focus(); next.setSelectionRange(pos, pos); }
    });
  }


  /* ---------------- Streaks ----------------
     A course's day counts once the member answers 5 different questions in it; the server decides and sends
     {days, today, count} with the review summary, the course progress and every answer. */
  const FLAME_OUT = "M10.5 1.2C14.8 3.4 13.6 7.6 15.9 10C17.2 8.9 17.6 7.2 17.5 5.6C20.4 8.7 21.3 13.6 21.1 17.8C20.8 24.4 16.9 28.8 12 28.8C6.9 28.8 2.9 25 2.9 19.6C2.9 13.4 8.6 9.6 10.5 1.2Z";
  const FLAME_IN = "M12 14.2C13.6 17.4 16.4 19 16.4 22.4C16.4 25.3 14.5 27.2 12 27.2C9.5 27.2 7.6 25.3 7.6 22.6C7.6 19.6 10.6 17.6 12 14.2Z";
  const FLAME_INK = { on: ["#ff9600", "#ff6a00", "#ffe66b", "#ffc800", 0.55], wait: ["#6b727b", "#5a6068", "#9aa1aa", "#8b929b", 0.25] };
  let flameN = 0;
  function flameSVG(kind, h) {
    const box = `width="${+(h * 24 / 30).toFixed(1)}" height="${h}" viewBox="0 0 24 30" aria-hidden="true"`;
    if (!FLAME_INK[kind]) return `<svg ${box}><path d="${FLAME_OUT}" fill="none" stroke="var(--line-2)" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
    const [o1, o2, i1, i2, hi] = FLAME_INK[kind], id = "crsFl" + (flameN++);
    return `<svg ${box}><defs>
      <linearGradient id="${id}o" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${o1}"/><stop offset="1" stop-color="${o2}"/></linearGradient>
      <linearGradient id="${id}i" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${i1}"/><stop offset="1" stop-color="${i2}"/></linearGradient></defs>
      <path d="${FLAME_OUT}" fill="url(#${id}o)"/><path d="${FLAME_IN}" fill="url(#${id}i)"/>
      <ellipse cx="9.6" cy="21.5" rx="1.1" ry="1.9" fill="#fff" opacity="${hi}" transform="rotate(-18 9.6 21.5)"/></svg>`;
  }
  const flameOf = (s) => (window.PCProgress ? window.PCProgress.flameState(s) : s?.today ? "on" : s?.days > 0 ? "wait" : "none");
  /* Stores a streak for the signed-in member; true when this one just lit today. */
  function setStreak(courseId, s) {
    const who = memberId();
    if (!who || !courseId || !s || typeof s.days !== "number") return false;
    const k = who + ":" + courseId, was = state.streak.get(k);
    state.streak.set(k, { days: s.days, today: !!s.today, count: s.count || 0 });
    return !!s.today && !!was && !was.today;
  }
  function streakHTML(courseId) {
    const who = memberId(), s = who ? state.streak.get(who + ":" + courseId) : null;
    if (!s) return "";
    const kind = flameOf(s);
    return `<span class="crs-streak crs-streak-${kind}" data-crs-streak="${esc(courseId)}" role="img" aria-label="${s.days}-day streak">${flameSVG(kind, 18)}<b>${s.days}</b></span>`;
  }
  function rowSide(courseId) {
    const due = rvCourse(courseId)?.due, fl = streakHTML(courseId);
    return due || fl ? `<span class="crs-row-side">${due ? `<span class="crs-due">${due} due</span>` : ""}${fl}</span>` : "";
  }

  /* ---------------- Review ----------------
     The server decides what is due and in what order; a session is a list of questions answered
     through the normal answer route, so levels and coins work as on topic pages. */
  const rvDue = () => state.rv.summary?.due || 0;
  const rvCourse = (id) => (state.rv.summary?.courses || []).find((x) => x.id === id) || null;
  async function loadSummary(force) {
    if (!memberId() || !window.PCReview || state.rv.busy) return;
    if (!force && Date.now() - state.rv.at < 60000) return;
    state.rv.busy = true;
    try {
      state.rv.summary = await window.PCReview.summary();
      for (const x of state.rv.summary?.courses || []) setStreak(x.id, x.streak);
    } catch (e) {}
    state.rv.at = Date.now();
    state.rv.busy = false;
    if (!state.session && !course()) render(view());
  }
  /* A unit's topics: itself (when it has questions) and its subunits, as summary rows. */
  function rvTopics(c, sum, t) {
    return [t, ...unitList(c).filter((x) => x.parent === t.id)]
      .map((u) => ({ u, s: sum.units?.[u.id] })).filter((x) => x.s);
  }
  const rvAdd = (rows, k) => rows.reduce((n, r) => n + (r.s[k] || 0), 0);
  const TICK = `<svg viewBox="0 0 10 8" aria-hidden="true"><path d="M1 4.2 3.8 7 9 1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const rvBox = (attrs, on, label, note) => `<label class="crs-rv-ck"><input type="checkbox" ${attrs}${on ? " checked" : ""}><span class="crs-rv-box">${TICK}</span>
    <span class="crs-rv-label">${label}</span>${note ? `<small>${note}</small>` : ""}</label>`;
  function reviewPicker() {
    const sum = state.rv.summary;
    if (!sum) return;
    const recent = Date.now() / 1000 - 21 * 86400;
    const PK = { tab: "due", due: new Set(), study: new Set() };
    // Due tab defaults: units with something due and a card touched in the last three weeks.
    for (const cs of sum.courses) {
      const c = state.items.find((x) => x.id === cs.id);
      if (!c) continue;
      for (const t of topUnits(c)) {
        const rows = rvTopics(c, cs, t).filter((r) => r.s.pool);
        if (rvAdd(rows, "due") && rows.some((r) => (r.s.last || 0) >= recent)) PK.due.add(cs.id + "|" + t.id);
      }
    }
    const day = (ts) => new Date(ts * 1000).toLocaleDateString([], { month: "short", day: "numeric" });
    const picks = () => {
      const out = [];
      for (const cs of sum.courses) {
        const c = state.items.find((x) => x.id === cs.id);
        if (!c) continue;
        for (const t of topUnits(c)) {
          for (const r of rvTopics(c, cs, t)) {
            if (PK.tab === "due" ? PK.due.has(cs.id + "|" + t.id) && r.s.pool : PK.study.has(cs.id + "|" + r.u.id) && !r.s.off)
              out.push({ course: cs.id, unit: r.u.id, n: PK.tab === "due" ? r.s.due : r.s.total });
          }
        }
      }
      return out;
    };
    const treeHTML = () => sum.courses.map((cs) => {
      const c = state.items.find((x) => x.id === cs.id);
      if (!c) return "";
      const units = topUnits(c).map((t) => {
        const rows = rvTopics(c, cs, t);
        if (PK.tab === "due") {
          const pool = rows.filter((r) => r.s.pool), due = rvAdd(pool, "due");
          if (!due) return "";
          const k = cs.id + "|" + t.id, last = Math.max(0, ...pool.map((r) => r.s.last || 0));
          return rvBox(`data-rv-due="${esc(k)}"`, PK.due.has(k), esc(t.title),
            `${due} due${!PK.due.has(k) && last ? ` · ${esc(day(last))}` : ""}`);
        }
        const open = rows.filter((r) => !r.s.off);
        if (!open.length) return "";
        const total = rvAdd(open, "total"), fresh = rvAdd(open, "fresh"), all = open.every((r) => PK.study.has(cs.id + "|" + r.u.id));
        const note = !fresh && !rvAdd(open, "due") && !rvAdd(open, "missed") ? "all proficient" : `${total} questions · ${fresh} new`;
        return `<div class="crs-rv-unit">${rvBox(`data-rv-sunit="${esc(cs.id + "|" + t.id)}"`, all, esc(t.title), note)}
          ${open.length > 1 ? `<div class="crs-rv-subs">${open.map((r) => rvBox(`data-rv-study="${esc(cs.id + "|" + r.u.id)}"`,
            PK.study.has(cs.id + "|" + r.u.id), r.u.id === t.id ? "Overview" : esc(r.u.title))).join("")}</div>` : ""}</div>`;
      }).join("");
      if (!units) return "";
      return `<section class="crs-rv-course"><div class="crs-rv-cname">${esc(cs.name)}${PK.tab === "due" ? `<small>${cs.due} due</small>` : ""}</div>${units}</section>`;
    }).join("") || `<p class="crs-dim crs-rv-empty">${PK.tab === "due" ? "Nothing is due." : "No courses with questions yet."}</p>`;
    const draw = () => {
      const p = picks(), n = Math.min(20, p.reduce((a, x) => a + x.n, 0));
      return `<h2>Review</h2>
        <div class="crs-rv-tabs" role="tablist">
          <button type="button" class="chip" data-rv-tab="due" aria-pressed="${PK.tab === "due"}">Review what's due</button>
          <button type="button" class="chip" data-rv-tab="study" aria-pressed="${PK.tab === "study"}">Study a selection</button></div>
        <div class="crs-rv-tree">${treeHTML()}</div>
        <div class="m-foot"><span class="crs-dim">${n} ${n === 1 ? "question" : "questions"}</span>
          <button type="button" class="btn mag" data-rv-start${n ? "" : " disabled"}>Start</button></div>`;
    };
    ui().openModal(`<div class="crs-rv" id="crsRv">${draw()}</div>`, null, false);
    // Listeners live on the picker's own box, so the shared #modal carries nothing into the next popup.
    const md = document.getElementById("crsRv");
    const redraw = () => { const top = md.querySelector(".crs-rv-tree")?.scrollTop || 0; md.innerHTML = draw(); md.querySelector(".crs-rv-tree").scrollTop = top; };
    md.addEventListener("click", async (e) => {
      const tab = e.target.closest("[data-rv-tab]");
      if (tab) { PK.tab = tab.dataset.rvTab; redraw(); return; }
      const start = e.target.closest("[data-rv-start]");
      if (start && !start.disabled) {
        start.disabled = true;
        try {
          const r = await window.PCReview.session(PK.tab, picks().map(({ course, unit }) => ({ course, unit })), 20);
          if (!r.items?.length) { ui().toast("Nothing to review there."); start.disabled = false; return; }
          ui().closeModal();
          state.session = { items: r.items, i: 0, streak: 0, right: 0, marked: new Set() };
          // Today's earlier answers would show these as already done, and the click would never count.
          r.items.forEach((x) => { const k = x.block + ":" + x.qi; state.results.delete(k); state.drafts.delete(k); state.mathErr.delete(k); });
          render(view());
          window.scrollTo({ top: 0 });
        } catch (err) { ui().toast(err.message || "Couldn't start the review.", true); start.disabled = false; }
      }
    });
    md.addEventListener("change", (e) => {
      const el = e.target;
      const set = (s2, k, on) => (on ? s2.add(k) : s2.delete(k));
      if (el.dataset.rvDue) set(PK.due, el.dataset.rvDue, el.checked);
      else if (el.dataset.rvStudy) set(PK.study, el.dataset.rvStudy, el.checked);
      else if (el.dataset.rvSunit) {
        const [cid, uid] = el.dataset.rvSunit.split("|");
        const c = state.items.find((x) => x.id === cid), cs = rvCourse(cid);
        if (c && cs) rvTopics(c, cs, unitList(c).find((x) => x.id === uid)).filter((r) => !r.s.off)
          .forEach((r) => set(PK.study, cid + "|" + r.u.id, el.checked));
      } else return;
      redraw();
    });
  }
  /* A finished question: count it once (first answer), for the score and the run of right answers. */
  function sessionMark(key, correct) {
    const S = state.session, it = S?.items[S.i];
    if (!it || it.block + ":" + it.qi !== key || S.marked.has(S.i)) return;
    S.marked.add(S.i);
    if (correct) { S.right++; S.streak++; } else S.streak = 0;
  }
  function sessionEnd() {
    state.session = null;
    loadSummary(true);
    render(view());
    window.scrollTo({ top: 0 });
  }
  function sessionHTML() {
    const S = state.session, n = S.items.length;
    if (S.i >= n) {
      return `<div class="crs-rv-sess"><div class="panel crs-rv-done"><h3>${S.right} / ${n} right</h3>
        <button type="button" class="btn mag" data-crs-rv-exit>Back to courses</button></div></div>`;
    }
    const it = S.items[S.i];
    const c = state.items.find((x) => x.id === it.course);
    const b = (c?.blocks || []).find((x) => x.id === it.block);
    const unit = unitList(c).find((u) => u.id === it.unit);
    const res = state.results.get(it.block + ":" + it.qi);
    const q = b ? questionHTML(c, b, it.qi, true) : null;
    return `<div class="crs-rv-sess">
      <div class="crs-rv-top"><button type="button" class="btn ghost sm" data-crs-rv-exit aria-label="End review">✕</button>
        <div class="crs-rv-bar"><i style="width:${Math.round(100 * S.marked.size / n)}%"></i></div>
        <span class="crs-rv-n">${S.i + 1} / ${n}</span>${S.streak >= 2 ? `<span class="crs-rv-streak">${S.streak} in a row</span>` : ""}</div>
      <div class="crs-rv-where">${esc(c?.name || "")}${unit ? ` · ${esc(unit.title)}` : ""}</div>
      ${b ? `<article class="panel crs-card crs-rv-card" data-crs-qcard="${esc(it.block)}" data-crs-qi="${it.qi}"><div class="body">${q.html}</div></article>${q.fb}`
        : `<div class="panel empty crs-empty"><b>This question was removed</b></div>`}
      <div class="crs-rv-foot"><button type="button" class="crs-link-btn" data-crs-rv-stop>Stop reviewing this topic</button>
        ${res || !b ? `<button type="button" class="btn mag" data-crs-rv-next>${S.i + 1 < n ? "Next →" : "Finish"}</button>`
          : `<span class="btn mag crs-rv-slot" aria-hidden="true">Next →</span>`}</div>
    </div>`;
  }
  function wireSession() {
    const S = state.session, it = S.items[S.i];
    document.querySelectorAll("[data-crs-rv-exit]").forEach((b) => b.addEventListener("click", sessionEnd));
    document.querySelector("[data-crs-rv-next]")?.addEventListener("click", () => {
      S.i++;
      render(view());
      window.scrollTo({ top: 0 });
    });
    document.querySelector("[data-crs-rv-stop]")?.addEventListener("click", async () => {
      try { await window.PCReview.setOff(it.course, it.unit, true); } catch (e) { return ui().toast(e.message || "Couldn't change that.", true); }
      state.off.set(it.course, new Set([...(state.off.get(it.course) || []), it.unit]));
      // Drop the rest of that topic from this session.
      S.items = S.items.filter((x, n) => n <= S.i || x.course !== it.course || x.unit !== it.unit);
      if (!state.results.has(it.block + ":" + it.qi)) S.items.splice(S.i, 1);
      ui().toast("Removed from Review.");
      render(view());
    });
    const c = it && state.items.find((x) => x.id === it.course);
    if (c) wireAnswers(c);
  }

  /* Answer feedback fires on the freshly rendered option: green sparks on a hit,
     a dull red bounce on a miss. */
  function answerFx(blockId, qi, opt, correct) {
    const el = [...document.querySelectorAll("[data-crs-answer]")].find((x) =>
      x.dataset.crsAnswer === blockId && x.dataset.crsQi === qi && x.dataset.crsOpt === String(opt));
    if (!el) return;
    const cls = correct ? "fx-right" : "fx-wrong";
    el.classList.add(cls);
    el.addEventListener("animationend", (e) => { if (e.target === el) el.classList.remove(cls); }, { once: true });
    setTimeout(() => el.classList.remove(cls), 900);
  }

  /* Answer controls on question cards: topic pages and review sessions share them. */
  function wireAnswers(c) {
    document.querySelectorAll("[data-crs-answer]").forEach((b) => b.addEventListener("click", (e) =>
      answerQuestion(c, b.dataset.crsAnswer, b.dataset.crsQi, Number(b.dataset.crsOpt), b, e)));
    /* How each answer was given (pointer moves, keys) goes along with it, and when its question appeared. */
    document.querySelectorAll("[data-crs-qcard]").forEach((card) => {
      const key = card.dataset.crsQcard + ":" + card.dataset.crsQi;
      if (!state.results.has(key) && !state.shown.has(key)) state.shown.set(key, Date.now());
      const bump = (f) => { state.activeQ = key; sigBump(key, f); };
      card.addEventListener("pointermove", () => bump("moves"), { passive: true });
      card.addEventListener("pointerdown", () => bump("moves"), { passive: true });   // a phone tap has no move
      card.addEventListener("keydown", () => bump("keys"));
      card.addEventListener("focusin", () => { state.activeQ = key; });
    });
    if (!look.key && !look.rs) lookBase();
    document.querySelectorAll("[data-crs-retry]").forEach((b) => b.addEventListener("click", () => {
      state.results.delete(b.dataset.crsRetry);
      render(view());
    }));
    /* Typed answers: keep the draft across re-renders, check on click or Enter. */
    document.querySelectorAll("[data-crs-typed]").forEach((input) => {
      const key = input.dataset.crsTyped + ":" + input.dataset.crsQi;
      input.addEventListener("input", () => state.drafts.set(key, input.value));
    });
    document.querySelectorAll("[data-crs-check]").forEach((btn) => {
      const id = btn.dataset.crsCheck, qi = btn.dataset.crsQi;
      const submit = (e) => {
        const input = document.querySelector(`[data-crs-typed="${id}"][data-crs-qi="${qi}"]`);
        const value = (input?.value || "").trim();
        if (!value) return input?.focus();
        answerQuestion(c, id, qi, value, btn, e);
      };
      btn.addEventListener("click", submit);
      const input = document.querySelector(`[data-crs-typed="${id}"][data-crs-qi="${qi}"]`);
      input?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); submit(e); }
      });
    });
    /* Math answers are graded by static/server/math.js. An unfinished or
       rewritten-question answer comes back as an error to fix, and is not locked. */
    document.querySelectorAll("math-field[data-crs-math]").forEach((mf) => {
      const id = mf.dataset.crsMath, qi = mf.dataset.crsQi, key = id + ":" + qi;
      mf.addEventListener("input", () => {
        state.drafts.set(key, mf.value);
        if (state.mathErr.delete(key)) mf.closest(".body")?.querySelector(".crs-math-err")?.remove();
      });
      mf.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); checkMath(c, id, qi, mf.value, mf, e); }
      }, true);
    });
    document.querySelectorAll("[data-crs-mcheck]").forEach((btn) => btn.addEventListener("click", (e) => {
      const id = btn.dataset.crsMcheck, qi = btn.dataset.crsQi;
      const mf = document.querySelector(`math-field[data-crs-math="${id}"][data-crs-qi="${qi}"]`);
      checkMath(c, id, qi, mf ? mf.value : state.drafts.get(id + ":" + qi) || "", btn, e);
    }));
  }

  function wireCourse(c) {
    loadProgress(c);
    document.querySelectorAll("[data-crs-act='back']").forEach((b) => b.addEventListener("click", () => {
      state.courseId = null; syncURL("push"); render(view());
    }));
    document.querySelectorAll("[data-crs-unit]").forEach((b) => b.addEventListener("click", () => {
      state.unit[c.id] = b.dataset.crsUnit; render(view());
    }));
    // Contents <-> page moves: remember the page, then bring the top of the new view into sight.
    const showTop = () => {
      const top = document.getElementById("crsTop");
      if (top && top.getBoundingClientRect().top < 0) top.scrollIntoView({ block: "start", behavior: "smooth" });
    };
    document.querySelectorAll("[data-crs-go]").forEach((b) => b.addEventListener("click", () => {
      state.unit[c.id] = state.last[c.id] = b.dataset.crsGo;
      render(view());
      showTop();
    }));
    document.querySelectorAll("[data-crs-contents]").forEach((b) => b.addEventListener("click", () => {
      delete state.unit[c.id];
      render(view());
      showTop();
    }));
    document.querySelectorAll("[data-crs-toc]").forEach((b) => b.addEventListener("click", () => {
      state.tocMode = b.dataset.crsToc === "grid" ? "grid" : "list";
      try { localStorage.setItem("pc.crs.toc", state.tocMode); } catch (e) {}
      render(view());
    }));
    document.querySelectorAll("[data-crs-rv-off]").forEach((b) => b.addEventListener("click", async () => {
      const unit = b.dataset.crsRvOff, offs = state.off.get(c.id) || new Set();
      const stopped = [unit, ...unitList(c).filter((x) => x.parent === unit).map((x) => x.id)].filter((id) => offs.has(id));
      b.disabled = true;
      try {
        let r = null;
        if (stopped.length) for (const id of stopped) r = await window.PCReview.setOff(c.id, id, false);
        else r = await window.PCReview.setOff(c.id, unit, true);
        state.off.set(c.id, new Set(r?.off || []));
        state.rv.at = 0;   // the due counts change
      } catch (e) { ui().toast(e.message || "Couldn't change that.", true); }
      render(view());
    }));
    document.querySelectorAll("[data-crs-toggle]").forEach((b) => b.addEventListener("click", () => {
      const open = tocOpenSet(c), id = b.dataset.crsToggle, body = b.parentElement.querySelector(".crs-toc-body");
      const on = !open.has(id);
      if (on) open.add(id); else open.delete(id);
      b.setAttribute("aria-expanded", String(on));
      if (body) body.hidden = !on;
    }));
    const find = document.getElementById("crsFind");
    find?.addEventListener("input", () => {
      const q = find.value.trim().toLowerCase();
      let shown = 0;
      document.querySelectorAll("[data-crs-sec]").forEach((sec) => {
        const unitHit = !q || sec.querySelector(".crs-toc-utitle").textContent.toLowerCase().includes(q);
        let any = false;
        sec.querySelectorAll(".crs-toc-list li").forEach((li) => {
          const hit = unitHit || li.textContent.toLowerCase().includes(q);
          li.hidden = !hit;
          if (hit) any = true;
        });
        sec.hidden = !(unitHit || any);
        // A search opens collapsed units so their matching topics show; clearing it restores the list.
        const body = sec.querySelector(".crs-toc-body"), tg = sec.querySelector("[data-crs-toggle]");
        if (body && tg) body.hidden = q ? !any : tg.getAttribute("aria-expanded") !== "true";
        if (!sec.hidden) shown++;
      });
      document.querySelector(".crs-toc-none").hidden = shown > 0;
    });
    find?.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      // Prefer the first matching topic; fall back to a matching unit.
      const q = find.value.trim().toLowerCase();
      const items = [...document.querySelectorAll("[data-crs-sec]:not([hidden]) li:not([hidden]) .crs-toc-item")];
      const unit = document.querySelector("[data-crs-sec]:not([hidden]) .crs-toc-unit");
      (items.find((x) => x.textContent.toLowerCase().includes(q)) || items[0] || unit)?.click();
    });
    wireAnswers(c);
    document.querySelectorAll("[data-crs-qblock]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.crsQblock;
      const n = questionsOf((c.blocks || []).find((x) => x.id === id)).length || 1;
      state.qIndex.set(id, (((state.qIndex.get(id) || 0) + Number(b.dataset.crsQstep)) % n + n) % n);
      render(view());
    }));
    document.querySelectorAll("[data-crs-card]").forEach((b) => b.addEventListener("click", () => {
      const id = b.dataset.crsCard;
      const block = (c.blocks || []).find((x) => x.id === id);
      const n = block?.payload?.cards?.length || 1;
      state.cardIndex.set(id, (((state.cardIndex.get(id) || 0) + Number(b.dataset.crsStep)) % n + n) % n);
      render(view());
    }));
    document.querySelectorAll("[data-crs-xl-input]").forEach((el) => {
      const block = (c.blocks || []).find((x) => x.id === el.dataset.crsXlInput);
      if (!block) return;
      const s = trState(block);
      el.addEventListener("input", () => {
        s.text = el.value;
        s.seq += 1;                 // any reply already in flight is for older text
        s.busy = false;
        s.error = "";
        const count = el.closest(".crs-xl")?.querySelector("[data-crs-xl-count]");
        if (count) count.textContent = `${s.text.length}/${TRANSLATE_MAX}`;
        clearTimeout(s.timer);
        if (!s.text.trim()) {
          s.out = "";
          trPaint(block, s);
          return;
        }
        s.timer = setTimeout(() => trRun(block), 650);
      });
    });
    document.querySelectorAll("[data-crs-xl-swap]").forEach((b) => b.addEventListener("click", () => {
      const block = (c.blocks || []).find((x) => x.id === b.dataset.crsXlSwap);
      if (block) trSwap(block, trState(block).to);
    }));
    document.querySelectorAll("[data-crs-xl-from]").forEach((sel) => sel.addEventListener("change", () => {
      const block = (c.blocks || []).find((x) => x.id === sel.dataset.crsXlFrom);
      if (block) trSwap(block, sel.value);
    }));
    document.querySelectorAll("[data-crs-xl-to]").forEach((sel) => sel.addEventListener("change", () => {
      const block = (c.blocks || []).find((x) => x.id === sel.dataset.crsXlTo);
      if (!block) return;
      const s = trState(block);
      if (sel.value !== s.to) trSwap(block, s.to);
    }));
  }

  function destroyGrid() {
    if (!grid) return;
    try { grid.destroy(false); } catch (e) {}
    grid = null;
  }

  /* GridStack only lays the page out from each block's saved place; nothing moves here. */
  function initGrid(c) {
    const el = document.getElementById("crsGrid");
    if (!el || !window.GridStack || !currentUnit(c)) return;
    grid = window.GridStack.init({ column: window.innerWidth < 760 ? 1 : 12, cellHeight: 88, margin: 7, float: true, animate: true, staticGrid: true }, el);
  }

  /* Java is the default and is never stored, so older blocks keep their exact payload. */
  function sandboxLang(b) {
    const lang = b.payload?.lang;
    return lang === "python" || lang === "javascript" ? lang : "java";
  }
  /* ---------------- boot ---------------- */
  window.PCCoursesView = {
    render,
    /** Question text helpers for other views that ask questions (Practice exams): same look, same math. */
    kit: { richText, inlineCode, typeset: typesetMath },
  };
  /* Browser Back/Forward across course pages. Only course navigation pushes
     history entries, so re-reading the course id here is enough. */
  window.addEventListener("popstate", () => {
    if (ui().S.tab !== "courses") return;
    const id = courseIdInURL();
    if (id === state.courseId) return;
    state.courseId = id && state.items.some((c) => c.id === id) ? id : null;
    render(view());
  });
  let resizeTimer = 0;
  window.addEventListener("resize", () => {
    if (!grid) return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (!grid) return;
      const col = window.innerWidth < 760 ? 1 : 12;
      if (grid.getColumn() === col) return;
      // Re-render instead of grid.column(), which keeps the narrow layout's sizes.
      destroyGrid();
      render(view());
    }, 150);
  });
})();
