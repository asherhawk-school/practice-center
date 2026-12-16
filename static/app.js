/* The page shell: tabs and menus, theme, the coin pill, modals, and the smaller pages (Quests, Earned cards,
   Achievements, Earn coins, Account). Courses and Practice exams live in courses.js and exams.js.
   There is no server: static/server/ answers every PC* call from this browser's saved progress. */
(() => {
"use strict";
/* ---------------- constants ---------------- */
const TAB_ORDER = ["home","standings","courses","exams","activities","quests","cards","achievements","earn","lane","account","admin"];
const STUDY_TABS = ["courses","exams"], PLAY_TABS = ["quests","cards","achievements","earn"];
const STUDY_ACTIVITIES = ["study","code","convert"];
/* Standalone pages from static/activities/, shown in an iframe. */
const ACTIVITIES = [
  { id:"study", name:"Study Room", tag:"Focus timer · earn coins", src:"static/activities/study-room.html",
    icon:'<path d="M12 21a3 3 0 0 0 3-3H9a3 3 0 0 0 3 3Z"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.6.5.9 1.2.9 1.9V16h5.4v-.3c0-.7.3-1.4.9-1.9A6 6 0 0 0 12 3Z"/><path d="M12 7.5V10l1.7 1"/>' },
  { id:"code", name:"Code Sandbox", tag:"Python, JavaScript, Java", src:"static/activities/code-sandbox.html",
    icon:'<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="m8 10-2.4 2.5L8 15M13 15h3.5"/>' },
  { id:"convert", name:"File Converter", tag:"Images, audio, video, PDFs", src:"static/activities/file-converter.html",
    icon:'<path d="M14 3H7a2 2 0 0 0-2 2v5M14 3l5 5M14 3v5h5M19 8v11a2 2 0 0 1-2 2h-5"/><path d="M3 15h7M7.5 12.5 10 15l-2.5 2.5"/>' },
  { id:"ego-checker", name:"Ego Checker", tag:"Ranked bragging battles", src:"static/activities/ego-checker.html",
    icon:'<path d="M4 18h16M5 8l4 3 3-6 3 6 4-3-2 10H7L5 8Z"/>' },
];
const actById = id => ACTIVITIES.find(a=>a.id===id) || ACTIVITIES[0];

/* ---------------- state ---------------- */
const ls = { get:k=>{ try{ return localStorage.getItem(k); }catch(e){ return null; } }, set:(k,v)=>{ try{ localStorage.setItem(k,v); }catch(e){} } };
/* `member` is whoever uses this browser; nobody signs in. */
const S = { tab:"", activity:ls.get("pc.activity") || "study", entered:new Set(), member:{ id:"me", name:"", coins:0, saved:true } };

/* ---------------- helpers ---------------- */
const $ = (s,r=document) => r.querySelector(s);
const root = document.documentElement;
const esc = s => String(s ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = n => Math.round(n).toLocaleString("en-US");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const finePointer = matchMedia("(pointer: fine)").matches;
const canVT = !!document.startViewTransition && !reduced;

function toast(msg, err){
  const box = $("#toasts");
  while (box.children.length > 2) box.firstElementChild.remove();
  const el = document.createElement("div"), dur = err ? 4200 : 2600;
  el.className = "toast"+(err?" err":""); el.textContent = msg; el.style.setProperty("--dur", dur+"ms");
  box.appendChild(el);
  setTimeout(()=>{ el.classList.add("out"); setTimeout(()=>el.remove(),420); }, dur);
}

/* ---------------- render ---------------- */
let raf = 0;
const RENDER = {
  courses: v=>window.PCCoursesView?.render(v), exams: v=>window.PCExamsView?.render(v), quests: renderQuests, cards: renderCards,
  achievements: renderAchievements, earn: renderEarn, account: renderAccount, activities: renderActivities, lane: renderLane,
  standings: v=>window.PCStandingsView?.render(v), admin: v=>window.PCAdminView?.render(v),
};
function render(){ cancelAnimationFrame(raf); raf = requestAnimationFrame(doRender); }
function doRender(){
  cancelAnimationFrame(raf);
  const v = $("#v-"+S.tab); if (!v) return;
  v.classList.toggle("enter", !S.entered.has(S.tab));
  S.entered.add(S.tab);
  RENDER[S.tab]?.(v);
}
/* Loads one page's data when it opens, at most every `every` ms: {data, at, loading, err}. */
function source(tab, every, get, onData){
  const s = { data:null, at:0, loading:false, err:"" };
  s.load = force => {
    if (s.loading || (!force && s.data && Date.now() - s.at < every)) return;
    s.loading = true;
    get().then(d=>{ s.data = d; s.err = ""; onData?.(d); }).catch(e=>{ s.err = e.message || "Couldn't load this page."; })
      .finally(()=>{ s.loading = false; s.at = Date.now(); if (S.tab === tab) render(); });
  };
  s.empty = () => `<div class="panel empty">${s.err ? esc(s.err) : "Loading…"}</div>`;
  return s;
}

/* ---------------- Play → Quests
   Three daily and three weekly quests, counted from the progress saved here. Claiming flies coins from the card to #coinPill. */
const Q = source("quests", 5000, ()=>PCQuests.get(), d=>setCoins(d.coins));
Q.busy = "";
const qsLeft = ts => {
  const s = Math.max(0, ts - Date.now()/1000), d = Math.floor(s/86400), h = Math.floor(s%86400/3600), m = Math.floor(s%3600/60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
};
const qsCoin = ()=>{ const s = $("#coinPill .coin-ico"); return s ? s.outerHTML : ""; };
/* The coin icon's animation (styles in site.css): frame 1 at rest, frames 2–8 for 0.1 s each from 1.2 s
   into every 2 s cycle, frame 1 again at 1.9 s, glints at 1.85 s and 1.95 s. A timer switches the frame on every
   .coin-ico (copies included) and each glint is a one-shot 0.4 s Web Animation, so between those moments nothing
   runs; as CSS animations on SVG parts they restyled the page every frame. */
const COIN_EVENTS = [1200,1300,1400,1500,1600,1700,1800,1850,1900,1950];
const COIN_GLINT = [{opacity:0,transform:"scale(.3)",easing:"ease-out"},{opacity:1,transform:"scale(1)",offset:.3,easing:"ease-out"},{opacity:0,transform:"scale(.5)"}];
const coinFrame = p => p < 1200 || p >= 1900 ? "1" : String(2 + Math.min(6, Math.floor((p - 1200) / 100)));
(function coinTick(t0){
  if (reduced) return;
  const tick = ()=>{
    const p = (performance.now() - t0) % 2000;
    if (!document.hidden){
      const f = coinFrame(p), glint = p >= 1850 && p < 1900 ? ".cs-glint:not(.cs-glint2)" : p >= 1950 ? ".cs-glint2" : "";
      document.querySelectorAll(".coin-ico").forEach(c=>{
        if (c.dataset.f !== f) c.dataset.f = f;
        if (glint) c.querySelector(glint)?.animate(COIN_GLINT, {duration:400});
      });
    }
    // Next event from the clock, not a fixed delay, so a late (or throttled) timer never drifts.
    const next = COIN_EVENTS.find(e => e > p + 5) ?? COIN_EVENTS[0] + 2000;
    setTimeout(tick, next - p);
  };
  tick();
})(performance.now());
function qsCard(kind, q){
  const done = q.progress >= q.goal, pct = Math.round(100*q.progress/q.goal), id = `${kind}:${q.id}`;
  return `<div class="qs-card${q.claimed ? " is-claimed" : done ? " is-done" : ""}">
    <div class="qs-top"><b>${esc(q.title)}</b><span class="qs-rew">+${q.coins}${qsCoin()}</span></div>
    <div class="qs-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${q.goal}" aria-valuenow="${q.progress}"><i style="width:${pct}%"></i></div>
    <div class="qs-foot"><span>${q.progress} / ${q.goal}${q.goal >= 60 && /^study/.test(q.id) ? " min" : ""}</span>
      ${q.claimed ? `<span class="qs-got">✓ Claimed</span>`
        : done ? `<button class="btn mag sm" data-qs-claim="${esc(id)}" ${Q.busy === id ? "disabled" : ""}>${Q.busy === id ? "Claiming…" : "Claim"}</button>` : ""}</div></div>`;
}
function qsStreak(st, rule){
  // A week of days at a time; every day pays coins.
  const cycle = 7, base = Math.floor(Math.max(0, st.n - (st.today ? 1 : 0)) / cycle) * cycle;
  const cells = Array.from({length:cycle}, (_, i)=>{
    const n = base + i + 1, got = n <= st.n && (st.today || n < st.next);
    return `<div class="qs-day${got ? " got" : ""}${n === st.next && !st.today ? " next" : ""}"><small>Day ${n}</small>+${Math.min(rule.step*n, rule.max)}</div>`;
  }).join("");
  return `<div class="panel qs-streak"><div class="qs-sh"><b>Daily streak · ${st.n} day${st.n === 1 ? "" : "s"}</b>
    <span>${st.today ? "Today counted. Come back tomorrow." : "Claim a daily quest to keep it going."}</span></div>
    <div class="qs-days">${cells}</div></div>`;
}
function renderQuests(v){
  Q.load();
  const head = `<div class="panel-h"><h2>Quests</h2></div>`, d = Q.data;
  if (!d){ v.innerHTML = head + Q.empty(); return; }
  const b = d.bonus;
  v.innerHTML = head + qsStreak(d.streak, d.streak_rule) + `
    <div class="qs-sec"><div class="qs-sh"><b>Daily</b><span>New in ${qsLeft(d.day.ends)}</span></div>
      <div class="qs-grid">${d.day.quests.map(q=>qsCard("day", q)).join("")}</div></div>
    <div class="qs-sec"><div class="qs-sh"><b>Weekly</b><span>New in ${qsLeft(d.week.ends)}</span></div>
      <div class="qs-grid">${d.week.quests.map(q=>qsCard("week", q)).join("")}</div>
      <div class="qs-bonus${b.claimed ? " is-claimed" : ""}"><b>Weekly bonus</b>
        <span>${b.claimed ? `✓ +${b.coins} coins claimed` : `Claim every weekly for +${b.coins} coins · ${b.done} / ${d.week.quests.length}`}</span></div></div>`;
}
/* Payout: coins burst from the button, fly to the header pill and tick it up as they land. */
function qsFly(a, gain, start){
  const pill = $("#coinPill"), ico = qsCoin();
  if (!gain || reduced || !pill || !ico || !a){ setCoins(start + gain); return; }
  const t = pill.querySelector(".coin-ico").getBoundingClientRect();
  const n = Math.min(14, Math.max(5, Math.round(gain/8))), x0 = a.left + a.width/2, y0 = a.top + a.height/2;
  let landed = 0;
  for (let i = 0; i < n; i++){
    const c = document.createElement("i");
    c.className = "qs-fly"; c.innerHTML = ico; document.body.appendChild(c);
    const ang = Math.random()*Math.PI*2, r = 30 + Math.random()*40;
    const bx = Math.cos(ang)*r, by = Math.sin(ang)*r - 20, tx = t.left + t.width/2 - x0, ty = t.top + t.height/2 - y0;
    c.style.left = x0 + "px"; c.style.top = y0 + "px";
    const anim = c.animate([
      { transform:"translate(-50%,-50%) scale(.4)", opacity:0 },
      { transform:`translate(calc(-50% + ${bx}px),calc(-50% + ${by}px)) scale(1.15)`, opacity:1, offset:.3 },
      { transform:`translate(calc(-50% + ${bx}px),calc(-50% + ${by}px)) scale(1)`, opacity:1, offset:.42 },
      { transform:`translate(calc(-50% + ${tx}px),calc(-50% + ${ty}px)) scale(.6)`, opacity:1 },
    ], { duration:900 + i*45, delay:i*35, easing:"cubic-bezier(.5,0,.75,.4)", fill:"forwards" });
    anim.onfinish = ()=>{
      c.remove(); landed++;
      if (held) setCoins(start + Math.round(gain*landed/n));   // a slow flight never overwrites the settled balance
      pill.classList.remove("qs-bump"); void pill.offsetWidth; pill.classList.add("qs-bump");
    };
  }
}
/* One "+N" over the question, at a random spot inside `box` (kept on screen). */
function rewardPop(box, html, cls){
  const el = document.createElement("div"); el.className = "rw-pop " + cls; el.innerHTML = html;
  el.style.visibility = "hidden"; document.body.appendChild(el);
  const w = el.offsetWidth, h = el.offsetHeight, pad = 12;
  const L = Math.max(box.left, 0) + pad, T = Math.max(box.top, 0) + pad;
  const Rt = Math.min(box.right, innerWidth) - pad - w, B = Math.min(box.bottom, innerHeight) - pad - h;
  const x = Rt > L ? L + Math.random()*(Rt - L) : (L + Rt)/2;
  const y = B > T ? T + Math.random()*(B - T) : (T + B)/2;
  el.style.left = x + "px"; el.style.top = y + "px"; el.style.visibility = "";
  const rot = (Math.random()*14 - 7).toFixed(1);
  el.animate(reduced ? [{opacity:0},{opacity:1,offset:.15},{opacity:1,offset:.75},{opacity:0}] : [
    { transform:`scale(.2) rotate(${rot}deg)`, opacity:0 },
    { transform:`scale(1.3) rotate(${rot}deg)`, opacity:1, offset:.12 },
    { transform:`scale(1) rotate(${rot}deg)`, opacity:1, offset:.22 },
    { transform:`translateY(-10px) scale(1) rotate(${rot}deg)`, opacity:1, offset:.7 },
    { transform:`translateY(-30px) scale(.9) rotate(${rot}deg)`, opacity:0 },
  ], { duration:1300, easing:"ease-out", fill:"forwards" }).onfinish = ()=>el.remove();
  return el.getBoundingClientRect();
}
/* A course answer's payout: the coins pop up over the question card, then fly to the header. */
function courseReward(box, coins){
  if (!(coins > 0)) return;
  const start = S.member.coins;
  holdCoins(2200);
  if (!box){ setCoins(start + coins); return; }
  const c = rewardPop(box, `+${fmt(coins)}${qsCoin()}`, "coins");
  setTimeout(()=>qsFly(c, coins, start), reduced ? 0 : 280);
}
async function questClaim(btn){
  const [kind, quest] = btn.dataset.qsClaim.split(":");
  if (Q.busy) return;
  // Gray the card out at once; the answer only adds the coin flight (or puts the card back on error).
  const from = btn.getBoundingClientRect(), q = Q.data?.[kind]?.quests.find(x=>x.id === quest), start = S.member.coins;
  Q.busy = btn.dataset.qsClaim;
  if (q){ q.claimed = true; renderQuests($("#v-quests")); }
  try {
    const d = await PCQuests.claim(kind, quest);
    holdCoins(1800);
    qsFly(from, d.paid.reduce((s, p)=>s + (p.coins||0), 0), start);
    Q.data = d; Q.at = Date.now();
    const streak = d.paid.find(p=>p.kind === "streak");
    if (streak) toast(`Streak day ${streak.streak}${streak.coins ? ` · +${streak.coins} coins` : ""}`);
  } catch(e){ if (q) q.claimed = false; toast(e.message || "Couldn't claim that.", true); Q.load(true); }
  Q.busy = "";
  renderQuests($("#v-quests"));
}
document.addEventListener("click", e=>{ const c = e.target.closest("[data-qs-claim]"); if (c) questClaim(c); });

/* ---------------- Play → Earned cards
   One card per course unit (every topic green) and one per course. Only studying earns them. */
const CARDS = source("cards", 5000, ()=>PCStudyCards.get());
const FONT = {
  A: ".#./#.#/###/#.#/#.#", B: "##./#.#/##./#.#/##.", C: ".##/#../#../#../.##", D: "##./#.#/#.#/#.#/##.", E: "###/#../##./#../###",
  F: "###/#../##./#../#..", G: ".##/#../#.#/#.#/.##", H: "#.#/#.#/###/#.#/#.#", I: "###/.#./.#./.#./###", J: "..#/..#/..#/#.#/.#.",
  K: "#.#/#.#/##./#.#/#.#", L: "#../#../#../#../###", M: "#.#/###/###/#.#/#.#", N: "##./#.#/#.#/#.#/#.#", O: ".#./#.#/#.#/#.#/.#.",
  P: "##./#.#/##./#../#..", Q: ".#./#.#/#.#/##./.##", R: "##./#.#/##./#.#/#.#", S: ".##/#../.#./..#/##.", T: "###/.#./.#./.#./.#.",
  U: "#.#/#.#/#.#/#.#/###", V: "#.#/#.#/#.#/#.#/.#.", W: "#.#/#.#/###/###/#.#", X: "#.#/#.#/.#./#.#/#.#", Y: "#.#/#.#/.#./.#./.#.",
  Z: "###/..#/.#./#../###", 0: "###/#.#/#.#/#.#/###", 1: ".#./##./.#./.#./###", 2: "##./..#/.#./#../###", 3: "##./..#/.#./..#/##.",
  4: "#.#/#.#/###/..#/..#", 5: "###/#../##./..#/##.", 6: ".##/#../###/#.#/###", 7: "###/..#/..#/.#./.#.", 8: "###/#.#/###/#.#/###",
  9: "###/#.#/###/..#/##.", "?": "###/..#/.#./.../.#.",
};
/* The unit's number, or the course's code, stamped on a 16×16 tile in the course's colour. */
function cardArt(text, s){
  const g = Array.from({length:16}, (_, y)=>Array.from({length:16}, (_, x)=>
    (x === 0 || x === 15) && (y === 0 || y === 15) ? "." : x === 0 || y === 0 || x === 15 || y === 15 ? "#" : "-"));
  const glyphs = [...text.toUpperCase()].map(c=>(FONT[c] || FONT["?"]).split("/")), x0 = Math.floor((16 - (glyphs.length*4 - 1)*s)/2), y0 = s === 2 ? 3 : 5;
  glyphs.forEach((gl, i)=>gl.forEach((row, gy)=>[...row].forEach((c, gx)=>{
    if (c === "#") for (let a = 0; a < s; a++) for (let b = 0; b < s; b++) if (g[y0 + gy*s + a]?.[x0 + (i*4 + gx)*s + b]) g[y0 + gy*s + a][x0 + (i*4 + gx)*s + b] = "#";
  })));
  let r = "";
  g.forEach((row, y)=>{ for (let x = 0; x < 16;){ const c = row[x]; let n = 1; while (row[x + n] === c) n++;
    if (c !== ".") r += `<rect x="${x}" y="${y}" width="${n}" height="1" fill="currentColor"${c === "-" ? ` opacity=".22"` : ""}/>`; x += n; } });
  return `<svg viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">${r}</svg>`;
}
function cardFace(c, u){
  const mark = u ? String(u.num) : (c.code || c.name).replace(/^AP\s+/i, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 3) || "?", it = u || c.course;
  const left = u ? `${u.green} / ${u.topics} topics green` : `${c.units.filter(x=>x.at).length} / ${c.units.length} units`;
  return `<div class="cd${it.at ? it.foil ? " foil" : "" : " is-locked"}${u ? "" : " is-course"}" style="--cc:${esc(c.color || "#ff7a59")}">
    <div class="cd-art">${cardArt(mark, u && mark.length < 3 ? 2 : 1)}</div>
    <div class="cd-cap"><b title="${esc(u ? u.title : c.name)}">${esc(u ? u.title : c.name)}</b><span>${it.at ? it.foil ? "Foil" : "Earned" : left}</span></div></div>`;
}
function renderCards(v){
  CARDS.load();
  const d = CARDS.data, all = d ? d.courses.flatMap(c=>[...c.units, c.course]) : [];
  v.innerHTML = `<div class="panel-h"><h2>Earned cards</h2>${d ? `<span class="label">${all.filter(x=>x.at).length} / ${all.length}</span>` : ""}</div>` + (!d ? CARDS.empty()
    : d.courses.map(c=>`<section class="cd-sec"><div class="qs-sh"><b>${esc(c.name)}</b><span>${c.units.filter(u=>u.at).length} / ${c.units.length} units</span></div>
      <div class="cd-grid">${c.units.map(u=>cardFace(c, u)).join("")}${cardFace(c, null)}</div></section>`).join(""));
}

/* ---------------- Play → Achievements: study milestones, each paid once. Opening the page grants anything newly reached. */
const ACV = source("achievements", 5000, ()=>PCAchievements.get());
const ACV_ICON = { first_steps:["book","#4d8fe0"], bookworm1:["hourglass","#e09a3a"], bookworm2:["hourglass","#e09a3a"],
  bookworm3:["hourglass","#e09a3a"], on_a_roll:["calendar","#3f9d8f"], unbroken:["flag","#8f6ee8"], rainbow_foil:["star","#d9a032"],
  doctorate:["medal","#c0563f"], unit_collector:["medal","#4d8fe0"], exam_ready:["test","#3f9d8f"], unit_tester:["test","#5b6bd6"] };
function renderAchievements(v){
  ACV.load();
  const head = n => `<div class="panel-h"><h2>Achievements</h2>${n || ""}</div>`;
  if (!ACV.data){ v.innerHTML = head() + ACV.empty(); return; }
  const items = ACV.data.items, done = items.filter(i=>i.at);
  const card = i => {
    const pct = Math.round(100 * Math.min(i.progress, i.goal) / i.goal), [n, c] = ACV_ICON[i.id] || ["star", "#7d8ea3"];
    return `<div class="panel acv-card${i.at ? " is-done" : ""}">${erIcon(n, c, !!i.at)}
      <div class="acv-t"><b>${esc(i.name)}</b><span>${esc(i.rule)}</span><em>+${erN(i.coins)} coins</em></div>
      <div class="acv-foot">${i.at ? `<span class="acv-when">${new Date(i.at*1000).toLocaleDateString(undefined, {month:"short", day:"numeric", year:"numeric"})}</span>`
        : `<div class="acv-bar" role="img" aria-label="${i.progress} of ${i.goal}"><i style="width:${pct}%"></i></div><span class="acv-n">${erN(i.progress)} / ${erN(i.goal)}</span>`}</div></div>`;
  };
  v.innerHTML = `<section class="acv">${head(`<span class="label">${done.length} / ${items.length}</span>`)}
    <div class="acv-grid">${[...done, ...items.filter(i=>!i.at)].map(card).join("")}</div></section>`;
}

/* ---------------- Play → Earn coins: every way to earn them, with today's progress, and what they buy. */
const EARN = source("earn", 5000, ()=>Promise.all([PCEarn.get(), PCEarn.me()]).then(([rates, me])=>({ ...rates, me })));
const erN = n => Number(n || 0).toLocaleString();
const erRange = list => {
  const c = list.map(q=>q.coins).filter(x=>x > 0), lo = Math.min(...c), hi = Math.max(...c);
  return !c.length ? "" : lo === hi ? erN(lo) : `${erN(lo)}–${erN(hi)}`;
};
const erLeft = ts => `<span data-er-left="${ts}">${qsLeft(ts)}</span>`;
/* 12×12 pixel icons: O outline, W paper, Y/T/U gold, and A/L/B the row's colour
   (plain, light, dark). Drawn as one rect per run, crisp, like the rank badges. */
const ER_PX = { O:"#1e1018", W:"#f4f1ea", Y:"#f4e8b0", T:"#e09a3a", U:"#9a5a2a", A:"currentColor",
  L:"color-mix(in srgb,currentColor 55%,#fff)", B:"color-mix(in srgb,currentColor 60%,#1e1018)" };
const ER_ART = {
  flag:[".OO.........",".OWOOOOOOOO.",".OWOLLLLLLO.",".OWOAAAAAO..",".OWOAAAAO...",".OWOAAAAAO..",".OWOBBBBBBO.",".OWOOOOOOOO.",".OWO........",".OWO........","OOWOO.......","OOOOO......."],
  hourglass:[".OOOOOOOOOO.",".OUTTTTTTUO.","..OWWWWWWO..","..OWTTTTWO..","...OWTTWO...","....OWWO....","....OWWO....","...OWWTWO...","..OWWTTWWO..","..OWTTTTWO..",".OUTTTTTTUO.",".OOOOOOOOOO."],
  test:["..OOOOOOO...","..OWWWWWOO..","..OWWWWWOWO.","..OWWWWWOOOO","..OWLLLWWWWO","..OWWWWWWWWO","..OWLLLLLWWO","..OWWWWWWAWO","..OWWWWWAWWO","..OWAWWAWWWO","..OWWAAWWWWO","..OOOOOOOOOO"],
  book:["..OOOOOOOOO.",".OAAAAAAAAAO",".OALLLLLLLAO",".OAAAAAAAAAO",".OAALLLLLAAO",".OAAAAAAAAAO",".OAAAAAAAAAO",".OBAAAAAAAAO",".OBOOOOOOOOO",".OBWWWWWWWWO",".OBOOOOOOOOO","..OOOOOOOOO."],
  gear:["....OOOO....","..O.OAAO.O..",".OAOOAAOOAO.","..OAAAAAAO..",".OOAAOOAAOO.","OAAAO..OAAAO","OAAAO..OAAAO",".OOAAOOAAOO.","..OAAAAAAO..",".OAOOAAOOAO.","..O.OAAO.O..","....OOOO...."],
  calendar:["..OO....OO..","OOAOOOOOOAOO","OAAAAAAAAAAO","OBBBBBBBBBBO","OWWWWWWWWWWO","OWLWLWLWLWWO","OWWWWWWWWWWO","OWLWLWAAWWWO","OWWWWWAAWWWO","OWLWLWWWWWWO","OWWWWWWWWWWO","OOOOOOOOOOOO"],
  star:[".....OO.....","....OYYO....","....OYTO....","OOOOOYTOOOOO","OYYYYYTTTTTO",".OYYYYTTTTO.","..OYYYTTTO..","..OYYTTTTO..",".OYYTOOTTTO.",".OYTO..OTTO.","OYTO....OTUO","OOO......OOO"],
  lantern:["....OOOO....","....O..O....","..OOOOOOOO..","..OAAAAAAO..","..OYYYYYYO..","..OYYTTYYO..","..OYTWWTYO..","..OYTWWTYO..","..OYYTTYYO..","..OAAAAAAO..","..OBBBBBBO..","..OOOOOOOO.."],
  medal:["OOO......OOO","OLAO....OABO",".OLAO..OABO.","..OLAOOABO..","...OOOOOO...","..OYYYYYTO..",".OYYTTTTTUO.",".OYTTWTTTUO.",".OYTTWTTTUO.",".OYTTTTTTUO.","..OTUUUUUO..","...OOOOOO..."],
};
const erArt = {};
function erIcon(name, color, done){
  const key = name + "|" + color;
  if (!erArt[key]){
    let r = "";
    (ER_ART[name] || []).forEach((row, y)=>{
      for (let x = 0; x < row.length;){
        const c = row[x]; let n = 1;
        while (row[x + n] === c) n++;
        if (c !== ".") r += `<rect x="${x}" y="${y}" width="${n}" height="1" style="fill:${ER_PX[c]}"/>`;
        x += n;
      }
    });
    erArt[key] = `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true" style="color:${color}">${r}</svg>`;
  }
  return `<span class="er-ic" style="--ic:${color}">${erArt[key]}${done ? `<span class="er-tick" role="img" aria-label="Done">✓</span>` : ""}</span>`;
}
/* One list row: icon, title, a short line (with any countdown), an optional progress bar and the reward.
   The whole row is the link: `go` a view, `act` an activity. */
function erRow({icon, color, title, sub, rew, go, act, done, hot, prog}){
  const bar = prog && prog[1] > 0 ? `<span class="er-bar"><i style="width:${Math.min(100, Math.round(100 * prog[0] / prog[1]))}%"></i></span>` : "";
  return `<button class="er-row${done ? " is-done" : ""}${hot && !done ? " is-hot" : ""}" type="button" ${act ? `data-activity="${act}"` : `data-goto="${go}"`}>
    ${erIcon(icon, color, done)}
    <span class="er-t"><b>${title}</b>${sub ? `<small>${sub}</small>` : ""}${bar}</span>
    ${rew ? `<span class="qs-rew er-rew">${rew}</span>` : "<span></span>"}
    <svg class="er-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></button>`;
}
/* The day at a glance: coins earned today and one segment per daily source. */
function erToday(d, me){
  const segs = [...Array.from({length: me.quests.day.total}, (_, i)=>["Daily quest", i < me.quests.day.claimed]),
    ["Study Room", me.study.points >= d.study.daily_points_max], ["File Converter", me.convert.today >= d.convert.daily_max]];
  const n = segs.filter(s=>s[1]).length, full = n === segs.length;
  return `<div class="panel er-today${full ? " is-full" : ""}">
    <div class="er-sum"><span class="er-big"><b data-er-count="${me.earned_today}">${erN(me.earned_today)}</b>${qsCoin()}</span><small>earned today</small></div>
    <div class="er-check"><div class="er-segs" role="img" aria-label="${n} of ${segs.length} done today">${segs.map(s=>`<i class="${s[1] ? "on" : ""}" title="${s[0]}"></i>`).join("")}</div>
      <small>${full ? "<b>All done today</b>" : `<b>${n} / ${segs.length}</b> done today`} · resets in ${erLeft(me.day_ends)}</small></div></div>`;
}
/* First open per page load: count the day's coins up and pop a few coins out of the number. */
let erBurstDone = false;
function erBurst(v){
  const el = v.querySelector("[data-er-count]"), n = +(el?.dataset.erCount || 0);
  if (!el || erBurstDone || n <= 0) return;
  erBurstDone = true;
  if (reduced) return;
  const t0 = performance.now(), dur = 900;
  const step = t=>{ const k = Math.min(1, (t - t0) / dur); el.textContent = erN(Math.round(n * (1 - Math.pow(1 - k, 3)))); if (k < 1 && el.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step);
  const box = el.parentElement, ico = qsCoin();
  for (let i = 0; i < 9; i++){
    const a = -Math.PI / 2 + (i - 4) * 0.33, r = 46 + (i % 3) * 14;
    const s = document.createElement("span");
    s.className = "er-pop"; s.innerHTML = ico;
    s.style.cssText = `--dx:${Math.round(Math.cos(a) * r * 1.6)}px;--dy:${Math.round(Math.sin(a) * r)}px;--d:${i * 45}ms`;
    s.addEventListener("animationend", ()=>s.remove());
    box.appendChild(s);
  }
}
setInterval(()=>{
  if (S.tab !== "earn" || document.hidden) return;
  let rolled = false;
  document.querySelectorAll("#v-earn [data-er-left]").forEach(el=>{ const ts = +el.dataset.erLeft; if (ts * 1000 <= Date.now()) rolled = true; el.textContent = qsLeft(ts); });
  if (rolled) EARN.load(true);
}, 30000);
function renderEarn(v){
  EARN.load();
  const head = `<div class="panel-h"><h2>Earn coins</h2></div>`, d = EARN.data;
  if (!d){ v.innerHTML = head + EARN.empty(); return; }
  const me = d.me, coin = qsCoin(), plus = n => `+${typeof n === "string" ? n : erN(n)}${coin}`, st = d.study, q = d.quests, dq = me.quests;
  const questSub = w => (w.ready ? `${w.ready} ready to claim` : `${w.claimed} / ${w.total} claimed`);
  const today = [
    erRow({icon:"flag", color:"#8f6ee8", title:"Daily quests", rew:plus(erRange(q.daily)), go:"quests", done:dq.day.claimed >= dq.day.total, hot:dq.day.ready > 0, prog:[dq.day.claimed, dq.day.total],
      sub:questSub(dq.day) + (dq.streak ? ` · ${dq.streak}-day streak` : "") + ` · new in ${erLeft(dq.day.ends)}`}),
    erRow({icon:"hourglass", color:"#e09a3a", title:"Study Room", rew:plus(st.points_per_5), act:"study", done:me.study.points >= st.daily_points_max, prog:[me.study.points, st.daily_points_max],
      sub:`Per 5 minutes · ${erN(me.study.points)} / ${erN(st.daily_points_max)} coins today`}),
    erRow({icon:"book", color:"#4d8fe0", title:"Course questions", go:"courses", sub:"Coins for getting questions right over time"}),
    erRow({icon:"gear", color:"#7d8ea3", title:"File Converter", rew:plus(d.convert.coins), act:"convert", done:me.convert.today >= d.convert.daily_max, prog:[me.convert.today, d.convert.daily_max],
      sub:`Per file · ${erN(me.convert.today)} / ${erN(d.convert.daily_max)} today`}),
  ];
  const week = [erRow({icon:"flag", color:"#5b6bd6", title:"Weekly quests", rew:plus(erRange(q.weekly)), go:"quests", done:dq.week.claimed >= dq.week.total, hot:dq.week.ready > 0, prog:[dq.week.claimed, dq.week.total],
    sub:questSub(dq.week) + ` · new in ${erLeft(dq.week.ends)}`})];
  const anytime = [
    erRow({icon:"test", color:"#3f9d8f", title:"Practice exams", rew:plus(d.exams.coins), go:"exams", sub:`First finish of each exam · unit tests +${erN(d.exams.unit)}`}),
    erRow({icon:"medal", color:"#c0563f", title:"Achievements", rew:`up to ${plus(d.ach)}`, go:"achievements", sub:`${me.ach.got} / ${me.ach.total} earned`, prog:[me.ach.got, me.ach.total]}),
  ];
  const spend = [erRow({icon:"lantern", color:"#d9824a", title:"Lantern Lane", rew:`from ${erN(d.lane_from)}${coin}`, go:"lane", sub:"Furnish your room"})];
  const sec = (name, rows) => `<div class="qs-sec"><div class="qs-sh"><b>${name}</b></div><div class="er-list">${rows.join("")}</div></div>`;
  v.innerHTML = head + erToday(d, me) + sec("Today", today) + sec("This week", week) + sec("Anytime", anytime) + sec("Spend coins", spend);
  erBurst(v);
}

/* ---------------- Account: your name, and the file that carries your progress to another browser */
const SYNC_TEXT = { saved:"Saved to your account", saving:"Saving…", offline:"Connecting… Progress is safe in this browser.", off:"" };
function renderAccount(v){
  const m = S.member, who = PCAccount.user;
  v.innerHTML = `<div class="panel-h"><h2>Account</h2></div>
    ${who ? `<section class="panel ac-card ac-in"><div><h3>${esc(who)}</h3><p id="acSync">${SYNC_TEXT[PCAccount.status]}</p></div><button class="btn ghost sm" type="button" data-ac="out">Sign out</button></section>`
    : `<section class="panel ac-card"><form id="acSign"><h3>Sign in</h3>
      <p>An account keeps your progress on every device you sign in on. A forgotten password can't be reset.</p>
      <div class="ac-row"><input class="input" id="acUser" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" placeholder="Username" aria-label="Username">
        <input class="input" id="acPass" name="password" type="password" autocomplete="current-password" maxlength="100" placeholder="Password" aria-label="Password"></div>
      <p class="ac-err" id="acErr" role="alert"></p>
      <div class="ac-acts"><button class="btn sm" type="submit" value="in">Sign in</button><button class="btn ghost sm" type="submit" value="up">Create account</button></div></form></section>`}
    <section class="panel ac-card"><form class="ac-row" id="acNick"><label for="acNameIn">Nickname</label><input class="input" id="acNameIn" maxlength="16" autocomplete="off" value="${esc(m.name || "")}" placeholder="Not your real name"><button class="btn sm" type="submit">Save</button></form></section>
    <section class="panel ac-card"><h3>Your progress</h3>
      <p>${m.saved === false ? "This browser isn't letting the site save, so progress is lost when you close the page." : who ? "Kept in this browser and in your account. Code Sandbox programs stay in this browser." : "Saved in this browser only. Clearing the browser's site data erases it."}</p>
      <div class="ac-acts"><button class="btn sm" type="button" data-ac="export">Download backup</button><button class="btn ghost sm" type="button" data-ac="import">Restore from a backup</button>
        <button class="btn danger sm" type="button" data-ac="reset">Erase everything</button></div>
      <input type="file" id="acFile" accept="application/json,.json" hidden></section>`;
}
PCAccount.watch(st=>{ const el = $("#acSync"); if (el) el.textContent = SYNC_TEXT[st]; });
// Another device added progress: the pages that only show numbers redraw. A question or an exam is left alone.
addEventListener("pc-synced", ()=>{ if (["quests","cards","achievements","earn"].includes(S.tab)) render(); PCMe.get().then(m=>{ S.member.name = m.name; syncAccount(); }); });
/* Replacing the saved progress reloads the page, so no view keeps old numbers. */
function confirmReplace(title, text, yes, run){
  openModal(`<h2>${title}</h2><p>${text}</p><div class="m-foot"><button class="btn ghost" type="button" data-no>Cancel</button><button class="btn danger" type="button" data-yes>${yes}</button></div>`);
  $("#modal [data-no]").addEventListener("click", closeModal);
  $("#modal [data-yes]").addEventListener("click", ()=>run().then(()=>location.reload()).catch(e=>{ closeModal(); toast(e.message || "That didn't work.", true); }));
}
{
  const v = $("#v-account");
  v.addEventListener("submit", async e=>{
    e.preventDefault();
    if (e.target.id === "acNick") return PCMe.rename($("#acNameIn").value).then(m=>{ S.member.name = m.name; syncAccount(); render(); toast("Saved"); }).catch(err=>toast(err.message, true));
    const up = e.submitter?.value === "up", btns = e.target.querySelectorAll("button"), label = e.submitter?.textContent;
    btns.forEach(b=>{ b.disabled = true; }); if (e.submitter) e.submitter.textContent = "One moment…"; $("#acErr").textContent = "";
    try { await PCAccount[up ? "signUp" : "signIn"]($("#acUser").value, $("#acPass").value); location.reload(); }
    catch (err) { $("#acErr").textContent = err.message; btns.forEach(b=>{ b.disabled = false; }); if (e.submitter) e.submitter.textContent = label; }
  });
  v.addEventListener("click", async e=>{
    const act = e.target.closest("[data-ac]")?.dataset.ac;
    if (act === "export"){
      const doc = await PCMe.backup(), a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(doc)], { type:"application/json" }));
      a.download = `practice-center-${new Date().toISOString().slice(0,10)}.json`; a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href), 5000);
    } else if (act === "import") $("#acFile").click();
    else if (act === "reset") confirmReplace("Erase everything?", `Coins, cards, answers and Lantern Lane furniture are deleted ${PCAccount.user ? "here, from your account and from every device signed in to it" : "from this browser"}. There is no undo.`, "Erase", ()=>PCMe.reset().then(()=>PCAccount.replace()));
    else if (act === "out") confirmReplace("Sign out?", "Your progress leaves this browser and stays in your account.", "Sign out", ()=>PCAccount.signOut(()=>PCMe.reset()));
  });
  v.addEventListener("change", async e=>{
    if (e.target.id !== "acFile" || !e.target.files[0]) return;
    const text = await e.target.files[0].text(); e.target.value = "";
    let doc = null; try { doc = JSON.parse(text); } catch (err) {}
    if (!doc) return toast("That isn't a Practice Center backup.", true);
    confirmReplace("Restore this backup?", `It replaces the progress saved ${PCAccount.user ? "in your account" : "in this browser"}.`, "Restore", ()=>PCMe.restore(doc).then(()=>PCAccount.replace()));
  });
}
function syncAccount(){ $("#authLabel").textContent = PCAccount.user || S.member.name || "Account"; }

/* ---------------- activities ---------------- */
function renderActivities(v){
  const a = actById(S.activity), frame = v.querySelector(".act-frame")?.contentWindow;
  if (v.dataset.activity === a.id) return;   // keep a running timer or program alive
  // Removing an iframe may not fire its pagehide, so tell the open one to save first.
  try {
    if (v.dataset.activity === "study") frame.postMessage({ type:"pc-study-stop" }, location.origin);
    if (v.dataset.activity === "code") frame.PCCodeFlush?.();
  } catch (e) {}
  v.dataset.activity = a.id;
  v.innerHTML = `<iframe class="act-frame" src="${esc(a.src)}" title="${esc(a.name)}" allow="clipboard-write"></iframe>`;
}
/* Lantern Lane is its own tab. The frame is made once and kept, so switching tabs doesn't reset a room or a timer. */
function renderLane(v){
  if (!v.querySelector(".act-frame")) v.innerHTML = `<iframe class="act-frame" src="static/activities/lantern-lane.html" title="Lantern Lane"></iframe>`;
}

/* ---------------- modals (grow out of the point that opened them) ---------------- */
let lastPointer = null;
function openModal(html){
  const md = $("#modal"); clearTimeout(md._teardown); md.innerHTML = html;
  md.querySelectorAll(".field,.pick,.m-foot").forEach((el,i)=>el.style.setProperty("--i", Math.min(i,16)));
  md.style.transition = "none"; md.classList.remove("on");
  const o = lastPointer;
  if (o){
    const w = md.offsetWidth, h = md.offsetHeight;
    md.style.setProperty("--ox", (o.x - innerWidth/2 + w/2)+"px"); md.style.setProperty("--oy", (o.y - innerHeight/2 + h/2)+"px");
  } else { md.style.setProperty("--ox","50%"); md.style.setProperty("--oy","50%"); }
  void md.offsetWidth; md.style.transition = "";
  md.classList.add("on"); $("#scrim").classList.add("on"); document.body.classList.add("sheet");
  setTimeout(()=>md.querySelector("input:not([type=checkbox]),select")?.focus({preventScroll:true}),120);
}
function closeModal(){
  const md = $("#modal"); md.classList.remove("on");
  clearTimeout(md._teardown);
  md._teardown = setTimeout(()=>{ if (!md.classList.contains("on")) md.innerHTML = ""; }, 700);
  $("#scrim").classList.remove("on"); document.body.classList.remove("sheet");
}

/* ---------------- coins ----------------
   Every payment in this page sends "pc-coins"; one made inside an activity's iframe arrives as a storage event.
   holdCoins keeps the pill to the coin flight for `ms`, then settles on the real balance. */
let held = 0;
function setCoins(n){
  if (typeof n !== "number" || !isFinite(n)) return;
  S.member.coins = n;
  $("#coinAmt").textContent = n.toLocaleString(undefined, {maximumFractionDigits:2});
}
function holdCoins(ms){
  held++;
  setTimeout(()=>{ if (!--held) PCMe.get().then(m=>setCoins(m.balance)); }, reduced ? 0 : ms);
}
addEventListener("pc-coins", e=>{ if (!held) setCoins(e.detail.balance); });
let outside = 0;
addEventListener("storage", e=>{
  if (e.key && !e.key.startsWith("pcs.")) return;
  clearTimeout(outside);
  outside = setTimeout(()=>{
    PCMe.get().then(m=>setCoins(m.balance));
    [Q, CARDS, ACV, EARN].forEach(s=>{ s.at = 0; });
    if (["quests","cards","achievements","earn"].includes(S.tab)) render();
  }, 150);
});
addEventListener("pc-news", e=>{
  const n = e.detail;
  toast(n.kind === "card" ? `${n.foil ? "Foil card" : "New card"}: ${n.name}` : `Achievement: ${n.name} · +${n.coins} coins`);
});

/* ---------------- theme ---------------- */
const effTheme = () => root.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
function syncThemeClass(){
  const light = effTheme()==="light";
  root.classList.toggle("is-light", light);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? "#FFFFFF" : "#15171A");
}
syncThemeClass();
matchMedia("(prefers-color-scheme: light)").addEventListener?.("change", syncThemeClass);
let themeBusy = false;
function toggleTheme(btn){
  if (themeBusy) return;
  const next = effTheme()==="light" ? "dark" : "light";
  const apply = () => { root.dataset.theme = next; ls.set("pc.theme", next); syncThemeClass(); };
  if (!canVT){ apply(); return; }
  const r = btn.getBoundingClientRect(), x = r.left + r.width/2, y = r.top + r.height/2;
  const rad = Math.hypot(Math.max(x, innerWidth-x), Math.max(y, innerHeight-y));
  themeBusy = true;
  // Freeze every CSS transition/animation while the snapshot is taken and revealed, so the
  // reveal is a single composited clip-path animation instead of a full-page repaint each frame.
  root.classList.add("theme-anim");
  try {
    const t = document.startViewTransition(apply);
    t.ready.then(()=>root.animate({clipPath:[`circle(0px at ${x}px ${y}px)`,`circle(${rad}px at ${x}px ${y}px)`]},{duration:350,easing:"cubic-bezier(.65,0,.35,1)",pseudoElement:"::view-transition-new(root)"})).catch(()=>{});
    t.finished.finally(()=>{ root.classList.remove("theme-anim"); themeBusy = false; });
  } catch(e){ apply(); root.classList.remove("theme-anim"); themeBusy = false; }
}

/* ---------------- events ---------------- */
document.addEventListener("pointerdown", e=>{ lastPointer = {x:e.clientX, y:e.clientY}; });
document.addEventListener("click", e=>{
  const t = e.target.closest("button, [data-goto], [data-home]"); if (!t) return;
  if (!e.detail){ const r = t.getBoundingClientRect(); lastPointer = {x:r.left+r.width/2, y:r.top+r.height/2}; }
  if (t.id==="themeBtn") return toggleTheme(t);
  if (t.hasAttribute("data-home")){
    if (e.metaKey||e.ctrlKey||e.shiftKey||e.altKey) return;
    e.preventDefault();
    if (S.tab === "home") scrollTo({top:0, behavior:reduced ? "auto" : "smooth"}); else switchTab("home");
    return;
  }
  if (t.dataset.goto){ e.preventDefault(); closeNavMenus(); return switchTab(t.dataset.goto); }
  if (t.dataset.activity) return pickActivity(t.dataset.activity);
  if (t.classList.contains("tab")) return NAV_MENUS[t.dataset.tab] ? navTabClick(t.dataset.tab) : switchTab(t.dataset.tab);
});
document.addEventListener("keydown", e=>{
  if (e.key !== "Escape") return;
  const open = Object.keys(NAV_MENUS).find(navIsOpen);
  if (open) closeNav(open, true); else if ($("#modal").classList.contains("on")) closeModal();
});
$("#scrim").addEventListener("click", closeModal);

/* pointer-driven effects: cursor spotlights and magnetic buttons */
if (finePointer && !reduced){
  let pending = null, ticking = false, lastMag = null;
  const pointerFx = e=>{
    const tgt = e.target; if (!tgt || !tgt.closest) return;
    const sp = tgt.closest(".spot");
    if (sp){ const r = sp.getBoundingClientRect(); sp.style.setProperty("--mx", (e.clientX-r.left)+"px"); sp.style.setProperty("--my", (e.clientY-r.top)+"px"); }
    const m = tgt.closest(".mag,.btn:not(.link):not(.sm)");
    if (m !== lastMag && lastMag) lastMag.style.translate = "";
    if (m){ const r = m.getBoundingClientRect(); m.style.translate = `${((e.clientX-r.left-r.width/2)*.18).toFixed(1)}px ${((e.clientY-r.top-r.height/2)*.28).toFixed(1)}px`; }
    lastMag = m;
  };
  document.addEventListener("pointermove", e=>{ pending = e; if (!ticking){ ticking = true; requestAnimationFrame(()=>{ ticking = false; pointerFx(pending); }); } }, {passive:true});
  document.addEventListener("pointerleave", ()=>{ if (lastMag) lastMag.style.translate = ""; });
}

/* ---------------- liquid indicators: leading edge springs first, trailing edge follows ---------------- */
function liquid(el, left, width, container, instant){
  const right = container.clientWidth - left - width;
  const prevLeft = el.dataset.l == null ? left : parseFloat(el.dataset.l);
  const goingRight = left > prevLeft;
  // A spring overshoots ~8%. At the ends of the tab rail that puts the leading
  // edge past the scroll container's clip box, which flattens it into a wall.
  // Only the edge landing on a boundary trades its bounce for a clean stop.
  const clips = getComputedStyle(container).overflowX !== "visible";
  const lead = clips && (goingRight ? right < 2 : left < 2) ? "var(--ease)" : "var(--spring)";
  if (instant || reduced) el.style.transition = "none";
  else el.style.transition = goingRight
    ? `left .4s var(--soft) .05s, right .38s ${lead}`
    : `left .38s ${lead}, right .4s var(--soft) .05s`;
  el.style.width = "auto"; el.style.left = left+"px"; el.style.right = right+"px"; el.dataset.l = left;
}
function moveInk(instant){
  const a = $(NAV_MENUS[parentOf(S.tab)]?.tab || `.tab[data-tab="${S.tab}"]`), ink = $("#tabInk");
  ink.style.opacity = a ? "1" : "0";
  if (a) liquid(ink, a.offsetLeft, a.offsetWidth, $("#tabs"), instant);
}

/* ---------------- tabs ---------------- */
/* The menu tab a nested view belongs to; the shared Activities view follows the activity that is open. */
const parentOf = tab => STUDY_TABS.includes(tab) || (tab === "activities" && STUDY_ACTIVITIES.includes(S.activity)) ? "study"
  : PLAY_TABS.includes(tab) || tab === "activities" ? "play" : "";
/* Keep the address bar in step so a refresh or bookmark lands on the same page, wherever the site is hosted. */
function syncTabURL(tab){
  const url = location.pathname + (tab === "home" ? "" : "?view=" + encodeURIComponent(tab) + (tab === "activities" ? "&open=" + encodeURIComponent(S.activity) : ""));
  if (location.pathname + location.search === url) return;
  try { history.replaceState(null, "", url); } catch (e) {}
}
function markTabs(){
  const parent = parentOf(S.tab);
  document.querySelectorAll(".tab").forEach(b=>b.setAttribute("aria-selected", b.dataset.tab === S.tab || b.dataset.tab === parent));
  document.querySelectorAll(".actmenu .actitem").forEach(b=>b.setAttribute("aria-current", b.dataset.activity ? S.tab === "activities" && b.dataset.activity === S.activity : b.dataset.goto === S.tab));
}
function switchTab(tab){ if (tab !== S.tab) setTab(tab); }
function setTab(tab){
  const target = TAB_ORDER.includes(tab) ? tab : "home", prev = S.tab, dir = TAB_ORDER.indexOf(target) < TAB_ORDER.indexOf(prev) ? "from-l" : "from-r";
  closeNavMenus();
  S.tab = target;
  if (window.PCHomeIntro){ if (target==="home") PCHomeIntro.play(); else if (prev==="home") PCHomeIntro.finish(); }
  // Courses reads its own ?course= from the address and keeps it up to date.
  if (target !== "courses" || prev) syncTabURL(target);
  const full = target === "activities" || target === "lane";   // these fill the window
  document.body.classList.toggle("act-view", full);
  document.body.classList.toggle("courses-view", target === "courses");
  if (target !== "courses") document.body.classList.remove("crs-review");
  if (prev && prev !== target) scrollTo(0,0);
  if (full) syncActHeight();
  markTabs();
  document.querySelectorAll(".view").forEach(v=>{
    const on = v.id==="v-"+target;
    v.classList.remove("from-l","from-r");
    if (on && prev && prev !== target){ v.classList.add(dir); v.style.animation = "none"; void v.offsetWidth; v.style.animation = ""; }
    v.classList.toggle("on", on);
  });
  moveInk(!prev);
  if (prev) render(); else doRender();
}
// Phones fire resize when the URL bar slides; only a width change should snap an open menu sheet shut.
let lastW = innerWidth;
addEventListener("resize", ()=>{ moveInk(true); syncActHeight(); if (innerWidth===lastW && innerWidth<=640) return; lastW = innerWidth; closeNavMenus(); });

/* The iframe fills everything below the sticky header, so the header's real height is measured. */
function syncActHeight(){ root.style.setProperty("--pc-hdr", $(".top").offsetHeight + "px"); }
if (window.ResizeObserver) new ResizeObserver(syncActHeight).observe($(".top"));

/* ---------------- Study and Play menus ---------------- */
const hoverMenu = matchMedia("(hover: hover) and (pointer: fine)").matches;
const STUDY_ROWS = [
  {head:"Learn"},
  {goto:"courses", name:"Courses", tag:"Course catalogue and units", icon:'<path d="M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M17 7h2v13"/>'},
  {goto:"exams", name:"Practice exams", tag:"Timed AP exams with a score estimate",
   icon:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/><circle cx="17" cy="17" r="3.2"/><path d="M17 15.7V17l.9.8"/>'},
  {activity:"study"},
  {head:"Tools"}, {activity:"code"}, {activity:"convert"},
];
const PLAY_ROWS = [
  {head:"Coins"},
  {goto:"quests", name:"Quests", tag:"Daily and weekly goals for coins", icon:'<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>'},
  {goto:"earn", name:"Earn coins", tag:"Every way to earn and spend coins",
   icon:'<circle cx="12" cy="12" r="8.5"/><path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.4 0-2.5.8-2.5 1.9 0 2.6 5 1.4 5 4.1 0 1.1-1.1 2-2.5 2-1.2 0-2.1-.5-2.6-1.3M12 6.5V8M12 16v1.5"/>'},
  {head:"Collection"},
  {goto:"cards", name:"Earned cards", tag:"One for every unit you master", icon:'<rect x="4" y="6" width="11" height="15" rx="2"/><path d="M8.5 6V5a2 2 0 0 1 2-2H18a2 2 0 0 1 2 2v10.5a2 2 0 0 1-2 2h-3"/>'},
  {goto:"achievements", name:"Achievements", tag:"Study milestones", icon:'<circle cx="12" cy="14.5" r="5.5"/><path d="M8.5 10 5 3h4.5L12 7.5 14.5 3H19l-3.5 7"/>'},
  {head:"Arcade"}, {activity:"ego-checker"},
];
function menuRows(rows){
  return rows.map(r=>{
    if (r.head) return `<div class="actmenu-h" role="presentation">${esc(r.head)}</div>`;
    const a = r.activity ? actById(r.activity) : r;
    return `<button class="actitem" type="button" role="menuitem" ${r.activity ? `data-activity="${r.activity}"` : `data-goto="${r.goto}"`}>
      <span class="actitem-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${a.icon}</svg></span>
      <span class="actitem-t"><b>${esc(a.name)}</b><span>${esc(a.tag)}</span></span>
      <svg class="actitem-go" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>
    </button>`;
  }).join("");
}
/* One controller: hover opens, click pins, and only one menu is open at a time. */
const NAV_MENUS = { study:{ tab:"#tabStudy", menu:"#studyMenu", rows:STUDY_ROWS }, play:{ tab:"#tabPlay", menu:"#playMenu", rows:PLAY_ROWS } };
let navTimer = 0, navPinned = false;
const navBtn = key => $(NAV_MENUS[key].tab), navEl = key => $(NAV_MENUS[key].menu), navIsOpen = key => !navEl(key).hidden;
/* Menus hang below the rail, aligned to their tab and clamped to the page. */
function positionMenu(btn, m){
  const br = btn.getBoundingClientRect(), wr = $(".top > .wrap").getBoundingClientRect(), nr = $("#tabs").getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(br.left - wr.left, wr.width - m.offsetWidth - 6)) + "px";
  m.style.top = (nr.bottom - wr.top + 6) + "px";
}
function openNav(key, opts){
  const m = navEl(key);
  clearTimeout(navTimer);
  for (const k of Object.keys(NAV_MENUS)) if (k !== key) closeNav(k);
  if (opts?.pin) navPinned = true;
  m.hidden = false;
  navBtn(key).setAttribute("aria-expanded","true");
  positionMenu(navBtn(key), m);
  if (opts?.focus) requestAnimationFrame(()=>m.querySelector(".actitem")?.focus());
}
function closeNav(key, refocus){
  const m = navEl(key);
  clearTimeout(navTimer);
  navPinned = false;
  if (m.hidden) return;
  m.hidden = true;
  navBtn(key).setAttribute("aria-expanded","false");
  if (refocus) navBtn(key).focus();
}
function closeNavMenus(){ for (const k of Object.keys(NAV_MENUS)) closeNav(k); }
/* A hover opens it; if hover just opened it, the first click keeps it open and the next closes. */
function navTabClick(key){ if (navIsOpen(key) && navPinned) closeNav(key); else openNav(key, {pin:true}); }
for (const key of Object.keys(NAV_MENUS)){
  const b = navBtn(key), m = navEl(key);
  m.innerHTML = menuRows(NAV_MENUS[key].rows);
  if (hoverMenu){
    b.addEventListener("mouseenter", ()=>{ if (!navIsOpen(key)) openNav(key); });
    b.addEventListener("mouseleave", ()=>{ clearTimeout(navTimer); if (!navPinned) navTimer = setTimeout(()=>closeNav(key), 220); });
    m.addEventListener("mouseenter", ()=>clearTimeout(navTimer));
    m.addEventListener("mouseleave", ()=>{ if (!navPinned) navTimer = setTimeout(()=>closeNav(key), 180); });
  }
  b.addEventListener("keydown", e=>{ if (e.key==="ArrowDown"){ e.preventDefault(); openNav(key, {pin:true, focus:true}); } });
  m.addEventListener("keydown", e=>{
    const items = [...m.querySelectorAll(".actitem")], i = items.indexOf(document.activeElement);
    if (e.key==="ArrowDown"){ e.preventDefault(); items[(i+1)%items.length]?.focus(); }
    else if (e.key==="ArrowUp"){ e.preventDefault(); items[(i-1+items.length)%items.length]?.focus(); }
    else if (e.key==="Escape"){ e.preventDefault(); e.stopPropagation(); closeNav(key, true); }
    else if (e.key==="Tab") closeNav(key);
  });
}
document.addEventListener("pointerdown", e=>{
  for (const key of Object.keys(NAV_MENUS)) if (navIsOpen(key) && !e.target.closest?.(`${NAV_MENUS[key].menu},${NAV_MENUS[key].tab}`)) closeNav(key);
});
$("#tabs").addEventListener("scroll", closeNavMenus, {passive:true});

function pickActivity(id){
  S.activity = actById(id).id; ls.set("pc.activity", S.activity);
  closeNavMenus();
  if (S.tab !== "activities") setTab("activities"); else { syncTabURL("activities"); markTabs(); moveInk(); render(); }
  requestAnimationFrame(()=>requestAnimationFrame(()=>$("#v-activities .act-frame")?.focus({preventScroll:true})));
}

/* split brand title into letters for the intro */
{ const h = $("#brandTitle"); h.innerHTML = [...h.textContent].map((c,i)=>c===" " ? " " : `<span class="ch" aria-hidden="true" style="--c:${i}">${esc(c)}</span>`).join(""); }

/* ---------------- ambient sparks ---------------- */
/* Randomised per load: sizes, rise speeds, sway and phase. Most are fine dust
   that drifts; a few rise faster and drag a longer tail. The CSS animation
   loops from below the fold to past the top, so negative delays scatter the
   sparks through the whole viewport. */
(function seedSpecks(){
  const host = document.querySelector(".specks");
  if (!host) return;
  const rnd = (a,b) => a + Math.random() * (b - a);
  for (let n = 0; n < 84; n++){
    const i = document.createElement("i");
    const zip = Math.random() < .08;
    if (zip) i.classList.add("zip");
    const dur = zip ? rnd(9,15) : rnd(24,50);
    i.style.setProperty("--x", `${rnd(1,99).toFixed(1)}%`);
    i.style.setProperty("--s", `${rnd(1.2,2.6).toFixed(1)}px`);
    i.style.setProperty("--d", `${dur.toFixed(1)}s`);
    i.style.setProperty("--delay", `${(-rnd(0,dur)).toFixed(1)}s`);
    i.style.setProperty("--sway", `${rnd(4,22).toFixed(0)}px`);
    i.style.setProperty("--o", rnd(.34,.66).toFixed(2));
    i.style.setProperty("--tail", `${(zip ? rnd(10,20) : rnd(3,8)).toFixed(0)}px`);
    i.style.setProperty("--fd", `${rnd(2.2,5.5).toFixed(1)}s`);
    host.appendChild(i);
  }
})();

/* ---------------- boot ---------------- */
window.PCUI = { S, esc, toast, openModal, closeModal, setCoins, courseReward };
window.PCHomeIntro?.mount($("#v-home .home-crest"));
document.fonts?.ready.then(()=>{ moveInk(true); syncActHeight(); });
PCMe.get().then(m=>{ Object.assign(S.member, { name:m.name, saved:m.saved }); setCoins(m.balance); syncAccount(); if (S.tab === "account") render(); });
const start = new URLSearchParams(location.search);
if (start.get("open")) S.activity = actById(start.get("open")).id;
setTab(start.get("view") || "home");
})();
