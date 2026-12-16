/* Pure rules for Java project files. Loaded by the sandbox page and by code-store.js;
   tested in tests/js/code-files.test.mjs. */

export const LIMITS = { files: 24, name: 40, bytes: 65536 };
const NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export const fileBase = name => String(name || "").replace(/\.java$/, "");

export function cleanFileName(raw) {
  let name = String(raw || "").trim();
  if (!name) return null;
  if (!name.endsWith(".java")) name += ".java";
  const base = fileBase(name);
  if (!NAME_RE.test(base) || name.length > LIMITS.name) return null;
  return name;
}

export function totalBytes(files) {
  return (files || []).reduce((n, f) => n + new TextEncoder().encode(String(f.code || "")).length, 0);
}

const stripForScan = code => String(code || "")
  .replace(/\/\*[\s\S]*?\*\//g, " ")
  .replace(/\/\/[^\n]*/g, " ")
  .replace(/"(?:\\.|[^"\\])*"/g, '""')
  .replace(/'(?:\\.|[^'\\])*'/g, "''");

const MAIN_RE = /\bstatic\s+(?:final\s+)?void\s+main\s*\(/;

export const hasMain = code => MAIN_RE.test(stripForScan(code));

export function entryClass(code) {
  const bare = stripForScan(code);
  const decls = [...bare.matchAll(/\b(?:public\s+)?(?:final\s+)?class\s+([A-Za-z_$][\w$]*)/g)];
  for (let i = 0; i < decls.length; i++) {
    const start = decls[i].index + decls[i][0].length;
    const end = i + 1 < decls.length ? decls[i + 1].index : bare.length;
    if (MAIN_RE.test(bare.slice(start, end))) return decls[i][1];
  }
  return null;
}

export function withRenamedClass(code, oldBase, newBase) {
  const re = new RegExp("\\b(?:public\\s+)?(?:class|interface|enum|record)\\s+" + oldBase + "\\b");
  return String(code || "").replace(re, m => m.replace(new RegExp(oldBase + "$"), newBase));
}

export const starterForClass = base => `public class ${base} {\n\n}\n`;

/* jolt_run takes one source string, so a project is joined into one. The entry file goes first,
   because jolt runs the first class with a main; imports move to the top, because a later file's
   imports are not legal there. A package declaration returns null, which keeps the project on
   CheerpJ: jolt only knows the default package. */
export function joltSource(files, entry) {
  const list = (files || []).slice();
  const at = entry ? list.findIndex(f => entryClass(f.code) === entry) : -1;
  if (at > 0) list.unshift(list.splice(at, 1)[0]);
  const head = [], seen = new Set(), body = [];
  for (const f of list) {
    const lines = String(f.code || "").split("\n");
    let i = 0, inBlock = false;
    for (; i < lines.length; i++) {
      const line = lines[i].trim();
      if (inBlock) {
        const end = line.indexOf("*/");
        if (end === -1) continue;
        inBlock = false;
        if (line.slice(end + 2).trim()) break;
        continue;
      }
      if (!line) continue;
      if (/^package\b/.test(line)) return null;
      if (/^import\b/.test(line)) {
        if (!seen.has(line)) { seen.add(line); head.push(line); }
        continue;
      }
      if (/^\/\//.test(line)) continue;
      if (/^\/\*/.test(line)) {
        const end = line.indexOf("*/");
        if (end === -1) { inBlock = true; continue; }
        if (line.slice(end + 2).trim()) break;
        continue;
      }
      break;
    }
    for (; i < lines.length; i++) body.push(lines[i]);
    body.push("");
  }
  return { text: head.concat(body).join("\n") };
}

export function firstErrorFile(log) {
  const m = String(log || "").match(/\/str\/([A-Za-z_$][\w$]*\.java):(\d+)/);
  return m ? { name: m[1], line: Number(m[2]) } : null;
}
