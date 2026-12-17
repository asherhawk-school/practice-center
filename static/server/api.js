/* The pages ask for "/api/…" the way they did when a server was there. These stand-ins send those to PCServer and
   leave every other request alone. */
(() => {
  "use strict";
  const isApi = (u) => { try { const x = new URL(u, location.href); return x.origin === location.origin && x.pathname.startsWith("/api/") ? x.pathname + x.search : ""; } catch (e) { return ""; } };
  const parse = (b) => { try { return typeof b === "string" && b ? JSON.parse(b) : {}; } catch (e) { return {}; } };
  const realFetch = window.fetch.bind(window), realBeacon = navigator.sendBeacon?.bind(navigator);
  window.fetch = (input, opts = {}) => {
    const path = isApi(typeof input === "string" ? input : input.url || String(input));
    if (!path) return realFetch(input, opts);
    return PCServer.handle(opts.method || "GET", path, parse(opts.body)).then(({ status, body }) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
  };
  navigator.sendBeacon = (url, data) => {
    const path = isApi(url);
    if (!path) return realBeacon ? realBeacon(url, data) : false;
    if (data instanceof Blob) data.text().then((t) => PCServer.handle("POST", path, parse(t)));
    else PCServer.handle("POST", path, parse(data));
    return true;
  };

  const api = (method, path, body) => PCServer.handle(method, path, body).then(({ status, body: out }) => {
    if (status < 400) return out;
    throw Object.assign(new Error(out.error || "Something went wrong."), { status, body: out, retry: !!out.retry });
  });
  const E = encodeURIComponent;
  window.PCCourses = {
    list: () => api("GET", "/api/public/courses"),
    progress: (id) => api("GET", `/api/courses/${E(id)}/progress`),
    answer: (id, block, qi, answer, how) => api("POST", `/api/courses/${E(id)}/answer`, { block, qi, answer, ...(how || {}) }),
  };
  window.PCReview = {
    summary: () => api("GET", "/api/review/summary"),
    session: (mode, pick, size) => api("POST", "/api/review/session", { mode, pick, size }),
    setOff: (course, unit, off) => api("PUT", "/api/review/off", { course, unit, off }),
  };
  window.PCExams = {
    list: () => api("GET", "/api/exams"),
    start: (id, mode) => api("POST", `/api/exams/${E(id)}/start`, { mode }),
    attempt: (aid) => api("GET", `/api/exams/attempts/${E(aid)}`),
    save: (aid, body) => api("PUT", `/api/exams/attempts/${E(aid)}`, body),
    submit: (aid) => api("POST", `/api/exams/attempts/${E(aid)}/submit`),
    result: (aid) => api("GET", `/api/exams/attempts/${E(aid)}/result`),
    score: (aid, key, points) => api("PUT", `/api/exams/attempts/${E(aid)}/score`, { key, points }),
    unitStart: (course, unit) => api("POST", "/api/unit-tests/start", { course, unit }),
  };
  window.PCQuests = { get: () => api("GET", "/api/quests"), claim: (kind, quest) => api("POST", "/api/quests/claim", { kind, quest }) };
  window.PCStudyCards = { get: () => api("GET", "/api/study-cards") };
  window.PCAchievements = { get: () => api("GET", "/api/achievements") };
  window.PCEarn = { get: () => api("GET", "/api/public/earn"), me: () => api("GET", "/api/earn/me") };
  window.PCMe = {
    get: () => api("GET", "/api/me").then((r) => r.member), rename: (name) => api("PUT", "/api/me", { name }),
    backup: () => api("GET", "/api/backup"), restore: (doc) => api("POST", "/api/backup", doc), reset: () => api("DELETE", "/api/backup"),
  };
})();
