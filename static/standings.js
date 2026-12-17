/* Standings (the leaderboard, ranks and each member's elo) and Admin (give elo, fix the log, edit members).
   The numbers come from club.js; the rank badges are the pixel art in rank-art.js. */
(() => {
"use strict";
const $ = (s, r = document) => r.querySelector(s);
const fmt = n => Math.round(n).toLocaleString("en-US");
const UI = () => window.PCUI, esc = s => UI().esc(s);
const C = window.PCClub;
const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const dParts = iso => { if (!iso) return null; const [, m, d] = iso.split("-").map(Number); return { m: MON[m-1], d }; };
const dLabel = iso => { const d = dParts(iso); return d ? `${d.m} ${d.d}` : "—"; };
/* "Today" is the club's day, in California. */
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const tierCSS = t => `var(--tier-${t.i})`;
const S = { all: false };

/* ---------------- rank badges: each colour of the sprite becomes one path of horizontal runs */
const RANK_SMALL = 40, cache = {};
function pxRuns(N, test){
  let d = "";
  for (let y = 0; y < N; y++) for (let x = 0; x < N;){
    const k = test(x, y); let n = 1;
    while (x+n < N && test(x+n, y) === k) n++;
    if (k) d += `M${x} ${y}h${n}v1h-${n}z`;
    x += n;
  }
  return d;
}
function sprite(i, small){
  const key = i + (small ? "s" : ""), art = window.PC_RANK_ART;
  if (cache[key]) return cache[key];
  const a = art?.tiers[i]; if (!a) return null;
  const src = small ? a.sm : a, N = small ? art.small : art.size;
  return cache[key] = { N, paths: src.pal.map((c, k) => [c, pxRuns(N, (x, y) => src.rows[y][x] === String.fromCharCode(97+k))]) };
}
function badge(t, size = 34, extra = ""){
  const sp = sprite(t.i, size <= RANK_SMALL), N = sp ? sp.N : 32;
  const body = sp ? sp.paths.map(([c, d]) => d ? `<path fill="${c}" d="${d}"/>` : "").join("") : "";
  return `<svg class="badge px ${extra}" style="--s:${size}px;--t:${tierCSS(t)}" viewBox="0 0 ${N} ${N}" shape-rendering="crispEdges" aria-label="${t.n} rank" role="img">${body}</svg>`;
}
function progressHTML(pts, i = 0){
  const t = C.tierOf(pts), n = C.nextOf(t);
  const p = n ? Math.max(0, Math.min(1, (pts - t.min) / (n.min - t.min))) : 1;
  const label = n ? `${fmt(n.min - pts)} to <em style="--t:${tierCSS(n)}">${n.n}</em>` : "Top rank";
  return `<div class="prog" style="--t:${tierCSS(t)}"><div class="bar"><i style="--p:${(p*100).toFixed(1)}%;--i:${i}"></i></div><small>${label}</small></div>`;
}

/* ---------------- Standings */
function opened(v){
  if (!C) { v.innerHTML = `<div class="panel empty">Standings can't load in this browser.</div>`; return false; }
  C.start();
  if (!C.doc) { v.innerHTML = `<div class="panel empty">Loading…</div>`; C.ready.then(() => UI().S.tab === v.id.slice(2) && render(v), e => { v.innerHTML = `<div class="panel empty">${esc(e.message)}</div>`; }); return false; }
  return true;
}
function render(v){ (v.id === "v-admin" ? renderAdmin : renderStandings)(v); }
function renderStandings(v){
  if (!opened(v)) return;
  drawn = C.doc.v;
  const doc = C.doc, R = C.board(doc), leads = doc.members.filter(m => m.staff).length;
  const given = R.reduce((s, r) => s + r.pts, 0), avg = R.length ? given / R.length : 0;
  const summary = `<div class="panel spot" style="margin-bottom:18px">
    <p class="summary"><b>${R.length} member${R.length === 1 ? "" : "s"}</b> ${R.length === 1 ? "is" : "are"} ranked this season${leads ? `, plus <b>${leads} lead${leads === 1 ? "" : "s"}</b>` : ""}. We've given out <b>${fmt(given)} elo</b> so far, about ${fmt(avg)} each.</p></div>`;
  const shown = S.all ? R : R.slice(0, 10);
  const board = `<div class="panel spot">
    <div class="panel-h"><h2>Leaderboard</h2><span class="label">${R.length} ranked</span></div>
    <div class="board">${shown.map((r, i) => { const t = C.tierOf(r.pts);
      return `<div class="row${i === 0 ? " top1" : ""}" data-sd-open="${esc(r.m.id)}" role="button" tabindex="0" style="--t:${tierCSS(t)}">
        <div class="pos num p${i+1}">${i+1}</div>${badge(t, 34, i === 0 ? "idle" : "")}
        <div class="who"><b>${esc(r.m.name)}</b><span>${t.n}</span></div>
        ${progressHTML(r.pts, i)}
        <div class="xp num">${fmt(r.pts)}<small>elo</small></div></div>`; }).join("") || `<div class="empty" style="padding:12px">Nobody is ranked yet.</div>`}</div>
    ${R.length > 10 ? `<div class="more"><button class="btn link" type="button" data-sd-all>${S.all ? "Show top 10" : `Show all ${R.length}`}</button></div>` : ""}</div>`;
  const near = R.map(r => { const t = C.tierOf(r.pts), n = C.nextOf(t); return n ? { r, t, n, need: n.min - r.pts, p: (r.pts - t.min) / (n.min - t.min) } : null; })
    .filter(Boolean).sort((a, b) => a.need - b.need).slice(0, 4);
  const nearHTML = `<div class="panel spot">
    <div class="panel-h"><h2>Next to rank up</h2></div>
    <div class="near">${near.map(x => `<button class="near-item" type="button" data-sd-open="${esc(x.r.m.id)}" style="--t:${tierCSS(x.n)}">
      <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="16"/><circle class="fg" cx="22" cy="22" r="16" style="stroke-dashoffset:${(100.5*(1-x.p)).toFixed(1)}"/></svg>
      <div class="who"><b>${esc(x.r.m.name)}</b><span>${x.t.n} → <em>${x.n.n}</em></span></div>
      <div class="need num">${fmt(x.need)}<small>to go</small></div></button>`).join("") || `<div class="empty" style="padding:12px">Everyone is at the top rank.</div>`}</div></div>`;
  const recent = doc.awards.filter(a => a.date).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  const feedHTML = recent.length ? `<div class="panel spot">
    <div class="panel-h"><h2>Recent elo</h2></div>
    <div class="feed">${recent.map(a => { const d = dParts(a.date), ents = Object.values(a.entries); return `<div>
      <span class="d">${d.m}<br>${d.d}</span><span style="min-width:0"><b>${esc(a.label)}</b><span>${ents.length} member${ents.length === 1 ? "" : "s"}</span></span>
      ${(sum => `<span class="p num"${sum < 0 ? ' style="color:var(--bad)"' : ""}>${sum < 0 ? "−" : "+"}${fmt(Math.abs(sum))}</span>`)(ents.reduce((s, x) => s + x, 0))}</div>`; }).join("")}</div></div>` : "";
  const counts = C.TIERS.map(t => ({ t, n: R.filter(r => C.tierOf(r.pts) === t).length })), maxC = Math.max(1, ...counts.map(c => c.n));
  const spread = `<div class="panel spot">
    <div class="panel-h"><h2>Rank spread</h2></div>
    <div class="spread">${counts.map((c, i) => `<div>${badge(c.t, 28)}<span class="tier-name" style="--t:${tierCSS(c.t)}">${c.t.n}</span>
      <div class="bar" style="--t:${tierCSS(c.t)};height:10px"><i style="--p:${c.n/maxC*100}%;--i:${i};--t:${tierCSS(c.t)}"></i></div>
      <b class="num sd-count">${c.n}</b></div>`).join("")}</div></div>`;
  v.innerHTML = `<div class="panel-h"><h2>Standings</h2>${doc.at ? `<span class="label">Updated ${dLabel(doc.at.slice(0, 10))}</span>` : ""}</div>`
    + summary + `<div class="grid2">${board}<div class="side">${nearHTML}${feedHTML}${spread}</div></div>`;
}
function openMember(id){
  const doc = C.doc, m = doc.members.find(x => x.id === id); if (!m) return;
  const pts = C.totals(doc).get(id) || 0, t = C.tierOf(pts), hist = C.history(doc, id);
  UI().openModal(`<div class="sd-head" style="--t:${tierCSS(t)}">${badge(t, 64, "idle")}<div><h2>${esc(m.name)}</h2><p>${t.n} · <b class="num">${fmt(pts)}</b> elo</p></div></div>
    ${progressHTML(pts)}
    <ul class="sd-hist">${hist.map(h => `<li><span>${dLabel(h.date)}</span><b>${esc(h.label)}</b><em class="num${h.p < 0 ? " neg" : ""}">${h.p < 0 ? "−" : "+"}${fmt(Math.abs(h.p))}</em></li>`).join("") || `<li class="empty">No elo yet.</li>`}</ul>
    <div class="m-foot"><button class="btn ghost" type="button" data-sd-close>Close</button></div>`);
  $("#modal [data-sd-close]").addEventListener("click", () => UI().closeModal());
}
{
  const v = $("#v-standings");
  v.addEventListener("click", e => {
    const o = e.target.closest("[data-sd-open]"); if (o) return openMember(o.dataset.sdOpen);
    if (e.target.closest("[data-sd-all]")) { S.all = !S.all; renderStandings(v); }
  });
  v.addEventListener("keydown", e => { const o = e.target.closest(".row[data-sd-open]"); if (o && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openMember(o.dataset.sdOpen); } });
}

/* ---------------- Admin: unlocked with the admin password, on this device only */
const A = { edit: null, seen: -1 };   // the award being edited; the version the page last drew
const stateText = () => !C.connected ? "Offline. Changes can't be saved." : !C.synced ? "Connecting…" : "Live for everyone";
const newId = p => p + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => (b % 36).toString(36)).join("");
function renderAdmin(v){
  if (!opened(v)) return;
  if (!C.admin){
    v.innerHTML = `<div class="panel-h"><h2>Admin</h2></div>
      <section class="panel ac-card"><form id="adUnlock"><h3>Admin password</h3>
        <div class="ac-row"><input class="input" id="adPass" type="password" autocomplete="current-password" maxlength="200" placeholder="Password" aria-label="Admin password"><button class="btn sm" type="submit">Unlock</button></div>
        <p class="ac-err" id="adErr" role="alert"></p></form></section>`;
    return;
  }
  const doc = C.doc, t = C.totals(doc), ed = A.edit && doc.awards.find(a => a.id === A.edit);
  if (A.edit && !ed) A.edit = null;
  A.seen = doc.v;
  // Like the original Award elo form: tick who gets it; everyone ticked gets "Elo each" unless their own box says otherwise.
  const vals = ed ? Object.values(ed.entries) : [], each = ed ? mostCommon(vals) : 100;
  const giving = doc.members.filter(m => !m.alumni || (ed && m.id in ed.entries));
  const [, mo, dy] = today().split("-").map(Number);
  const log = [...doc.awards].sort((a, b) => (b.date || "").localeCompare(a.date || "") || b.id.localeCompare(a.id));
  v.innerHTML = `<div class="panel-h"><h2>Admin</h2><span class="label" id="adState">${stateText()}</span><button class="btn ghost sm" type="button" data-ad="lock">Lock</button></div>
    <section class="panel ac-card"><form id="adAward"><h3>${ed ? "Edit elo" : "Give elo"}</h3>
      <div class="fields">
        <div class="field full"><label class="label" for="adLabel">Entry name</label><input class="input" id="adLabel" name="label" maxlength="80" required value="${esc(ed ? ed.label : `Week of ${mo}/${dy}`)}"></div>
        <div class="field"><label class="label" for="adDate">Date</label><input class="input" type="date" id="adDate" name="date" value="${esc(ed ? ed.date || "" : today())}"></div>
        <div class="field"><label class="label" for="adCat">Category</label><select class="input" id="adCat" name="category">${C.CATS.map(c => `<option${(ed ? ed.category : "Weekly meeting") === c ? " selected" : ""}>${c}</option>`).join("")}</select></div>
        <div class="field full"><label class="label" for="adAmt">Elo each</label><input class="input num" type="number" step="any" id="adAmt" name="amt" value="${each}">
          <div class="presets">${[100, 175, 250, 500, -100].map(x => `<button type="button" class="chip" data-ad="preset" data-v="${x}">${x < 0 ? "−" + -x : x}</button>`).join("")}</div></div>
      </div>
      <div class="ad-pickh"><span class="label">Members</span><div><button type="button" class="chip" data-ad="all">All</button><button type="button" class="chip" data-ad="none">None</button></div></div>
      <div class="picklist">${giving.map(m => { const on = ed ? m.id in ed.entries : true, own = ed && on && ed.entries[m.id] !== each ? ed.entries[m.id] : "";
        return `<label class="pick"><input type="checkbox" name="c:${esc(m.id)}"${on ? " checked" : ""}>${m.staff ? `<span></span>` : badge(C.tierOf(t.get(m.id) || 0), 24)}<span>${esc(m.name)}${m.staff ? " <i>Lead</i>" : ""}</span><input class="input num" type="number" step="any" name="e:${esc(m.id)}" value="${own}" placeholder="${each}" aria-label="Elo for ${esc(m.name)}"></label>`; }).join("")}</div>
      <div class="m-foot"><span class="sum" id="adSum"></span><div class="ac-acts">${ed ? `<button class="btn ghost sm" type="button" data-ad="cancel">Cancel</button>` : ""}<button class="btn sm" type="submit">${ed ? "Save changes" : "Give elo"}</button></div></div></form></section>
    <section class="panel ac-card"><h3>Elo log</h3>
      <ul class="ad-log">${log.map(a => { const e = Object.values(a.entries), sum = e.reduce((s, x) => s + x, 0); return `<li${a.id === A.edit ? ' class="on"' : ""}>
        <span class="d">${dLabel(a.date)}</span><div><b>${esc(a.label)}</b><span>${esc(a.category)} · ${e.length} member${e.length === 1 ? "" : "s"} · ${sum < 0 ? "−" : "+"}${fmt(Math.abs(sum))}</span></div>
        <button class="btn ghost sm" type="button" data-ad="edit" data-id="${esc(a.id)}">Edit</button><button class="btn ghost sm" type="button" data-ad="del" data-id="${esc(a.id)}">Delete</button></li>`; }).join("") || `<li class="empty">No elo given yet.</li>`}</ul></section>
    <section class="panel ac-card"><form id="adMembers"><h3>Members</h3>
      <div class="ad-members">${doc.members.map(m => `<div class="ad-mrow"><input class="input" name="n:${esc(m.id)}" maxlength="60" value="${esc(m.name)}" aria-label="Name" required>
        <span class="num">${fmt(t.get(m.id) || 0)}</span>
        <label><input type="checkbox" name="s:${esc(m.id)}"${m.staff ? " checked" : ""}> Lead</label><label><input type="checkbox" name="a:${esc(m.id)}"${m.alumni ? " checked" : ""}> Alumni</label>
        <button class="btn ghost sm" type="button" data-ad="rm" data-id="${esc(m.id)}">Remove</button></div>`).join("")}</div>
      <div class="ac-acts"><button class="btn sm" type="submit">Save members</button></div></form>
      <form class="ac-row ad-add" id="adAdd"><input class="input" id="adNew" maxlength="60" placeholder="New member's name" aria-label="New member's name" required><button class="btn ghost sm" type="submit">Add member</button></form></section>`;
  sumUp();
}
/* Every change publishes the whole standings again, signed. */
async function publish(change, done){
  try { await C.save({ ...C.doc, ...change }); if (done) UI().toast(done); }
  catch (e) { UI().toast(e.message, true); }
  render($("#v-admin"));
}
const mostCommon = list => { const n = new Map(); let best = list[0] ?? 100; for (const x of list) { n.set(x, (n.get(x) || 0) + 1); if (n.get(x) > (n.get(best) || 0)) best = x; } return best; };
/* Who is ticked, and how much each gets: their own box, or "Elo each". */
function picked(f){
  const each = Number(f.amt.value) || 0, entries = {};
  for (const c of f.querySelectorAll('input[name^="c:"]')) {
    if (!c.checked) continue;
    const id = c.name.slice(2), own = f[`e:${id}`].value.trim(), p = own === "" ? each : Number(own);
    if (p && Number.isFinite(p)) entries[id] = p;
  }
  return entries;
}
function sumUp(){
  const f = $("#adAward"); if (!f) return;
  const e = Object.values(picked(f)), tot = e.reduce((s, x) => s + x, 0);
  f.querySelectorAll('input[name^="e:"]').forEach(i => { i.placeholder = f.amt.value; });
  $("#adSum").textContent = `${e.length} member${e.length === 1 ? "" : "s"} · ${tot < 0 ? "−" : ""}${fmt(Math.abs(tot))} elo`;
}
function confirm(title, text, yes, run){
  UI().openModal(`<h2>${title}</h2><p>${text}</p><div class="m-foot"><button class="btn ghost" type="button" data-no>Cancel</button><button class="btn danger" type="button" data-yes>${yes}</button></div>`);
  $("#modal [data-no]").addEventListener("click", () => UI().closeModal());
  $("#modal [data-yes]").addEventListener("click", () => { UI().closeModal(); run(); });
}
{
  const v = $("#v-admin");
  v.addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target, doc = C.doc;
    if (f.id === "adUnlock"){
      const b = f.querySelector("button"); b.disabled = true; b.textContent = "Checking…"; $("#adErr").textContent = "";
      try { await C.unlock($("#adPass").value); render(v); }
      catch (err) { $("#adErr").textContent = err.message; b.disabled = false; b.textContent = "Unlock"; }
    } else if (f.id === "adAward"){
      const entries = picked(f);
      if (!Object.keys(entries).length) return UI().toast("Tick at least one member, with an amount that isn't 0.", true);
      const award = { id: A.edit || newId("a"), label: f.label.value.trim(), category: f.category.value, date: f.date.value || null, entries };
      const awards = A.edit ? doc.awards.map(a => a.id === A.edit ? award : a) : [...doc.awards, award];
      const n = Object.keys(entries).length, was = A.edit; A.edit = null;
      const took = Object.values(entries).every(x => x < 0);
      publish({ awards }, was ? "Saved" : `${took ? "Took elo from" : "Gave elo to"} ${n} member${n === 1 ? "" : "s"}`);
    } else if (f.id === "adMembers"){
      const members = doc.members.map(m => ({ id: m.id, name: f[`n:${m.id}`].value.trim(), ...(f[`s:${m.id}`].checked ? { staff: true } : {}), ...(f[`a:${m.id}`].checked ? { alumni: true } : {}) }));
      if (members.some(m => !m.name)) return UI().toast("Every member needs a name.", true);
      publish({ members }, "Saved");
    } else if (f.id === "adAdd"){
      const name = $("#adNew").value.trim(); if (!name) return;
      publish({ members: [...doc.members, { id: newId("m"), name }] }, `Added ${name}`);
    }
  });
  v.addEventListener("input", e => {
    if (!e.target.closest("#adAward")) return;
    // Typing someone's own amount ticks them.
    if (e.target.name?.startsWith("e:") && e.target.value !== "") e.target.closest(".pick").querySelector('input[type="checkbox"]').checked = true;
    sumUp();
  });
  v.addEventListener("change", e => { if (e.target.closest("#adAward")) sumUp(); });
  v.addEventListener("click", e => {
    const b = e.target.closest("[data-ad]"); if (!b) return;
    const act = b.dataset.ad, id = b.dataset.id, doc = C.doc;
    if (act === "lock") { C.lock(); A.edit = null; render(v); }
    else if (act === "preset") { $("#adAmt").value = b.dataset.v; sumUp(); }
    else if (act === "all" || act === "none") { v.querySelectorAll('#adAward input[name^="c:"]').forEach(c => { c.checked = act === "all"; }); sumUp(); }
    else if (act === "edit") { A.edit = id; render(v); $("#adAward").scrollIntoView({ block: "start", behavior: "smooth" }); }
    else if (act === "cancel") { A.edit = null; render(v); }
    else if (act === "del") {
      const a = doc.awards.find(x => x.id === id); if (!a) return;
      confirm("Delete this elo?", `“${esc(a.label)}” comes off every member's total.`, "Delete", () => { if (A.edit === id) A.edit = null; publish({ awards: C.doc.awards.filter(x => x.id !== id) }, "Deleted"); });
    } else if (act === "rm") {
      const m = doc.members.find(x => x.id === id); if (!m) return;
      confirm(`Remove ${esc(m.name)}?`, "Their elo comes out of the log too. To keep it, mark them Alumni instead.", "Remove", () => {
        const awards = C.doc.awards.map(a => { const entries = { ...a.entries }; delete entries[id]; return { ...a, entries }; }).filter(a => Object.keys(a.entries).length);
        publish({ members: C.doc.members.filter(x => x.id !== id), awards }, "Removed");
      });
    }
  });
}
/* Someone else's change arrives: Standings redraws; Admin redraws unless you're halfway through typing. */
let drawn = -1;
C?.watch(() => {
  const tab = UI()?.S.tab, doc = C.doc;
  if (tab === "standings" && doc && doc.v !== drawn) { drawn = doc.v; renderStandings($("#v-standings")); }
  if (tab !== "admin" || !C.admin) return;   // the password form is left alone
  const st = $("#adState"), v = $("#v-admin"), typing = v.contains(document.activeElement) && document.activeElement.matches("input,select");
  if (st) st.textContent = stateText();
  if (!st || (doc && doc.v !== A.seen && !typing)) renderAdmin(v);
});

window.PCStandingsView = { render: renderStandings };
window.PCAdminView = { render: renderAdmin };
})();
