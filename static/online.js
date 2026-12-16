/* Going online without a server. Browsers meet on a free public message relay (HiveMQ's MQTT broker), which only
   passes messages along. Three things use it, and nothing connects until you use one of them:

   Accounts   Your progress is packed, encrypted with a key made from your password and left on the relay under a
              name made from your username. Another device that knows both can fetch it. The password never leaves
              the device. Two devices that both moved on are merged (PCServer.sync.merge), not overwritten.
   Rooms      Lantern Lane: who is in which room, and each player's room layout. Every message is signed with the
              player's own key and their id is that key's fingerprint, so nobody can pose as someone else or
              overwrite their room. Everything that arrives is checked before it is drawn.

   Standings  club.js: the admin's signed changes to members and elo, fetched when someone opens Standings.

   The relay is public and can lose or be fed anything: signed-in devices put a lost or damaged copy back. */
(() => {
  "use strict";
  const G = globalThis, ROOT = "practicecenter/v1", BROKER = "wss://broker.hivemq.com:8884/mqtt";
  const MQTT = { src: "https://cdn.jsdelivr.net/npm/mqtt@5.10.1/dist/mqtt.min.js", integrity: "sha384-u4uqeACkFcoKl57rBQJHVGDd1pqhW4w8X3WjTu1ZksPdxoLqdt34jpoNkJisE25W" };
  const enc = new TextEncoder(), dec = new TextDecoder(), subtle = G.crypto.subtle;
  const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const un64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const sha = async (data) => new Uint8Array(await subtle.digest("SHA-256", typeof data === "string" ? enc.encode(data) : data));
  const json = (t) => { try { return JSON.parse(t); } catch (e) { return null; } };
  const fail = (msg) => { throw new Error(msg); };

  /* ----- the relay */
  let mqttLoading = null;
  const loadMqtt = () => (mqttLoading ||= new Promise((ok, no) => {
    const s = document.createElement("script");
    Object.assign(s, { src: MQTT.src, integrity: MQTT.integrity, crossOrigin: "anonymous", onload: () => ok(G.mqtt), onerror: () => { mqttLoading = null; s.remove(); no(new Error("offline")); } });
    document.head.append(s);
  }));
  /** Connects on first use. `topics` is a set of filters kept across reconnects. */
  function liveRelay() {
    const hear = new Set(), state = new Set(), topics = new Set();
    let client = null, starting = false;
    const tell = (on) => state.forEach((f) => f(on));
    async function start() {
      if (client || starting) return;
      starting = true;
      try {
        const mqtt = await loadMqtt();
        client = mqtt.connect(BROKER, { clientId: "pc_" + hex(G.crypto.getRandomValues(new Uint8Array(8))), clean: true, keepalive: 30, reconnectPeriod: 4000, connectTimeout: 10000 });
        client.on("connect", () => { topics.forEach((t) => client.subscribe(t)); tell(true); });
        client.on("close", () => tell(false));
        client.on("error", () => {});   // mqtt.js retries by itself
        client.on("message", (topic, payload) => { const t = dec.decode(payload); hear.forEach((f) => f(topic, t)); });
      } catch (e) { setTimeout(start, 8000); }
      starting = false;
    }
    return {
      start, get connected() { return !!client?.connected; },
      onMessage: (f) => hear.add(f), onState: (f) => state.add(f),
      publish(topic, payload, retain) { if (client?.connected) client.publish(topic, payload, { qos: retain ? 1 : 0, retain: !!retain }); },
      subscribe(t) { topics.add(t); if (client?.connected) client.subscribe(t); },
      unsubscribe(t) { topics.delete(t); if (client?.connected) client.unsubscribe(t); },
    };
  }

  /* ----- packing: shrink, then encrypt */
  const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  const ROUNDS = 600000, BIGGEST = 4e6;
  async function keyFrom(password, salt) {
    const m = await subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
    return b64(new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: un64(salt), iterations: ROUNDS }, m, 256)));
  }
  const aes = (key) => subtle.importKey("raw", un64(key), "AES-GCM", false, ["encrypt", "decrypt"]);
  async function seal(key, salt, doc) {
    const iv = G.crypto.getRandomValues(new Uint8Array(12)), zip = await pipe(enc.encode(JSON.stringify(doc)), new CompressionStream("gzip"));
    return JSON.stringify({ v: 1, s: salt, i: b64(iv), c: b64(new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv }, await aes(key), zip))) });
  }
  function envelope(payload) {
    const b = payload && payload.length < BIGGEST ? json(payload) : null;
    return b && b.v === 1 && [b.s, b.i, b.c].every((x) => typeof x === "string") ? b : null;
  }
  /** null: the key is wrong, or someone else wrote it. */
  async function unseal(key, b) {
    try {
      const zip = await subtle.decrypt({ name: "AES-GCM", iv: un64(b.i) }, await aes(key), un64(b.c));
      const d = json(dec.decode(await pipe(new Uint8Array(zip), new DecompressionStream("gzip"))));
      return d && Number.isFinite(d.epoch) && d.tables && typeof d.tables === "object" ? d : null;
    } catch (e) { return null; }
  }

  /* ----- accounts. `data` is PCServer.sync; `kv` keeps the session on this device. */
  const MIN_PASSWORD = 8;
  function makeAccount({ relay, data, kv, wait = 3500, pause = 3000, gap = 20000 }) {
    let ses = json(kv.get() || "null"), waiting = new Map(), timer = 0, grace = 0, dirty = false, healed = 0, sent = "", busy = Promise.resolve();
    const watchers = new Set();
    const status = () => (!ses ? "off" : !relay.connected ? "offline" : dirty ? "saving" : "saved");
    const changed = () => watchers.forEach((f) => f(status()));
    const keep = () => kv.set(JSON.stringify(ses));
    const topicOf = async (user) => `${ROOT}/acct/${hex((await sha(`practicecenter:${user}`)).subarray(0, 16))}`;
    const fetchCopy = (topic) => new Promise((ok) => {
      const end = (p) => { clearTimeout(t); waiting.delete(topic); if (topic !== ses?.topic) relay.unsubscribe(topic); ok(p || null); };
      const t = setTimeout(() => end(null), wait);
      waiting.set(topic, end); relay.subscribe(topic);
    });
    const mine = () => ({ epoch: ses.epoch, tables: data.snapshot() });
    async function upload() {
      clearTimeout(timer); timer = 0;
      if (!ses || !relay.connected) return;
      const s = ses, doc = mine(), blob = await seal(s.key, s.salt, doc);
      if (ses !== s) return;
      sent = data.text(doc.tables);
      relay.publish(s.topic, blob, true);   // it comes back to us, and incoming() marks it saved
    }
    const later = (ms) => { if (!ses) return; dirty = true; changed(); if (!timer || ms < pause) { clearTimeout(timer); timer = setTimeout(upload, ms); } };
    /** Anything not readable with our key was lost or written by someone else: put ours back, now and then. */
    const heal = () => { const now = Date.now(); if (now - healed > gap) { healed = now; later(0); } };
    async function incoming(payload) {
      const s = ses, b = envelope(payload), doc = b && b.s === s.salt ? await unseal(s.key, b) : null;
      if (ses !== s) return;
      if (!doc || !data.check(doc.tables)) return heal();
      if (doc.epoch < s.epoch) return later(0);
      const here = data.snapshot(), hereText = data.text(here), thereText = data.text(doc.tables);
      const settled = () => { sent = thereText; dirty = false; clearTimeout(timer); timer = 0; changed(); };
      if (hereText === thereText && doc.epoch === s.epoch) return settled();
      const both = doc.epoch > s.epoch ? doc.tables : data.merge(here, doc.tables), bothText = data.text(both);
      if (doc.epoch > s.epoch) { s.epoch = doc.epoch; keep(); }
      if (bothText !== hereText) data.adopt(both);
      if (bothText !== thereText) later(pause);
      else settled();
    }
    relay.onMessage((topic, payload) => {
      if (waiting.has(topic)) return waiting.get(topic)(payload);
      if (ses && topic === ses.topic) { clearTimeout(grace); busy = busy.then(() => ses && incoming(payload)).catch(() => {}); }
    });
    relay.onState((on) => {
      changed(); clearTimeout(grace);
      if (on && ses) grace = setTimeout(() => later(0), wait);   // the relay said nothing: it lost our copy
    });
    /** Our copy came back from the relay, so it really is there. */
    const settle = async (ms = 8000) => { for (let t = 0; dirty && t < ms; t += 50) await new Promise((r) => setTimeout(r, 50)); return !dirty; };
    function begin(user, topic, salt, key, epoch) { ses = { user, topic, salt, key, epoch }; keep(); relay.subscribe(topic); }
    const online = async () => {
      relay.start();
      for (let t = 0; !relay.connected && t < 12000; t += 100) await new Promise((r) => setTimeout(r, 100));
      if (!relay.connected) fail("Can't connect right now. Check your connection and try again.");
    };
    const username = (raw) => { const u = String(raw || "").trim().toLowerCase(); return /^[a-z0-9_-]{3,20}$/.test(u) ? u : fail("Usernames are 3 to 20 letters, numbers, - or _."); };
    const api = {
      get user() { return ses?.user || null; }, get status() { return status(); }, watch: (f) => watchers.add(f), MIN_PASSWORD,
      start() { if (ses) { relay.subscribe(ses.topic); relay.start(); } },
      async signUp(rawUser, password) {
        const user = username(rawUser);
        if (String(password || "").length < MIN_PASSWORD) fail(`Use a password with at least ${MIN_PASSWORD} characters.`);
        await online();
        const topic = await topicOf(user);
        if (await fetchCopy(topic)) fail("That username is taken.");
        const salt = b64(G.crypto.getRandomValues(new Uint8Array(16)));
        begin(user, topic, salt, await keyFrom(password, salt), 1);
        dirty = true; await upload(); await settle(); changed();
      },
      /** What is on this device joins what is in the account. */
      async signIn(rawUser, password) {
        const user = username(rawUser);
        await online();
        const topic = await topicOf(user), b = envelope(await fetchCopy(topic));
        if (!b) fail("No account with that username was found.");
        const key = await keyFrom(password || "", b.s), doc = await unseal(key, b);
        if (!doc || !data.check(doc.tables)) fail("Wrong password.");
        begin(user, topic, b.s, key, doc.epoch);
        const here = data.snapshot(), both = data.merge(here, doc.tables);
        data.adopt(both);
        if (data.text(both) !== data.text(doc.tables)) { dirty = true; await upload(); await settle(); }
        changed();
      },
      /** Forget the account and its progress on this device, once the account has everything. */
      async signOut(clear) {
        if (!ses) return;
        if (dirty || !relay.connected) {
          await online(); await upload();
          if (!await settle()) fail("Your latest progress isn't saved to the account yet. Try again in a moment.");
        }
        const topic = ses.topic;
        ses = null; kv.remove(); relay.unsubscribe(topic); clearTimeout(timer); clearTimeout(grace); timer = 0;
        await clear(); changed();
      },
      /** Something saved here: send it soon. */
      touched() { if (ses && data.text(data.snapshot()) !== sent) later(pause); },
      flush() { if (ses && timer) upload(); },
      /** Erased or restored on purpose: this copy replaces the others instead of merging with them. */
      replace() { if (ses) { ses.epoch++; keep(); later(0); } },
    };
    return api;
  }

  /* ----- players: an ECDSA key made on this device; the id is its fingerprint */
  const CURVE = { name: "ECDSA", namedCurve: "P-256" }, SIGN = { name: "ECDSA", hash: "SHA-256" };
  const idOf = async (pub) => hex((await sha(un64(pub))).subarray(0, 10));
  async function player(data) {
    let w = data.identity();
    if (!w.id || !w.key || !w.pub) {
      const pair = await subtle.generateKey(CURVE, true, ["sign", "verify"]), pub = b64(new Uint8Array(await subtle.exportKey("raw", pair.publicKey)));
      w = data.identity({ key: await subtle.exportKey("jwk", pair.privateKey), pub, id: await idOf(pub), at: Date.now() / 1000 });
    }
    const key = await subtle.importKey("jwk", w.key, CURVE, false, ["sign"]);
    return { id: w.id, async sign(topic, body) { const b = JSON.stringify(body); return JSON.stringify({ p: w.pub, b, s: b64(new Uint8Array(await subtle.sign(SIGN, key, enc.encode(topic + "\n" + b)))) }); } };
  }
  const keyring = new Map();
  /** The message's body, if its sender really is `id`. */
  async function opened(topic, id, payload) {
    const m = payload && payload.length < 40000 ? json(payload) : null;
    if (!m || [m.p, m.b, m.s].some((x) => typeof x !== "string")) return null;
    try {
      if (!keyring.has(m.p)) { if (keyring.size > 2000) keyring.clear(); keyring.set(m.p, { id: await idOf(m.p), key: await subtle.importKey("raw", un64(m.p), CURVE, false, ["verify"]) }); }
      const k = keyring.get(m.p);
      return k.id === id && await subtle.verify(SIGN, k.key, un64(m.s), enc.encode(topic + "\n" + m.b)) ? json(m.b) : null;
    } catch (e) { return null; }
  }

  /* ----- rooms. `check(layout, look)` is the in-browser server's own rule for what a room may look like. */
  const EMOTES = ["wave", "heart", "star", "book", "idea", "zzz"], COMMONS = "commons", GONE = 14000, MOST = 400;
  const whole = (v, lo, hi, d = lo) => (Number.isInteger(v) && v >= lo && v <= hi ? v : d);
  const label = (n) => String(n || "").replace(/[^A-Za-z0-9 _-]/g, "").trim().slice(0, 16) || "Guest";
  function makeRooms({ relay, data, check, now = () => Date.now() }) {
    let me = null, room = null, last = null, healed = 0;
    const homes = new Map(), here = new Map(), watchers = new Set(), newest = new Map();
    const changed = () => watchers.forEach((f) => f());
    const inRoom = (r) => [...here.values()].filter((o) => o.room === r && now() - o.heard < GONE);
    async function hear(topic, payload) {
      const [a, b, kind, x, y] = topic.split("/");
      if (`${a}/${b}` !== ROOT || (kind !== "home" && kind !== "in")) return;
      const id = kind === "home" ? x : y;
      if (!me) return;
      if (id === me.id) {   // someone wiped or faked our room: put it back, now and then
        if (kind === "home" && now() - healed > 20000 && !(await opened(topic, id, payload))) { healed = now(); announce(); }
        return;
      }
      const body = await opened(topic, id, payload);
      if (!body || !Number.isFinite(body.t)) return;
      const k = `${kind}:${id}`;
      if (body.t <= (newest.get(k) || 0)) return;   // an old message played again
      if (kind === "home") {
        if (body.q) { newest.set(k, body.t); if (homes.delete(id)) changed(); return; }
        if (homes.size >= MOST && !homes.has(id)) return;
        let fit; try { fit = await check(body.l, body.k); } catch (e) { return; }
        newest.set(k, body.t); homes.set(id, { id, name: label(body.n), layout: fit.layout, look: fit.look, rv: body.t });
      } else {
        if (here.size >= MOST && !here.has(id)) return;
        newest.set(k, body.t);
        if (body.q) here.delete(id);
        else {
          const was = here.get(id), o = { id, room: x, name: label(body.n), look: (await check(null, body.k)).look, x: whole(body.x, 0, 63), y: whole(body.y, 0, 63), d: whole(body.d, 0, 3), s: body.s ? 1 : 0,
            f: whole(body.f, -1, 10800, -1), e: EMOTES.includes(body.e) ? body.e : "", es: whole(body.es, 0, 1e9), heard: now() };
          here.set(id, o);
          if (room === x && (!was || was.room !== x) && last) say();   // someone new walked in: show them where we are
        }
      }
      changed();
    }
    relay.onMessage((t, p) => { hear(t, p).catch(() => {}); });
    relay.onState((on) => { if (on && me) { announce(); if (room && last) say(); } changed(); });
    const send = async (topic, body, retain) => { const p = await me.sign(topic, { ...body, t: now() }); relay.publish(topic, p, retain); };
    const say = () => send(`${ROOT}/in/${room}/${me.id}`, last);
    let home = null;
    const announce = () => { if (home) send(`${ROOT}/home/${me.id}`, home, true); };
    return {
      COMMONS, get on() { return !!me; }, get id() { return me?.id || null; }, get connected() { return relay.connected; }, watch: (f) => watchers.add(f),
      /** Join with a nickname; `mine` is this player's own room. */
      async join(mine) {
        home = { n: mine.name, l: mine.layout, k: mine.look };
        if (!me) { me = await player(data); relay.subscribe(`${ROOT}/home/+`); relay.subscribe(`${ROOT}/in/+/+`); relay.start(); }
        announce();
      },
      /** Take the room down and stop hearing from everyone. */
      async quit() {
        if (!me) return;
        await this.leave();
        await send(`${ROOT}/home/${me.id}`, { q: 1 }, true);
        relay.unsubscribe(`${ROOT}/home/+`); relay.unsubscribe(`${ROOT}/in/+/+`);
        me = null; home = null; homes.clear(); here.clear(); newest.clear(); changed();
      },
      list: () => ({ commons: inRoom(COMMONS).length, mine: me ? inRoom(me.id).length : 0,
        rooms: [...homes.values()].map((h) => ({ id: h.id, name: h.name, items: h.layout.items.length, here: inRoom(h.id).length })).sort((a, b) => b.here - a.here || b.items - a.items || (a.name < b.name ? -1 : 1)) }),
      room: (id) => homes.get(id) || null,
      enter(id) { if (room && room !== id && last) this.leave(); room = id; last = null; },
      /** Where this player is; sent every few seconds and whenever it changes. */
      at(body) { last = body; if (me && room) return say(); },
      others: () => (room ? inRoom(room) : []),
      leave() { const r = room; room = null; last = null; if (me && r) return send(`${ROOT}/in/${r}/${me.id}`, { q: 1 }); },
    };
  }

  G.PCOnline = { makeAccount, makeRooms, liveRelay, ROOT };
  if (typeof document === "undefined") return;   // tests bring their own relay

  const data = PCServer.sync, KEY = "pcs.account";
  const kv = { get: () => localStorage.getItem(KEY), set: (v) => localStorage.setItem(KEY, v), remove: () => localStorage.removeItem(KEY) };
  if (document.currentScript?.dataset.use === "rooms") {
    const check = (layout, look) => PCServer.handle("POST", "/api/lane/check", { layout, look }).then((r) => (r.status === 200 ? r.body : fail("bad room")));
    G.PCRooms = makeRooms({ relay: liveRelay(), data, check });
    return;
  }
  const relay = G.PCOnline.relay = liveRelay();   // one connection for the account and the standings (club.js)
  const account = G.PCAccount = makeAccount({ relay, data, kv });
  addEventListener("pc-save", () => account.touched());
  addEventListener("storage", (e) => { if (e.key?.startsWith("pcs.") && e.key !== KEY) account.touched(); else if (e.key === KEY) location.reload(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) account.flush(); });
  account.start();
})();
