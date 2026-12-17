/* Cheat-report scoring for course answers, the same rules as the original site (course_cheat.py).

   server.js keeps the recent answers in memory and calls evaluate() after every one. Each check adds points; only
   `webdriver` (an automated browser) reaches THRESHOLD alone, so one odd signal (a phone with no mouse, a shared
   school Chromebook) never opens a report by itself. Speed alone is never cheating: members may spam answers and
   get lucky, so the speed checks also need a high share of right answers. The site only flags: the admin reads the
   evidence and decides. LABELS are admin wording only; nothing the member sees may carry a check, label or score.

   Speed, steadiness and look-up checks read first tries, and also the graded first tries alone, so padding a run of
   fast graded answers (the ones that pay) with slow practice can't water it down. An attempt's `ms` is the shorter
   of how long the question was on screen and the gap since the previous answer.

   Looking a question up (`lookup`, `lens`, `copy`) comes from the page: the tab hidden or the window unfocused while
   a question was being worked on (`away`, `blur`, time out in `outms`), a side panel opening on it such as Google
   Lens results (`panel`), a right-click on it, where "Search with Google Lens" lives (`ctx`), a screenshot shortcut
   (`shot`) and copying its text (`copy`). A phone camera pointed at the screen leaves no trace in the page at all.

   Without a server there are no question tickets, so `tickets` never fires here; the rest are unchanged. */
(() => {
  "use strict";
  const G = typeof globalThis !== "undefined" ? globalThis : window;
  const THRESHOLD = 60;
  const READ_BASE_MS = 1000, READ_MS_PER_CHAR = 12, READ_MAX_MS = 8000;   // reading-speed floor
  const WINDOW_SIZE = 80, WINDOW_AGE = 7200;                             // attempts kept, and for how many seconds
  const CHECKS = { webdriver: 60, untrusted: 35, lens: 35, fast: 30, shared: 30, lookup: 30, copy: 30,
    tickets: 25, steady: 20, accurate: 20, run: 15, hidden: 15, idle: 15 };
  const LABELS = { webdriver: "Automated browser", untrusted: "Scripted clicks",
    lens: "Google Lens, screenshot or side panel on a question", fast: "Faster than reading speed",
    shared: "Device used by other accounts", lookup: "Left the page mid-question, came back right",
    tickets: "Missing, forged or reused tickets", copy: "Copied question text",
    steady: "Same time every answer", accurate: "Near-perfect at that speed",
    run: "Long run without a break", hidden: "Answered in a hidden tab", idle: "No mouse, touch or keys" };
  const BAD_TICKETS = new Set(["missing", "reused", "mismatch", "forged"]);
  const RUN_MIN = 50, RUN_GAP = 60;
  const SPEED_RIGHT = 0.9;                                   // share right that makes fast or steady answers suspicious
  const LOOKUP_MIN = 3, LOOKUP_SHARE = 0.25, LOOKUP_OUT_MS = 3000;   // left on 3+ first tries, 25%+ of them
  const LENS_MIN = 2, COPY_MIN = 2;

  const readFloor = (chars) => Math.min(READ_MAX_MS, READ_BASE_MS + READ_MS_PER_CHAR * Math.max(0, Math.trunc(Number(chars) || 0)));
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const pstdev = (xs) => { const m = mean(xs); return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))); };
  /** The first attempt at each question: a retry is answered in a second because the question was already read. */
  function firstSeen(win) {
    const seen = new Set(), out = [];
    for (const a of win) { if (seen.has(a.qkey)) continue; seen.add(a.qkey); out.push(a); }
    return out;
  }
  const firstTries = (win) => firstSeen(win).filter((a) => a.ms != null);
  const gradedOnly = (list) => list.filter((a) => a.graded ?? true);
  const rightShare = (list) => (list.length ? list.filter((a) => a.correct).length / list.length : 0);
  /** Went somewhere else while this question was up. A glance away under LOOKUP_OUT_MS doesn't count. */
  const leftPage = (a) => !!(a.away || a.blur) && (a.outms == null || Math.trunc(a.outms) >= LOOKUP_OUT_MS);
  const lensSign = (a) => !!(a.panel || a.shot || a.ctx);

  function speedHits(firsts) {
    const ms = firsts.map((a) => Math.max(0, Math.trunc(a.ms))), hit = new Set();
    const fast = firsts.filter((a) => a.ms < readFloor(a.chars));
    if (fast.length >= 5 && fast.length >= 0.5 * firsts.length && rightShare(fast) >= SPEED_RIGHT) hit.add("fast");
    if (ms.length >= 10 && mean(ms) > 0 && pstdev(ms) / mean(ms) < 0.2 && rightShare(firsts) >= SPEED_RIGHT) hit.add("steady");
    const quick = firsts.filter((a) => a.ms < 2 * readFloor(a.chars));
    if (quick.length >= 10 && rightShare(quick) >= 0.95) hit.add("accurate");
    return hit;
  }
  function lookupHit(seen) {
    const left = seen.filter(leftPage);
    return left.length >= LOOKUP_MIN && left.length >= LOOKUP_SHARE * seen.length && rightShare(left) >= SPEED_RIGHT;
  }

  /** {score, checks: [{id, points}]} for a window of recent attempts, oldest first. */
  function evaluate(win, othersOnDevice = 0) {
    const n = win.length, firsts = firstTries(win), hit = new Set();
    if (win.some((a) => a.wd)) hit.add("webdriver");
    if (win.filter((a) => a.trusted !== true).length >= 3) hit.add("untrusted");
    for (const h of [...speedHits(firsts), ...speedHits(gradedOnly(firsts))]) hit.add(h);
    if (othersOnDevice >= 2) hit.add("shared");
    const bad = win.filter((a) => BAD_TICKETS.has(a.ticket)).length;
    if (bad >= 5 && bad >= 0.3 * n) hit.add("tickets");
    let run = n ? 1 : 0;
    for (let i = n - 1; i > 0; i--) { if (win[i].at - win[i - 1].at > RUN_GAP) break; run++; }
    if (run >= RUN_MIN) hit.add("run");
    if (win.filter((a) => a.vis === false).length >= 3) hit.add("hidden");
    const idle = win.filter((a) => !a.moves && !a.keys).length;
    if (idle >= 5 && idle >= 0.6 * n) hit.add("idle");
    const seen = firstSeen(win);
    if (lookupHit(seen) || lookupHit(gradedOnly(seen))) hit.add("lookup");
    if (win.filter(lensSign).length >= LENS_MIN) hit.add("lens");
    if (win.filter((a) => a.copy).length >= COPY_MIN) hit.add("copy");
    const checks = Object.entries(CHECKS).filter(([c]) => hit.has(c)).map(([id, points]) => ({ id, points }));
    return { score: Math.min(100, checks.reduce((s, c) => s + c.points, 0)), checks };
  }
  /** Union of two check lists, the higher points per id, in CHECKS order. */
  function mergeChecks(a, b) {
    const pts = {};
    for (const c of [...(a || []), ...(b || [])]) if (c && Object.hasOwn(CHECKS, c.id)) pts[c.id] = Math.max(pts[c.id] || 0, Math.trunc(c.points) || 0);
    return Object.keys(CHECKS).filter((c) => c in pts).map((id) => ({ id, points: pts[id] }));
  }
  /** Keep the window to its size and age, as the original server did. */
  function trim(win, now) {
    while (win.length > WINDOW_SIZE) win.shift();
    while (win.length && now - win[0].at > WINDOW_AGE) win.shift();
    return win;
  }

  G.PCCheat = { THRESHOLD, CHECKS, LABELS, WINDOW_SIZE, WINDOW_AGE, readFloor, evaluate, mergeChecks, trim };
})();
