// Pure course-progress rules shared by the course views.
export function topicStatus(entries, now) {
  if (!entries.length) return "none";
  if (entries.every((entry) => entry == null)) return "new";
  if (entries.some((entry) => entry && (entry.miss || entry.due <= now))) return "restudy";
  if (entries.every((entry) => entry && entry.level >= 2)) return "green";
  return "progress";
}

export function unitShare(statuses) {
  const counted = statuses.filter((status) => status !== "none");
  if (!counted.length) return null;
  return counted.filter((status) => status === "green").length / counted.length;
}

export function splitWeight(title) {
  const match = title.match(/\s*\((\d+(?:\.\d+)?[–-]\d+(?:\.\d+)?%)\)\s*$/);
  return match
    ? { text: title.slice(0, match.index).trimEnd(), weight: match[1] }
    : { text: title, weight: "" };
}

export function splitDates(title) {
  const match = title.match(/\s+((?:from|after|before|since)\s+(?:c\.\s*)?\d{3,4}(?:\s+to\s+(?:c\.\s*)?\d{3,4})?)\s*$/i);
  return match ? [title.slice(0, match.index), match[1]] : [title, ""];
}

export function topicQuestions(course, unitId) {
  const keys = [];
  for (const block of course?.blocks || []) {
    if (block?.type !== "question" || !(block.units || []).includes(unitId)) continue;
    const payload = block.payload || {};
    const questions = Array.isArray(payload.questions) ? payload.questions : (payload.q ? [payload] : []);
    questions.forEach((_, qi) => keys.push(`${block.id}:${qi}`));
  }
  return keys;
}

/* Which flame a course streak shows: lit once today is done, gray while a streak waits on today, an outline at 0. */
export function flameState(s) {
  if (s && s.today) return "on";
  return s && s.days > 0 ? "wait" : "none";
}

if (typeof window !== "undefined") window.PCProgress = { topicStatus, unitShare, splitWeight, splitDates, topicQuestions, flameState };
