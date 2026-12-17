// The in-browser server's rules, run in Node: node --test "tests/*.test.mjs"
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
let now = new Date(2026, 8, 14, 10, 0, 0).getTime();   // a Monday morning
Date.now = () => now;
const later = (secs) => { now += secs * 1000; };
const DAY = 86400;
const kept = new Map();
globalThis.localStorage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) };
globalThis.PCS_ROOT = root;
globalThis.fetch = async (path) => ({ ok: true, json: async () => JSON.parse(readFileSync(String(path), "utf8")) });
for (const f of ["math", "fsrs", "cheat", "server"]) (0, eval)(readFileSync(`${root}static/server/${f}.js`, "utf8"));

const call = async (method, path, body) => PCServer.handle(method, path, body);
const ok = async (method, path, body) => { const r = await call(method, path, body); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const refused = async (status, method, path, body) => { const r = await call(method, path, body); assert.equal(r.status, status, JSON.stringify(r.body)); return r.body; };
const fresh = () => ok("DELETE", "/api/backup");
const file = (p) => JSON.parse(readFileSync(`${root}data/${p}`, "utf8"));
const coins = () => PCServer.balance();
const questionsOf = (c) => c.blocks.filter((b) => b.type === "question").flatMap((b) => (b.payload.questions || [b.payload]).map((q, qi) => ({ block: b.id, qi, q, units: b.units || [] })));
const rightAnswer = (q) => ((q.mode || "mc") === "mc" ? q.answer : q.accept[0]);
const wrongAnswer = (q) => ((q.mode || "mc") === "mc" ? (q.answer + 1) % q.options.length : q.mode === "math" ? "987654321" : "not this");

test("every question in every course and exam accepts its own answer", async () => {
  const index = file("index.json");
  let n = 0;
  for (const id of index.courses) {
    for (const e of questionsOf(file(`courses/${id}.json`))) {
      const r = await ok("POST", `/api/courses/${id}/answer`, { block: e.block, qi: e.qi, answer: rightAnswer(e.q) });
      assert.equal(r.correct, true, `${id} ${e.block}:${e.qi} ${JSON.stringify(rightAnswer(e.q))}`);
      n++;
    }
  }
  for (const id of index.exams) {
    const x = file(`exams/${id}.json`), st = await ok("POST", `/api/exams/${id}/start`, { mode: "full" });
    assert.equal(st.questions.length, x.questions.length);
    for (let i = 0; i < x.questions.length; i++) await ok("PUT", `/api/exams/attempts/${st.attempt.id}`, { idx: i, answer: String(rightAnswer(x.questions[i])) });
    const got = await ok("POST", `/api/exams/attempts/${st.attempt.id}/submit`);
    assert.deepEqual([got.score, got.total, got.predicted, got.coins], [x.questions.length, x.questions.length, 5, 100], id);
  }
  assert.ok(n > 1000, `${n} questions`);
  await fresh();
});

test("pages never receive an answer before they are graded", async () => {
  const text = JSON.stringify((await ok("GET", "/api/public/courses")).items.flatMap((c) => c.blocks.filter((b) => b.type === "question")));
  assert.ok(!/"(answer|accept|exp)":/.test(text));
  const st = await ok("POST", "/api/exams/apcsa-a/start", { mode: "half" });
  assert.ok(!/"(answer|accept|exp|key|sample|points)":/.test(JSON.stringify(st.questions)));
  await refused(409, "GET", `/api/exams/attempts/${st.attempt.id}/result`);
  await fresh();
});

test("a question pays once, then waits for its date", async () => {
  const id = "apcsa", [e] = questionsOf(file(`courses/${id}.json`)), send = (a) => ok("POST", `/api/courses/${id}/answer`, { block: e.block, qi: e.qi, answer: a });
  const first = await send(rightAnswer(e.q));
  assert.deepEqual([first.graded, first.level_from, first.practice], [true, 0, false]);
  assert.ok(first.coins >= 4 && first.level >= 1);
  const had = coins(), again = await send(wrongAnswer(e.q));
  assert.deepEqual([again.graded, again.practice, again.coins, again.correct], [false, true, 0, false]);
  assert.equal(coins(), had);
  const p = await ok("GET", `/api/courses/${id}/progress`);
  assert.equal(p.q[`${e.block}:${e.qi}`].level, first.level);
  assert.equal(p.streak.count, 1);
  now = first.due * 1000 + 1000;
  const miss = await send(wrongAnswer(e.q));
  assert.deepEqual([miss.graded, miss.level, miss.coins], [true, 1, 0]);
  await refused(404, "POST", `/api/courses/${id}/answer`, { block: "nope", qi: 0, answer: 0 });
  await refused(400, "POST", `/api/courses/${id}/answer`, { block: e.block, qi: e.qi, answer: 99 });
  await fresh();
});

test("five questions a day keep a course streak", async () => {
  const id = "apcsp", qs = questionsOf(file(`courses/${id}.json`)).slice(0, 12);
  const some = async (from) => { let r; for (const e of qs.slice(from, from + 5)) r = await ok("POST", `/api/courses/${id}/answer`, { block: e.block, qi: e.qi, answer: rightAnswer(e.q) }); return r.streak; };
  assert.deepEqual(await some(0), { days: 1, today: true, count: 5 });
  later(DAY);
  assert.deepEqual((await ok("GET", `/api/courses/${id}/progress`)).streak, { days: 1, today: false, count: 0 });
  assert.equal((await some(5)).days, 2);
  later(2 * DAY);
  assert.equal((await ok("GET", `/api/courses/${id}/progress`)).streak.days, 0);
  await fresh();
});

test("a topic turns green, a finished unit gives its card, and Review offers what is due", async () => {
  const id = "apcsa", c = file(`courses/${id}.json`), all = questionsOf(c);
  const unit = c.units.find((u) => !u.parent && c.units.some((t) => t.parent === u.id && all.some((q) => q.units.includes(t.id))));
  const topics = c.units.filter((t) => t.parent === unit.id).map((t) => t.id), mine = all.filter((q) => q.units.some((u) => topics.includes(u)));
  const went = [];
  for (let round = 0; round < 6; round++) {
    for (const e of mine) { const r = await ok("POST", `/api/courses/${id}/answer`, { block: e.block, qi: e.qi, answer: rightAnswer(e.q) }); went.push(r.due); }
    const st = (await ok("GET", "/api/study-cards")).courses.find((x) => x.id === id).units.find((u) => u.id === unit.id);
    if (st.foil) break;
    const due = await ok("GET", "/api/review/summary");
    now = Math.max(...went) * 1000 + 1000;
    const then = await ok("GET", "/api/review/summary");
    assert.ok(then.due >= due.due);
  }
  const card = (await ok("GET", "/api/study-cards")).courses.find((x) => x.id === id).units.find((u) => u.id === unit.id);
  assert.ok(card.at && card.foil, JSON.stringify(card));
  later(400 * DAY);
  const sum = await ok("GET", "/api/review/summary"), topic = topics.find((t) => sum.courses.find((x) => x.id === id).units[t]?.due);
  const s = await ok("POST", "/api/review/session", { mode: "due", pick: [{ course: id, unit: topic }], size: 5 });
  assert.ok(s.items.length > 0 && s.items.length <= 5 && s.items.every((i) => i.unit === topic));
  await ok("PUT", "/api/review/off", { course: id, unit: topic, off: true });
  assert.equal((await ok("POST", "/api/review/session", { mode: "due", pick: [{ course: id, unit: topic }] })).items.length, 0);
  const ach = await ok("GET", "/api/achievements");
  assert.ok(ach.items.find((a) => a.id === "first_steps").at);
  await fresh();
});

test("unit tests: pass once for coins, fail for none, and time runs out", async () => {
  const list = await ok("GET", "/api/exams"), course = list.units[0], unit = course.units[0];
  const key = new Map(questionsOf(file(`courses/${course.course}.json`)).map((e) => [e.q.q, e.q]));
  const take = async (good) => {
    const st = await ok("POST", "/api/unit-tests/start", { course: course.course, unit: unit.id });
    for (let i = 0; i < st.questions.length; i++) await ok("PUT", `/api/exams/attempts/${st.attempt.id}`, { idx: i, answer: String((i < good ? rightAnswer : wrongAnswer)(key.get(st.questions[i].q))) });
    return [st, await ok("POST", `/api/exams/attempts/${st.attempt.id}/submit`)];
  };
  assert.deepEqual([(await take(3))[1].passed, coins()], [false, 0]);
  const [st, got] = await take(15);
  assert.deepEqual([got.passed, got.coins], [true, 25]);
  assert.equal((await take(15))[1].coins, 0);
  const res = await ok("GET", `/api/exams/attempts/${st.attempt.id}/result`);
  assert.ok(res.unit_test && res.questions.every((q) => q.correct) && res.units.every((u) => u.link.course === course.course));
  const open = await ok("POST", "/api/unit-tests/start", { course: course.course, unit: unit.id });
  later(3600);
  await refused(409, "PUT", `/api/exams/attempts/${open.attempt.id}`, { idx: 0, answer: "0" });
  assert.equal((await ok("GET", "/api/exams")).units[0].units[0].passed, true);
  await fresh();
});

test("free response pays when every part is written and scores from ticks", async () => {
  const x = file("exams/apcsa-a.json"), st = await ok("POST", "/api/exams/apcsa-a/start", { mode: "frq" });
  x.frq.items.forEach((it, i) => it.parts.forEach((_, j) => ok("PUT", `/api/exams/attempts/${st.attempt.id}`, { key: `${i}.${j}`, answer: "An answer long enough to count." })));
  await refused(400, "PUT", `/api/exams/attempts/${st.attempt.id}`, { key: "99.0", answer: "x" });
  const got = await ok("POST", `/api/exams/attempts/${st.attempt.id}/submit`);
  assert.deepEqual([got.complete, got.coins], [true, 100]);
  const s = await ok("PUT", `/api/exams/attempts/${st.attempt.id}/score`, { key: "0.0", points: x.frq.items[0].parts[0].points.map(() => true) });
  assert.equal(s.score, x.frq.items[0].parts[0].points.length);
  assert.ok((await ok("GET", `/api/exams/attempts/${st.attempt.id}/result`)).frq[0].parts[0].got.every(Boolean));
  await fresh();
});

test("Study Room: only answered check-ins pay, up to the daily limit", async () => {
  const sit = async (blocks, answer = true) => {
    const { token } = await ok("POST", "/api/study/start");
    for (let b = 0; b < blocks; b++) {
      for (let i = 0; i < 15; i++) { later(20); await ok("POST", "/api/study/ping", { token }); }
      if (answer) await ok("POST", "/api/study/check", { token });
    }
    return ok("POST", "/api/study/stop", { token });
  };
  assert.equal((await sit(1)).saved, false);
  const first = await sit(4);
  assert.deepEqual([first.saved, first.minutes, first.suggested], [true, 20, 12]);
  assert.equal((await sit(8)).suggested, 18);
  assert.equal((await sit(8)).suggested, 6);   // 36 a day
  assert.equal(coins(), 36);
  assert.equal((await sit(3, false)).saved, false);   // the first check-in went unanswered, so the clock stopped
  const { token } = await ok("POST", "/api/study/start");
  later(600);
  assert.equal((await ok("POST", "/api/study/ping", { token })).reason, "gap");
  later(3600);
  await refused(410, "POST", "/api/study/ping", { token });
  await fresh();
});

test("quests: three a day and a week, claimed once, with a streak", async () => {
  const qs = questionsOf(file("courses/apcsp.json"));
  let q = await ok("GET", "/api/quests");
  assert.equal(q.day.quests.length, 3); assert.equal(q.week.quests.length, 3);
  await refused(409, "POST", "/api/quests/claim", { kind: "day", quest: q.day.quests[0].id });
  let at = 0, claimed = 0;
  for (let d = 0; d < 3; d++) {
    for (let i = 0; i < 15; i++, at++) await ok("POST", "/api/courses/apcsp/answer", { block: qs[at].block, qi: qs[at].qi, answer: rightAnswer(qs[at].q) });
    await ok("POST", "/api/courses/apcsa/answer", (({ block, qi, q: x }) => ({ block, qi, answer: rightAnswer(x) }))(questionsOf(file("courses/apcsa.json"))[d]));
    q = await ok("GET", "/api/quests");
    const ready = q.day.quests.filter((x) => x.progress >= x.goal);
    if (ready.length) {
      const r = await ok("POST", "/api/quests/claim", { kind: "day", quest: ready[0].id });
      assert.equal(r.streak.n, ++claimed); assert.equal(r.paid[1].coins, 10 * claimed);
      await refused(409, "POST", "/api/quests/claim", { kind: "day", quest: ready[0].id });
    } else claimed = 0;
    later(DAY);
  }
  await fresh();
});

test("converter coins: once per file, two minutes apart", async () => {
  assert.equal((await ok("POST", "/api/activities/convert/coins", { files: ["a", "b"] })).coins, 20);
  assert.equal((await ok("POST", "/api/activities/convert/coins", { files: ["b"] })).coins, 0);
  later(130);
  assert.equal((await ok("POST", "/api/activities/convert/coins", { files: ["a"] })).coins, 0);
  assert.equal((await ok("POST", "/api/activities/convert/coins", { files: ["b"] })).coins, 20);
  await fresh();
});

test("Lantern Lane: buy, place, and no placing what you don't own", async () => {
  const s = await ok("GET", "/api/lane/state"), it = s.catalog.find((x) => x.layer === "object" && x.price > 0 && x.w === 1 && x.h === 1);
  await ok("PUT", "/api/lane/room", { layout: s.layout });
  const room = { ...s.layout, items: [...s.layout.items, { i: it.id, x: 6, y: 6, r: 0 }] };
  assert.match((await refused(409, "PUT", "/api/lane/room", { layout: room })).error, /don't have another/);
  assert.match((await refused(409, "POST", "/api/lane/buy", { item: it.id })).error, /costs/);
  const b = await ok("GET", "/api/backup"); b.tables.ledger.push({ id: "T", delta: 5000, kind: "quest", ref: "", at: now / 1000 });
  await ok("POST", "/api/backup", b);
  const got = await ok("POST", "/api/lane/buy", { item: it.id });
  assert.deepEqual([got.owned[it.id], got.balance], [1, 5000 - it.price]);
  await ok("PUT", "/api/lane/room", { layout: room });
  assert.match((await refused(409, "PUT", "/api/lane/room", { layout: { ...room, items: [...s.layout.items, { i: it.id, x: s.room.door_x, y: s.room.wall_rows, r: 0 }] } })).error, /doorway/);
  await fresh();
});

test("a backup brings everything back, and junk is refused", async () => {
  await ok("PUT", "/api/me", { name: "  Sam   T " });
  const e = questionsOf(file("courses/whap.json"))[0];
  await ok("POST", "/api/courses/whap/answer", { block: e.block, qi: e.qi, answer: rightAnswer(e.q) });
  const had = coins(), copy = JSON.parse(JSON.stringify(await ok("GET", "/api/backup")));
  await fresh();
  assert.equal(coins(), 0);
  assert.equal((await ok("POST", "/api/backup", copy)).name, "Sam T");
  assert.equal(coins(), had);
  const other = structuredClone(copy); other.tables.ledger.push({ id: "T", delta: 7, kind: "quest", ref: "", at: 1 });
  await ok("POST", "/api/backup", other);
  assert.equal(coins(), had + 7, "a backup replaces progress already here");
  await refused(400, "POST", "/api/backup", { app: "other" });
  await refused(400, "POST", "/api/backup", { app: "practice-center", tables: { ledger: {} } });
  await fresh();
});

test("answers from an automated browser open a report for the day; normal ones don't; a takeback comes off once", async () => {
  await fresh();
  const id = "apcsa", qs = questionsOf(file(`courses/${id}.json`)).slice(0, 12);
  const answer = (e, sig, shown) => ok("POST", `/api/courses/${id}/answer`, { block: e.block, qi: e.qi, answer: rightAnswer(e.q), sig, shown });
  for (const e of qs.slice(0, 6)) { later(40); await answer(e, { trusted: true, moves: 4, keys: 2, vis: true, wd: false }, 25000); }
  assert.equal(Object.keys(PCServer.club.reports()).length, 0, "a normal student isn't reported");
  for (const e of qs.slice(6)) { later(3); await answer(e, { trusted: true, moves: 2, vis: true, wd: true }, 2000); }
  const reps = Object.values(PCServer.club.reports());
  assert.equal(reps.length, 1);
  assert.ok(reps[0].score >= 60 && reps[0].checks.some((c) => c.id === "webdriver"));
  assert.ok(reps[0].tl.length >= 6 && Array.isArray(reps[0].tl[0]));
  const days = PCServer.club.courseDays(0);
  assert.equal(Object.keys(days).length, 1);
  assert.ok(Object.values(days)[0] > 0, "course coins by club day");
  const before = coins();
  PCServer.club.takeback("r1", 50); PCServer.club.takeback("r1", 50);
  assert.equal(coins(), before - 50, "taken once");
  assert.equal(JSON.stringify(PCServer.club.courseDays(0)), JSON.stringify(days), "a takeback isn't course coins");
});
