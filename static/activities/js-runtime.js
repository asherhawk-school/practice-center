/* JavaScript for the Code Sandbox: QuickJS (compiled to WebAssembly, asyncify build) in a module worker.

   Student code runs inside QuickJS, not the browser's own engine, so it has no fetch, cookies, DOM or
   timers: it cannot reach the site or anyone's account. The asyncify build lets prompt() block the
   guest program while the worker waits for the terminal's input row, with no SharedArrayBuffer.
   Protocol: see python-runtime.js. */
import { newQuickJSAsyncWASMModuleFromVariant, variant } from "../vendor/quickjs/quickjs.js";

const OUT_MAX = 70000;
let QJS = null, posted = 0;
let pending = "", pendingErr = "", flushTimer = 0;
let waiter = null; const queued = []; let eof = false;

function flush() {
  flushTimer = 0;
  if (pending) { postMessage({ type: "out", text: pending }); pending = ""; }
  if (pendingErr) { postMessage({ type: "out", text: pendingErr, err: true }); pendingErr = ""; }
}
function emit(text, err) {
  if (!text || posted > OUT_MAX) return;
  posted += text.length;
  if (err) pendingErr += text; else pending += text;
  if (!flushTimer) flushTimer = setTimeout(flush, 50);
}
function readLine() {
  flush();
  if (queued.length) return Promise.resolve(queued.shift());
  if (eof) return Promise.resolve(null);
  postMessage({ type: "input-wait" });
  return new Promise(resolve => { waiter = resolve; });
}

/* console.log formatting close to Node's: strings bare at the top level, quoted inside objects. */
function inspect(v, depth = 0, seen = new Set()) {
  if (typeof v === "string") return depth ? `'${v}'` : v;
  if (v === null || typeof v !== "object") return String(v);
  if (seen.has(v)) return "[Circular]";
  if (depth > 2) return Array.isArray(v) ? "[Array]" : "[Object]";
  seen.add(v);
  let s;
  if (Array.isArray(v)) s = v.length ? `[ ${v.map(x => inspect(x, depth + 1, seen)).join(", ")} ]` : "[]";
  else {
    const keys = Object.keys(v);
    s = keys.length ? `{ ${keys.map(k => `${/^[A-Za-z_$][\w$]*$/.test(k) ? k : `'${k}'`}: ${inspect(v[k], depth + 1, seen)}`).join(", ")} }` : "{}";
  }
  seen.delete(v);
  return s;
}

function show(vm, h) {
  const type = vm.typeof(h);
  if (type === "function") return "[Function]";
  if (type === "undefined") return "undefined";
  try { return inspect(vm.dump(h)); } catch (e) { return String(e); }
}

async function run(code) {
  posted = 0;
  queued.length = 0;
  eof = false;
  const runtime = QJS.newRuntime();
  runtime.setMemoryLimit(128 * 1024 * 1024);
  runtime.setMaxStackSize(1024 * 1024);
  const vm = runtime.newContext();
  let exitCode = 0, error;
  try {
    const con = vm.newObject();
    for (const k of ["log", "info", "warn", "error", "debug"]) {
      const fn = vm.newFunction(k, (...args) => { emit(args.map(h => show(vm, h)).join(" ") + "\n", k === "warn" || k === "error"); });
      vm.setProp(con, k, fn);
      fn.dispose();
    }
    vm.setProp(vm.global, "console", con);
    con.dispose();
    const prompt = vm.newAsyncifiedFunction("prompt", async msgH => {
      const msg = msgH && vm.typeof(msgH) !== "undefined" ? String(vm.dump(msgH)) : "";
      if (msg) emit(msg + " ");
      const line = await readLine();
      return line == null ? vm.null : vm.newString(line);
    });
    vm.setProp(vm.global, "prompt", prompt);
    prompt.dispose();

    const result = await vm.evalCodeAsync(code, "main.js");
    if (result.error) {
      const e = vm.dump(result.error);
      result.error.dispose();
      exitCode = 1;
      const stack = String((e && e.stack) || "");
      const m = stack.match(/main\.js:(\d+)/);
      error = { text: e && e.name ? `${e.name}: ${e.message}` : String(e), line: m ? Number(m[1]) : undefined };
    } else {
      result.value.dispose();
      runtime.executePendingJobs();
    }
  } catch (e) {
    exitCode = 1;
    error = { text: String((e && e.message) || e) };
  } finally {
    try { vm.dispose(); runtime.dispose(); } catch (e) {}
  }
  flush();
  postMessage({ type: "done", exitCode, error });
}

self.onmessage = e => {
  const m = e.data || {};
  if (m.type === "input") {
    const line = String(m.text || "").replace(/\r?\n$/, "");
    if (waiter) { const w = waiter; waiter = null; w(line); } else queued.push(line);
  } else if (m.type === "eof") {
    eof = true;
    if (waiter) { const w = waiter; waiter = null; w(null); }
  } else if (m.type === "run") {
    run(m.code);
  }
};

newQuickJSAsyncWASMModuleFromVariant(variant).then(mod => { QJS = mod; postMessage({ type: "ready" }); },
  err => postMessage({ type: "boot-error", message: String((err && err.message) || err) }));
