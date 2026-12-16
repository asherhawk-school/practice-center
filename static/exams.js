/* Study → Practice exams: timed AP-style exams with an estimated AP score, and unit tests.
   Every pick is saved as it is made (static/server/), so a refresh or a closed tab loses nothing, and an attempt
   whose time runs out is submitted with what was saved. */
(() => {
  "use strict";

  const ui = () => window.PCUI;
  const esc = (s) => ui().esc(s);
  const kit = () => window.PCCoursesView?.kit || { richText: esc, inlineCode: esc, typeset: () => {} };
  const E = { list: null, err: "", loading: false, at: 0, take: null, result: null, busy: false, missed: false, tick: 0,
              openUnits: new Set() };
  const view = () => document.getElementById("v-exams");
  const here = () => ui().S.tab === "exams";
  const LETTERS = "ABCDEF";

  function load(force) {
    if (E.loading || (!force && E.list && Date.now() - E.at < 20000)) return;
    E.loading = true;
    window.PCExams.list().then((r) => { E.list = r; E.err = ""; })
      .catch((e) => { E.err = e.message || "Couldn't load the exams."; })
      .finally(() => { E.loading = false; E.at = Date.now(); if (here() && !E.take && !E.result) render(view()); });
  }

  const clock = (secs) => {
    const s = Math.max(0, Math.floor(secs)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    const mm = String(m).padStart(h ? 2 : 1, "0"), ss = String(s % 60).padStart(2, "0");
    return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
  };
  const MODE = { full: "Full", half: "Half", practice: "Untimed", frq: "Free response", unit: "Unit test" };
  const when = (t) => new Date(t * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" });

  /* ----- the list */
  function listHTML() {
    const d = E.list;
    if (!d.exams.length) return `<div class="panel empty"><b>No practice exams yet</b></div>`;
    const open = (id, frq) => d.attempts.find((a) => a.exam === id && a.submitted == null && (a.mode === "frq") === frq);
    const cont = (o) => `<button class="btn mag" data-ex-go="${esc(o.id)}">Continue ${esc(MODE[o.mode].toLowerCase())}${o.ends ? ` · ${clock(o.ends - Date.now() / 1000)} left` : ""}</button>`;
    const cards = d.exams.map((x) => {
      const o = open(x.id, false), of = open(x.id, true), past = d.attempts.filter((a) => a.exam === x.id && a.submitted != null).slice(0, 6);
      const mc = o ? cont(o)
        : `<button class="btn mag" data-ex-start="${esc(x.id)}" data-mode="full">Multiple choice · ${x.n} · ${Math.round(x.minutes)} min</button>
           <button class="btn ghost" data-ex-start="${esc(x.id)}" data-mode="half">Half · ${x.half} · ${Math.round(x.half_minutes)} min</button>
           <button class="btn ghost" data-ex-start="${esc(x.id)}" data-mode="practice">Untimed</button>`;
      const fr = !x.frq ? "" : of ? cont(of)
        : `<button class="btn ghost" data-ex-start="${esc(x.id)}" data-mode="frq">Free response · ${x.frq.n} · ${Math.round(x.frq.minutes)} min</button>`;
      const est = x.estimate ? `<div class="ex-est">Whole exam: <b>${x.estimate.predicted}</b> estimated · multiple choice ${x.estimate.mc[0]} / ${x.estimate.mc[1]} · free response ${x.estimate.frq[0]} / ${x.estimate.frq[1]}</div>` : "";
      const tag = (a) => a.mode === "frq" && !a.scored ? `<em>Score it</em>` : `<em>Est. ${a.predicted}</em>`;
      return `<div class="panel ex-card"><div class="ex-head"><b>${esc(x.title)}</b><span>${esc(x.course_name)}</span></div>
        <div class="ex-start">${mc}${fr}</div>${est}
        ${past.length ? `<div class="ex-past">${past.map((a) => `<button class="ex-try" data-ex-see="${esc(a.id)}">
          <span>${when(a.submitted)} · ${MODE[a.mode]}</span><b>${a.score} / ${a.total}</b>${tag(a)}</button>`).join("")}</div>` : ""}</div>`;
    }).join("");
    return `<p class="ex-note">The first timed finish of each exam pays ${d.coins} coins. Scores are estimates.</p>${cards}${unitsHTML(d)}`;
  }

  /* Unit tests: one per course unit, drawn from that unit's own questions, different every try. */
  function unitsHTML(d) {
    if (!d.units?.length) return "";
    const r = d.unit_rules, open = (exam) => d.attempts.find((a) => a.exam === exam && a.submitted == null);
    const rows = (c) => c.units.map((u) => {
      const o = open(u.exam), best = u.best ? `${u.best.score} / ${u.best.total}` : "";
      return `<div class="ex-urow"><span class="ex-utitle">${esc(u.title)}</span>
        <span class="ex-ubest">${u.passed ? `<em class="ok">Passed</em> · ` : ""}${best}</span>
        ${o ? `<button class="btn mag sm" data-ex-go="${esc(o.id)}">Continue</button>`
            : `<button class="btn ghost sm" data-ex-unit="${esc(u.id)}" data-course="${esc(c.course)}">${u.n} questions · ${Math.round(u.n * r.secs / 60)} min</button>`}</div>`;
    }).join("");
    return `<div class="ex-sh"><b>Unit tests</b><span>${r.pass}% passes · first pass of each unit +${r.coins} coins</span></div>
      ${d.units.map((c) => `<details class="panel ex-ucourse"${E.openUnits.has(c.course) ? " open" : ""} data-ex-ucourse="${esc(c.course)}">
        <summary><b>${esc(c.name)}</b><span>${c.units.filter((u) => u.passed).length} / ${c.units.length} passed</span></summary>${rows(c)}</details>`).join("")}`;
  }

  /* ----- taking an exam */
  function takeHTML() {
    const T = E.take, n = T.questions.length, q = T.questions[T.i], k = kit();
    const left = T.ends ? T.ends - Date.now() / 1000 : null;
    const picked = T.answers[String(T.i)];
    let body;
    if (q.frq) {
      body = `${q.prompt ? `<div class="ex-fprompt crs-rich">${k.richText(q.prompt)}</div>` : ""}${q.parts.map((p, j) => `<div class="ex-part">
        ${p.label || p.prompt ? `<div class="ex-ppr crs-rich">${p.label ? `<b>${esc(p.label)}</b> ` : ""}${k.richText(p.prompt)}</div>` : ""}
        <textarea class="input ex-write" data-ex-write="${T.i}.${j}" rows="8" spellcheck="false" aria-label="Your answer ${esc(p.label)}">${esc(T.answers[`${T.i}.${j}`] || "")}</textarea></div>`).join("")}`;
    } else if (q.mode === "gone") {
      body = `<div class="ex-dim">${esc(q.q)}</div>`;
    } else if (q.mode === "math") {
      body = `<div class="crs-typed-row"><math-field class="crs-mathfield" data-ex-math aria-label="Your answer"
        math-virtual-keyboard-policy="auto">${esc(picked || "")}</math-field><button class="btn ghost sm" data-ex-savemath>Save</button></div>`;
    } else if (q.mode === "mc") {
      body = `<div class="crs-opts">${q.options.map((o, j) => `<button class="crs-opt${String(j) === picked ? " picked ex-picked" : ""}" data-ex-opt="${j}">
        <span class="l">${LETTERS[j] || j + 1}</span><span class="crs-rich">${k.inlineCode(o)}</span></button>`).join("")}</div>`;
    } else {
      body = `<div class="crs-typed-row"><input class="input crs-typed" data-ex-typed maxlength="120" value="${esc(picked || "")}"
        placeholder="Type your answer" aria-label="Your answer"><button class="btn ghost sm" data-ex-savetext>Save</button></div>`;
    }
    const answered = (j) => T.frq ? Object.keys(T.answers).some((key) => key.split(".")[0] === String(j)) : T.answers[String(j)] != null;
    const done = T.questions.filter((_, j) => answered(j)).length;
    return `<div class="ex-take">
      <div class="ex-bar"><button class="btn ghost sm" data-ex-leave aria-label="Back to the list">✕</button><b>${esc(T.title)}</b>
        <span class="ex-time${left != null && left < 300 ? " low" : ""}" data-ex-time>${left == null ? "Untimed" : clock(left)}</span>
        <button class="btn mag sm" data-ex-submit${E.busy ? " disabled" : ""}>Submit</button></div>
      <div class="ex-grid" aria-label="Questions">${T.questions.map((_, j) => {
        const cls = [answered(j) ? "ans" : "", T.flags.includes(j) ? "flag" : "", j === T.i ? "now" : ""].filter(Boolean).join(" ");
        return `<button class="ex-num ${cls}" data-ex-jump="${j}" aria-label="Question ${j + 1}">${j + 1}</button>`;
      }).join("")}</div>
      <div class="ex-meta"><span>${T.frq ? esc(q.title || `Question ${T.i + 1}`) : `Question ${T.i + 1} of ${n}`} · ${done} answered</span><span>${esc(q.unit || "")}</span>
        <button class="btn ghost sm" data-ex-flag aria-pressed="${T.flags.includes(T.i)}">${T.flags.includes(T.i) ? "Flagged" : "Flag for review"}</button></div>
      <article class="panel crs-card ex-q"><div class="body">${q.frq || q.mode === "gone" ? "" : `<div class="crs-q crs-rich">${k.richText(q.q)}</div>`}${body}</div></article>
      <div class="ex-nav"><button class="btn ghost" data-ex-move="-1"${T.i === 0 ? " disabled" : ""}>← Previous</button>
        <span class="ex-saved" data-ex-saved>${T.saved || ""}</span>
        <button class="btn ghost" data-ex-move="1"${T.i === n - 1 ? " disabled" : ""}>Next →</button></div>
    </div>`;
  }

  async function open(aid) {
    try { E.take = shape(await window.PCExams.attempt(aid)); }
    catch (e) { return ui().toast(e.message || "Couldn't open that exam.", true); }
    if (E.take.submitted) { const id = E.take.id; E.take = null; return see(id); }
    render(view());
    window.scrollTo({ top: 0 });
  }
  function shape(st) {
    // The server's clock sets the end; the page counts down against its own clock from the same moment.
    const skew = Date.now() / 1000 - st.now;
    return { id: st.attempt.id, title: st.title, mode: st.attempt.mode, frq: st.attempt.mode === "frq", ends: st.attempt.ends ? st.attempt.ends + skew : null,
             submitted: st.attempt.submitted, questions: st.questions, answers: st.answers || {}, flags: st.flags || [], i: 0, saved: "" };
  }
  async function start(id, mode) {
    E.busy = true;
    try { E.take = shape(await window.PCExams.start(id, mode)); }
    catch (e) { ui().toast(e.message || "Couldn't start the exam.", true); }
    E.busy = false;
    render(view());
    window.scrollTo({ top: 0 });
  }
  async function startUnit(course, unit) {
    E.busy = true;
    try { E.take = shape(await window.PCExams.unitStart(course, unit)); }
    catch (e) { ui().toast(e.message || "Couldn't start the test.", true); }
    E.busy = false;
    render(view());
    window.scrollTo({ top: 0 });
  }
  async function saveAnswer(value) {
    const T = E.take, idx = T.i;
    if (value === "" || value == null) delete T.answers[String(idx)];
    else T.answers[String(idx)] = String(value);
    T.saved = "Saving…";
    render(view());
    try { await window.PCExams.save(T.id, { idx, answer: value }); if (E.take === T) T.saved = "Saved"; }
    catch (e) {
      if (e.status === 409) return finished(T.id, e.message);
      if (E.take === T) T.saved = "Not saved. Check your connection.";
    }
    if (E.take === T && here()) { const el = document.querySelector("[data-ex-saved]"); if (el) el.textContent = T.saved; }
  }
  async function submit() {
    const T = E.take;
    if (!T || E.busy) return;
    E.busy = true; stopClock();
    try {
      await flushWrite();
      const r = await window.PCExams.submit(T.id);
      if (r.coins) ui().toast(`+${r.coins} coins for finishing`);
      else if (r.frq && !r.complete) ui().toast("Write something for every part to earn the finishing coins next time.");
    } catch (e) { ui().toast(e.message || "Couldn't submit.", true); }
    E.busy = false;
    see(T.id);
  }
  function finished(aid, msg) { stopClock(); if (msg) ui().toast(msg); see(aid); }

  /* Free-response typing saves a moment after the member stops, and before leaving or submitting. */
  const W = { timer: 0, pending: null };
  function queueWrite(key, value) {
    const T = E.take;
    T.answers[key] = value;
    if (!value.trim()) delete T.answers[key];
    W.pending = { id: T.id, key, value };
    clearTimeout(W.timer);
    W.timer = setTimeout(flushWrite, 800);
    const el = document.querySelector("[data-ex-saved]"); if (el) el.textContent = "Saving…";
  }
  async function flushWrite() {
    clearTimeout(W.timer);
    const p = W.pending; W.pending = null;
    if (!p) return;
    let msg = "Saved";
    try { await window.PCExams.save(p.id, { key: p.key, answer: p.value }); }
    catch (e) { if (e.status === 409) return finished(p.id, e.message); msg = "Not saved. Check your connection."; }
    const el = document.querySelector("[data-ex-saved]"); if (el && E.take?.id === p.id) el.textContent = msg;
    if (E.take?.id === p.id) E.take.saved = msg;
  }

  function stopClock() { clearInterval(E.tick); E.tick = 0; }
  function startClock() {
    stopClock();
    if (!E.take?.ends) return;
    E.tick = setInterval(() => {
      const T = E.take;
      if (!T || !here()) return stopClock();
      const left = T.ends - Date.now() / 1000, el = document.querySelector("[data-ex-time]");
      if (el) { el.textContent = clock(left); el.classList.toggle("low", left < 300); }
      if (left <= 0) submit();
    }, 500);
  }

  /* ----- results */
  function frqResultHTML() {
    const r = E.result, a = r.attempt, k = kit();
    const items = r.frq.map((it, i) => `<div class="panel ex-rq"><div class="ex-rh"><b>${i + 1}</b><span>${esc(it.title)}</span></div>
      ${it.prompt ? `<div class="ex-fprompt crs-rich">${k.richText(it.prompt)}</div>` : ""}
      ${it.parts.map((p, j) => `<div class="ex-part">${p.label || p.prompt ? `<div class="ex-ppr crs-rich">${p.label ? `<b>${esc(p.label)}</b> ` : ""}${k.richText(p.prompt)}</div>` : ""}
        <div class="ex-mine">${p.answer ? `<pre class="ex-ans">${esc(p.answer)}</pre>` : `<span class="ex-dim">No answer</span>`}</div>
        <div class="ex-rub"><b>Scoring</b>${p.points.map((pt, n) => `<label class="ex-pt"><input type="checkbox" data-ex-pt="${i}.${j}" data-n="${n}"${p.got[n] ? " checked" : ""}>
          <span class="crs-rich">${k.inlineCode(pt)}</span></label>`).join("")}</div>
        ${p.sample ? `<details class="ex-sample"><summary>Sample response</summary><div class="crs-rich">${k.richText(p.sample)}</div></details>` : ""}</div>`).join("")}</div>`).join("");
    return `<div class="panel-h"><button class="btn ghost sm" data-ex-back>← Exams</button><h2>${esc(r.title)}</h2></div>
      <div class="panel ex-score"><div><b data-ex-fscore>${a.score} / ${a.total}</b><span>Free response · ${when(a.submitted)}</span></div>
        <div><b data-ex-fpred>${a.scored ? a.predicted : "–"}</b><span>Estimate from your scoring</span></div></div>
      <p class="ex-note">Tick each point your answer earns, the way an AP reader would. Be strict: a point needs the whole idea.</p>${items}`;
  }
  function resultHTML() {
    if (E.result.frq) return frqResultHTML();
    const r = E.result, a = r.attempt, k = kit();
    const said = (q) => !q.answer ? `<span class="ex-dim">no answer</span>` : q.mode === "mc" ? LETTERS[Number(q.answer)] || "?" : esc(q.answer);
    const units = r.units.map((u) => {
      const pct = Math.round(100 * u.right / u.total);
      const link = u.link?.course ? `<a class="ex-review" href="?view=courses&course=${encodeURIComponent(u.link.course)}">Review</a>` : "";
      return `<div class="ex-unit"><span>${esc(u.unit)}</span><div class="ex-ubar"><i style="width:${pct}%"></i></div><b>${u.right} / ${u.total}</b>${link}</div>`;
    }).join("");
    const qs = r.questions.map((q, j) => ({ q, j })).filter(({ q }) => !E.missed || !q.correct).map(({ q, j }) => {
      const key = q.mode === "mc"
        ? `<div class="crs-opts">${q.options.map((o, n) => `<div class="crs-opt${n === q.key ? " right" : String(n) === q.answer ? " wrong" : ""}"><span class="l">${LETTERS[n]}</span><span class="crs-rich">${k.inlineCode(o)}</span></div>`).join("")}</div>`
        : q.mode === "gone" ? `<div class="ex-dim">${esc(q.q)}</div>`
        : `<div class="ex-key">Answer: ${q.mode === "math" ? `<span class="crs-math" data-tex="${esc(q.key)}">${esc(q.key)}</span>` : esc(q.key)}</div>`;
      return `<div class="panel ex-rq${q.correct ? "" : " miss"}"><div class="ex-rh"><b>${j + 1}</b><span>${esc(q.unit)}</span>
        <em class="${q.correct ? "ok" : "bad"}">${q.correct ? "✓ Right" : `✗ You: ${said(q)}`}</em></div>
        ${q.mode === "gone" ? "" : `<div class="crs-q crs-rich">${k.richText(q.q)}</div>`}${key}${q.exp ? `<div class="ex-exp crs-rich">${k.richText(q.exp)}</div>` : ""}</div>`;
    }).join("");
    return `<div class="panel-h"><button class="btn ghost sm" data-ex-back>← Exams</button><h2>${esc(r.title)}</h2></div>
      <div class="panel ex-score"><div><b>${a.score} / ${a.total}</b><span>${MODE[a.mode]} · ${when(a.submitted)}</span></div>
        ${r.unit_test ? `<div><b class="${100 * a.score >= r.pass_pct * a.total ? "ex-pass" : "ex-fail"}">${Math.round(100 * a.score / Math.max(1, a.total))}%</b>
          <span>${100 * a.score >= r.pass_pct * a.total ? "Passed" : `Not yet · ${r.pass_pct}% passes`}</span></div>`
          : `<div><b>${a.predicted}</b><span>Estimated AP score</span></div>`}</div>
      <div class="panel ex-units">${units}</div>
      <div class="ex-filter"><label><input type="checkbox" data-ex-missed${E.missed ? " checked" : ""}> Missed only</label></div>${qs}`;
  }
  async function see(aid) {
    try { E.result = await window.PCExams.result(aid); }
    catch (e) { ui().toast(e.message || "Couldn't load the result.", true); E.result = null; }
    E.take = null; E.list = null; load(true);
    render(view());
    window.scrollTo({ top: 0 });
  }

  /* ----- page */
  function render(v) {
    if (!v) return;
    const head = `<div class="panel-h"><h2>Practice exams</h2></div>`;
    if (E.take) v.innerHTML = takeHTML();
    else if (E.result) v.innerHTML = resultHTML();
    else { load(false); v.innerHTML = head + (E.list ? listHTML() : `<div class="panel empty">${E.err ? esc(E.err) : "Loading exams…"}</div>`); }
    kit().typeset(v);
    wire(v);
    if (E.take?.ends && !E.tick) startClock();
  }

  function wire(v) {
    v.querySelectorAll("[data-ex-start]").forEach((b) => b.addEventListener("click", () => start(b.dataset.exStart, b.dataset.mode)));
    v.querySelectorAll("[data-ex-go]").forEach((b) => b.addEventListener("click", () => open(b.dataset.exGo)));
    v.querySelectorAll("[data-ex-unit]").forEach((b) => b.addEventListener("click", () => startUnit(b.dataset.course, b.dataset.exUnit)));
    v.querySelectorAll("[data-ex-ucourse]").forEach((d) => d.addEventListener("toggle", () => {
      if (d.open) E.openUnits.add(d.dataset.exUcourse); else E.openUnits.delete(d.dataset.exUcourse);
    }));
    v.querySelectorAll("[data-ex-see]").forEach((b) => b.addEventListener("click", () => see(b.dataset.exSee)));
    v.querySelector("[data-ex-back]")?.addEventListener("click", () => { E.result = null; render(v); });
    v.querySelector("[data-ex-missed]")?.addEventListener("change", (e) => { E.missed = e.target.checked; render(v); });
    v.querySelectorAll("[data-ex-pt]").forEach((box) => box.addEventListener("change", async () => {
      const key = box.dataset.exPt, [i, j] = key.split(".").map(Number), part = E.result.frq[i].parts[j];
      part.got[Number(box.dataset.n)] = box.checked;
      try {
        const r = await window.PCExams.score(E.result.attempt.id, key, part.got);
        Object.assign(E.result.attempt, { score: r.score, predicted: r.predicted, scored: true });
        v.querySelector("[data-ex-fscore]").textContent = `${r.score} / ${r.total}`;
        v.querySelector("[data-ex-fpred]").textContent = r.predicted;
      } catch (e) { box.checked = !box.checked; part.got[Number(box.dataset.n)] = box.checked; ui().toast(e.message || "Couldn't save that.", true); }
    }));
    const T = E.take;
    if (!T) return;
    v.querySelector("[data-ex-leave]")?.addEventListener("click", async () => { await flushWrite(); stopClock(); E.take = null; load(true); render(v); });
    v.querySelectorAll("[data-ex-write]").forEach((ta) => ta.addEventListener("input", () => queueWrite(ta.dataset.exWrite, ta.value)));
    v.querySelector("[data-ex-submit]")?.addEventListener("click", (e) => {
      const b = e.currentTarget, blank = T.questions.length - Object.keys(T.answers).length;
      if (b.dataset.arm) return submit();
      b.dataset.arm = "1"; b.textContent = blank ? `${blank} blank · submit?` : "Submit now?";
      setTimeout(() => { if (b.isConnected) { delete b.dataset.arm; b.textContent = "Submit"; } }, 3000);
    });
    v.querySelectorAll("[data-ex-jump]").forEach((b) => b.addEventListener("click", async () => { await flushWrite(); T.i = Number(b.dataset.exJump); T.saved = ""; render(v); }));
    v.querySelectorAll("[data-ex-move]").forEach((b) => b.addEventListener("click", async () => { await flushWrite(); T.i += Number(b.dataset.exMove); T.saved = ""; render(v); window.scrollTo({ top: 0 }); }));
    v.querySelectorAll("[data-ex-opt]").forEach((b) => b.addEventListener("click", () => {
      const val = b.dataset.exOpt;
      saveAnswer(T.answers[String(T.i)] === val ? "" : val);   // a second click on the same option clears it
    }));
    const mf = v.querySelector("[data-ex-math]");
    v.querySelector("[data-ex-savemath]")?.addEventListener("click", () => saveAnswer((mf?.value || "").trim()));
    mf?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); saveAnswer((mf.value || "").trim()); } }, true);
    const typed = v.querySelector("[data-ex-typed]");
    v.querySelector("[data-ex-savetext]")?.addEventListener("click", () => saveAnswer(typed.value.trim()));
    typed?.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveAnswer(typed.value.trim()); } });
    v.querySelector("[data-ex-flag]")?.addEventListener("click", async () => {
      const on = !T.flags.includes(T.i), idx = T.i;
      T.flags = on ? [...T.flags, idx] : T.flags.filter((f) => f !== idx);
      render(v);
      try { await window.PCExams.save(T.id, { idx, flag: on }); } catch (e) { if (e.status === 409) finished(T.id, e.message); }
    });
  }

  window.PCExamsView = {
    render,
    /** Called each time the page opens. */
    reload: () => { if (!E.take && !E.result) load(true); },
  };
})();
