/* Code Sandbox program store: every program, saved in this browser (IndexedDB, falling back to localStorage).
   A save happens 400 ms after typing stops, on Run and program switch, and as the page closes.
   Records: {id, name, lang, code, files, created, updated} */

const SAVE_MS = 400;
const DB_NAME = "pc-code", STORE = "programs", LS_KEY = "pc.code.programs";

function newId() {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return "local-" + [...b].map(x => x.toString(16).padStart(2, "0")).join("");
}

// ---------- device storage --------------------------------------------------------------

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function deviceStorage() {
  try {
    const db = await idb();
    const tx = (mode, fn) => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      t.oncomplete = () => resolve(r && r.result);
      t.onerror = () => reject(t.error);
    });
    return {
      all: () => tx("readonly", s => s.getAll()),
      put: rec => tx("readwrite", s => s.put(rec)),
      del: id => tx("readwrite", s => s.delete(id)),
      // pagehide may not wait for IndexedDB; this copy is synchronous and read back on next open.
      putSync: rec => lsPut(rec)
    };
  } catch (e) {
    return { all: async () => Object.values(lsRead()), put: async rec => lsPut(rec), del: async id => lsDel(id), putSync: lsPut };
  }
}
function lsRead() { try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}") || {}; } catch (e) { return {}; } }
function lsWrite(map) { try { localStorage.setItem(LS_KEY, JSON.stringify(map)); } catch (e) {} }
function lsPut(rec) { const m = lsRead(); m[rec.id] = rec; lsWrite(m); }
function lsDel(id) { const m = lsRead(); if (id in m) { delete m[id]; lsWrite(m); } }

const now = () => Date.now() / 1000;

// ---------- the store -------------------------------------------------------------------

export async function openStore() {
  const dev = await deviceStorage();
  const recs = new Map(), timers = new Map(), listeners = new Set();
  // Fold in the synchronous pagehide copies (localStorage) when they are newer than IndexedDB.
  for (const r of await dev.all()) recs.set(r.id, r);
  for (const r of Object.values(lsRead())) {
    const have = recs.get(r.id);
    if (!have || (r.updated || 0) > (have.updated || 0)) { recs.set(r.id, r); dev.put(r).then(() => lsDel(r.id)).catch(() => {}); }
  }
  const status = s => { for (const cb of listeners) cb(s); };
  const pub = r => ({ ...r, fileCount: (r.files || []).length || 1 });
  async function write(r) {
    clearTimeout(timers.get(r.id)); timers.delete(r.id);
    try { await dev.put(r); } catch (e) { lsPut(r); }
    status("saved");
  }
  return {
    onStatus(cb) { listeners.add(cb); },
    async list() { return [...recs.values()].map(pub).sort((a, b) => b.updated - a.updated); },
    async create({ name, lang, code, files }) {
      const t = now(), r = { id: newId(), name: (name || "").trim() || "Untitled program", lang, code: code || "", files, created: t, updated: t };
      recs.set(r.id, r);
      await write(r);
      return pub(r);
    },
    async open(id) {
      if (!recs.has(id)) throw new Error("Program not found.");
      return { program: pub(recs.get(id)) };
    },
    /** Called on every edit. */
    edit(id, { code, name, files }) {
      const r = recs.get(id);
      if (!r) return;
      if (code !== undefined) r.code = code;
      if (name !== undefined) r.name = name;
      if (files !== undefined) { r.files = files; r.code = (files[0] && files[0].code) || ""; }
      r.updated = Math.max(now(), r.updated || 0);
      clearTimeout(timers.get(id));
      timers.set(id, setTimeout(() => write(r), SAVE_MS));
    },
    async saveNow(id) { if (recs.has(id)) await write(recs.get(id)); },
    /** The page is closing: IndexedDB may not finish, so unsaved edits get a synchronous copy. */
    flush() { for (const id of timers.keys()) if (recs.has(id)) dev.putSync(recs.get(id)); },
    async remove(id) {
      clearTimeout(timers.get(id)); timers.delete(id);
      recs.delete(id);
      await dev.del(id).catch(() => {});
      lsDel(id);
    }
  };
}
