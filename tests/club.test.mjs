// Standings: only the admin's signed changes count, the newest wins, and a wiped relay gets the newest copy back.
// Claims: a member asks, the admin approves; then their course coins count, and cheat reports reach only the admin.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await wait(10); } assert.fail(`never happened: ${what}`); };

/** The public relay: passes messages along and remembers the last retained one per topic. `+` matches one level. */
const fits = (f, t) => { const a = f.split("/"), b = t.split("/"); return a.length === b.length && a.every((x, i) => x === "+" || x === b[i]); };
function hub() {
  const kept = new Map(), ends = new Set();
  const h = { kept, log: [], publish(topic, payload, retain) { h.log.push([topic, payload]); if (retain) payload ? kept.set(topic, payload) : kept.delete(topic); ends.forEach((e) => e.get(topic, payload)); },
    end() {
      const topics = new Set(), hear = [], state = []; let on = false;
      const e = { get: (t, p) => { if (on && [...topics].some((f) => fits(f, t))) setTimeout(() => hear.forEach((f) => f(t, p)), 1); },
        start() { if (!on) { on = true; setTimeout(() => { topics.forEach(e.replay); state.forEach((f) => f(true)); }, 1); } },
        stop() { on = false; state.forEach((f) => f(false)); },
        replay: (f) => { for (const [t, p] of kept) if (fits(f, t)) setTimeout(() => hear.forEach((x) => x(t, p)), 1); },
        get connected() { return on; }, onMessage: (f) => hear.push(f), onState: (f) => state.push(f),
        publish: (t, p, r) => { if (on) h.publish(t, p, r); }, subscribe(t) { topics.add(t); if (on) e.replay(t); }, unsubscribe: (t) => topics.delete(t) };
      ends.add(e); return e;
    } };
  return h;
}
const script = new vm.Script(readFileSync(root + "static/club.js", "utf8"), { filename: "club.js" });
const kit = () => { const ctx = vm.createContext({ crypto, TextEncoder, TextDecoder, atob, btoa, Uint8Array, setTimeout, clearTimeout }); script.runInContext(ctx); return ctx.PCClubKit; };
const K = kit(), PASS = "lantern-river-maple";
const BASE = { v: 0, at: "2026-10-15", members: [{ id: "m01", name: "Ada L." }, { id: "m02", name: "Bo K." }, { id: "m03", name: "Cy D.", staff: true }],
  awards: [{ id: "a001", label: "Meeting 1", category: "Weekly meeting", date: "2026-09-21", entries: { m01: 300, m02: 1200, m03: 50 } }] };
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const ADMIN = { pub: { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, lock: await K.lockKey(jwk, PASS, 1000) };
const TOPIC = "practicecenter/v1/club";

function device(h, me = null, store = new Map()) {
  const kv = { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v), remove: (k) => store.delete(k) };
  const relay = h.end(), load = async (n) => structuredClone(n === "club" ? BASE : ADMIN);
  const club = kit().makeClub({ relay, kv, load, root: "practicecenter/v1", wait: 40, me: me?.hooks || null, pause: 20 });
  return { club, relay, store, me, open: async () => { await club.ready; club.start(); await until(() => club.synced, "synced"); } };
}
/** A signed-in member's browser: what server.js keeps (claim key, course coins by day, cheat reports, takebacks). */
function member(user) {
  const t = { key: null, days: {}, reports: {}, taken: [] }, fns = [];
  const server = { key(made) { if (made) t.key = made; return t.key; }, courseDays: () => ({ ...t.days }), reports: () => structuredClone(t.reports),
    takeback(id, coins) { if (!t.taken.some(([x]) => x === id)) t.taken.push([id, coins]); } };
  return { t, poke: () => fns.forEach((f) => f()), hooks: { server: () => server, user: () => user, onChange: (f) => fns.push(f) } };
}
const DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
/** Admin + one member who claims `id`; returns once the admin has approved it. */
async function claimed(h, id = "m01") {
  const admin = device(h), ada = device(h, member("ada"));
  await admin.open(); await admin.club.unlock(PASS); await ada.open();
  const code = await ada.club.claim(id);
  assert.match(code, /^[0-9A-F]{4}$/);
  assert.equal(ada.club.who().asking, id);
  await until(() => admin.club.claims().length === 1, "the admin sees the request");
  const req = admin.club.claims()[0];
  assert.equal(req.code, code, "the admin sees the same code");
  assert.equal(req.m, id);
  await admin.club.approve(req.kid);
  await until(() => ada.club.who().member?.id === id, "the member's browser sees the approval");
  await until(() => !h.kept.has(`practicecenter/v1/claim/${req.kid}`), "the request is cleared");
  return { admin, ada };
}
const total = (c, id) => c.totals(c.doc).get(id) || 0;

test("the starting standings rank members by elo, leads off the board", async () => {
  const d = device(hub());
  await d.club.ready;
  const b = d.club.board(d.club.doc);
  assert.equal(JSON.stringify(b.map((r) => [r.m.id, r.pts])), JSON.stringify([["m02", 1200], ["m01", 300]]));
  assert.equal(d.club.tierOf(1200).n, "Silver");
  assert.equal(d.club.nextOf(d.club.tierOf(1200)).n, "Gold");
  assert.equal(d.club.tierOf(10500).n, "Scholar");
  assert.equal(d.club.history(d.club.doc, "m03")[0].p, 50);
});

test("only the admin password unlocks, and an admin change reaches every visitor", async () => {
  const h = hub(), admin = device(h), visitor = device(h);
  await admin.open(); await visitor.open();
  await assert.rejects(admin.club.unlock("wrong"), /Wrong password/);
  assert.equal(admin.club.admin, false);
  await assert.rejects(admin.club.save({ ...admin.club.doc }), /Unlock admin/);
  await admin.club.unlock(PASS);
  assert.equal(admin.club.admin, true);
  const doc = admin.club.doc;
  await admin.club.save({ ...doc, awards: [...doc.awards, { id: "a002", label: "Event", category: "Event", date: "2026-12-16", entries: { m01: 2500 } }] });
  await until(() => visitor.club.doc.v === 1, "the visitor gets the change");
  assert.equal(total(visitor.club, "m01"), 2800);
  assert.equal(visitor.club.board(visitor.club.doc)[0].m.id, "m01");
  assert.ok(visitor.store.get("pc.club"), "the visitor keeps a copy");
  assert.ok(!h.log.some(([, p]) => p.includes(PASS)), "the password never goes out");
  // Locking forgets the key on this device; unlocking again works.
  admin.club.lock();
  assert.equal(admin.club.admin, false);
  assert.equal(admin.store.has("pc.admin"), false);
});

test("a change nobody signed, or signed with another key, is ignored and the real copy goes back", async () => {
  const h = hub(), admin = device(h), visitor = device(h);
  await admin.open(); await admin.club.unlock(PASS);
  await admin.club.save({ ...admin.club.doc, members: [...admin.club.doc.members, { id: "m04", name: "Di R." }] });
  await visitor.open();
  await until(() => visitor.club.doc.v === 1, "visitor at v1");
  const fake = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, ["sign", "verify"]);
  const forged = await K.sign(fake.privateKey, { ...BASE, v: 99, awards: [{ ...BASE.awards[0], entries: { m02: 99999 } }] });
  const tampered = JSON.parse(h.kept.get(TOPIC)); tampered.t = tampered.t.replace('"v":1', '"v":50');
  for (const junk of [forged, JSON.stringify(tampered), "not json"]) {
    h.publish(TOPIC, junk, true);
    await until(() => h.kept.get(TOPIC) !== junk, "the real copy is put back");
    assert.equal(visitor.club.doc.v, 1);
    assert.equal(total(visitor.club, "m02"), 1200);
  }
});

test("an old copy can't replace a newer one, and a wiped relay is refilled", async () => {
  const h = hub(), admin = device(h), visitor = device(h);
  await admin.open(); await admin.club.unlock(PASS);
  await admin.club.save({ ...admin.club.doc, at: "x" });
  const v1 = h.kept.get(TOPIC);
  await admin.club.save({ ...admin.club.doc, members: admin.club.doc.members.map((m) => (m.id === "m02" ? { ...m, name: "Bo King" } : m)) });
  await visitor.open();
  await until(() => visitor.club.doc.v === 2, "visitor at v2");
  h.publish(TOPIC, v1, true);   // someone replays the older signed copy
  await until(() => JSON.parse(h.kept.get(TOPIC)).t.includes('"v":2'), "v2 is back");
  assert.equal(visitor.club.doc.members.find((m) => m.id === "m02").name, "Bo King");
  h.kept.clear();   // the relay forgets everything
  const late = device(h);
  visitor.relay.stop(); visitor.relay.start();   // the visitor comes back
  await until(() => h.kept.has(TOPIC), "refilled");
  await late.open();
  assert.equal(late.club.doc.v, 2);
});

test("anything malformed is refused", async () => {
  assert.equal(K.clean({ ...BASE, awards: [{ ...BASE.awards[0], entries: { nobody: 5 } }] }), null);
  assert.equal(K.clean({ ...BASE, awards: [{ ...BASE.awards[0], category: "Just coins" }] }), null);
  assert.equal(K.clean({ ...BASE, members: [...BASE.members, BASE.members[0]] }), null);
  assert.equal(K.clean({ ...BASE, members: [{ id: "m01", name: " " }] }), null);
  assert.equal(K.clean({ ...BASE, awards: [{ ...BASE.awards[0], entries: { m01: "5" } }] }), null);
  assert.ok(K.clean(BASE));
  const real = JSON.parse(readFileSync(root + "data/club.json", "utf8"));
  assert.ok(K.clean(real), "data/club.json is valid");
  const admin = JSON.parse(readFileSync(root + "data/admin.json", "utf8"));
  assert.equal(admin.lock.n, 600000);
  assert.ok(!("d" in admin.pub), "only the public half of the key is readable");
});

test("a member asks for their name, the admin approves, and their course coins count (12 coins = 1 elo, 250 a day at most)", async () => {
  const h = hub(), { admin, ada } = await claimed(h), visitor = device(h);
  await visitor.open();
  const m = admin.club.doc.members.find((x) => x.id === "m01");
  assert.ok(m.key && m.since === DAY, "the name holds the member's key from today");
  assert.equal(ada.club.who().asking, null);
  ada.me.t.days = { [DAY]: 1200, "2020-01-01": 9999 };   // days before the claim don't count
  ada.me.poke();
  const course = (c) => (c.totals(c.view()).get("m01") || 0) - 300;
  await until(() => course(visitor.club) === 100, "a visitor sees 1200 coins as 100 elo");
  assert.equal(course(admin.club), 100);
  assert.equal(visitor.club.view().awards.filter((a) => a.course).length, 1);
  ada.me.t.days = { [DAY]: 12 * 400 }; ada.me.poke();
  await until(() => course(visitor.club) === 250, "capped at 250 a day");
  // Someone else can't sign coins for Ada, or replace hers.
  const fake = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const fj = await crypto.subtle.exportKey("jwk", fake.privateKey);
  const t = JSON.stringify({ m: "m01", days: { [DAY]: 1e6 }, at: Date.now() + 1e6 });
  const s = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, fake.privateKey, new TextEncoder().encode("practicecenter-prog:" + t)))));
  const forged = JSON.stringify({ t, s });
  h.publish("practicecenter/v1/prog/m01", forged, true);
  await until(() => h.kept.get("practicecenter/v1/prog/m01") !== forged, "the real copy goes back");
  assert.equal(course(visitor.club), 250);
  assert.ok(fj.d);
  // Unclaiming stops it counting.
  await admin.club.unlink("m01");
  await until(() => course(visitor.club) === 0, "unclaimed: course practice no longer counts");
  assert.equal(ada.club.who().member, null);
});

test("a name already claimed can't be asked for, and you must be signed in", async () => {
  const h = hub(), { ada } = await claimed(h);
  const bo = device(h, member("bo"));
  await bo.open();
  await assert.rejects(bo.club.claim("m01"), /already claimed/);
  const out = device(h, member(null));
  await out.open();
  await assert.rejects(out.club.claim("m02"), /Sign in/);
  assert.ok(ada.club.who().member);
});

test("a turned-down request tells the asker, and only them", async () => {
  const h = hub(), admin = device(h), bo = device(h, member("bo"));
  await admin.open(); await admin.club.unlock(PASS); await bo.open();
  await bo.club.claim("m02");
  await until(() => admin.club.claims().length === 1, "request arrives");
  await admin.club.decline(admin.club.claims()[0].kid);
  await until(() => bo.club.who().refused === "m02", "the asker hears no");
  assert.equal(bo.club.who().asking, null);
  await until(() => ![...h.kept.keys()].some((k) => k.includes("/claim/")), "the note is cleared once read");
  assert.equal(admin.club.claims().length, 0);
  // Asking again works.
  await bo.club.claim("m02");
  assert.equal(bo.club.who().refused, null);
  await until(() => admin.club.claims().length === 1, "asked again");
});

test("cheat reports are locked for the admin, and taking coins back takes the elo too", async () => {
  const h = hub(), { admin, ada } = await claimed(h), visitor = device(h);
  await visitor.open();
  ada.me.t.days = { [DAY]: 2400 };
  ada.me.t.reports = { [DAY]: { day: DAY, opened: 1, updated: 2, score: 75, checks: [{ id: "fast", points: 30 }, { id: "copy", points: 30 }, { id: "run", points: 15 }],
    tl: [[1, 700, 1, 1, "copy"], [2, 650, 1, 1, ""]] } };
  ada.me.poke();
  await until(() => admin.club.reports().length === 1, "the admin reads the report");
  const r = admin.club.reports()[0];
  assert.equal(r.m, "m01"); assert.equal(r.score, 75); assert.equal(r.tl.length, 2);
  assert.equal(JSON.stringify(r.checks.map((c) => c.id)), '["fast","copy","run"]');
  assert.equal(admin.club.dayCoins("m01", DAY), 2400);
  const topic = `practicecenter/v1/cheat/${r.rid}`, raw = h.kept.get(topic);
  assert.ok(raw && !raw.includes("m01") && !raw.includes("fast") && !raw.includes(DAY), "nobody else can read it");
  assert.equal(visitor.club.reports().length, 0);
  // Forged reports (not signed by the member) are ignored.
  const { lockFor } = K;
  h.publish("practicecenter/v1/cheat/zzzz", await lockFor(ADMIN.pub, { m: "m02", body: JSON.stringify({ t: "{}", s: "AA" }) }), true);
  await wait(60);
  assert.equal(admin.club.reports().length, 1);
  const course = (c) => (c.totals(c.view()).get("m01") || 0) - 300;
  await until(() => course(visitor.club) === 200, "2400 coins = 200 elo");
  await admin.club.resolve(r.rid, "takeback", 1200);
  await until(() => course(visitor.club) === 100, "the elo comes off with the coins");
  await until(() => ada.me.t.taken.length === 1, "the member's browser takes the coins back");
  assert.equal(JSON.stringify(ada.me.t.taken), JSON.stringify([[r.rid, 1200]]));
  assert.ok(!h.kept.has(topic), "the report is cleared");
  assert.equal(admin.club.reports().length, 0);
  // It doesn't come back from the member's browser once answered.
  ada.me.t.reports[DAY].updated = 3; ada.me.poke();
  await wait(120);
  assert.ok(!h.kept.has(topic));
  assert.equal(admin.club.reports().length, 0);
});

test("course practice: each day rounds on its own, alumni and days before the claim don't count", () => {
  const doc = { members: [{ id: "a", key: { x: "x", y: "y" }, since: "2026-12-01" }, { id: "b", key: { x: "x", y: "y" }, since: "2026-12-01", alumni: true }, { id: "c" }],
    takebacks: [{ id: "r", m: "a", day: "2026-12-03", coins: 100 }] };
  const progs = new Map([["a", { days: { "2026-11-30": 600, "2026-12-02": 17, "2026-12-03": 130, "2026-12-04": 5000 } }], ["b", { days: { "2026-12-02": 600 } }], ["c", { days: { "2026-12-02": 600 } }]]);
  const got = K.courseAwards(doc, progs).map((a) => [a.date, a.entries.a]);
  assert.equal(JSON.stringify(got), JSON.stringify([["2026-12-02", 1], ["2026-12-03", 3], ["2026-12-04", 250]]));
});

test("an admin unlocked earlier still hears claims and reports after the page reloads", async () => {
  const h = hub(), admin = device(h);
  await admin.open(); await admin.club.unlock(PASS);
  const again = device(h, null, admin.store);   // same browser, page reloaded
  again.club.start();   // Admin opens before the saved key has loaded
  await again.club.ready; await until(() => again.club.synced, "synced");
  assert.equal(again.club.admin, true);
  const bo = device(h, member("bo"));
  await bo.open(); await bo.club.claim("m02");
  await until(() => again.club.claims().length === 1, "the reloaded admin sees the request");
});
