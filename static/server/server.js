/* Practice Center without a server: every /api route the pages use, answered in the browser.

   Progress lives in this browser's localStorage, one key per table ("pcs.cards", "pcs.ledger"…). A route first waits
   for any course or exam files it needs, then reads, changes and saves its tables in one synchronous go, so two tabs
   or an activity in its own frame can't interleave. PCServer.handle(method, path, body) → {status, body}.

   "Today" is the visitor's own calendar day. Times are unix seconds. */
(() => {
  "use strict";
  const G = typeof globalThis !== "undefined" ? globalThis : window;
  const ROOT = G.PCS_ROOT || (typeof document !== "undefined" && document.currentScript ? new URL("../../", document.currentScript.src).href : "./");

  /* ----- saved tables */
  const PRE = "pcs.", memory = new Map();
  let store = null;
  try { const t = PRE + "test"; localStorage.setItem(t, "1"); localStorage.removeItem(t); store = localStorage; } catch (e) { /* kept in memory only */ }
  const readRaw = (k) => (store ? store.getItem(PRE + k) : memory.has(k) ? memory.get(k) : null);
  const EMPTY = {
    cards: {}, attempts: [], days: {}, off: {}, ledger: [], earned: {}, ach: {}, claims: {}, exams: {}, study: { now: null, log: [] },
    lane: { owned: {}, layout: null, look: null }, me: { name: "", since: 0 }, combo: { n: 0, at: 0 },
    stamps: {}, who: {},   // when "off", "lane" and "me" last changed here; this player's online identity (online.js)
    club: {}, cheat: {},   // the key that claims a name on Standings (club.js); a day's cheat report, sent only to the admin
  };
  const TABLES = Object.keys(EMPTY);
  const cache = {};
  function table(k) {
    const raw = readRaw(k);
    if (!cache[k] || cache[k].raw !== raw) {
      let v = null;
      try { v = raw == null ? null : JSON.parse(raw); } catch (e) { v = null; }
      cache[k] = { raw, v: v == null ? structuredClone(EMPTY[k]) : v };
    }
    return cache[k].v;
  }
  const put = (k, v) => { cache[k] = { raw: readRaw(k), v: structuredClone(v) }; };   // replace a table; write() stores it
  const STAMPED = ["off", "lane", "me"];   // no times of their own, so the newest copy wins when two devices merge
  function save(...names) {
    const touched = names.filter((k) => STAMPED.includes(k));
    if (touched.length) { touched.forEach((k) => { table("stamps")[k] = clock(); }); names = [...names, "stamps"]; }
    write(names);
    tell("pc-save", { tables: names });
  }
  function write(names) {
    for (const k of names) {
      const raw = JSON.stringify(table(k));
      try { if (store) store.setItem(PRE + k, raw); else memory.set(k, raw); }
      catch (e) { delete cache[k]; throw new Fail(507, "This browser is out of space for saved progress."); }
      cache[k].raw = raw;
    }
  }

  class Fail extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra || {}; } }
  const fail = (msg, status = 400, extra) => { throw new Fail(status, msg, extra); };
  const clock = () => Date.now() / 1000;
  const newId = (p) => p + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  function hash(s) {   // cyrb53: names a question by its text
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
  }
  const shuffle = (list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

  /* ----- days */
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const midnight = (d, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add);
  const today = (now) => iso(new Date(now * 1000));
  const dayStart = (now) => midnight(new Date(now * 1000)).getTime() / 1000;
  const shift = (day, n) => { const [y, m, d] = day.split("-").map(Number); return iso(new Date(y, m - 1, d + n)); };
  function windows(now) {   // the current day, and the week from Monday
    const d = midnight(new Date(now * 1000)), w = midnight(d, -((d.getDay() + 6) % 7));
    return { day: { period: iso(d), from: d.getTime() / 1000, to: midnight(d, 1).getTime() / 1000 },
             week: { period: iso(w), from: w.getTime() / 1000, to: midnight(w, 7).getTime() / 1000 } };
  }

  /* ----- coins */
  const balance = () => Math.round(table("ledger").reduce((s, r) => s + r.delta, 0));
  const paid = (id) => table("ledger").some((r) => r.id === id);
  /** Pay (or charge) once: a row with a known id never pays twice. */
  function pay(id, delta, kind, ref, now) {
    if (paid(id)) return 0;
    table("ledger").push({ id, delta, kind, ref, at: now });
    save("ledger");
    tell("pc-coins", { balance: balance() });
    return delta;
  }
  const tell = (name, detail) => { if (G.dispatchEvent) setTimeout(() => G.dispatchEvent(new CustomEvent(name, { detail })), 0); };

  /* ----- course and exam files */
  const files = {};
  const load = (path) => (files[path] ||= fetch(ROOT + "data/" + path, { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(path);
    return r.json();
  }).catch(() => { delete files[path]; throw new Fail(503, "Couldn't load that. Check your connection."); }));
  const DATA = { courses: {}, exams: {}, lane: null };
  const byId = (list) => Object.fromEntries(list.map((x) => [x.id, x]));
  const need = {
    courses: async () => { if (!Object.keys(DATA.courses).length) DATA.courses = byId(await Promise.all((await load("index.json")).courses.map((id) => load(`courses/${id}.json`)))); },
    exams: async () => { if (!Object.keys(DATA.exams).length) DATA.exams = byId(await Promise.all((await load("index.json")).exams.map((id) => load(`exams/${id}.json`)))); },
    lane: async () => { DATA.lane ||= await load("lane.json"); },
  };
  const course = (id) => (Object.hasOwn(DATA.courses, id) ? DATA.courses[id] : null);
  const courses = () => Object.values(DATA.courses).sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id));

  /** Every question in a course: {block, qi, q, units, key}. */
  function questions(c) {
    if (!c._qs) {
      const out = [];
      for (const b of c.blocks || []) {
        if (b.type !== "question") continue;
        const p = b.payload || {}, qs = Array.isArray(p.questions) ? p.questions : p.q ? [p] : [];
        qs.forEach((q, qi) => out.push({ block: b.id || "", qi, q, units: b.units || [], key: `${b.id}:${hash(String(q.q || ""))}` }));
      }
      Object.defineProperty(c, "_qs", { value: out });
    }
    return c._qs;
  }
  const KEYS = ["answer", "accept", "exp"];
  const hide = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !KEYS.includes(k)));
  function publicCourse(c) {   // what a page gets: answers arrive only with a graded answer
    return { ...c, blocks: c.blocks.map((b) => {
      if (b.type !== "question") return b;
      const p = hide(b.payload || {});
      if (Array.isArray(p.questions)) p.questions = p.questions.map(hide);
      return { ...b, payload: p };
    }) };
  }

  /* ----- grading */
  const norm = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  const keyText = (q) => ((q.mode || "mc") === "mc" ? q.answer : (q.accept || [""])[0]);
  /** {correct, answer} or {error, retry}. */
  function grade(q, raw) {
    const mode = q.mode || "mc";
    if (mode === "math") {
      const answer = String(raw ?? "").slice(0, 200), v = G.PCMath.check(q.accept || [], answer);
      if (v === "unreadable") return { error: "That isn't a complete answer yet.", retry: true };
      if (v === "unsimplified") return { error: "Give your final answer, not the question rewritten.", retry: true };
      return { answer, correct: v === "right" };
    }
    if (mode === "text") {
      const answer = String(raw ?? "").slice(0, 120);
      if (!answer.trim()) return { error: "Type an answer first." };
      return { answer, correct: (q.accept || []).some((a) => norm(a) === norm(answer)) };
    }
    if (mode !== "mc") return { error: "That question can't be graded." };
    const n = raw === "" || raw == null ? NaN : Number(raw);
    if (!Number.isInteger(n) || n < 0 || n >= (q.options || []).length) return { error: "Pick an answer first." };
    return { answer: n, correct: n === Number(q.answer) };
  }

  /* ----- course progress */
  const NEW = 0, LEARNING = 1, PROFICIENT = 2, MASTERED = 3;
  const LEVEL_COINS = { 1: 5, 2: 8, 3: 12 }, TOPIC_COINS = 15, STREAK_MIN = 5;
  const levelOf = (days, ok) => (!ok || days < 3 ? LEARNING : days < 21 ? PROFICIENT : MASTERED);
  const spread = (x) => (x <= 0 ? 0 : Math.max(1, Math.floor(x * (0.8 + Math.random() * 0.4) + 0.5)));
  const cardsOf = (cid) => (table("cards")[cid] ||= {});
  function topicStatus(cid, list, now) {
    if (!list.length) return "none";
    const cards = cardsOf(cid), got = list.map((q) => cards[q.key]).filter(Boolean);
    if (!got.length) return "new";
    if (got.some((c) => !c.ok || c.due <= now)) return "restudy";
    return got.length === list.length && got.every((c) => c.level >= PROFICIENT) ? "green" : "progress";
  }
  function streakOf(cid, now) {
    const day = today(now), done = new Set(table("days")[cid] || []), from = dayStart(now);
    let at = done.has(day) ? day : shift(day, -1), n = 0;
    while (done.has(at)) { n++; at = shift(at, -1); }
    return { days: n, today: done.has(day), count: new Set(table("attempts").filter((a) => a.c === cid && a.at >= from).map((a) => a.k)).size };
  }
  function bestRun(days) {
    const have = new Set(days); let best = 0;
    for (const d of have) {
      if (have.has(shift(d, -1))) continue;
      let n = 1, at = shift(d, 1);
      while (have.has(at)) { n++; at = shift(at, 1); }
      best = Math.max(best, n);
    }
    return best;
  }

  function progress(cid) {
    const c = course(cid);
    if (!c) return { member: true, q: {} };
    const now = clock(), cards = cardsOf(cid), from = dayStart(now), last = {}, q = {};
    table("attempts").forEach((a) => { if (a.c === cid && a.at >= from) last[a.k] = a; });
    for (const e of questions(c)) {
      const k = cards[e.key];
      if (!k) continue;
      const out = { level: k.level, due: k.due, miss: !k.ok }, a = last[e.key];
      if (a) out.last = { answer: a.a, correct: !!a.ok, exp: String(e.q.exp || ""), key: keyText(e.q) };
      q[`${e.block}:${e.qi}`] = out;
    }
    return { member: true, q, off: [...(table("off")[cid] || [])].sort(), streak: streakOf(cid, now) };
  }

  function answer(cid, body) {
    const c = course(cid), e = c && questions(c).find((x) => x.block === body.block && x.qi === Number(body.qi));
    if (!e) fail("Unknown question.", 404);
    const g = grade(e.q, body.answer);
    if (g.error) fail(g.error, 400, g.retry ? { retry: true } : {});
    const now = clock(), cards = cardsOf(cid), old = cards[e.key];
    let coins = 0, level = old ? old.level : NEW, due = old ? old.due : null;
    const from = level, graded = !old || old.due <= now;
    if (graded) {
      const r = G.PCFsrs.review(old ? { s: old.s, d: old.d, last: old.last } : null, g.correct, now);
      level = levelOf(r.days, g.correct); due = r.card.due;
      const best = old ? old.best : NEW;
      cards[e.key] = { s: r.card.s, d: r.card.d, last: now, due, level, best: g.correct ? Math.max(best, level) : best, ok: g.correct ? 1 : 0 };
      const combo = table("combo");
      combo.n = !g.correct ? 0 : now - combo.at <= 600 ? combo.n + 1 : 1; combo.at = now;
      save("cards", "combo");
      if (g.correct) {
        const mult = Math.min(1 + 0.1 * Math.max(0, combo.n - 2), 1.5);
        for (let lv = best + 1; lv <= level; lv++) coins += pay(`CL:${cid}:${e.key}:${lv}`, spread(LEVEL_COINS[lv] * mult), "course", e.key, now);
        for (const u of new Set(e.units)) {
          if (topicStatus(cid, questions(c).filter((x) => x.units.includes(u)), now) === "green") coins += pay(`CT:${cid}:${u}`, spread(TOPIC_COINS), "course", `${cid}:${u}`, now);
        }
        syncCards(c, now);
      }
    }
    const log = table("attempts"), prev = log.length ? log[log.length - 1].at : null;
    watch(e, body, g.correct, graded, now, prev);
    log.push({ c: cid, k: e.key, a: g.answer, ok: g.correct ? 1 : 0, g: graded ? 1 : 0, at: now });
    if (log.length > 400 && log[0].at < now - 45 * 86400) log.splice(0, log.findIndex((a) => a.at >= now - 40 * 86400));
    save("attempts");
    let streak = streakOf(cid, now);
    if (streak.count >= STREAK_MIN && !streak.today) {
      const days = (table("days")[cid] ||= []);
      days.push(today(now)); save("days"); streak = streakOf(cid, now);
    }
    if (graded && g.correct) checkAch(now);
    return { practice: !graded, graded, level, level_from: from, due, coins, elo: 0, streak,
             correct: g.correct, exp: String(e.q.exp || ""), key: keyText(e.q) };
  }

  /* ----- the anti-cheat, as on the original site (cheat.js scores it). Each answer joins a window of recent ones with how
     it was given; when the score reaches the threshold, the day gets a report that club.js sends to the admin only.
     Nothing here is ever shown to the member. */
  const win = [], SIGS = ["trusted", "moves", "keys", "vis", "wd", "away", "blur", "outms", "panel", "ctx", "copy", "shot"];
  const clubDay = (now) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(now * 1000));
  /** Other accounts that answered questions on this browser in the last 7 days. */
  function othersHere(now) {
    let user = "", seen = {};
    try { user = JSON.parse(localStorage.getItem("pcs.account") || "null")?.user || ""; seen = JSON.parse(localStorage.getItem("pc.devseen") || "{}") || {}; } catch (e) { return 0; }
    if (!user) return 0;
    seen[hash("u:" + user)] = now;
    seen = Object.fromEntries(Object.entries(seen).filter(([, t]) => now - num(t) < 7 * 86400));
    try { localStorage.setItem("pc.devseen", JSON.stringify(seen)); } catch (e) {}
    return Object.keys(seen).length - 1;
  }
  function watch(e, body, correct, graded, now, prev) {
    const C = G.PCCheat; if (!C) return;
    const sig = body.sig && typeof body.sig === "object" ? body.sig : {};
    const shown = Number.isFinite(body.shown) && body.shown >= 0 ? body.shown : null, gap = prev != null ? (now - prev) * 1000 : null;
    const ms = shown == null ? gap : gap == null ? shown : Math.min(shown, gap);
    const chars = String(e.q.q || "").length + Math.floor((e.q.mode || "mc") === "mc" ? (e.q.options || []).reduce((n, o) => n + String(o).length, 0) / 2 : 0);
    const a = { at: now, qkey: e.key, ms: ms == null ? null : Math.round(ms), correct: !!correct, graded: !!graded, chars };
    for (const k of SIGS) if (k in sig) a[k] = typeof sig[k] === "boolean" ? sig[k] : num(sig[k]);
    win.push(a); C.trim(win, now);
    const out = C.evaluate(win, othersHere(now));
    if (out.score < C.THRESHOLD) return;
    const day = clubDay(now), r = table("cheat")[day];
    const tl = win.slice(-C.WINDOW_SIZE).map((x) => [Math.round(x.at), x.ms, x.correct ? 1 : 0, x.graded ? 1 : 0, SIGS.filter((k) => k !== "trusted" && k !== "vis" && x[k]).join(" ") + (x.trusted === true ? "" : " untrusted") + (x.vis === false ? " hidden" : "")]);
    table("cheat")[day] = { day, opened: r ? r.opened : now, updated: now, score: Math.max(out.score, r ? r.score : 0), checks: C.mergeChecks(r?.checks, out.checks), tl };
    const days = Object.keys(table("cheat")).sort();
    for (const d of days.slice(0, Math.max(0, days.length - 60))) delete table("cheat")[d];   // two months is plenty
    save("cheat");
  }
  /* What club.js needs: the claim key, course coins per club day, the day reports, and the admin's takebacks. */
  const club = {
    key(made) { if (made) { table("club").key = made; table("club").at = clock(); save("club"); } return table("club").key || null; },
    courseDays(since) {
      const out = {};
      for (const r of table("ledger")) if (r.kind === "course" && r.delta > 0 && r.at >= since) { const d = clubDay(r.at); out[d] = (out[d] || 0) + r.delta; }
      return out;
    },
    reports: () => structuredClone(table("cheat")),
    /** An admin takeback: coins come off once, even if two devices see it. */
    takeback(id, coins) { return Number.isFinite(coins) && coins > 0 ? pay(`cheat:${id}`, -Math.round(coins), "cheat", id, clock()) : 0; },
    clubDay,
  };

  /* ----- Review */
  const POOL_MIN = 3;
  const unitOf = (c, id) => (c.units || []).find((u) => String(u.id) === id);
  const isOff = (c, id) => { const off = table("off")[c.id] || [], p = unitOf(c, id)?.parent; return off.includes(id) || !!p && off.includes(String(p)); };
  function reviewSummary() {
    const now = clock(), out = [];
    for (const c of courses()) {
      const cards = cardsOf(c.id), units = {}, all = new Set();
      for (const u of c.units || []) {
        const id = String(u.id), own = questions(c).filter((q) => q.units.includes(id));
        if (!own.length) continue;
        const got = own.filter((q) => cards[q.key]), off = isOff(c, id), pool = got.length >= POOL_MIN && !off;
        const due = new Set(pool ? got.filter((q) => cards[q.key].due <= now).map((q) => q.key) : []);
        const missed = new Set(pool ? got.filter((q) => !cards[q.key].ok).map((q) => q.key) : []);
        units[id] = { total: own.length, started: got.length, fresh: own.length - got.length, due: due.size, missed: missed.size,
                      last: got.length ? Math.max(...got.map((q) => cards[q.key].last)) : null, off, pool };
        due.forEach((k) => all.add(k));
      }
      out.push({ id: c.id, name: c.name, code: c.code, color: c.color, due: all.size, units, streak: streakOf(c.id, now) });
    }
    return { due: out.reduce((s, c) => s + c.due, 0), courses: out };
  }
  function interleave(groups) {
    const out = [];
    for (let i = 0; i < Math.max(0, ...groups.map((g) => g.length)); i++) groups.forEach((g) => { if (i < g.length) out.push(g[i]); });
    return out;
  }
  function reviewSession(body) {
    const { mode, pick } = body;
    if (!["due", "study"].includes(mode) || !Array.isArray(pick)) fail("Choose review topics and a session mode.");
    if (pick.length > 300) fail("Too many topics picked.");
    const size = Math.max(1, Math.min(50, Math.floor(num(body.size)) || 20)), now = clock();
    const missed = [], overdue = [], fresh = [], seen = new Set(), topics = new Set();
    for (const p of pick) {
      const c = course(String(p?.course || "")), id = String(p?.unit || "");
      if (!c || !unitOf(c, id) || topics.has(`${c.id}:${id}`) || isOff(c, id)) continue;
      const cards = cardsOf(c.id), own = questions(c).filter((q) => q.units.includes(id));
      if (mode === "due" && own.filter((q) => cards[q.key]).length < POOL_MIN) continue;
      topics.add(`${c.id}:${id}`);
      const a = [], b = [], n = [];
      for (const q of own) {
        const k = `${c.id}:${q.key}`, card = cards[q.key];
        if (seen.has(k)) continue;
        const e = { c, q, id, r: card ? G.PCFsrs.recall(card, now) : 0 };
        if (card && card.due <= now) { seen.add(k); (card.ok ? b : a).push(e); }
        else if (mode === "study" && !card) { seen.add(k); n.push(e); }
      }
      const weakest = (x, y) => x.r - y.r;
      missed.push(a.sort(weakest)); overdue.push(b.sort(weakest)); fresh.push(n);
    }
    const chosen = [...interleave(missed), ...interleave(overdue), ...(mode === "study" ? interleave(fresh) : [])];
    return { items: chosen.slice(0, size).map(({ c, q, id }) => {
      const m = q.q.mode || "mc", out = { course: c.id, block: q.block, qi: q.qi, unit: id, mode: m, q: String(q.q.q || "") };
      if (m === "mc") out.options = [...(q.q.options || [])];
      return out;
    }) };
  }
  function reviewOff(body) {
    const c = course(String(body.course || "")), id = String(body.unit || "");
    if (typeof body.off !== "boolean") fail("Choose whether to stop this topic.");
    if (!c || !unitOf(c, id)) fail("Unknown course or unit.", 404);
    const off = table("off"), set = new Set(off[c.id] || []);
    if (body.off) set.add(id); else set.delete(id);
    off[c.id] = [...set].sort(); save("off");
    return { ok: true, off: off[c.id] };
  }

  /* ----- earned cards: a unit's card unlocks when every topic in it is green, and turns foil when all is mastered */
  const bare = (t) => String(t || "").replace(/\s*\([^()]*%\)\s*$/, "").trim();   // without an exam weight "(4–7%)"
  function inside(c, id) {   // a unit and everything under it
    const keep = new Set([id]);
    for (let grew = true; grew;) { grew = false; for (const u of c.units || []) if (keep.has(String(u.parent || "")) && !keep.has(String(u.id))) { keep.add(String(u.id)); grew = true; } }
    return keep;
  }
  function studyUnits(c) {
    const out = [];
    for (const u of c.units || []) {
      if (u.parent) continue;
      const kids = inside(c, String(u.id)); kids.delete(String(u.id));
      const topics = (c.units || []).map((x) => String(x.id)).filter((id) => kids.has(id)).map((id) => questions(c).filter((q) => q.units.includes(id))).filter((l) => l.length);
      if (topics.length) out.push({ id: String(u.id), title: bare(u.title) || "Unit", num: out.length + 1, topics });
    }
    return out;
  }
  function syncCards(c, now) {
    const have = table("earned"), cards = cardsOf(c.id);
    const earn = (id, name, foil) => {
      const row = have[id];
      if (row && (row.foil || !foil)) return;
      have[id] = { course: c.id, at: row ? row.at : now, foil: foil ? 1 : 0 };
      save("earned");
      tell("pc-news", { kind: "card", name, foil: !!foil, course: c.name });
    };
    const units = studyUnits(c).map((u) => {
      const id = `su:${c.id}:${u.id}`, green = u.topics.filter((l) => topicStatus(c.id, l, now) === "green").length;
      const foil = u.topics.every((l) => l.every((q) => cards[q.key]?.level >= MASTERED && cards[q.key].ok));
      if (green === u.topics.length || foil) earn(id, u.title, foil);
      const row = have[id];
      return { id: u.id, card: id, title: u.title, num: u.num, topics: u.topics.length, green, at: row ? row.at : null, foil: !!row?.foil };
    });
    const whole = `sc:${c.id}`;
    if (units.length && units.every((u) => u.at != null)) earn(whole, c.name, units.every((u) => u.foil));
    const row = have[whole];
    return { units, course: { card: whole, at: row ? row.at : null, foil: !!row?.foil } };
  }

  /* ----- practice exams and unit tests */
  const EXAM_COINS = 100, GRACE = 20, FRQ_MIN = 20, FRQ_MAX = 8000;
  const UNIT = { size: 15, min: 5, secs: 90, pass: 70, coins: 25 };
  const frqItems = (x) => x.frq?.items || [];
  const frqTotal = (x) => frqItems(x).reduce((s, it) => s + (it.parts || []).reduce((n, p) => n + (p.points || []).length, 0), 0);
  const frqPublic = (it) => ({ frq: true, title: String(it.title || ""), prompt: String(it.prompt || ""), unit: String(it.unit || ""), parts: (it.parts || []).map((p) => ({ label: String(p.label || ""), prompt: String(p.prompt || "") })) });
  const examIds = (x, mode) => (mode === "frq" ? frqItems(x).map((_, i) => i) : x.questions.map((_, i) => i).filter((i) => mode !== "half" || i % 2 === 0));
  const examSecs = (x, mode) => { const m = num(x.minutes) || 90; return mode === "frq" ? (num(x.frq?.minutes) || 90) * 60 : mode === "practice" ? null : (mode === "half" ? m / 2 : m) * 60; };
  const predict = (x, right, total) => { const p = total ? 100 * right / total : 0, hit = (x.cuts || []).find(([cut]) => p >= cut); return hit ? hit[1] : 1; };
  const examPublic = (q) => { const o = { mode: q.mode || "mc", q: String(q.q || ""), unit: String(q.unit || "") }; if (o.mode === "mc") o.options = (q.options || []).map(String); return o; };
  const attemptsDesc = () => Object.values(table("exams")).sort((a, b) => b.started - a.started);
  const metaOf = (a) => ({ id: a.id, exam: a.exam, mode: a.mode, started: a.started, ends: a.ends, submitted: a.submitted, score: a.score,
                           total: a.total ?? a.qids.length, predicted: a.predicted, scored: Object.keys(a.self || {}).length > 0 });

  function unitPool(c, id) {
    const keep = inside(c, id);
    return questions(c).filter((q) => q.units.some((u) => keep.has(String(u))) && ["mc", "text", "math"].includes(q.q.mode || "mc") && String(q.q.q || "").trim())
      .map((q) => ({ q, topic: bare(unitOf(c, String(q.units.find((u) => keep.has(String(u)))))?.title) }));
  }
  function unitCatalog(c) {
    const parents = new Set((c.units || []).map((u) => String(u.parent || "")).filter(Boolean));
    return (c.units || []).filter((u) => !u.parent && (!parents.size || parents.has(String(u.id)))).map((u) => {
      const n = unitPool(c, String(u.id)).length;
      return n >= UNIT.min ? { id: String(u.id), title: bare(u.title), n: Math.min(n, UNIT.size), exam: `unit:${c.id}:${u.id}` } : null;
    }).filter(Boolean);
  }
  const GONE = "This question was removed from the course. It counts as wrong.";
  function examOf(a) {   // a file exam, or a unit test rebuilt from the questions it drew
    if (!a.exam.startsWith("unit:")) return Object.hasOwn(DATA.exams, a.exam) ? DATA.exams[a.exam] : null;
    const [, cid, ...rest] = a.exam.split(":"), unit = rest.join(":"), c = course(cid);
    if (!c) return null;
    const qs = a.qids.map((ref) => {
      const hit = questions(c).find((q) => q.key === ref.key);
      return hit ? { ...hit.q, unit: ref.topic || "" } : { mode: "gone", q: GONE, unit: ref.topic || "" };
    });
    return { id: a.exam, title: `${c.name} · ${bare(unitOf(c, unit)?.title) || "Unit"}`, questions: qs, cuts: [], unit_test: true, course_id: cid, unit };
  }
  const idsOf = (a) => (a.exam.startsWith("unit:") ? a.qids.map((_, i) => i) : a.qids);
  const isRight = (q, raw) => { if (raw == null || raw === "") return false; const g = grade(q, raw); return !g.error && g.correct; };

  function finish(a, now) {
    const x = examOf(a);
    if (a.submitted != null || !x) return {};
    const ids = idsOf(a); a.submitted = now;
    if (a.mode === "frq") {
      Object.assign(a, { score: 0, total: frqTotal(x), predicted: null }); save("exams");
      const full = frqItems(x).every((it, i) => (it.parts || []).every((_, j) => String(a.answers[`${i}.${j}`] || "").trim().length >= FRQ_MIN));
      return { score: 0, total: a.total, predicted: null, frq: true, complete: full, coins: full ? pay(`EXF:${a.exam}`, EXAM_COINS, "exam", a.exam, now) : 0 };
    }
    const right = ids.filter((qid, n) => isRight(x.questions[qid], a.answers[n])).length;
    Object.assign(a, { score: right, total: ids.length, predicted: x.unit_test ? null : predict(x, right, ids.length) }); save("exams");
    if (x.unit_test) {
      const passed = ids.length > 0 && 100 * right >= UNIT.pass * ids.length;
      const coins = passed ? pay(`EXU:${a.exam}`, UNIT.coins, "exam", a.exam, now) : 0;
      checkAch(now);
      return { score: right, total: ids.length, predicted: null, coins, passed };
    }
    const coins = a.mode !== "practice" ? pay(`EX:${a.exam}`, EXAM_COINS, "exam", a.exam, now) : 0;
    checkAch(now);
    return { score: right, total: ids.length, predicted: a.predicted, coins };
  }
  const expire = (now) => attemptsDesc().filter((a) => a.submitted == null && a.ends != null && a.ends < now - GRACE).forEach((a) => finish(a, now));
  function estimate(x, rows) {
    const mc = rows.find((a) => a.exam === x.id && a.mode === "full" && a.submitted != null);
    const fr = rows.find((a) => a.exam === x.id && a.mode === "frq" && a.submitted != null && Object.keys(a.self || {}).length);
    if (!x.frq || !mc?.total || !fr?.total) return null;
    const mw = num(x.mc_weight) || 50, fw = num(x.frq.weight) || 50;
    const pct = (mw * mc.score / mc.total + fw * fr.score / fr.total) / (mw + fw);
    return { predicted: predict(x, Math.round(pct * 1000), 1000), mc: [mc.score, mc.total], frq: [fr.score, fr.total] };
  }
  function examList() {
    const now = clock(); expire(now);
    const rows = attemptsDesc();
    const exams = Object.values(DATA.exams).map((x) => ({ id: x.id, title: x.title || x.id, course: course(x.course_tag)?.id || "", course_name: x.course_name || "",
      n: x.questions.length, minutes: examSecs(x, "full") / 60, half: examIds(x, "half").length, half_minutes: examSecs(x, "half") / 60,
      frq: frqItems(x).length ? { n: frqItems(x).length, minutes: examSecs(x, "frq") / 60 } : null, estimate: estimate(x, rows) }));
    const units = courses().map((c) => ({ course: c.id, name: c.name, units: unitCatalog(c).map((u) => {
      const mine = rows.filter((a) => a.exam === u.exam && a.submitted != null);
      return { ...u, best: mine.length ? { score: Math.max(...mine.map((a) => a.score)), total: Math.max(...mine.map((a) => a.total)) } : null, passed: paid(`EXU:${u.exam}`) };
    }) })).filter((c) => c.units.length);
    return { exams: exams.sort((a, b) => a.course_name.toLowerCase().localeCompare(b.course_name.toLowerCase()) || a.id.localeCompare(b.id)),
             attempts: rows.slice(0, 40).map(metaOf), coins: EXAM_COINS, units, unit_rules: { pass: UNIT.pass, coins: UNIT.coins, secs: UNIT.secs } };
  }
  function examState(a) {
    const x = examOf(a);
    if (!x) fail("That exam was taken down.", 404);
    return { attempt: metaOf(a), title: x.title || x.id, now: clock(), answers: a.answers, flags: a.flags,
             questions: idsOf(a).map((i) => (a.mode === "frq" ? frqPublic(frqItems(x)[i]) : examPublic(x.questions[i]))) };
  }
  function openAttempt(exam, mode, qids, secs, now) {
    const a = { id: newId("EA"), exam, mode, qids, started: now, ends: secs ? now + secs : null, submitted: null, score: null, total: null, predicted: null, answers: {}, flags: [], self: {} };
    const all = table("exams"), rows = attemptsDesc().filter((r) => r.submitted != null);
    rows.slice(60).forEach((r) => delete all[r.id]);   // old attempts make room
    all[a.id] = a; save("exams");
    return a;
  }
  function examStart(id, mode) {
    const x = Object.hasOwn(DATA.exams, id) ? DATA.exams[id] : null, now = clock();
    if (!x) fail("Unknown exam.", 404);
    if (!["full", "half", "practice", "frq"].includes(mode)) fail("Pick full, half, practice or frq.");
    if (mode === "frq" && !frqItems(x).length) fail("This exam has no free-response section yet.", 409);
    expire(now);
    const open = attemptsDesc().find((a) => a.exam === id && a.submitted == null && (a.mode === "frq") === (mode === "frq"));
    return examState(open || openAttempt(id, mode, examIds(x, mode), examSecs(x, mode), now));
  }
  function unitStart(body) {
    const c = course(String(body.course || "")), id = String(body.unit || ""), now = clock();
    if (!c) fail("Unknown course.", 404);
    if (!unitOf(c, id) || unitOf(c, id).parent) fail("Pick a unit of that course.");
    const pool = unitPool(c, id), exam = `unit:${c.id}:${id}`;
    if (pool.length < UNIT.min) fail("That unit doesn't have enough questions for a test yet.", 409);
    expire(now);
    const open = attemptsDesc().find((a) => a.exam === exam && a.submitted == null);
    if (open) return examState(open);
    const refs = shuffle(pool).slice(0, UNIT.size).map(({ q, topic }) => ({ key: q.key, topic }));
    return examState(openAttempt(exam, "unit", refs, UNIT.secs * refs.length, now));
  }
  const attemptOf = (id) => { const all = table("exams"); return Object.hasOwn(all, id) ? all[id] : fail("Unknown attempt.", 404); };
  function frqPart(x, key) {
    const m = /^(\d+)\.(\d+)$/.exec(String(key || "")), p = m && frqItems(x)[+m[1]]?.parts?.[+m[2]];
    return p || fail("Unknown part.");
  }
  function examSave(aid, body) {
    const a = attemptOf(aid), now = clock();
    if (a.submitted != null) fail("This exam is already submitted.", 409);
    if (a.ends != null && now > a.ends + GRACE) { finish(a, now); fail("Time's up. Your saved answers were submitted.", 409); }
    if (a.mode === "frq" && "key" in body) {
      frqPart(examOf(a), body.key);
      const val = String(body.answer || "").slice(0, FRQ_MAX);
      if (val.trim()) a.answers[body.key] = val; else delete a.answers[body.key];
    } else {
      const idx = Number(body.idx);
      if (!Number.isInteger(idx) || idx < 0 || idx >= a.qids.length) fail("Unknown question.");
      if ("flag" in body) a.flags = [...a.flags.filter((f) => f !== idx), ...(body.flag ? [idx] : [])].sort((x, y) => x - y);
      else { const val = String(body.answer ?? "").slice(0, 200); if (val) a.answers[idx] = val; else delete a.answers[idx]; }
    }
    save("exams");
    return { ok: true };
  }
  function examScore(aid, body) {
    const a = attemptOf(aid), x = examOf(a);
    if (!x || a.mode !== "frq" || a.submitted == null) fail("Submit the free response first.", 409);
    const pts = frqPart(x, body.key).points || [], got = Array.isArray(body.points) ? body.points : [];
    a.self[body.key] = pts.map((_, i) => !!got[i]);
    a.score = Object.values(a.self).flat().filter(Boolean).length; a.total = frqTotal(x); a.predicted = predict(x, a.score, a.total);
    save("exams");
    return { ok: true, score: a.score, total: a.total, predicted: a.predicted };
  }
  function examResult(aid) {
    const a = attemptOf(aid), x = examOf(a);
    if (!x) fail("That exam was taken down.", 404);
    if (a.submitted == null) fail("Submit it first.", 409);
    if (a.mode === "frq") {
      const items = frqItems(x).map((it, i) => ({ ...frqPublic(it), parts: (it.parts || []).map((p, j) => ({ label: String(p.label || ""), prompt: String(p.prompt || ""),
        answer: a.answers[`${i}.${j}`] || "", points: [...(p.points || [])], sample: String(p.sample || ""), got: a.self[`${i}.${j}`] || (p.points || []).map(() => false) })) }));
      return { attempt: metaOf(a), title: x.title || x.id, frq: items, paid: paid(`EXF:${a.exam}`) };
    }
    const units = {}, c = course(x.unit_test ? x.course_id : x.course_tag);
    const qs = idsOf(a).map((qid, n) => {
      const q = x.questions[qid], raw = a.answers[n], ok = isRight(q, raw), u = (units[String(q.unit || "Other")] ||= { right: 0, total: 0 });
      u.total++; if (ok) u.right++;
      return { ...examPublic(q), key: q.mode === "gone" ? "" : keyText(q), exp: String(q.exp || ""), answer: raw || "", correct: ok };
    });
    const link = (name) => {
      if (!c) return null;
      if (x.unit_test) return { course: c.id, unit: x.unit };
      const u = (c.units || []).find((y) => !y.parent && bare(y.title).toLowerCase() === bare(name).toLowerCase());
      return { course: c.id, unit: u ? String(u.id) : "" };
    };
    return { attempt: metaOf(a), title: x.title || x.id, questions: qs, units: Object.entries(units).map(([unit, v]) => ({ unit, ...v, link: link(unit) })),
             paid: paid(`${x.unit_test ? "EXU" : "EX"}:${a.exam}`), unit_test: !!x.unit_test, pass_pct: UNIT.pass };
  }

  /* ----- quests: [id, title, goal, coins, what it counts] */
  const DAILY = [
    ["study20", "Finish a 20-minute Study Room session", 1, 50, "study20"],
    ["study45", "Study for 45 minutes", 45, 40, "minutes"],
    ["answers5", "Answer 5 course questions right", 5, 40, "answers"],
    ["answers15", "Answer 15 course questions right", 15, 60, "answers"],
    ["unit1", "Finish a unit test", 1, 50, "unit_tests"],
    ["courses2", "Answer questions in 2 courses", 2, 40, "courses"],
  ];
  const WEEKLY = [
    ["study120", "Study for 2 hours", 120, 250, "minutes"],
    ["answers30", "Answer 30 course questions right", 30, 200, "answers"],
    ["exam1", "Finish a practice exam", 1, 200, "exams"],
    ["units3", "Finish 3 unit tests", 3, 150, "unit_tests"],
    ["topic1", "Turn a topic green", 1, 150, "topics"],
    ["days4", "Light up a course on 4 days", 4, 150, "days"],
  ];
  const PICK = 3, STREAK = { step: 10, max: 60 }, BONUS = 60;
  const questPick = (pool, period) => {
    const keep = new Set([...pool].sort((a, b) => (hash(`${period}:${a[0]}`) < hash(`${period}:${b[0]}`) ? -1 : 1)).slice(0, PICK).map((q) => q[0]));
    return pool.filter((q) => keep.has(q[0]));
  };
  function metrics({ from, to, period }) {
    const within = (t) => t != null && t >= from && t < to;
    const tries = table("attempts").filter((a) => a.g && a.ok && within(a.at)), log = table("study").log.filter((s) => within(s.ended));
    const tests = Object.values(table("exams")).filter((a) => within(a.submitted) && a.mode !== "practice" && Object.keys(a.answers).length * 2 >= a.qids.length);
    const mins = log.map((s) => s.seconds / 60), last = today(to - 3600);
    return { answers: tries.length, courses: new Set(tries.map((a) => a.c)).size, study20: mins.some((m) => m >= 20) ? 1 : 0, minutes: Math.floor(mins.reduce((s, m) => s + m, 0)),
             unit_tests: tests.filter((a) => a.mode === "unit").length, exams: tests.filter((a) => a.mode !== "unit").length,
             topics: table("ledger").filter((r) => r.id.startsWith("CT:") && within(r.at)).length,
             days: new Set(Object.values(table("days")).flat().filter((d) => d >= period && d <= last)).size };
  }
  function questStreak(day) {
    const claims = table("claims"), n = (d) => claims[`streak:${d}`]?.streak || 0;
    const now = n(day), was = n(shift(day, -1)), next = now ? now + 1 : was + 1;
    return { n: now || was, today: !!now, next, next_coins: Math.min(STREAK.step * next, STREAK.max), freeze: 0 };
  }
  function questState() {
    const w = windows(clock()), claims = table("claims"), out = {};
    for (const [kind, pool] of [["day", DAILY], ["week", WEEKLY]]) {
      const m = metrics(w[kind]);
      out[kind] = { period: w[kind].period, ends: w[kind].to, quests: questPick(pool, w[kind].period).map(([id, title, goal, coins, what]) =>
        ({ id, title, goal, coins, progress: Math.min(m[what] || 0, goal), claimed: !!claims[`${id}:${w[kind].period}`] })) };
    }
    out.bonus = { claimed: !!claims[`bonus:${w.week.period}`], coins: BONUS, done: out.week.quests.filter((q) => q.claimed).length };
    out.streak = questStreak(w.day.period);
    return { ...out, coins: balance(), streak_rule: STREAK };
  }
  function questClaim(kind, id) {
    const now = clock(), st = questState(), block = kind === "day" || kind === "week" ? st[kind] : null, q = block?.quests.find((x) => x.id === id);
    if (!q) fail("That quest isn't active right now.", 409);
    if (q.claimed) fail("Already claimed.", 409);
    if (q.progress < q.goal) fail("That quest isn't finished yet.", 409);
    const claims = table("claims"), got = [];
    const give = (k, ref, coins, streak) => {
      claims[`${ref}:${block.period}`] = { at: now, streak }; save("claims");
      pay(`Q:${ref}:${block.period}`, coins, "quest", ref, now);
      got.push({ kind: k, quest: ref, coins, item: null, streak });
    };
    give(kind === "day" ? "daily" : "weekly", id, q.coins, 0);
    if (kind === "day" && !st.streak.today) give("streak", "streak", st.streak.next_coins, st.streak.next);
    if (kind === "week" && !st.bonus.claimed && st.bonus.done + 1 >= block.quests.length) give("bonus", "bonus", BONUS, 0);
    for (const k of Object.keys(claims)) if (claims[k].at < now - 120 * 86400) delete claims[k];
    save("claims"); checkAch(now);
    return { paid: got, ...questState() };
  }

  /* ----- achievements: [id, name, how, what it counts, goal, coins] */
  const ACH = [
    ["first_steps", "First Steps", "Turn your first topic green", "topics_green", 1, 25],
    ["bookworm1", "Bookworm I", "Study 10 hours", "study_hours", 10, 50],
    ["bookworm2", "Bookworm II", "Study 50 hours", "study_hours", 50, 150],
    ["bookworm3", "Bookworm III", "Study 150 hours", "study_hours", 150, 400],
    ["on_a_roll", "On a Roll", "Keep a 7-day course streak", "course_streak", 7, 50],
    ["unbroken", "Unbroken", "Keep a 30-day quest streak", "quest_streak", 30, 200],
    ["rainbow_foil", "Rainbow Foil", "Do course work on 60 different days", "course_days", 60, 250],
    ["doctorate", "Doctorate", "Master every topic of one course", "courses_mastered", 1, 500],
    ["unit_collector", "Unit Collector", "Earn 5 unit cards", "unit_cards", 5, 100],
    ["unit_tester", "Unit Tester", "Pass 10 unit tests", "units_passed", 10, 100],
    ["exam_ready", "Exam Ready", "Score an estimated 5 on a full practice exam", "exam_fives", 1, 150],
  ];
  function achMetrics() {
    const days = table("days"), ledger = table("ledger"), cards = table("cards");
    return {
      topics_green: ledger.filter((r) => r.id.startsWith("CT:")).length,
      study_hours: Math.floor(num(table("study").total ?? table("study").log.reduce((s, x) => s + x.seconds, 0)) / 3600),
      course_streak: Math.max(0, ...Object.values(days).map(bestRun)), course_days: new Set(Object.values(days).flat()).size,
      quest_streak: Math.max(0, ...Object.values(table("claims")).map((c) => c.streak || 0)),
      courses_mastered: Object.values(DATA.courses).filter((c) => { const l = questions(c).filter((q) => q.units.length); return l.length && l.every((q) => { const k = cards[c.id]?.[q.key]; return k && k.level >= MASTERED && k.ok; }); }).length,
      unit_cards: Object.keys(table("earned")).filter((k) => k.startsWith("su:")).length,
      units_passed: ledger.filter((r) => r.id.startsWith("EXU:")).length,
      exam_fives: Object.values(table("exams")).filter((a) => a.mode === "full" && a.submitted != null && a.predicted === 5).length,
    };
  }
  function checkAch(now) {
    const have = table("ach"), m = achMetrics(), got = [];
    for (const [id, name, , what, goal, coins] of ACH) {
      if (have[id] || (m[what] || 0) < goal) continue;
      have[id] = { at: now }; save("ach");
      pay(`AC:${id}`, coins, "achievement", id, now);
      tell("pc-news", { kind: "achievement", name, coins });
      got.push(id);
    }
    return got;
  }
  function achState() {
    const have = table("ach"), m = achMetrics();
    return { items: ACH.map(([id, name, rule, what, goal, coins]) => ({ id, name, rule, goal, coins, progress: have[id] ? goal : Math.min(goal, m[what] || 0), at: have[id]?.at ?? null })) };
  }

  /* ----- Study Room. The clock only counts time between close heartbeats, and only blocks with an answered check-in pay. */
  const SR = { ping: 20, gap: 40, max: 180 * 60, block: 300, grace: 45, prune: 900 };
  const SR_CFG = { enabled: true, min_minutes: 10, points_per_5: 3, points_max: 18, daily_points_max: 36 };   // coins
  function step(s, now) {
    const gap = Math.max(0, now - s.last);
    if (!s.paused) {
      if (gap > SR.gap) { s.paused = true; s.reason = "gap"; s.pauses++; }
      else {
        const add = Math.min(s.counted + gap, SR.max) - s.counted;
        s.counted += add; s.pending += add;
        if (now > s.check_at + SR.grace) { s.paused = true; s.reason = "check"; s.missed++; s.pending = 0; }
      }
    }
    s.last = now;
  }
  function studyView(s, now) {
    const due = !s.paused && now >= s.check_at;
    return { seconds: Math.floor(s.counted), paid_seconds: Math.floor(s.confirmed), block: SR.block, paused: s.paused, reason: s.reason, check_in: due,
             check_left: due ? Math.max(0, Math.floor(s.check_at + SR.grace - now)) : 0, checks: s.checks, missed: s.missed, pauses: s.pauses,
             min_seconds: SR_CFG.min_minutes * 60, max_seconds: SR.max, ping: SR.ping, max_gap: SR.gap, points_per_5: SR_CFG.points_per_5, points_max: SR_CFG.points_max };
  }
  const studyToday = (now) => { const d = today(now); return table("study").log.filter((x) => x.date === d).reduce((n, x) => n + x.points, 0); };
  function studyMine(body, gone) {
    const st = table("study"), now = clock();
    if (st.now && now - st.now.last > SR.prune) st.now = null;
    if (!st.now || st.now.token !== String(body.token || "")) fail(gone || "This study session has ended. Start a new one.", 410);
    return st.now;
  }
  const study = {
    start() {
      const now = clock(), st = table("study"), replaced = !!st.now && now - st.now.last < SR.prune;
      st.now = { token: newId("S"), started: now, last: now, counted: 0, pending: 0, confirmed: 0, check_at: now + SR.block, checks: 0, missed: 0, pauses: 0, paused: false, reason: null };
      save("study");
      return { token: st.now.token, member: "me", replaced, ...studyView(st.now, now) };
    },
    ping(b) { const s = studyMine(b), now = clock(); step(s, now); save("study"); return studyView(s, now); },
    check(b) {
      const s = studyMine(b), now = clock(); step(s, now);
      if (!s.paused && s.check_at <= now && now <= s.check_at + SR.grace) { s.confirmed += s.pending; s.pending = 0; s.checks++; s.check_at = now + SR.block; }
      save("study"); return studyView(s, now);
    },
    pause(b) {
      const s = studyMine(b), now = clock();
      if (!s.paused) { step(s, now); if (!s.paused) { s.paused = true; s.reason = "left"; s.pauses++; } }
      save("study"); return { ok: true, ...studyView(s, now) };
    },
    resume(b) {
      const s = studyMine(b), now = clock();
      Object.assign(s, { paused: false, reason: null, last: now, check_at: now + Math.max(60, SR.block - s.pending) });
      save("study"); return studyView(s, now);
    },
    stop(b) {
      const s = studyMine(b, "This study session has already ended."), now = clock(), st = table("study");
      step(s, now); st.now = null;
      const seconds = Math.floor(Math.min(s.counted, SR.max)), paidSecs = Math.floor(Math.min(s.confirmed, seconds)), min = SR_CFG.min_minutes * 60;
      if (seconds < min) { save("study"); return { saved: false, seconds, minutes: Math.round(seconds / 6) / 10, need_seconds: min, error: `Sessions shorter than ${SR_CFG.min_minutes} minutes don't count.` }; }
      const points = Math.max(0, Math.min(SR_CFG.points_max, Math.floor(paidSecs / SR.block) * SR_CFG.points_per_5, SR_CFG.daily_points_max - studyToday(now)));
      const doc = { id: newId("ST"), date: today(now), started: s.started, ended: now, seconds, paid_seconds: paidSecs, checks: s.checks, missed: s.missed, pauses: s.pauses, points };
      st.total = num(st.total ?? st.log.reduce((n, x) => n + x.seconds, 0)) + seconds;
      st.log.push(doc); st.log = st.log.slice(-200); save("study");
      if (points) pay(`SR:${doc.id}`, points, "study", doc.id, now);
      checkAch(now);
      return { saved: true, id: doc.id, minutes: Math.round(seconds / 6) / 10, seconds, paid_seconds: paidSecs, paid_minutes: Math.round(paidSecs / 6) / 10, suggested: points };
    },
    history: () => ({ sessions: [...table("study").log].reverse().slice(0, 40).map((s) => ({ ...s, started: new Date(s.started * 1000).toISOString(), ended: new Date(s.ended * 1000).toISOString(),
      minutes: Math.round(s.seconds / 6) / 10, paid_minutes: Math.round(s.paid_seconds / 6) / 10, suggested: s.points, status: "approved" })) }),
  };

  /* ----- File Converter coins */
  const CONVERT = { coins: 20, cooldown: 120, daily_max: 100 };
  const convertedToday = (now) => table("ledger").filter((r) => r.kind === "convert" && r.at >= dayStart(now)).reduce((s, r) => s + r.delta, 0);
  function convert(body) {
    const now = clock(), rows = table("ledger").filter((r) => r.kind === "convert"), last = Math.max(0, ...rows.map((r) => r.at));
    let coins = 0, sum = convertedToday(now), wait = Math.max(0, Math.round(last + CONVERT.cooldown - now + 0.5));
    for (const ref of new Set((Array.isArray(body.files) ? body.files : []).slice(0, 50).map((f) => hash(String(f).slice(0, 400))))) {
      if (wait || sum + CONVERT.coins > CONVERT.daily_max) break;
      const got = pay(`CV:${ref}`, CONVERT.coins, "convert", ref, now);
      if (got) { coins += got; sum += got; wait = CONVERT.cooldown; }
    }
    return { coins, today: sum, daily_max: CONVERT.daily_max, balance: balance(), wait, cooldown: CONVERT.cooldown };
  }

  /* ----- Lantern Lane: your own pixel study room */
  const owned = () => { const o = { ...table("lane").owned }; DATA.lane.starter.forEach((id) => { o[id] = Math.max(1, o[id] || 0); }); return o; };
  const laneItem = (id) => { const L = DATA.lane; L.by ||= Object.fromEntries(L.catalog.map((it) => [it.id, it])); return typeof id === "string" && Object.hasOwn(L.by, id) ? L.by[id] : null; };
  const laneMax = (it) => (DATA.lane.starter.includes(it.id) || it.layer === "wallpaper" || it.layer === "flooring" ? 1 : DATA.lane.room.max_qty);
  function cleanLook(raw) {
    const out = { ...DATA.lane.default_look };
    for (const [k, top] of Object.entries(DATA.lane.look_limits)) { const v = Math.trunc(Number(raw?.[k] ?? out[k])); if (v >= 0 && v < top) out[k] = v; }
    return out;
  }
  function checkLayout(raw, have) {
    const R = DATA.lane.room, bad = (m) => fail(m, 409), own = (id, n) => (have[id] || 0) >= n;
    if (!raw || typeof raw !== "object") bad("Send a room layout.");
    if (laneItem(raw.wall)?.layer !== "wallpaper" || !own(raw.wall, 1)) bad("You don't own that wallpaper.");
    if (laneItem(raw.floor)?.layer !== "flooring" || !own(raw.floor, 1)) bad("You don't own that floor.");
    const items = raw.items;
    if (!Array.isArray(items) || items.length > R.max_items) bad(`A room holds up to ${R.max_items} things.`);
    const solid = new Set(), tables = new Set(), smalls = new Set(), wall = new Set([R.door_x]), counts = {}, clean = [], door = `${R.door_x},${R.wall_rows}`;
    const order = items.map((_, n) => n).sort((a, b) => (laneItem(items[a]?.i)?.layer === "object" ? 0 : 1) - (laneItem(items[b]?.i)?.layer === "object" ? 0 : 1) || a - b);
    for (const n of order) {
      const p = items[n], it = laneItem(p?.i);
      if (!it || it.layer === "wallpaper" || it.layer === "flooring") bad("That room has something that doesn't exist.");
      const x = Math.trunc(Number(p.x)); let y = Math.trunc(Number(p.y ?? 0)); const r = ((Math.trunc(Number(p.r ?? 0)) % 4) + 4) % 4;
      if (![x, y, r].every(Number.isFinite)) bad("That layout is broken.");
      counts[it.id] = (counts[it.id] || 0) + 1;
      if (!own(it.id, counts[it.id])) bad(`You don't have another ${it.name}.`);
      if (it.layer === "wall") {
        if (x < 0 || x + it.w > R.w) bad(`${it.name} doesn't fit there.`);
        for (let c = x; c < x + it.w; c++) { if (wall.has(c)) bad(`${it.name} overlaps something on the wall.`); wall.add(c); }
        y = 0;
      } else {
        if (x < 0 || y < R.wall_rows || x + it.w > R.w || y + it.h > R.h) bad(`${it.name} doesn't fit there.`);
        if (it.layer === "object") {
          const tiles = [];
          for (let a = x; a < x + it.w; a++) for (let b = y; b < y + it.h; b++) tiles.push(`${a},${b}`);
          if (tiles.includes(door)) bad("Keep the doorway clear.");
          if (tiles.some((t) => solid.has(t))) bad(`${it.name} overlaps something.`);
          tiles.forEach((t) => { solid.add(t); if (it.table) tables.add(t); });
        } else if (it.layer === "small") {
          const t = `${x},${y}`;
          if (smalls.has(t) || (solid.has(t) && !tables.has(t))) bad(`${it.name} needs a table or an empty spot.`);
          if (t === door) bad("Keep the doorway clear.");
          smalls.add(t);
        }
      }
      clean.push([n, { i: it.id, x, y, r: it.seat ? r : 0 }]);
    }
    return { wall: raw.wall, floor: raw.floor, items: clean.sort((a, b) => a[0] - b[0]).map((e) => e[1]) };
  }
  const myName = () => table("me").name || "You";
  const anyone = new Proxy({}, { get: () => 1e9 });   // someone else's room: what they own is theirs to keep honest
  const lane = {
    state() {
      const L = DATA.lane, l = table("lane");
      return { me: { id: "me", name: myName(), named: !!table("me").name }, catalog: L.catalog, cats: L.cats, room: L.room, owned: owned(), layout: l.layout || L.default_layout, look: l.look || L.default_look, balance: balance(), commons: L.commons };
    },
    save(b) {
      const l = table("lane"), layout = checkLayout("layout" in b ? b.layout : l.layout || DATA.lane.default_layout, owned()), look = cleanLook("look" in b ? b.look : l.look);
      Object.assign(l, { layout, look }); save("lane");
      return { ok: true, layout, look };
    },
    buy(b) {
      const it = laneItem(b.item), l = table("lane"), have = l.owned[it?.id] || 0;
      if (!it || DATA.lane.starter.includes(it.id)) fail("That isn't for sale.");
      if (have >= laneMax(it)) fail(laneMax(it) === 1 ? "You already have that." : `You can own up to ${laneMax(it)} of these.`, 409);
      if (balance() < it.price) fail(`${it.name} costs ${it.price.toLocaleString("en-US")} coins.`, 409);
      l.owned[it.id] = have + 1; save("lane");
      pay(`LN:${it.id}:${have + 1}`, -it.price, "lane", it.id, clock());
      return { ok: true, owned: owned(), balance: balance() };
    },
  };

  /* ----- Earn coins */
  const EARNING = new Set(["course", "quest", "exam", "study", "convert", "achievement"]);
  const rate = (pool) => pool.map((q) => ({ title: q[1], coins: q[3] }));
  const earn = () => ({ study: SR_CFG, quests: { daily: rate(DAILY), weekly: rate(WEEKLY), pick: PICK, streak: STREAK }, exams: { coins: EXAM_COINS, unit: UNIT.coins },
    convert: CONVERT, ach: Math.max(...ACH.map((a) => a[5])), lane_from: Math.min(...DATA.lane.catalog.filter((i) => i.price > 0).map((i) => i.price)) });
  function earnMe() {
    const now = clock(), w = windows(now), q = questState(), sum = (k) => ({ claimed: q[k].quests.filter((x) => x.claimed).length, total: q[k].quests.length, ready: q[k].quests.filter((x) => !x.claimed && x.progress >= x.goal).length, ends: q[k].ends });
    return { earned_today: Math.round(table("ledger").filter((r) => EARNING.has(r.kind) && r.at >= w.day.from).reduce((s, r) => s + r.delta, 0)), day_ends: w.day.to, week_ends: w.week.to,
             quests: { day: sum("day"), week: sum("week"), streak: q.streak.n, streak_today: q.streak.today, bonus: q.bonus.claimed }, study: { points: studyToday(now) }, convert: { today: convertedToday(now) },
             ach: { got: Object.keys(table("ach")).length, total: ACH.length } };
  }

  /* ----- account: your name, and a file with everything saved here */
  const me = () => ({ id: "me", name: table("me").name, balance: balance(), since: table("me").since, saved: !!store });
/* Other people see this name in Lantern Lane, so it is held to the same rules there and here. */
  const RUDE = ["fuck", "shit", "bitch", "cunt", "nigg", "fag", "rape", "nazi", "hitler", "whore", "slut", "dick", "cock", "pussy", "penis", "vagina", "admin", "moderator"];
  const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", 8: "b" };
  function nameProblem(name) {
    if (name.length < 2 || name.length > 16) return "Nicknames are 2 to 16 characters.";
    if (!/^[A-Za-z0-9 _-]+$/.test(name)) return "Use letters, numbers, spaces, - or _.";
    const flat = name.toLowerCase().replace(/[0134578]/g, (c) => LEET[c]).replace(/[^a-z]/g, "");
    return RUDE.some((w) => flat.includes(w)) ? "Please pick a different nickname." : "";
  }
  function rename(raw) {
    const m = table("me"), name = String(raw || "").replace(/\s+/g, " ").trim(), bad = name && nameProblem(name);
    if (bad) fail(bad);
    m.name = name; m.since ||= clock(); save("me");
    return me();
  }
  const exportAll = () => ({ app: "practice-center", v: 1, at: new Date().toISOString(), tables: Object.fromEntries(TABLES.map((k) => [k, table(k)])) });
  function importAll(doc) {
    const t = doc?.tables, kind = (v) => (Array.isArray(v) ? "list" : v && typeof v === "object" ? "map" : typeof v);
    if (doc?.app !== "practice-center" || !t || !TABLES.every((k) => !(k in t) || kind(t[k]) === kind(EMPTY[k]))) fail("That isn't a Practice Center backup.");
    if (t.ledger && !t.ledger.every((r) => r && typeof r.id === "string" && Number.isFinite(r.delta))) fail("That backup is damaged.");
    TABLES.forEach((k) => put(k, t[k] ?? EMPTY[k]));
    write(TABLES); tell("pc-coins", { balance: balance() });
    return me();
  }
  function reset() { TABLES.forEach((k) => { if (store) store.removeItem(PRE + k); else memory.delete(k); delete cache[k]; }); tell("pc-coins", { balance: 0 }); return me(); }

  /* ----- two devices, one account: put both sides' progress together. Both devices run this on the same two copies
     and get the same answer, so nobody's work is lost and the copies stop changing. */
  const text = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
  const bigger = (a, b) => (text(a) >= text(b) ? a : b);
  const pickBy = (rank) => (a, b) => { const x = rank(a), y = rank(b); return x === y ? bigger(a, b) : x > y ? a : b; };
  const keys = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])].filter((k) => k !== "__proto__").sort();
  const maps = (a, b, pick) => Object.fromEntries(keys(a, b).map((k) => [k, a?.[k] === undefined ? b[k] : b?.[k] === undefined ? a[k] : pick(a[k], b[k])]));
  const lists = (a, b, id) => { const m = new Map(); [...(a || []), ...(b || [])].forEach((r) => { const k = id(r); m.set(k, m.has(k) ? bigger(m.get(k), r) : r); }); return [...m.values()].sort((x, y) => num(x.at ?? x.ended) - num(y.at ?? y.ended) || (id(x) < id(y) ? -1 : 1)); };
  const oldest = pickBy((r) => -num(r?.at));
  function mergeStudy(a, b) {
    const secs = (s) => num(s.total ?? (s.log || []).reduce((n, x) => n + x.seconds, 0));
    const extra = (s, o) => { const have = new Set((s.log || []).map((x) => x.id)), from = s.log?.length >= 200 ? s.log[0].ended : 0; return (o.log || []).filter((x) => !have.has(x.id) && x.ended >= from).reduce((n, x) => n + x.seconds, 0); };
    return { now: null, log: lists(a.log, b.log, (x) => x.id).slice(-200), total: Math.max(secs(a) + extra(a, b), secs(b) + extra(b, a)) };
  }
  function merge(a, b) {
    const newer = (k) => { const x = num(a.stamps?.[k]), y = num(b.stamps?.[k]); return x === y ? bigger(a[k] ?? EMPTY[k], b[k] ?? EMPTY[k]) : (x > y ? a : b)[k] ?? EMPTY[k]; };
    const answered = (r) => (r.submitted != null ? 1e6 : 0) + Object.keys(r.answers || {}).length + Object.values(r.self || {}).flat().filter(Boolean).length / 1000;
    return {
      cards: maps(a.cards, b.cards, (x, y) => maps(x, y, (c, d) => ({ ...pickBy((r) => num(r.last))(c, d), best: Math.max(num(c.best), num(d.best)) }))),
      attempts: lists(a.attempts, b.attempts, (r) => `${r.c}|${r.k}|${r.at}`),
      days: maps(a.days, b.days, (x, y) => [...new Set([...x, ...y])].sort()),
      off: newer("off"), ledger: lists(a.ledger, b.ledger, (r) => r.id),
      earned: maps(a.earned, b.earned, oldest), ach: maps(a.ach, b.ach, oldest), claims: maps(a.claims, b.claims, oldest),
      exams: maps(a.exams, b.exams, pickBy(answered)), study: mergeStudy(a.study || EMPTY.study, b.study || EMPTY.study),
      lane: { ...newer("lane"), owned: maps(a.lane?.owned, b.lane?.owned, (x, y) => Math.max(x, y)) },
      me: newer("me"), combo: pickBy((r) => num(r?.at))(a.combo || EMPTY.combo, b.combo || EMPTY.combo),
      stamps: maps(a.stamps, b.stamps, (x, y) => Math.max(x, y)), who: !a.who?.id ? b.who || {} : !b.who?.id ? a.who : oldest(a.who, b.who),
      club: !a.club?.key ? b.club || {} : !b.club?.key ? a.club : oldest(a.club, b.club),
      cheat: maps(a.cheat, b.cheat, (x, y) => ({ ...pickBy((r) => num(r?.updated))(x, y), opened: Math.min(num(x.opened), num(y.opened)), score: Math.max(num(x.score), num(y.score)),
        checks: [...new Map([...(x.checks || []), ...(y.checks || [])].sort((p, q) => num(p.points) - num(q.points)).map((c) => [c.id, c])).values()] })),
    };
  }
  /** Everything that travels with an account. A study session in progress stays on its own device. */
  const snapshot = () => { const t = exportAll().tables; return structuredClone({ ...t, study: { ...t.study, now: null } }); };
  /** Take the merged copy in, without announcing it as a change made here. */
  function adopt(tables) {
    const now = table("study").now;
    TABLES.forEach((k) => { if (tables[k] !== undefined) put(k, tables[k]); });
    table("study").now = now; write(TABLES);
    tell("pc-coins", { balance: balance() }); tell("pc-synced");
  }
  function identity(made) { if (made) { Object.assign(table("who"), made); save("who"); } return table("who"); }

  /* ----- translating (the Spanish course): a public service, asked from the browser and remembered for the visit */
  const said = new Map();
  async function translate(b) {
    const q = String(b.q || "").trim(), from = String(b.from || ""), to = String(b.to || ""), code = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/, key = `${from}|${to}|${q}`;
    if (!q) fail("Type something to translate.");
    if (q.length > 1000) fail("Keep it under 1000 characters.");
    if (!code.test(from) || !code.test(to) || from === to) fail("Pick two different languages.");
    if (said.has(key)) return { text: said.get(key), cached: true };
    try {
      const r = await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&${new URLSearchParams({ sl: from, tl: to, q })}`, { credentials: "omit", referrerPolicy: "no-referrer" });
      const text = (await r.json())[0].map((x) => x[0] || "").join("");
      if (!text) throw new Error("empty");
      said.set(key, text);
      return { text };
    } catch (e) { return fail("Translation is busy right now.", 502); }
  }

  /* ----- routes: [method, path, files it needs, answer(path parts, body)] */
  const ALL = ["courses", "exams"];
  const ROUTES = [
    ["GET", "/api/me", [], () => ({ user: null, perms: [], member: me() })],
    ["PUT", "/api/me", [], (_, b) => rename(b.name)],
    ["GET", "/api/backup", [], exportAll], ["POST", "/api/backup", [], (_, b) => importAll(b)], ["DELETE", "/api/backup", [], reset],
    ["GET", "/api/public/courses", ["courses"], () => ({ items: courses().map(publicCourse), v: 1 })],
    ["GET", "/api/courses/:id/progress", ["courses"], ([id]) => progress(id)],
    ["POST", "/api/courses/:id/answer", ["courses"], ([id], b) => answer(id, b)],
    ["POST", "/api/courses/translate", [], (_, b) => translate(b)],
    ["GET", "/api/review/summary", ["courses"], reviewSummary],
    ["POST", "/api/review/session", ["courses"], (_, b) => reviewSession(b)],
    ["PUT", "/api/review/off", ["courses"], (_, b) => reviewOff(b)],
    ["GET", "/api/exams", ALL, examList],
    ["POST", "/api/exams/:id/start", ALL, ([id], b) => examStart(id, String(b.mode || ""))],
    ["POST", "/api/unit-tests/start", ALL, (_, b) => unitStart(b)],
    ["GET", "/api/exams/attempts/:id", ALL, ([id]) => { expire(clock()); return examState(attemptOf(id)); }],
    ["PUT", "/api/exams/attempts/:id", ALL, ([id], b) => examSave(id, b)],
    ["POST", "/api/exams/attempts/:id/submit", ALL, ([id]) => ({ ok: true, ...finish(attemptOf(id), clock()) })],
    ["PUT", "/api/exams/attempts/:id/score", ALL, ([id], b) => examScore(id, b)],
    ["GET", "/api/exams/attempts/:id/result", ALL, ([id]) => examResult(id)],
    ["GET", "/api/study-cards", ["courses"], () => { const now = clock(); return { courses: courses().map((c) => ({ id: c.id, name: c.name, code: c.code, color: c.color, ...syncCards(c, now) })).filter((c) => c.units.length) }; }],
    ["GET", "/api/achievements", ["courses"], () => { const got = checkAch(clock()); return { ...achState(), new: got }; }],
    ["GET", "/api/quests", [], questState],
    ["POST", "/api/quests/claim", ["courses"], (_, b) => questClaim(String(b.kind || ""), String(b.quest || ""))],
    ["GET", "/api/public/earn", ["lane"], earn], ["GET", "/api/earn/me", [], earnMe],
    ["GET", "/api/study/config", [], () => SR_CFG], ["GET", "/api/study/history", [], study.history],
    ["POST", "/api/study/start", [], study.start], ["POST", "/api/study/ping", [], (_, b) => study.ping(b)], ["POST", "/api/study/check", [], (_, b) => study.check(b)],
    ["POST", "/api/study/pause", [], (_, b) => study.pause(b)], ["POST", "/api/study/resume", [], (_, b) => study.resume(b)], ["POST", "/api/study/stop", [], (_, b) => study.stop(b)],
    ["POST", "/api/activities/convert/coins", [], (_, b) => convert(b)],
    ["GET", "/api/lane/state", ["lane"], lane.state],
    ["POST", "/api/lane/check", ["lane"], (_, b) => ({ layout: checkLayout(b.layout || DATA.lane.default_layout, anyone), look: cleanLook(b.look) })],
    ["PUT", "/api/lane/room", ["lane"], (_, b) => lane.save(b)], ["POST", "/api/lane/buy", ["lane"], (_, b) => lane.buy(b)],
  ].map(([m, p, files_, fn]) => [m, new RegExp("^" + p.replace(/:id/g, "([^/]+)") + "$"), files_, fn]);

  const done = (body) => ({ status: 200, body: structuredClone(body) });
  const wrong = (e) => {
    if (e instanceof Fail) return { status: e.status, body: { error: e.message, ...e.extra } };
    console.error(e); return { status: 500, body: { error: "Something went wrong." } };
  };
  function handle(method, path, body) {
    const url = new URL(path, "http://x/"), b = body && typeof body === "object" ? body : {};
    const hit = ROUTES.find(([m, re]) => m === method.toUpperCase() && re.test(url.pathname));
    if (!hit) return Promise.resolve({ status: 404, body: { error: "Not found." } });
    const args = url.pathname.match(hit[1]).slice(1).map(decodeURIComponent);
    const run = () => { try { const out = hit[3](args, b); return out instanceof Promise ? out.then(done, wrong) : done(out); } catch (e) { return wrong(e); } };
    // Nothing to load: answer on the spot, so a request sent as the page closes still counts.
    if (!hit[2].length) return Promise.resolve(run());
    return Promise.all(hit[2].map((n) => need[n]())).then(run, wrong);
  }
  G.PCServer = { handle, ROOT, balance, me, club, sync: { merge, text, snapshot, adopt, identity, check: (t) => TABLES.every((k) => !(k in t) || Array.isArray(t[k]) === Array.isArray(EMPTY[k])) } };
})();
