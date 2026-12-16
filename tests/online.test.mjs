// Accounts and rooms, with several browsers talking through a relay that lives in memory.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 400; i++) { if (f()) return; await wait(10); } assert.fail(`never happened: ${what}`); };
const matches = (filter, topic) => { const a = filter.split("/"), b = topic.split("/"); return a.length === b.length && a.every((x, i) => x === "+" || x === b[i]); };

/** The public relay: passes messages along and remembers the last retained one per topic. */
function hub() {
  const kept = new Map(), ends = new Set();
  const h = { kept, log: [], publish(topic, payload, retain) { h.log.push([topic, payload]); if (retain) payload ? kept.set(topic, payload) : kept.delete(topic); ends.forEach((e) => e.get(topic, payload)); },
    end() {
      const topics = new Set(), hear = [], state = []; let on = false;
      const e = { get: (t, p) => { if (on && [...topics].some((f) => matches(f, t))) setTimeout(() => hear.forEach((f) => f(t, p)), 1); },
        start() { if (!on) { on = true; setTimeout(() => { topics.forEach(e.replay); state.forEach((f) => f(true)); }, 1); } }, stop() { on = false; state.forEach((f) => f(false)); },
        replay: (f) => kept.forEach((p, t) => { if (matches(f, t)) setTimeout(() => hear.forEach((x) => x(t, p)), 1); }),
        get connected() { return on; }, onMessage: (f) => hear.push(f), onState: (f) => state.push(f),
        publish: (t, p, r) => { if (on) h.publish(t, p, r); }, subscribe(f) { topics.add(f); if (on) e.replay(f); }, unsubscribe: (f) => topics.delete(f) };
      ends.add(e); return e;
    } };
  return h;
}
const scripts = ["static/server/math.js", "static/server/fsrs.js", "static/server/server.js", "static/online.js"].map((f) => new vm.Script(readFileSync(root + f, "utf8"), { filename: f }));
function device(h) {
  const store = new Map(), files = async (p) => ({ ok: true, json: async () => JSON.parse(readFileSync(String(p), "utf8")) });
  const ctx = vm.createContext({ crypto, TextEncoder, TextDecoder, Blob, Response, CompressionStream, DecompressionStream, structuredClone, setTimeout, clearTimeout, atob, btoa, URL, URLSearchParams, console, fetch: files, PCS_ROOT: root,
    Uint8Array, ArrayBuffer, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } });
  scripts.forEach((s) => s.runInContext(ctx));
  const S = ctx.PCServer, relay = h.end(), kv = { get: () => store.get("acct") ?? null, set: (v) => store.set("acct", v), remove: () => store.delete("acct") };
  const call = async (m, p, b) => { const r = await S.handle(m, p, b); if (r.status !== 200) throw new Error(r.body.error); return r.body; };
  const account = ctx.PCOnline.makeAccount({ relay, data: S.sync, kv, wait: 60, pause: 20, gap: 0 });
  const d = { S, call, relay, store, account, coins: () => S.balance(),
    earn(id, delta) { const b = S.sync.snapshot(); b.ledger.push({ id, delta, kind: "quest", ref: "", at: Date.now() / 1000 }); S.sync.adopt(b); account.touched(); } };
  const rr = h.end();
  d.roomRelay = rr;
  d.rooms = ctx.PCOnline.makeRooms({ relay: rr, data: S.sync, check: (layout, look) => call("POST", "/api/lane/check", { layout, look }) });
  d.join = async (name) => { await call("PUT", "/api/me", { name }); const s = await call("GET", "/api/lane/state"); await d.rooms.join({ name, layout: s.layout, look: s.look }); return s; };
  return d;
}
const PASS = "correct horse";

test("an account carries progress to another device, and the relay never sees any of it", async () => {
  const h = hub(), a = device(h), b = device(h);
  a.earn("Q1", 120);
  await a.account.signUp("Sam_1", PASS);
  await until(() => a.account.status === "saved", "saved");
  b.earn("Q2", 30);   // work done before signing in joins the account
  await assert.rejects(b.account.signIn("sam_1", "wrong password"), /Wrong password/);
  await assert.rejects(b.account.signUp("SAM_1", PASS), /taken/);
  await assert.rejects(b.account.signIn("nobody", PASS), /No account/);
  await b.account.signIn("sam_1", PASS);
  assert.equal(b.coins(), 150);
  await until(() => a.coins() === 150, "the first device catches up");
  const seen = h.log.map((x) => x.join(" ")).join(" ");
  assert.ok(!/sam_1|quest|ledger|correct horse/i.test(seen));
});

test("two devices that both moved on are merged, not overwritten", async () => {
  const h = hub(), a = device(h), b = device(h);
  await a.account.signUp("robin", PASS); await b.account.signIn("robin", PASS);
  a.relay.stop(); b.relay.stop();
  a.earn("A", 10); b.earn("B", 20);
  a.relay.start(); await wait(150); b.relay.start();
  await until(() => a.coins() === 30 && b.coins() === 30, "both have both");
  await until(() => a.account.status === "saved" && b.account.status === "saved", "settled");
  const n = h.log.length; await wait(200);
  assert.equal(h.log.length, n, "and then they go quiet");
});

test("a lost or vandalised copy is put back, and junk is never taken in", async () => {
  const h = hub(), a = device(h);
  a.earn("A", 10);
  await a.account.signUp("casey", PASS);
  await until(() => a.account.status === "saved", "saved");
  const topic = [...h.kept.keys()][0];
  for (const junk of ["", "hello", "{}", JSON.stringify({ v: 1, s: "AAAA", i: "AAAA", c: "AAAA" })]) {
    h.publish(topic, junk, true);
    await until(() => (h.kept.get(topic) || "").length > 200, `restored after ${JSON.stringify(junk)}`);
  }
  h.kept.clear(); a.relay.stop(); a.relay.start();
  await until(() => h.kept.has(topic), "restored after the relay forgot it");
  assert.equal(a.coins(), 10);
});

test("signing out clears this device only after the account has everything; erasing reaches every device", async () => {
  const h = hub(), a = device(h), b = device(h);
  a.earn("A", 10);
  await a.account.signUp("jules", PASS); await b.account.signIn("jules", PASS);
  a.earn("A2", 5);
  await a.account.signOut(() => a.call("DELETE", "/api/backup"));
  assert.deepEqual([a.coins(), a.account.user, a.store.has("acct")], [0, null, false]);
  await until(() => b.coins() === 15, "the last coins made it");
  await a.account.signIn("jules", PASS);
  assert.equal(a.coins(), 15);
  await b.call("DELETE", "/api/backup"); b.account.replace();
  await until(() => a.coins() === 0, "erased everywhere");
  assert.equal(b.coins(), 0);
});

test("merging gives both devices the same answer, whichever way round", async () => {
  const h = hub(), a = device(h), b = device(h), course = JSON.parse(readFileSync(`${root}data/courses/whap.json`, "utf8"));
  const qs = course.blocks.filter((x) => x.type === "question").slice(0, 8);
  for (const [i, q] of qs.entries()) for (const d of i % 2 ? [a] : i % 3 ? [b] : [a, b]) await d.call("POST", "/api/courses/whap/answer", { block: q.id, qi: 0, answer: i % 2 });
  for (const d of [a, b]) { d.earn("gift", 900); await d.call("POST", "/api/lane/buy", { item: (await d.call("GET", "/api/lane/state")).catalog.find((x) => x.price > 0).id }); }
  const { merge, text, snapshot } = a.S.sync, x = snapshot(), y = JSON.parse(JSON.stringify(b.S.sync.snapshot())), m = merge(x, y);
  assert.equal(text(m), text(merge(y, x)));
  assert.equal(text(merge(m, y)), text(m));
  assert.equal(Object.keys(m.cards.whap).length, 8);
  assert.equal(m.ledger.filter((r) => r.kind === "lane").length, 1, "the same thing bought twice is charged once");
});

test("players see each other walk in, move and leave", async () => {
  const h = hub(), a = device(h), b = device(h);
  const sa = await a.join("Maple"); await b.join("River");
  a.rooms.enter("commons"); a.rooms.at({ n: "Maple", k: sa.look, x: 3, y: 4, d: 1, s: 0, f: -1, e: "", es: 0 });
  b.rooms.enter("commons"); b.rooms.at({ n: "River", k: sa.look, x: 5, y: 5, d: 0, s: 1, f: 60, e: "wave", es: 1 });
  await until(() => a.rooms.others().length === 1 && b.rooms.others().length === 1, "they meet");
  const r = a.rooms.others()[0];
  assert.deepEqual([r.name, r.x, r.y, r.s, r.f, r.e], ["River", 5, 5, 1, 60, "wave"]);
  await until(() => a.rooms.list().rooms.length === 1, "and see each other's rooms");
  assert.equal(a.rooms.list().rooms[0].name, "River");
  await b.rooms.quit();
  await until(() => !a.rooms.others().length && !a.rooms.list().rooms.length, "gone");
});

test("nobody can fake another player, wipe their room or send something that breaks the page", async () => {
  const h = hub(), a = device(h), b = device(h), seen = () => a.rooms.list().rooms;
  await a.join("Maple"); await b.join("River");
  await until(() => seen().length === 1, "hello");
  const home = [...h.kept.keys()].find((t) => t.endsWith(`home/${b.rooms.id}`)), real = h.kept.get(home), mine = h.kept.get(home.replace(b.rooms.id, a.rooms.id));
  for (const fake of [mine, "junk", "null", real.replace("River", "Rivet"), JSON.stringify({ p: "x", b: "{}", s: "x" })]) h.publish(home, fake, true);
  await wait(80);
  assert.equal(seen()[0].name, "River");
  await until(() => h.kept.get(home).includes("River") && h.kept.get(home) !== mine, "the owner puts it back");
  // a real player sending nonsense
  await b.rooms.join({ name: "<img src=x onerror=1>", layout: { wall: "nope", floor: "", items: [] }, look: "?" });
  await wait(80);
  assert.equal(seen()[0].name, "River", "a room that breaks the rules is ignored");
  a.rooms.enter("commons"); b.rooms.enter("commons");
  b.rooms.at({ n: "<b>Bad</b>", k: { hair: 99 }, x: 1e9, y: "q", d: 77, s: {}, f: 1e12, e: "<i>", es: -4 });
  await until(() => a.rooms.others().length === 1, "seen");
  const o = a.rooms.others()[0];
  assert.deepEqual([o.name, o.x, o.y, o.d, o.f, o.e, o.es], ["bBadb", 0, 0, 0, -1, "", 0]);
});

test("nicknames are checked", async () => {
  const d = device(hub());
  await assert.rejects(d.call("PUT", "/api/me", { name: "x" }), /2 to 16/);
  await assert.rejects(d.call("PUT", "/api/me", { name: "<b>" }), /Use letters/);
  await assert.rejects(d.call("PUT", "/api/me", { name: "5h1t head" }), /different/);
  assert.equal((await d.call("PUT", "/api/me", { name: " Blue  Jay " })).name, "Blue Jay");
});
