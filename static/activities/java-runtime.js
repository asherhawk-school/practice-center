/* CheerpJ runtime for the Java Sandbox.
   It lives in a Web Worker so the page can stop a program: terminating the worker kills the JVM.
   CheerpJ itself cannot interrupt a running program, so this is the only real stop. */
"use strict";

const CHEERPJ_LOADER = "https://cjrtnc.leaningtech.com/5.0/loader.js";
const CLASS_DIR = "/files/pc-java";
const MAX_OUTPUT = 60000;

importScripts(CHEERPJ_LOADER);

const decoder = new TextDecoder();
let input = new Uint8Array(0);
let inputPos = 0;
let waiters = [];
let output = "";
let cut = false;
let phase = "boot";
let attached = false;
const builtDirs = new Set();

function send(type, extra) {
  postMessage(Object.assign({ type }, extra || {}));
}

function stream(text) {
  if (!text || cut) return;
  const room = MAX_OUTPUT - output.length;
  if (text.length > room) {
    output += text.slice(0, Math.max(0, room)) + "\n… output cut off at 60,000 characters.\n";
    cut = true;
  } else {
    output += text;
  }
  send("out", { text });
}

function drainInput() {
  while (waiters.length && input.length > inputPos) {
    const w = waiters.shift();
    const n = Math.min(w.len, input.length - inputPos);
    new Uint8Array(w.buf.buffer, w.buf.byteOffset + w.off, n).set(input.subarray(inputPos, inputPos + n));
    inputPos += n;
    w.cb(n);
  }
}

function queueInput(text) {
  const bytes = new TextEncoder().encode(text);
  const rest = input.subarray(inputPos);
  const merged = new Uint8Array(rest.length + bytes.length);
  merged.set(rest);
  merged.set(bytes, rest.length);
  input = merged;
  inputPos = 0;
  drainInput();
}

function endInput() {
  while (waiters.length) waiters.shift().cb(0);
}

// CheerpJ sends every Java process's console through these hooks.
function attachConsole() {
  const api = self.ConInodeOps;
  if (!api || !self.cheerpOSAddStringFile) throw new Error("CheerpJ console API missing");
  if (attached) return;
  api.writeAsync = (fileData, offset, buf, off, len, cb) => {
    stream(decoder.decode(new Uint8Array(buf.buffer, buf.byteOffset + off, len), { stream: true }));
    cb(len);
  };
  api.readAsync = (fileData, offset, buf, off, len, flags, cb) => {
    if (input.length <= inputPos) {
      waiters.push({ buf, off, len, cb });
      return;
    }
    const n = Math.min(len, input.length - inputPos);
    new Uint8Array(buf.buffer, buf.byteOffset + off, n).set(input.subarray(inputPos, inputPos + n));
    inputPos += n;
    cb(n);
  };
  attached = true;
}

const booted = (async () => {
  await cheerpjInit({ version: 11, status: "none" });
  attachConsole();
  phase = "idle";
  send("ready");
})().catch(err => {
  send("boot-error", { message: String((err && err.message) || err) });
});

onmessage = async event => {
  const msg = event.data || {};
  if (msg.type === "input") {
    queueInput(msg.text);
    return;
  }
  if (msg.type === "eof") {
    endInput();
    return;
  }
  if (msg.type !== "run") return;

  try {
    await booted;
    input = new Uint8Array(0);
    inputPos = 0;
    waiters = [];
    output = "";
    cut = false;
    phase = "compile";

    /* Build cache: classes go to a folder named after the source hash, in /files (IndexedDB, so it
       survives reloads). Running unchanged code again skips javac, which is most of a run's time.
       CheerpJ has no delete API, so old folders stay; a program's classes are only a few KB. */
    const files = Array.isArray(msg.files) && msg.files.length
      ? msg.files
      : [{ name: "Main.java", code: msg.code }];
    const entry = msg.entry || "Main";
    const dir = msg.hash ? CLASS_DIR + "/b" + msg.hash : CLASS_DIR;
    const t0 = performance.now();
    let cached = !!msg.hash && builtDirs.has(dir);
    if (!cached && msg.hash) {
      try { cached = (await cjFileBlob(dir + "/" + entry + ".class")).size > 0; } catch (e) { cached = false; }
    }
    if (cached) {
      send("compiled", { ok: true, log: "", compileMs: performance.now() - t0, cached: true });
    } else {
      // Explicit sources only: a /str file left by an earlier run must never be compiled again.
      const paths = files.map(f => {
        const path = "/str/" + f.name;
        cheerpOSAddStringFile(path, f.code);
        return path;
      });
      const compileExit = await cheerpjRunMain(
        "com.sun.tools.javac.Main", "",
        "--release", "8", "-encoding", "UTF-8", "-d", dir, ...paths
      );
      const compileMs = performance.now() - t0;
      if (compileExit !== 0) {
        send("compiled", { ok: false, log: output, compileMs });
        phase = "idle";
        return;
      }
      builtDirs.add(dir);
      send("compiled", { ok: true, log: output, compileMs, files: files.map(f => f.name) });
    }

    output = "";
    cut = false;
    phase = "run";
    const t1 = performance.now();
    const exitCode = await cheerpjRunMain(entry, dir);
    phase = "idle";
    send("done", { exitCode, runMs: performance.now() - t1, output });
  } catch (err) {
    phase = "idle";
    send("error", { message: String((err && err.message) || err) });
  }
};
