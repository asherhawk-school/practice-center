/* Spaced repetition: FSRS-6 with its published default weights, no learning steps, 90% target recall.
   A card is {s, d, last, due} (stability and difficulty, then two unix times). */
(() => {
  "use strict";
  const P = [0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796, 1.4835, 0.0614, 0.2629,
    1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542];
  const DAY = 86400, KEEP = 0.9, DECAY = -P[20], FACTOR = Math.pow(0.9, 1 / DECAY) - 1, MAX = 36500;
  const AGAIN = 1, GOOD = 3, EASY = 4;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const round = (x) => { const f = Math.floor(x), r = x - f; return r > 0.5 || (r === 0.5 && f % 2) ? f + 1 : f; };   // half to even
  const startD = (r) => P[4] - Math.exp(P[5] * (r - 1)) + 1;

  function recall(card, now) {
    if (!card || card.last == null) return 0;
    return Math.pow(1 + FACTOR * Math.max(0, Math.floor((now - card.last) / DAY)) / card.s, DECAY);
  }
  function nextS(card, r, now) {
    const { s, d } = card;
    if (Math.floor((now - card.last) / DAY) < 1) {
      const inc = Math.exp(P[17] * (r - 3 + P[18])) * Math.pow(s, -P[19]);
      return s * (r >= GOOD ? Math.max(inc, 1) : inc);
    }
    const R = recall(card, now);
    if (r === AGAIN) {
      return Math.min(P[11] * Math.pow(d, -P[12]) * (Math.pow(s + 1, P[13]) - 1) * Math.exp((1 - R) * P[14]), s / Math.exp(P[17] * P[18]));
    }
    return s * (1 + Math.exp(P[8]) * (11 - d) * Math.pow(s, -P[9]) * (Math.exp((1 - R) * P[10]) - 1));
  }
  const nextD = (d, r) => clamp(P[7] * startD(EASY) + (1 - P[7]) * (d + (10 - d) * -(P[6] * (r - 3)) / 9), 1, 10);
  /* Spread reviews a little so a batch learned together doesn't all come back on one day. */
  function fuzz(days) {
    if (days < 2.5) return days;
    let delta = 1;
    for (const [from, to, k] of [[2.5, 7, 0.15], [7, 20, 0.1], [20, Infinity, 0.05]]) delta += k * Math.max(Math.min(days, to) - from, 0);
    const hi = Math.min(round(days + delta), MAX), lo = Math.min(Math.max(2, round(days - delta)), hi);
    return Math.min(Math.floor(Math.random() * (hi - lo + 1)) + lo, MAX);
  }
  /** Grade a new or due card: {card, days} with the next date in card.due. */
  function review(card, correct, now, noFuzz) {
    const r = correct ? GOOD : AGAIN;
    const s = Math.max(card ? nextS(card, r, now) : P[r - 1], 0.001);
    const d = card ? nextD(card.d, r) : clamp(startD(r), 1, 10);
    let days = clamp(round((s / FACTOR) * (Math.pow(KEEP, 1 / DECAY) - 1)), 1, MAX);
    if (!noFuzz) days = fuzz(days);
    return { card: { s, d, last: now, due: now + days * DAY }, days };
  }
  (typeof globalThis !== "undefined" ? globalThis : window).PCFsrs = { review, recall };
})();
