// Standings: only the admin's signed changes count, the newest wins, and a wiped relay gets the newest copy back.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await wait(10); } assert.fail(`never happened: ${what}`); };

/** The public relay: passes messages along and remembers the last retained one per topic. */
function hub() {
  const kept = new Map(), ends = new Set();
  const h = { kept, log: [], publish(topic, payload, retain) { h.log.push([topic, payload]); if (retain) payload ? kept.set(topic, payload) : kept.delete(topic); ends.forEach((e) => e.get(topic, payload)); },
    end() {
      const topics = new Set(), hear = [], state = []; let on = false;
      const e = { get: (t, p) => { if (on && topics.has(t)) setTimeout(() => hear.forEach((f) => f(t, p)), 1); },
        start() { if (!on) { on = true; setTimeout(() => { topics.forEach(e.replay); state.forEach((f) => f(true)); }, 1); } },
        stop() { on = false; state.forEach((f) => f(false)); },
        replay: (t) => { if (kept.has(t)) setTimeout(() => hear.forEach((x) => x(t, kept.get(t))), 1); },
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

function device(h) {
  const store = new Map(), kv = { get: (k) => store.get(k) ?? null, set: (k, v) => store.set(k, v), remove: (k) => store.delete(k) };
  const relay = h.end(), load = async (n) => structuredClone(n === "club" ? BASE : ADMIN);
  const club = kit().makeClub({ relay, kv, load, root: "practicecenter/v1", wait: 40 });
  return { club, relay, store, open: async () => { await club.ready; club.start(); await until(() => club.synced, "synced"); } };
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
