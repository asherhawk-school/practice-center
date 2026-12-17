/* Club standings without a server. Members and their elo start from data/club.json. The admin changes them with a
   key: data/admin.json holds its public half, and its private half locked with the admin password. Each change is
   signed and left on the relay (online.js), and every visitor shows the newest copy whose signature checks out.
   A browser holding a newer copy than the relay's puts it back, so a wiped relay heals on the next visit.

   Claims: a signed-in member asks for their name with a key of their own (kept in their account) and shows the admin
   a short code; the admin approves, and that key goes on their row. Course elo: a claimed member's browser signs its
   course coins per club day and leaves them on the relay; everyone turns them into elo at the original rate (1 per 12
   coins). Cheat reports: the member's browser (static/server/cheat.js) locks each day's report so only the admin key
   can open it; the admin takes coins back (and the elo with them) or dismisses it. Nothing about a report is shown
   to the member. Without a server, a student who rewrites the page can get around all of this: it stops the rest. */
(() => {
  "use strict";
  const G = globalThis, subtle = G.crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const un64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  const json = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };
  const fail = (msg) => { throw new Error(msg); };
  const TAG = "practicecenter-club:", ECDSA = { name: "ECDSA", namedCurve: "P-256" }, SIG = { name: "ECDSA", hash: "SHA-256" };
  const CATS = ["Weekly meeting", "Event", "Study material", "Study time", "Placement", "Bonus", "Test score", "Other"];
  const KEYPART = /^[\w-]{20,64}$/, DAY = /^\d{4}-\d{2}-\d{2}$/, RID = /^[\w-]{1,40}$/;
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const sha = async (t) => new Uint8Array(await subtle.digest("SHA-256", enc.encode(t)));
  const clubDay = (ms = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date(ms));
  const TIERS = ["Bronze", "Silver", "Gold", "Platinum", "Diamond", "Emerald", "Scholar"].map((n, i) => ({ n, i, min: [0, 1000, 2500, 4500, 6500, 8500, 10500][i] }));

  /** A tidy copy of a club doc, or null when anything in it is off. */
  function clean(d) {
    if (!d || typeof d !== "object" || !Number.isInteger(d.v) || d.v < 0 || !Array.isArray(d.members) || !Array.isArray(d.awards)) return null;
    if (d.members.length > 500 || d.awards.length > 5000) return null;
    const ids = new Set(), aids = new Set(), members = [], awards = [];
    for (const m of d.members) {
      const name = typeof m?.name === "string" ? m.name.trim() : "";
      if (typeof m?.id !== "string" || !/^[\w-]{1,24}$/.test(m.id) || ids.has(m.id) || !name || name.length > 60) return null;
      ids.add(m.id);
      const key = m.key && typeof m.key.x === "string" && typeof m.key.y === "string" && KEYPART.test(m.key.x) && KEYPART.test(m.key.y) ? { x: m.key.x, y: m.key.y } : null;
      members.push({ id: m.id, name, ...(m.staff ? { staff: true } : {}), ...(m.alumni ? { alumni: true } : {}),
        ...(key ? { key, since: DAY.test(m.since || "") ? m.since : "2026-01-01" } : {}) });
    }
    for (const a of d.awards) {
      const label = typeof a?.label === "string" ? a.label.trim() : null;
      if (typeof a?.id !== "string" || !/^[\w-]{1,32}$/.test(a.id) || aids.has(a.id) || label === null || label.length > 80 || !CATS.includes(a.category)) return null;
      if (a.date != null && !(typeof a.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(a.date))) return null;
      if (!a.entries || typeof a.entries !== "object" || Array.isArray(a.entries)) return null;
      const entries = {};
      for (const [k, p] of Object.entries(a.entries)) {
        if (!ids.has(k) || typeof p !== "number" || !Number.isFinite(p) || Math.abs(p) > 1e6) return null;
        entries[k] = p;
      }
      aids.add(a.id);
      awards.push({ id: a.id, label: label || "Elo", category: a.category, date: a.date || null, entries });
    }
    const out = { v: d.v, at: typeof d.at === "string" ? d.at.slice(0, 40) : "", members, awards };
    // The admin's answers to cheat reports. Anything odd here is dropped, not fatal.
    const tb = (Array.isArray(d.takebacks) ? d.takebacks : []).filter((t) => t && RID.test(t.id) && ids.has(t.m) && DAY.test(t.day) && typeof t.coins === "number" && t.coins >= 0 && t.coins <= 1e6)
      .slice(-2000).map((t) => ({ id: t.id, m: t.m, day: t.day, coins: Math.round(t.coins) }));
    const rs = (Array.isArray(d.resolved) ? d.resolved : []).filter((r) => r && RID.test(r.id) && (r.s === "dismissed" || r.s === "takeback")).slice(-5000).map((r) => ({ id: r.id, s: r.s }));
    if (tb.length) out.takebacks = tb;
    if (rs.length) out.resolved = rs;
    return out;
  }
  /* ----- course elo: a claimed member's signed course coins per club day, 1 elo per 12 coins (the original rate). The
     admin's takebacks come off first. A day is capped, since without a server the numbers come from their browser. */
  const COURSE_SHARE = 12, COURSE_DAY_CAP = 250;
  function courseAwards(doc, progs) {
    const out = [], tb = {};
    for (const t of doc.takebacks || []) tb[`${t.m}|${t.day}`] = (tb[`${t.m}|${t.day}`] || 0) + t.coins;
    for (const m of doc.members) {
      const p = m.key && !m.alumni && progs.get(m.id);
      if (!p) continue;
      for (const [day, coins] of Object.entries(p.days)) {
        if (day < m.since) continue;
        const elo = Math.min(COURSE_DAY_CAP, Math.round(Math.max(0, coins - (tb[`${m.id}|${day}`] || 0)) / COURSE_SHARE));
        if (elo > 0) out.push({ id: `cp-${m.id}-${day}`, label: "Course practice", category: "Study time", date: day, entries: { [m.id]: elo }, course: true });
      }
    }
    return out;
  }

  /* ----- what the page shows: totals, tiers, the leaderboard, one member's history */
  const tierOf = (p) => TIERS.reduce((t, x) => (p >= x.min ? x : t), TIERS[0]);
  const nextOf = (t) => TIERS[t.i + 1] || null;
  const ranked = (m) => !m.staff && !m.alumni;   // leads and alumni keep their elo but stay off the boards
  function totals(doc) {
    const t = new Map();
    for (const a of doc.awards) for (const [id, p] of Object.entries(a.entries)) t.set(id, (t.get(id) || 0) + p);
    return t;
  }
  function board(doc) {
    const t = totals(doc);
    return doc.members.filter(ranked).map((m) => ({ m, pts: t.get(m.id) || 0 })).sort((a, b) => b.pts - a.pts || a.m.name.localeCompare(b.m.name));
  }
  const history = (doc, id) => doc.awards.filter((a) => id in a.entries).map((a) => ({ label: a.label, date: a.date, p: a.entries[id] }))
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  /* ----- signatures */
  const publicKey = (k) => subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: k.x, y: k.y, ext: true }, ECDSA, false, ["verify"]);
  const privateKey = (k) => subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: k.x, y: k.y, d: k.d, ext: true }, ECDSA, false, ["sign"]);
  async function sign(priv, doc) {
    const t = JSON.stringify(doc);
    return JSON.stringify({ t, s: b64(new Uint8Array(await subtle.sign(SIG, priv, enc.encode(TAG + t)))) });
  }
  /** The doc inside a signed copy, or null if the admin didn't sign it. */
  async function verify(pub, payload) {
    const b = typeof payload === "string" && payload.length < 2e6 ? json(payload) : null;
    if (!b || typeof b.t !== "string" || typeof b.s !== "string") return null;
    try { if (!(await subtle.verify(SIG, pub, un64(b.s), enc.encode(TAG + b.t)))) return null; } catch (e) { return null; }
    return clean(json(b.t));
  }
  /* Members sign with their own claim key: its id is a fingerprint, and the admin sees the first four letters. */
  const kidOf = async (k) => hex((await sha(`${k.x}.${k.y}`)).subarray(0, 8));
  async function signAs(jwk, tag, body) {
    const t = JSON.stringify(body);
    return JSON.stringify({ t, s: b64(new Uint8Array(await subtle.sign(SIG, await privateKey(jwk), enc.encode(tag + t)))) });
  }
  async function verifyAs(key, tag, payload) {
    const b = typeof payload === "string" && payload.length < 4e5 ? json(payload) : null;
    if (!b || typeof b.t !== "string" || typeof b.s !== "string") return null;
    try { if (!(await subtle.verify(SIG, await publicKey(key), un64(b.s), enc.encode(tag + b.t)))) return null; } catch (e) { return null; }
    return json(b.t);
  }
  /* A cheat report is locked for the admin key alone (ECDH with a one-time key, then AES-GCM). */
  const ECDH = { name: "ECDH", namedCurve: "P-256" };
  async function lockFor(adminPub, body) {
    const eph = await subtle.generateKey(ECDH, true, ["deriveKey"]), e = await subtle.exportKey("jwk", eph.publicKey);
    const pubKey = await subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: adminPub.x, y: adminPub.y, ext: true }, ECDH, false, []);
    const k = await subtle.deriveKey({ name: "ECDH", public: pubKey }, eph.privateKey, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    const i = G.crypto.getRandomValues(new Uint8Array(12));
    return JSON.stringify({ v: 1, e: { x: e.x, y: e.y }, i: b64(i), c: b64(new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: i }, k, enc.encode(JSON.stringify(body))))) });
  }
  async function openFor(adminJwk, payload) {
    try {
      const b = json(payload);
      if (!b || b.v !== 1 || !b.e || typeof b.i !== "string" || typeof b.c !== "string" || b.c.length > 4e5) return null;
      const mine = await subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: adminJwk.x, y: adminJwk.y, d: adminJwk.d, ext: true }, ECDH, false, ["deriveKey"]);
      const eph = await subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b.e.x, y: b.e.y, ext: true }, ECDH, false, []);
      const k = await subtle.deriveKey({ name: "ECDH", public: eph }, mine, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
      return json(dec.decode(await subtle.decrypt({ name: "AES-GCM", iv: un64(b.i) }, k, un64(b.c))));
    } catch (e) { return null; }
  }
  /** Lock a private key with a password (used once, to make data/admin.json), and open it again. */
  async function boxKey(password, salt, n) {
    const m = await subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
    return subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: n }, m, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  async function lockKey(jwk, password, n = 600000) {
    const s = G.crypto.getRandomValues(new Uint8Array(16)), i = G.crypto.getRandomValues(new Uint8Array(12));
    const c = await subtle.encrypt({ name: "AES-GCM", iv: i }, await boxKey(password, s, n), enc.encode(JSON.stringify({ x: jwk.x, y: jwk.y, d: jwk.d })));
    return { n, s: b64(s), i: b64(i), c: b64(new Uint8Array(c)) };
  }
  async function openKey(lock, password) {
    try { return json(dec.decode(await subtle.decrypt({ name: "AES-GCM", iv: un64(lock.i) }, await boxKey(password, un64(lock.s), lock.n), un64(lock.c)))); }
    catch (e) { return null; }
  }
  /** The private key, if it really is the other half of `pub`. */
  async function adminKey(pub, k) {
    try {
      const priv = await privateKey(k), probe = enc.encode(TAG + "probe");
      return (await subtle.verify(SIG, pub, await subtle.sign(SIG, priv, probe), probe)) ? priv : null;
    } catch (e) { return null; }
  }

  /* ----- the standings, kept in step with the relay. `load(name)` reads data/<name>.json; `kv` is this browser.
     `me` is this browser's member side (server.js's PCServer.club plus who is signed in); tests pass their own. */
  const CLAIM = "practicecenter-claim:", PROG = "practicecenter-prog:", REPORT = "practicecenter-report:", NO = "practicecenter-claim-no:";
  const ASK_DAYS = 30;   // a request nobody answered stops being sent again after this
  function makeClub({ relay, kv, load, root, wait = 4000, me = null, pause = 3000 }) {
    const TOPIC = `${root}/club`, ADMIN = "pc.admin", COPY = "pc.club", PROGS = "pc.progs", ASKED = "pc.claimreq", REFUSED = "pc.claimno", SENT = "pc.cheatsent", watchers = new Set();
    let rev = 0, doc = null, best = "", pub = null, adminPub = null, lock = null, priv = null, adminJwk = null, synced = false, timer = 0, started = false;
    const progs = new Map(), claims = new Map(), reports = new Map();   // member id → {days, at, raw}; kid → request; report id → report
    const tell = (changed = true) => { if (changed) rev++; watchers.forEach((f) => f()); };   // rev: something to redraw
    const putBack = () => { if (best && relay.connected) relay.publish(TOPIC, best, true); };
    const memberOf = (id) => doc?.members.find((m) => m.id === id) || null;
    const ready = (async () => {
      const [base, admin] = await Promise.all([load("club"), load("admin")]);
      pub = await publicKey(admin.pub); adminPub = admin.pub; lock = admin.lock;
      doc = clean(base) || fail("The club file is damaged.");
      const copy = kv.get(COPY), d = copy ? await verify(pub, copy) : null;
      if (d && d.v > doc.v) { doc = d; best = copy; }
      const k = json(kv.get(ADMIN) || "null");
      if (k && (priv = await adminKey(pub, k))) adminJwk = k;
      for (const [id, raw] of Object.entries(json(kv.get(PROGS) || "{}") || {})) await takeProg(id, raw, true);
    })();

    /* --- the standings themselves */
    async function take(payload) {
      await ready;
      clearTimeout(timer);
      const d = payload ? await verify(pub, payload) : null;
      // Newest wins; two equal versions settle on the same one everywhere.
      const newer = !!d && (d.v > doc.v || (d.v === doc.v && payload !== best && payload > best));
      if (newer) { doc = d; best = payload; kv.set(COPY, payload); dropStale(); }
      else if (payload !== best) putBack();   // older, wiped, or junk someone else left there
      synced = true; tell(newer); mineSoon();
    }
    /** A key that changed hands (unlinked, claimed again) takes its signed coins with it. */
    function dropStale() {
      for (const [id, p] of progs) { const m = memberOf(id); if (!m?.key || m.key.x !== p.key.x || m.key.y !== p.key.y) progs.delete(id); }
      keepProgs();
    }

    /* --- course coins: each claimed member's, signed by them */
    const keepProgs = () => kv.set(PROGS, JSON.stringify(Object.fromEntries([...progs].map(([id, p]) => [id, p.raw]))));
    async function takeProg(id, raw, quiet) {
      const m = memberOf(id), have = progs.get(id);
      const b = m?.key && raw ? await verifyAs(m.key, PROG, raw) : null;
      const ok = b && b.m === id && Number.isFinite(b.at) && b.days && typeof b.days === "object" && Object.keys(b.days).length <= 800
        && Object.entries(b.days).every(([d, c]) => DAY.test(d) && typeof c === "number" && c >= 0 && c <= 1e6);
      if (ok && (!have || b.at > have.at)) { progs.set(id, { days: b.days, at: b.at, raw, key: m.key }); if (!quiet) { keepProgs(); tell(); } return; }
      if (!quiet && have && raw !== have.raw && relay.connected) relay.publish(`${root}/prog/${id}`, have.raw, true);   // put the newer one back
    }

    /* --- this browser's member: its claim, its coins and its reports */
    const myKey = () => me?.server()?.key() || null;
    const asked = () => json(kv.get(ASKED) || "null");
    function mine() {
      const k = myKey(); if (!k || !doc) return null;
      return doc.members.find((m) => m.key && m.key.x === k.x && m.key.y === k.y) || null;
    }
    let mineTimer = 0, lastProg = "";
    const mineSoon = (ms = 300) => { if (!me) return; clearTimeout(mineTimer); mineTimer = setTimeout(() => sendMine().catch(() => {}), ms); };
    async function sendMine() {
      await ready;
      if (!relay.connected || !synced || !me.user()) return;
      const k = myKey(), m = mine(), req = asked();
      if (k && !m && req) {   // still waiting: keep the request on the relay, and listen for a turn-down
        if (Date.now() - req.at > ASK_DAYS * 864e5) { kv.remove(ASKED); tell(); return; }
        const kid = await kidOf(k);
        relay.subscribe(`${root}/claim/${kid}`);
        if (!req.sent || reconnected) { relay.publish(`${root}/claim/${kid}`, await signAs(k, CLAIM, { m: req.m, x: k.x, y: k.y, at: req.at }), true); kv.set(ASKED, JSON.stringify({ ...req, sent: 1 })); }
        reconnected = false;
        return;
      }
      if (!m) return;
      if (req) { kv.remove(ASKED); relay.publish(`${root}/claim/${await kidOf(k)}`, "", true); }
      const srv = me.server();
      for (const t of doc.takebacks || []) if (t.m === m.id) srv.takeback(t.id, t.coins);
      if (!m.alumni) {
        const days = Object.fromEntries(Object.entries(srv.courseDays(0)).filter(([d]) => d >= m.since).sort().slice(-400));
        const text = JSON.stringify(days), have = progs.get(m.id);
        if (text !== lastProg || !have || JSON.stringify(have.days) !== text) {
          const raw = await signAs(k, PROG, { m: m.id, days, at: Date.now() });
          lastProg = text; await takeProg(m.id, raw); relay.publish(`${root}/prog/${m.id}`, raw, true);
        }
      }
      // Reports from the day of the claim on, until the admin answers them. Locked for the admin key only.
      const done = new Set((doc.resolved || []).map((r) => r.id)), sent = json(kv.get(SENT) || "{}") || {};
      for (const r of Object.values(srv.reports())) {
        if (r.day < m.since) continue;
        const rid = hex(await sha(`${k.d}:${r.day}`)).slice(0, 20);   // only this member (and the admin, inside) can tie it to them
        if (done.has(rid)) { if (sent[rid]) { relay.publish(`${root}/cheat/${rid}`, "", true); delete sent[rid]; } continue; }
        if (sent[rid] === r.updated && !reconnected) continue;
        const body = await signAs(k, REPORT, { rid, m: m.id, day: r.day, score: r.score, checks: r.checks, tl: (r.tl || []).slice(-80), opened: r.opened, updated: r.updated });
        relay.publish(`${root}/cheat/${rid}`, await lockFor(adminPub, { m: m.id, body }), true);
        sent[rid] = r.updated;
      }
      reconnected = false;
      kv.set(SENT, JSON.stringify(sent));
    }
    let reconnected = false;

    /* --- what the admin hears: claim requests and locked reports */
    async function takeClaim(kid, raw) {
      if (!raw) { if (claims.delete(kid)) tell(); return; }
      const k = myKey();
      if (k && kid === (await kidOf(k))) {   // the admin turned this browser's request down
        const no = await verifyAs(adminPub, NO, raw), req = asked();
        if (no?.no === kid && req && no.at > req.at) { kv.remove(ASKED); kv.set(REFUSED, req.m); relay.publish(`${root}/claim/${kid}`, "", true); tell(); return; }
      }
      if (!priv) return;
      const b0 = json(json(raw)?.t || "null"), key = b0 && typeof b0.x === "string" && typeof b0.y === "string" ? { x: b0.x, y: b0.y } : null;
      const b = key && KEYPART.test(key.x) && KEYPART.test(key.y) ? await verifyAs(key, CLAIM, raw) : null;
      if (!b || (await kidOf(key)) !== kid || !memberOf(b.m)) return;
      const m = memberOf(b.m);
      if (m.key && m.key.x === key.x && m.key.y === key.y) { relay.publish(`${root}/claim/${kid}`, "", true); return; }   // already approved: tidy up
      claims.set(kid, { kid, code: kid.slice(0, 4).toUpperCase(), m: b.m, key, at: Number(b.at) || 0 });
      tell();
    }
    async function takeReport(rid, raw) {
      if (!raw) { if (reports.delete(rid)) tell(); return; }
      if (!adminJwk) return;
      const o = await openFor(adminJwk, raw), m = o && memberOf(o.m);
      const r = m?.key ? await verifyAs(m.key, REPORT, o.body) : null;
      if (!r || r.rid !== rid || r.m !== m.id || !DAY.test(r.day) || (doc.resolved || []).some((x) => x.id === rid)) return;
      reports.set(rid, { rid, m: m.id, day: r.day, score: Math.min(100, Number(r.score) || 0), checks: Array.isArray(r.checks) ? r.checks.slice(0, 20) : [], tl: Array.isArray(r.tl) ? r.tl.slice(-80) : [], updated: Number(r.updated) || 0 });
      tell();
    }
    const adminTopics = [`${root}/claim/+`, `${root}/cheat/+`];
    const listen = () => { if (started) adminTopics.forEach((t) => (priv ? relay.subscribe(t) : relay.unsubscribe(t))); if (!priv) { claims.clear(); reports.clear(); } };
    ready.then(listen).catch(() => {});   // an admin unlocked earlier on this device: its key loads after start()

    relay.onMessage((topic, payload) => {
      if (topic === TOPIC) return take(payload);
      const [, kind, id] = topic.slice(root.length).split("/");
      if (kind === "prog" && /^[\w-]{1,24}$/.test(id)) ready.then(() => takeProg(id, payload)).catch(() => {});
      else if (kind === "claim" && /^[0-9a-f]{16}$/.test(id)) ready.then(() => takeClaim(id, payload)).catch(() => {});
      else if (kind === "cheat" && RID.test(id)) ready.then(() => takeReport(id, payload)).catch(() => {});
    });
    relay.onState((on) => {
      synced = false; clearTimeout(timer);
      if (on) { reconnected = true; timer = setTimeout(async () => { await ready; synced = true; putBack(); tell(false); mineSoon(); }, wait); }
      tell(false);
    });
    // A signed-in member's browser joins in on its own, so their course coins and reports get out.
    if (me) { me.onChange?.(() => { if (me.user()) api.start(); mineSoon(pause); }); ready.then(() => { if (me.user()) api.start(); }).catch(() => {}); }

    /** The standings with everyone's course practice added in, as Standings shows them. */
    const view = () => (doc ? { ...doc, awards: [...doc.awards, ...courseAwards(doc, progs)] } : null);
    async function save(change) {
      await ready;
      if (!priv) fail("Unlock admin first.");
      if (!relay.connected || !synced) fail("Can't reach the relay right now, so nothing was saved. Try again in a moment.");
      const d = clean({ ...change, v: doc.v + 1, at: new Date().toISOString() }) || fail("Something in that change isn't valid.");
      const payload = await sign(priv, d);
      doc = d; best = payload; kv.set(COPY, payload); dropStale();
      relay.publish(TOPIC, payload, true);
      tell();
      return d;
    }
    const api = {
      ready, CATS, TIERS, tierOf, nextOf, totals, board, history, ranked, view, clubDay, COURSE_SHARE,
      get doc() { return doc; }, get rev() { return rev; }, get connected() { return relay.connected; }, get synced() { return synced; }, get admin() { return !!priv; },
      watch: (f) => { watchers.add(f); return () => watchers.delete(f); },
      /** Called when someone opens the standings (or a member is signed in): only then does the page talk to the relay. */
      start() { if (started) return; started = true; relay.subscribe(TOPIC); relay.subscribe(`${root}/prog/+`); listen(); relay.start(); },
      async unlock(password) {
        await ready;
        const k = await openKey(lock, String(password || "")), key = k && await adminKey(pub, k);
        if (!key) fail("Wrong password.");
        priv = key; adminJwk = k; kv.set(ADMIN, JSON.stringify(k)); listen(); tell();
      },
      lock() { priv = null; adminJwk = null; kv.remove(ADMIN); listen(); tell(); },
      save,

      /* --- members: claiming a name */
      /** This browser's side: signed in?, the member it claimed, the one it asked for, or one the admin turned down. */
      who() {
        const m = mine(), req = asked();
        return { signedIn: !!me?.user(), member: m, asking: !m && req ? req.m : null, refused: !m && !req ? kv.get(REFUSED) : null };
      },
      /** The four letters the admin sees next to this browser's request. */
      async code() { const k = myKey(); return k ? (await kidOf(k)).slice(0, 4).toUpperCase() : ""; },
      async claim(id) {
        await ready;
        if (!me?.user()) fail("Sign in first, so your name stays yours on every device.");
        const m = memberOf(id); if (!m) fail("Pick your name.");
        if (m.key) fail("That name is already claimed. Ask the admin if it's yours.");
        if (!relay.connected || !synced) fail("Can't reach the relay right now. Try again in a moment.");
        let k = myKey();
        if (!k) {
          const pair = await subtle.generateKey(ECDSA, true, ["sign", "verify"]), j = await subtle.exportKey("jwk", pair.privateKey);
          k = me.server().key({ x: j.x, y: j.y, d: j.d });
        }
        kv.set(ASKED, JSON.stringify({ m: id, at: Date.now() })); kv.remove(REFUSED);
        await sendMine(); tell();
        return (await kidOf(k)).slice(0, 4).toUpperCase();
      },
      async cancelClaim() {
        const k = myKey(); kv.remove(ASKED); kv.remove(REFUSED);
        if (k && relay.connected) relay.publish(`${root}/claim/${await kidOf(k)}`, "", true);
        tell();
      },

      /* --- admin: claims and cheat reports */
      claims: () => [...claims.values()].filter((c) => memberOf(c.m)).sort((a, b) => a.at - b.at),
      reports: () => [...reports.values()].filter((r) => !(doc.resolved || []).some((x) => x.id === r.rid)).sort((a, b) => b.day.localeCompare(a.day) || b.score - a.score),
      /** The coins a member's course practice earned that day, as their browser reported them. */
      dayCoins: (id, day) => progs.get(id)?.days[day] || 0,
      async approve(kid) {
        const c = claims.get(kid); if (!c) fail("That request is gone.");
        const same = (m) => m.key && m.key.x === c.key.x && m.key.y === c.key.y;
        const members = doc.members.map((m) => {
          if (m.id === c.m) return { ...m, key: c.key, since: clubDay() };
          if (!same(m)) return m;
          const { key, since, ...rest } = m; return rest;   // one key, one name
        });
        await save({ ...doc, members });
        claims.delete(kid); relay.publish(`${root}/claim/${kid}`, "", true); tell();
      },
      /** Turning a request down leaves a note only the asker's browser acts on; it clears it after reading. */
      async decline(kid) {
        if (!priv) fail("Unlock admin first.");
        claims.delete(kid); relay.publish(`${root}/claim/${kid}`, await signAs(adminJwk, NO, { no: kid, at: Date.now() }), true); tell();
      },
      async unlink(id) {
        const members = doc.members.map((m) => { if (m.id !== id) return m; const { key, since, ...rest } = m; return rest; });
        await save({ ...doc, members });
      },
      /** Take coins back for a report's day (the elo goes with them), or dismiss it. */
      async resolve(rid, how, coins = 0) {
        const r = reports.get(rid); if (!r) fail("That report is gone.");
        const takebacks = [...(doc.takebacks || [])], resolved = [...(doc.resolved || []), { id: rid, s: how === "takeback" ? "takeback" : "dismissed" }];
        if (how === "takeback") { if (!(coins > 0)) fail("Enter how many coins to take back."); takebacks.push({ id: rid, m: r.m, day: r.day, coins: Math.round(coins) }); }
        await save({ ...doc, takebacks, resolved });
        reports.delete(rid); relay.publish(`${root}/cheat/${rid}`, "", true); tell();
      },
    };
    return api;
  }

  G.PCClubKit = { makeClub, clean, sign, verify, lockKey, openKey, publicKey, privateKey, CATS, TIERS, tierOf, nextOf, totals, board, history, courseAwards, lockFor, openFor, kidOf };
  if (typeof document === "undefined" || !G.PCOnline?.relay) return;   // tests and tools build their own
  const kv = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }, remove: (k) => { try { localStorage.removeItem(k); } catch (e) {} } };
  const load = (name) => fetch(`data/${name}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : fail("Couldn't load the standings.")));
  // This browser's member side: its claim key and course coins live in server.js's tables, so they follow the account.
  const me = { server: () => G.PCServer?.club, user: () => G.PCAccount?.user || null,
    onChange: (f) => { addEventListener("pc-save", (e) => { if ((e.detail?.tables || []).some((t) => t === "ledger" || t === "cheat" || t === "club")) f(); }); addEventListener("pc-synced", f); G.PCAccount?.watch?.(f); } };
  G.PCClub = makeClub({ relay: G.PCOnline.relay, kv, load, root: G.PCOnline.ROOT, me });
})();
