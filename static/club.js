/* Club standings without a server. Members and their elo start from data/club.json. The admin changes them with a
   key: data/admin.json holds its public half, and its private half locked with the admin password. Each change is
   signed and left on the relay (online.js), and every visitor shows the newest copy whose signature checks out.
   A browser holding a newer copy than the relay's puts it back, so a wiped relay heals on the next visit. */
(() => {
  "use strict";
  const G = globalThis, subtle = G.crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const un64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  const json = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };
  const fail = (msg) => { throw new Error(msg); };
  const TAG = "practicecenter-club:", ECDSA = { name: "ECDSA", namedCurve: "P-256" }, SIG = { name: "ECDSA", hash: "SHA-256" };
  const CATS = ["Weekly meeting", "Event", "Study material", "Study time", "Placement", "Bonus", "Test score", "Other"];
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
      members.push({ id: m.id, name, ...(m.staff ? { staff: true } : {}), ...(m.alumni ? { alumni: true } : {}) });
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
    return { v: d.v, at: typeof d.at === "string" ? d.at.slice(0, 40) : "", members, awards };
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

  /* ----- the standings, kept in step with the relay. `load(name)` reads data/<name>.json; `kv` is this browser. */
  function makeClub({ relay, kv, load, root, wait = 4000 }) {
    const TOPIC = `${root}/club`, ADMIN = "pc.admin", COPY = "pc.club", watchers = new Set();
    let doc = null, best = "", pub = null, lock = null, priv = null, synced = false, timer = 0;
    const tell = () => watchers.forEach((f) => f());
    const putBack = () => { if (best && relay.connected) relay.publish(TOPIC, best, true); };
    const ready = (async () => {
      const [base, admin] = await Promise.all([load("club"), load("admin")]);
      pub = await publicKey(admin.pub); lock = admin.lock;
      doc = clean(base) || fail("The club file is damaged.");
      const copy = kv.get(COPY), d = copy ? await verify(pub, copy) : null;
      if (d && d.v > doc.v) { doc = d; best = copy; }
      const k = json(kv.get(ADMIN) || "null");
      if (k) priv = await adminKey(pub, k);
    })();
    async function take(payload) {
      await ready;
      clearTimeout(timer);
      const d = payload ? await verify(pub, payload) : null;
      // Newest wins; two equal versions settle on the same one everywhere.
      if (d && (d.v > doc.v || (d.v === doc.v && payload !== best && payload > best))) { doc = d; best = payload; kv.set(COPY, payload); }
      else if (payload !== best) putBack();   // older, wiped, or junk someone else left there
      synced = true; tell();
    }
    relay.onMessage((topic, payload) => { if (topic === TOPIC) take(payload); });
    relay.onState((on) => {
      synced = false; clearTimeout(timer);
      if (on) timer = setTimeout(async () => { await ready; synced = true; putBack(); tell(); }, wait);   // the relay had nothing
      tell();
    });
    return {
      ready, CATS, TIERS, tierOf, nextOf, totals, board, history, ranked,
      get doc() { return doc; }, get connected() { return relay.connected; }, get synced() { return synced; }, get admin() { return !!priv; },
      watch: (f) => { watchers.add(f); return () => watchers.delete(f); },
      /** Called when someone opens the standings: only then does the page talk to the relay. */
      start() { relay.subscribe(TOPIC); relay.start(); },
      async unlock(password) {
        await ready;
        const k = await openKey(lock, String(password || "")), key = k && await adminKey(pub, k);
        if (!key) fail("Wrong password.");
        priv = key; kv.set(ADMIN, JSON.stringify(k)); tell();
      },
      lock() { priv = null; kv.remove(ADMIN); tell(); },
      /** Publish a change. Waits for the relay's copy first, so an edit never builds on an old one. */
      async save(change) {
        await ready;
        if (!priv) fail("Unlock admin first.");
        if (!relay.connected || !synced) fail("Can't reach the relay right now, so nothing was saved. Try again in a moment.");
        const d = clean({ ...change, v: doc.v + 1, at: new Date().toISOString() }) || fail("Something in that change isn't valid.");
        const payload = await sign(priv, d);
        doc = d; best = payload; kv.set(COPY, payload);
        relay.publish(TOPIC, payload, true);
        tell();
        return d;
      },
    };
  }

  G.PCClubKit = { makeClub, clean, sign, verify, lockKey, openKey, publicKey, privateKey, CATS, TIERS, tierOf, nextOf, totals, board, history };
  if (typeof document === "undefined" || !G.PCOnline?.relay) return;   // tests and tools build their own
  const kv = { get: (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} }, remove: (k) => { try { localStorage.removeItem(k); } catch (e) {} } };
  const load = (name) => fetch(`data/${name}.json`, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : fail("Couldn't load the standings.")));
  G.PCClub = makeClub({ relay: G.PCOnline.relay, kv, load, root: G.PCOnline.ROOT });
})();
