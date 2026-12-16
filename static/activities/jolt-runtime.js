/* jolt runtime for the Java Sandbox: a small Java compiler + interpreter compiled to WebAssembly
   (static/vendor/jolt, MIT). It boots in milliseconds and runs most AP CSA programs, but it only
   understands a subset of Java (no generics, collections, lambdas, enums, ...). When it reports a
   compile error the page reruns the program on CheerpJ's real javac instead, so students never
   see a jolt-only error. A fresh instance per run keeps one program's state out of the next. */
"use strict";

import { joltSource } from "./code-files.js";

const WASM_URL = new URL("../vendor/jolt/jolt.wasm", import.meta.url);
const MAX_OUTPUT = 60000;
const WAITING = -2147483648;      // i32::MIN: the program paused for input
const NO_SESSION = -2147483647;   // nothing was waiting
const FLUSH_MS = 40;
const ABORT = { abort: true };

const enc = new TextEncoder();
const dec = new TextDecoder();
let mod = null, inst = null;
let output = "", pending = "", diag = "", cut = false, fatal = false;
let lastFlush = 0, compiled = false, compileMs = 0, started = 0, waiting = false;
let queued = [], ended = false;

function send(type, extra) {
  postMessage(Object.assign({ type }, extra || {}));
}

function flush() {
  if (pending) { send("out", { text: pending }); pending = ""; }
  lastFlush = performance.now();
}

function stream(text) {
  if (!text || cut) return;
  const room = MAX_OUTPUT - output.length;
  if (text.length > room) {
    text = text.slice(0, Math.max(0, room));
    cut = true;
  }
  output += text;
  pending += text;
  if (cut || pending.length > 16384 || performance.now() - lastFlush > FLUSH_MS) flush();
  if (cut) throw ABORT;
}

function status(line) {
  let ev;
  try { ev = JSON.parse(line); } catch (e) { return; }
  if (ev.event === "compiled") {
    compiled = true;
    started = performance.now();
    send("compiled", { ok: true, log: "", compileMs: ev.ms || 0, engine: "jolt" });
  } else if (ev.event === "compile-error") {
    compileMs = ev.ms || 0;
  }
}

let statusBuf = "";
const imports = {
  env: {
    host_write(fd, ptr, len) {
      const text = dec.decode(new Uint8Array(inst.exports.memory.buffer, ptr, len));
      if (fd === 1) stream(text);
      else if (fd === 2) {
        if (text.indexOf("jolt-vm: ") !== -1) fatal = true;
        stream(text);
      } else if (fd === 3) diag += text;
      else if (fd === 4) {
        statusBuf += text;
        let nl;
        while ((nl = statusBuf.indexOf("\n")) !== -1) {
          status(statusBuf.slice(0, nl));
          statusBuf = statusBuf.slice(nl + 1);
        }
      }
    },
    host_now: () => performance.now(),
    host_epoch: () => Date.now(),
    host_random: () => Math.random(),
    // Thread.sleep: a worker may block, and Stop terminates the worker anyway.
    host_sleep(ms) { const end = performance.now() + Math.min(ms, 60000); while (performance.now() < end) {} }
  }
};

function withBytes(text, fn) {
  const bytes = enc.encode(text);
  const ptr = inst.exports.jolt_alloc(bytes.length);
  new Uint8Array(inst.exports.memory.buffer, ptr, bytes.length).set(bytes);
  try { return fn(ptr, bytes.length); } finally { inst.exports.jolt_free(ptr, bytes.length); }
}

// Every call into jolt returns either an exit code or WAITING; this settles both.
function settle(call) {
  let code;
  try {
    code = call();
  } catch (err) {
    if (err !== ABORT) {
      flush();
      send("error", { message: String((err && err.message) || err) });
      return;
    }
    output += "\n… output cut off at 60,000 characters.\n";
    send("out", { text: "\n… output cut off at 60,000 characters.\n" });
    code = 1;
  }
  flush();
  if (!compiled) {
    // The diagnostics (fd 3) can arrive after the status line, so report once jolt has returned.
    send("compiled", { ok: false, log: diag, compileMs, engine: "jolt" });
    return;
  }
  if (code === WAITING) {
    waiting = true;
    if (queued.length) return feed();
    if (ended) return settle(() => inst.exports.jolt_eof());
    send("waiting");
    return;
  }
  if (code === NO_SESSION) return;
  waiting = false;
  send("done", { exitCode: code, runMs: performance.now() - started, output, fatal, engine: "jolt" });
}

function feed() {
  waiting = false;
  const text = queued.join("");
  queued = [];
  settle(() => withBytes(text, (p, n) => inst.exports.jolt_input(p, n)));
}

const booted = (async () => {
  const res = await fetch(WASM_URL);
  if (!res.ok) throw new Error("jolt.wasm: HTTP " + res.status);
  mod = await WebAssembly.compile(await res.arrayBuffer());
  send("ready");
})().catch(err => {
  send("boot-error", { message: String((err && err.message) || err) });
});

onmessage = async event => {
  const msg = event.data || {};
  if (msg.type === "input") {
    queued.push(msg.text);
    if (waiting) feed();
    return;
  }
  if (msg.type === "eof") {
    ended = true;
    if (waiting) { waiting = false; settle(() => inst.exports.jolt_eof()); }
    return;
  }
  if (msg.type !== "run") return;

  await booted;
  const files = Array.isArray(msg.files) && msg.files.length
    ? msg.files
    : [{ name: "Main.java", code: msg.code }];
  const src = joltSource(files, msg.entry);
  if (!src) {
    send("compiled", { ok: false, log: "package declarations need the full JDK\n", compileMs: 0, engine: "jolt" });
    return;
  }
  try {
    inst = await WebAssembly.instantiate(mod, imports);
  } catch (err) {
    send("error", { message: String((err && err.message) || err) });
    return;
  }
  output = ""; pending = ""; diag = ""; statusBuf = "";
  cut = false; fatal = false; compiled = false; compileMs = 0; waiting = false;
  queued = []; ended = false; lastFlush = performance.now();
  settle(() => withBytes(src.text, (p, n) => inst.exports.jolt_run(p, n, 0, 0, 1 | 4)));
};
