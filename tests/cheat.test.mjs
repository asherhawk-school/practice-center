// Cheat-report scoring (static/server/cheat.js): the original site's test cases, unchanged.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const ctx = vm.createContext({});
new vm.Script(readFileSync(root + "static/server/cheat.js", "utf8")).runInContext(ctx);
const cc = ctx.PCCheat, T0 = 1_800_000_000;
const att = (i, kw = {}) => ({ at: T0 + i * 20, qkey: `q${i}`, ms: 9000, correct: true, chars: 150, ticket: "ok", trusted: true, moves: 5, keys: 0, vis: true, wd: false, ...kw });
const ids = (win, others = 0) => [...cc.evaluate(win, others).checks].map((c) => c.id);
let seed = 7;
const rand = (lo, hi) => { seed = (seed * 1103515245 + 12345) % 2147483648; return lo + (seed % (hi - lo + 1)); };

test("reading floor", () => {
  assert.equal(cc.readFloor(0), 1000);
  assert.equal(cc.readFloor(200), 3400);
  assert.equal(cc.readFloor(5000), 8000);
});
test("only an automated browser opens a report alone", () => {
  assert.equal(cc.CHECKS.webdriver, cc.THRESHOLD);
  for (const [id, pts] of Object.entries(cc.CHECKS)) if (id !== "webdriver") assert.ok(pts < cc.THRESHOLD, id);
  assert.equal(JSON.stringify(Object.keys(cc.LABELS).sort()), JSON.stringify(Object.keys(cc.CHECKS).sort()));
  const out = cc.evaluate([att(0, { wd: true })], 0);
  assert.ok(out.score >= cc.THRESHOLD);
  assert.equal(JSON.stringify(ids([att(0, { wd: true })])), '["webdriver"]');
});
test("spam clicking is not flagged", () => {
  const win = Array.from({ length: 40 }, (_, i) => att(i, { ms: rand(400, 900), correct: i % 10 < 3, moves: 3 }));
  const out = cc.evaluate(win, 0), got = out.checks.map((c) => c.id);
  for (const c of ["fast", "steady", "accurate"]) assert.ok(!got.includes(c), c);
  assert.ok(out.score < cc.THRESHOLD);
});
test("steady needs right answers", () => {
  const right = Array.from({ length: 10 }, (_, i) => att(i, { ms: 9000 + (i % 3) }));
  assert.ok(ids(right).includes("steady"));
  assert.ok(!ids(right.map((a, i) => ({ ...a, correct: i >= 2 }))).includes("steady"));
});
test("a normal student scores zero", () => {
  const win = []; let at = T0;
  for (let i = 0; i < 40; i++) { at += i % 6 === 0 ? 95 : 35; win.push(att(i, { at, ms: 2500 + i * 705, correct: i % 7 !== 0 })); }
  const out = cc.evaluate(win, 0);
  assert.equal(out.score, 0);
  assert.equal(out.checks.length, 0);
});
test("a bot trips several checks, in order, capped at 100", () => {
  const out = cc.evaluate(Array.from({ length: 30 }, (_, i) => att(i, { ms: 600 + (i % 21), trusted: false, moves: 0 })), 0);
  const got = out.checks.map((c) => c.id);
  assert.ok(out.score >= 60 && out.score <= 100);
  for (const c of ["fast", "steady", "accurate", "untrusted", "idle"]) assert.ok(got.includes(c), c);
  assert.equal(JSON.stringify(got), JSON.stringify(Object.keys(cc.CHECKS).filter((c) => got.includes(c))));
});
test("retries are not fast", () => {
  const win = [...Array.from({ length: 10 }, (_, i) => att(i, { ms: 6000 + i * 1000 })), ...Array.from({ length: 10 }, (_, i) => att(10 + i, { qkey: `q${i}`, ms: 700 }))];
  for (const c of ["fast", "steady", "accurate"]) assert.ok(!ids(win).includes(c), c);
});
test("missing signals count as untrusted and idle", () => {
  const win = Array.from({ length: 6 }, (_, i) => { const a = att(i); delete a.trusted; delete a.moves; delete a.keys; return a; });
  assert.ok(ids(win).includes("untrusted"));
  assert.ok(ids(win).includes("idle"));
});
test("shared needs two other accounts", () => {
  const win = [att(0), att(1), att(2)];
  assert.ok(!ids(win, 1).includes("shared"));
  assert.ok(ids(win, 2).includes("shared"));
});
test("a run needs no break", () => {
  assert.ok(ids(Array.from({ length: 50 }, (_, i) => att(i, { at: T0 + i * 30 }))).includes("run"));
  assert.ok(!ids(Array.from({ length: 50 }, (_, i) => att(i, { at: T0 + i * 30 + (i >= 25 ? 60 : 0) }))).includes("run"));
});
test("looking it up needs repeats, time away and right answers", () => {
  const left = (i, kw = {}) => att(i, { blur: 1, outms: 8000, ...kw });
  const n = (k, f) => Array.from({ length: k }, (_, i) => f(i));
  assert.ok(ids(n(12, (i) => (i < 3 ? left(i) : att(i)))).includes("lookup"));
  assert.ok(!ids(n(12, (i) => (i < 2 ? left(i) : att(i)))).includes("lookup"));
  assert.ok(!ids(n(13, (i) => (i < 3 ? left(i) : att(i)))).includes("lookup"));
  assert.ok(!ids(n(12, (i) => att(i, { blur: 1, outms: 1500 }))).includes("lookup"));
  assert.ok(!ids(n(12, (i) => left(i, { correct: i % 3 > 0 }))).includes("lookup"));
  assert.ok(ids(n(4, (i) => att(i, { away: 1 }))).includes("lookup"));
  assert.ok(!ids([att(0), ...n(5, (i) => left(i + 1, { qkey: "q0" }))]).includes("lookup"));
  assert.ok(ids([...n(3, (i) => left(i)), ...n(20, (i) => att(10 + i, { graded: false }))]).includes("lookup"));
});
test("Google Lens and copying", () => {
  for (const sign of ["panel", "shot", "ctx"]) {
    assert.ok(!ids([att(0, { [sign]: 1 }), ...Array.from({ length: 8 }, (_, i) => att(i + 1))]).includes("lens"), sign);
    assert.ok(ids([att(0, { [sign]: 1 }), att(1, { [sign]: 1 })]).includes("lens"), sign);
  }
  assert.ok(!ids([att(0, { copy: 1 }), att(1)]).includes("copy"));
  assert.ok(ids([att(0, { copy: 1 }), att(1, { copy: 2 })]).includes("copy"));
});
test("looking things up only reports in combination", () => {
  for (const one of ["lookup", "lens", "copy"]) assert.ok(cc.CHECKS[one] < cc.THRESHOLD);
  const lens = Array.from({ length: 12 }, (_, i) => att(i, { blur: 1, outms: 9000, panel: i % 3 === 0 ? 1 : 0 }));
  assert.ok(cc.evaluate(lens, 0).score >= cc.THRESHOLD);
  const searcher = Array.from({ length: 10 }, (_, i) => att(i, { away: 1, outms: 15000, copy: i % 4 === 0 ? 1 : 0 }));
  assert.ok(cc.evaluate(searcher, 0).score >= cc.THRESHOLD);
});
test("practice padding doesn't hide speed", () => {
  const bot = [...Array.from({ length: 12 }, (_, i) => att(i, { ms: 600 + (i % 21) })), ...Array.from({ length: 30 }, (_, i) => att(100 + i, { ms: 40000, graded: false }))];
  assert.ok(ids(bot).includes("fast"));
  assert.ok(!ids(bot.map((a) => ({ ...a, graded: true }))).includes("fast"));
});
test("hidden tab", () => {
  assert.ok(!ids(Array.from({ length: 5 }, (_, i) => att(i, { vis: i >= 2 }))).includes("hidden"));
  assert.ok(ids(Array.from({ length: 5 }, (_, i) => att(i, { vis: i >= 3 }))).includes("hidden"));
});
test("check lists merge to the higher points, in order", () => {
  const m = cc.mergeChecks([{ id: "copy", points: 30 }, { id: "nope", points: 99 }], [{ id: "fast", points: 30 }, { id: "copy", points: 10 }]);
  assert.equal(JSON.stringify(m), JSON.stringify([{ id: "fast", points: 30 }, { id: "copy", points: 30 }]));
});
