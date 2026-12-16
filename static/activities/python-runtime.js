/* Python for the Code Sandbox: Pyodide (CPython 3.14 in WebAssembly) in a module Web Worker.

   Protocol (shared with js-runtime.js):
     page → worker  {type:"run", code} · {type:"input", text} · {type:"eof"}
     worker → page  {type:"ready"} · {type:"boot-error", message} · {type:"progress", text}
                    {type:"out", text, err?} · {type:"input-wait"} · {type:"done", exitCode, error?:{text, line?}}
   Stop is worker.terminate() on the page; the next run boots a fresh worker (files are cached).

   SECURITY: this is a plain same-origin worker. That is fine while a program runs for its own author.
   Any feature that runs someone else's program must first move it into a sandboxed frame. */
const INDEX = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";
const OUT_MAX = 70000; // the page clips at 60,000; past this we stop posting

let py = null, booting = null, posted = 0;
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

// input(): Python waits on this promise through JSPI (run_sync) while the worker keeps receiving messages.
self._pc_read_line = () => {
  flush();
  if (queued.length) return Promise.resolve(queued.shift());
  if (eof) return Promise.resolve(null);
  postMessage({ type: "input-wait" });
  return new Promise(resolve => { waiter = resolve; });
};

const PRELUDE = `
import builtins, sys, time, asyncio
from pyodide.ffi import run_sync, can_run_sync
from js import _pc_read_line

def _pc_input(prompt=""):
    if prompt:
        sys.stdout.write(str(prompt))
    sys.stdout.flush()
    if not can_run_sync():
        raise RuntimeError("input() needs a newer browser (Chrome 137+, Firefox 153+ or Safari 27+).")
    line = run_sync(_pc_read_line())
    if line is None:
        raise EOFError("EOF when reading a line")
    return line

def _pc_sleep(seconds):
    sys.stdout.flush()
    if can_run_sync():
        run_sync(asyncio.sleep(seconds))

builtins.input = _pc_input
time.sleep = _pc_sleep
`;

async function boot() {
  postMessage({ type: "progress", text: "Loading Python… (the first run downloads about 6 MB)" });
  const { loadPyodide } = await import(INDEX + "pyodide.mjs");
  py = await loadPyodide({ indexURL: INDEX });
  const dec = new TextDecoder(), decErr = new TextDecoder();
  py.setStdout({ write: buf => { emit(dec.decode(buf, { stream: true })); return buf.length; } });
  py.setStderr({ write: buf => { emit(decErr.decode(buf, { stream: true }), true); return buf.length; } });
  await py.runPythonAsync(PRELUDE);
}

/* Keep only the student's frames: everything from the first main.py frame, plus the header. */
export function cleanTraceback(text) {
  const t = String(text || "").replace(/File "<exec>"/g, 'File "main.py"');
  const lines = t.split("\n");
  const first = lines.findIndex(l => /File "main\.py", line \d+/.test(l));
  const kept = first < 0 ? lines.filter(l => !/^\s+File "\/lib\//.test(l)) : ["Traceback (most recent call last):", ...lines.slice(first)];
  const all = [...t.matchAll(/File "main\.py", line (\d+)/g)];
  return { text: kept.join("\n").trimEnd(), line: all.length ? Number(all[all.length - 1][1]) : undefined };
}

async function run(code) {
  posted = 0;
  queued.length = 0;
  eof = false;
  let exitCode = 0, error;
  try {
    await py.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: () => {} });
    const ns = py.globals.get("dict")();
    ns.set("__name__", "__main__");
    await py.runPythonAsync(code, { globals: ns, filename: "main.py" });
    ns.destroy();
  } catch (e) {
    exitCode = 1;
    const msg = String((e && e.message) || e);
    if (/SystemExit/.test(e && e.type || "") || /^SystemExit/m.test(msg)) {
      const m = msg.match(/SystemExit: (\d+)/);
      exitCode = m ? Number(m[1]) : 0;
    } else error = cleanTraceback(msg);
  }
  try { py.runPython("import sys; sys.stdout.flush(); sys.stderr.flush()"); } catch (e) {}
  flush();
  postMessage({ type: "done", exitCode, error });
}

self.onmessage = async e => {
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

booting = boot().then(() => postMessage({ type: "ready" }),
  err => postMessage({ type: "boot-error", message: String((err && err.message) || err) }));
