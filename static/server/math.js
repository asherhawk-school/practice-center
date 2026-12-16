/* Typed math answers: is a student's LaTeX equivalent to an accepted answer?

   A small LaTeX reader plus a numeric test: both sides are evaluated at the same random complex points, and two
   expressions that agree at all of them are the same expression. PCMath.check(accepts, answer) returns
     "right"        equivalent to an accepted answer
     "wrong"        readable, not equivalent
     "unreadable"   not finished or not math: ask again, don't lock it
     "unsimplified" uses an operation the answer doesn't (sin, a derivative…), so typing the question back can't pass */
(() => {
  "use strict";
  const MATH_MAX = 200;
  const G = typeof globalThis !== "undefined" ? globalThis : window;

  /* ----- tidying what the math keyboard produces */
  const FUNCS = ["arcsin", "arccos", "arctan", "arccsc", "arcsec", "arccot", "sinh", "cosh", "tanh", "sin", "cos", "tan",
    "csc", "sec", "cot", "ln", "log", "exp"];
  const TIDY = [
    [/[−–]/g, "-"], [/[×]/g, "\\times "], [/[·⋅]/g, "\\cdot "], [/π/g, "\\pi "], [/∞/g, "\\infty "], [/÷/g, "\\div "],
    [/≤/g, "\\le "], [/≥/g, "\\ge "], [/√/g, "\\sqrt "],
    [/\\(?:exponentialE|mathrm\{e\}|operatorname\{e\})(?![A-Za-z])/g, "e "],
    [/\\(?:imaginaryI|mathrm\{i\})(?![A-Za-z])/g, "i "],
    [/\\(?:differentialD|mathrm\{d\})(?![A-Za-z])/g, "d "],
    [/\\[dt]frac/g, "\\frac"],
    [/\\left\.|\\right\./g, ""],
    [/\\(?:left|right|bigl?|bigr|Bigl?|Bigr)(?![A-Za-z])/g, ""],
    [/\\operatorname\{([A-Za-z]+)\}/g, (m, n) => (FUNCS.includes(n) ? `\\${n} ` : m)],
    [/\\(?:[,;:! ]|quad(?![A-Za-z])|qquad(?![A-Za-z]))/g, " "],
    [/\\mathrm\{([A-Za-z])\}/g, "$1"],
    [/\\degree(?![A-Za-z])|\^\{?\\circ\}?/g, ""],
    [/\{,\}/g, ","],
  ];
  const tidy = (s) => TIDY.reduce((x, [re, to]) => x.replace(re, to), String(s)).trim();

  /* ----- reading: LaTeX → tree. Nodes: {t:"num",v} {t:"sym",n} {t:"add"|"mul"|"div"|"pow",a,b} {t:"neg",a}
     {t:"fn",f,a,b?} (b is a log's base). e and pi stay symbols until they are evaluated. */
  const GREEK = /^(?:alpha|beta|gamma|delta|epsilon|varepsilon|zeta|eta|theta|vartheta|iota|kappa|lambda|mu|nu|xi|rho|sigma|tau|upsilon|phi|varphi|chi|psi|omega|Gamma|Delta|Theta|Lambda|Xi|Pi|Sigma|Upsilon|Phi|Psi|Omega|pi|infty|hbar|ell)$/;
  const REL = { "=": "=", "<": "<", ">": ">", lt: "<", gt: ">", le: "<=", leq: "<=", leqslant: "<=", ge: ">=", geq: ">=", geqslant: ">=", ne: "!=", neq: "!=" };
  class Bad extends Error {}
  class Calculus extends Error {}

  function lex(src) {
    const out = [];
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === "\\") {
        const m = /^\\([A-Za-z]+|.)/.exec(src.slice(i));
        if (!m) throw new Bad("dangling \\");
        out.push({ k: "cmd", v: m[1], at: i }); i += m[0].length; continue;
      }
      if (/[0-9.]/.test(c)) {
        const m = /^(?:\d{1,3}(?:,\d{3})+(?!\d)|\d+)?(?:\.\d+|\.(?!\d))?/.exec(src.slice(i));
        if (!m[0] || m[0] === ".") throw new Bad("number");
        out.push({ k: "num", v: m[0].replace(/,/g, ""), at: i }); i += m[0].length; continue;
      }
      if (/[A-Za-z]/.test(c)) { out.push({ k: "let", v: c, at: i }); i++; continue; }
      out.push({ k: "ch", v: c, at: i }); i++;
    }
    return out;
  }

  function parse(latex) {
    const src = tidy(latex);
    if (/\\(?:int|iint|oint|lim|sum|prod)(?![A-Za-z])/.test(src) || /\\frac\s*\{\s*d[^{}]*\}\s*\{\s*d\s*[A-Za-z]/.test(src)) {
      // A derivative, integral, limit or sum: no accepted answer has one, so it is the question typed back.
      if (/^\\(?:int|iint|oint|lim|sum|prod)\s*$/.test(src) || /[+\-*/^_({]\s*$/.test(src)) throw new Bad("unfinished");
      throw new Calculus("calculus");
    }
    let T = lex(src), p = 0, bars = 0;
    const peek = (n = 0) => T[p + n];
    const isCh = (v, n = 0) => peek(n)?.k === "ch" && peek(n).v === v;
    const isCmd = (v, n = 0) => peek(n)?.k === "cmd" && peek(n).v === v;
    const eat = (v) => { if (!isCh(v)) throw new Bad("expected " + v); p++; };
    const node = (t, a, b) => ({ t, a, b });
    const isFn = (n = 0) => peek(n)?.k === "cmd" && FUNCS.includes(peek(n).v);

    const group = () => { eat("{"); const e = expr(); eat("}"); return e; };
    /* A command's argument: {…}, or the single digit, letter or command LaTeX would take. */
    function arg() {
      if (isCh("{")) return group();
      const t = peek();
      if (!t) throw new Bad("missing argument");
      if (t.k === "num" && t.v.length > 1) {   // \frac12 and x^23: one digit belongs to the command
        T.splice(p, 1, { ...t, v: t.v[0] }, { ...t, v: t.v.slice(1) });
      }
      if (isCh("-") || isCh("+")) { const neg = isCh("-"); p++; const a = arg(); return neg ? node("neg", a) : a; }
      return atom();
    }
    function subscript() {   // x_1, a_{n}: part of the name
      p++;
      if (!isCh("{")) { const t = peek(); if (!t) throw new Bad("subscript"); p++; return t.v; }
      let depth = 0, s = "";
      do {
        const t = peek(); if (!t) throw new Bad("subscript");
        if (isCh("{")) depth++; else if (isCh("}")) depth--; else s += t.v;
        p++;
      } while (depth > 0);
      return s;
    }
    const bar = () => isCh("|") || isCmd("vert") || isCmd("mid") || isCmd("lvert") || isCmd("rvert") || isCmd("|");

    function atom() {
      const t = peek();
      if (!t) throw new Bad("unfinished");
      if (t.k === "num") { p++; return { t: "num", v: Number(t.v) }; }
      if (t.k === "let") { p++; const n = isCh("_") ? `${t.v}_${subscript()}` : t.v; return { t: "sym", n }; }
      if (t.k === "ch") {
        const close = { "(": ")", "[": "]", "{": "}" }[t.v];
        if (close) { p++; const was = bars; bars = 0; const e = expr(); bars = was; eat(close); return e; }
        if (t.v === "|") return abs();
        throw new Bad("unexpected " + t.v);
      }
      if (bar()) return abs();
      if (isFn()) return func();
      p++;
      if (t.v === "frac") { const a = arg(), b = arg(); return node("div", a, b); }
      if (t.v === "sqrt") {
        let root = null;
        if (isCh("[")) { p++; root = expr(); eat("]"); }
        return node("pow", arg(), node("div", { t: "num", v: 1 }, root || { t: "num", v: 2 }));
      }
      if (t.v === "{") { const e = expr(); if (!isCmd("}")) throw new Bad("brace"); p++; return e; }
      if (t.v === "binom") { const a = arg(), b = arg(); return { t: "fn", f: "binom", a, b }; }
      if (t.v === "lfloor" || t.v === "lceil") {
        const e = expr(), end = t.v === "lfloor" ? "rfloor" : "rceil";
        if (!isCmd(end)) throw new Bad(end); p++;
        return { t: "fn", f: t.v === "lfloor" ? "floor" : "ceil", a: e };
      }
      if (GREEK.test(t.v)) { const n = t.v === "varepsilon" ? "epsilon" : t.v === "varphi" ? "phi" : t.v; return { t: "sym", n: isCh("_") ? `${n}_${subscript()}` : n }; }
      throw new Bad("unknown \\" + t.v);
    }
    function abs() { p++; bars++; const e = expr(); if (!bar()) throw new Bad("|"); p++; bars--; return { t: "fn", f: "abs", a: e }; }

    function func() {
      const name = peek().v; p++;
      let base = null, pow = null;
      for (let k = 0; k < 2; k++) {
        if (isCh("_") && name === "log" && !base) { p++; base = arg(); }
        else if (isCh("^") && !pow) { p++; pow = arg(); }
      }
      let a;
      if (isCh("(") || isCh("[")) a = atom();
      else if (isCh("{")) a = group();
      else a = product(true);             // \sin 2x takes the whole product, up to the next function
      let f = name, e;
      if (pow && constOf(pow) === -1 && /^(?:sin|cos|tan|csc|sec|cot)$/.test(name)) { f = "arc" + name; pow = null; }
      e = { t: "fn", f, a };
      if (name === "log") e.b = base || { t: "sym", n: "e" };   // the site reads a bare log as ln
      return pow ? node("pow", e, pow) : e;
    }
    /* An atom with its exponents and postfixes. */
    function power() {
      let e = atom();
      for (;;) {
        if (isCh("^")) { p++; e = node("pow", e, arg()); }
        else if (isCh("!")) { p++; e = { t: "fn", f: "fact", a: e }; }
        else if (isCmd("%") || isCh("%")) { p++; e = node("div", e, { t: "num", v: 100 }); }
        else return e;
      }
    }
    const startsFactor = (noFn) => {
      const t = peek();
      if (!t) return false;
      if (t.k === "num" || t.k === "let") return true;
      if (t.k === "ch") return t.v === "(" || t.v === "[" && false || t.v === "{" || (t.v === "|" && !bars);
      if (isFn()) return !noFn;
      if (bar()) return !bars;
      return t.v === "frac" || t.v === "sqrt" || t.v === "binom" || t.v === "{" || t.v === "lfloor" || t.v === "lceil" || GREEK.test(t.v);
    };
    const mulOp = () => isCh("*") || isCmd("times") || isCmd("cdot") ? "mul" : isCh("/") || isCmd("div") || isCh(":") ? "div" : "";
    function signed() {
      let neg = false;
      while (isCh("-") || isCh("+")) { if (isCh("-")) neg = !neg; p++; }
      const e = power();
      return neg ? node("neg", e) : e;
    }
    /* A product. Juxtaposition binds like ×, so 1/2x is x/2, as SymPy reads it. noFn: inside \sin x… */
    function product(noFn) {
      let e = signed();
      for (;;) {
        const op = mulOp();
        if (op) {
          if (noFn && (isFn(1) || ((isCh("-", 1) || isCh("+", 1)) && isFn(2)))) return e;
          p++; e = node(op, e, signed());
        } else if (startsFactor(noFn)) e = node("mul", e, power());
        else return e;
      }
    }
    function expr() {
      let e = product(false);
      while (isCh("+") || isCh("-")) { const neg = isCh("-"); p++; const b = product(false); e = node("add", e, neg ? node("neg", b) : b); }
      return e;
    }

    if (!T.length) throw new Bad("empty");
    const sides = [expr()], ops = [];
    while (p < T.length) {
      const t = peek(), op = (t.k === "ch" || t.k === "cmd") && REL[t.v];
      if (!op) throw new Bad("leftover " + t.v);
      p++; ops.push(op); sides.push(expr());
    }
    return ops.length ? { t: "rel", ops, sides } : sides[0];
  }

  /* ----- walking the tree */
  function walk(e, f) {
    if (!e || typeof e !== "object") return;
    f(e);
    if (e.t === "rel") e.sides.forEach((s) => walk(s, f));
    else { walk(e.a, f); walk(e.b, f); }
  }
  const CONST = new Set(["e", "pi", "infty"]);
  function free(e) { const s = new Set(); walk(e, (x) => { if (x.t === "sym" && !CONST.has(x.n)) s.add(x.n); }); return s; }
  const funcName = (x) => (x.t === "fn" ? (x.f === "ln" ? "log" : x.f) : "");
  function functions(e) { const out = []; walk(e, (x) => { if (x.t === "fn") out.push(x); }); return out; }
  function constOf(e) { if (free(e).size) return null; const v = evaluate(e, {}); return v && Math.abs(v[1]) < 1e-12 ? v[0] : null; }

  /** Typing the question back must not pass: a function the answer doesn't use, applied to a constant (sin(pi/6)
      for 1/2). Other rewrites with new functions are fine (1 - cos^2 x for sin^2 x). */
  function dodge(got, want) {
    const have = new Set(functions(want).map(funcName));
    const fresh = functions(got).filter((x) => !have.has(funcName(x)));
    if (!fresh.length) return false;
    return !free(want).size || fresh.some((x) => !free(x).size);
  }

  /* ----- evaluating at a complex point: numbers are [re, im] */
  const C = {
    add: (a, b) => [a[0] + b[0], a[1] + b[1]], sub: (a, b) => [a[0] - b[0], a[1] - b[1]],
    mul: (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]],
    div: (a, b) => { const d = b[0] * b[0] + b[1] * b[1]; return [(a[0] * b[0] + a[1] * b[1]) / d, (a[1] * b[0] - a[0] * b[1]) / d]; },
    exp: (a) => { const r = Math.exp(a[0]); return a[1] === 0 ? [r, 0] : [r * Math.cos(a[1]), r * Math.sin(a[1])]; },
    log: (a) => [Math.log(Math.hypot(a[0], a[1])), Math.atan2(a[1], a[0])],
    abs: (a) => Math.hypot(a[0], a[1]),
    sin: (a) => [Math.sin(a[0]) * Math.cosh(a[1]), Math.cos(a[0]) * Math.sinh(a[1])],
    cos: (a) => [Math.cos(a[0]) * Math.cosh(a[1]), -Math.sin(a[0]) * Math.sinh(a[1])],
    sinh: (a) => [Math.sinh(a[0]) * Math.cos(a[1]), Math.cosh(a[0]) * Math.sin(a[1])],
    cosh: (a) => [Math.cosh(a[0]) * Math.cos(a[1]), Math.sinh(a[0]) * Math.sin(a[1])],
  };
  const ONE = [1, 0], I = [0, 1];
  C.pow = (a, b) => {
    if (b[1] === 0 && Number.isInteger(b[0]) && Math.abs(b[0]) <= 1024) {
      let n = Math.abs(b[0]), r = ONE, x = a;
      while (n) { if (n & 1) r = C.mul(r, x); n = Math.floor(n / 2); if (n) x = C.mul(x, x); }
      return b[0] < 0 ? C.div(ONE, r) : r;
    }
    if (a[0] === 0 && a[1] === 0) return b[0] > 0 ? [0, 0] : [NaN, NaN];
    if (a[1] === 0 && a[0] > 0 && b[1] === 0) return [Math.pow(a[0], b[0]), 0];
    return C.exp(C.mul(b, C.log(a)));
  };
  C.sqrt = (a) => C.pow(a, [0.5, 0]);
  C.tan = (a) => C.div(C.sin(a), C.cos(a));
  C.tanh = (a) => C.div(C.sinh(a), C.cosh(a));
  const inv = (f) => (a) => C.div(ONE, f(a));
  C.sec = inv(C.cos); C.csc = inv(C.sin); C.cot = (a) => C.div(C.cos(a), C.sin(a));
  C.arcsin = (a) => { const w = C.log(C.add(C.mul(I, a), C.sqrt(C.sub(ONE, C.mul(a, a))))); return [w[1], -w[0]]; };
  C.arccos = (a) => C.sub([Math.PI / 2, 0], C.arcsin(a));
  C.arctan = (a) => { const ia = C.mul(I, a), w = C.sub(C.log(C.sub(ONE, ia)), C.log(C.add(ONE, ia))); return C.mul([0, 0.5], w); };
  C.arcsec = (a) => C.arccos(C.div(ONE, a)); C.arccsc = (a) => C.arcsin(C.div(ONE, a)); C.arccot = (a) => C.arctan(C.div(ONE, a));
  C.ln = C.log;
  const gamma = (z) => {   // Lanczos, for factorials
    const g = [676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (z[0] < 0.5) return C.div([Math.PI, 0], C.mul(C.sin(C.mul([Math.PI, 0], z)), gamma(C.sub(ONE, z))));
    const w = C.sub(z, ONE);
    let x = [0.99999999999980993, 0];
    g.forEach((c, i) => { x = C.add(x, C.div([c, 0], C.add(w, [i + 1, 0]))); });
    const t = C.add(w, [g.length - 0.5, 0]);
    return C.mul(C.mul([Math.sqrt(2 * Math.PI), 0], C.pow(t, C.add(w, [0.5, 0]))), C.mul(C.exp([-t[0], -t[1]]), x));
  };
  const factorial = (a) => {
    if (a[1] === 0 && Number.isInteger(a[0]) && a[0] >= 0) { let r = 1; for (let i = 2; i <= Math.min(a[0], 171); i++) r *= i; return [r, 0]; }
    return gamma(C.add(a, ONE));
  };

  /* `peak` collects the biggest number met on the way, which sets how much rounding error to forgive. */
  function evaluate(e, at, peak) {
    const go = (x) => {
      let v;
      switch (x.t) {
        case "num": v = [x.v, 0]; break;
        case "sym": v = x.n === "e" ? [Math.E, 0] : x.n === "pi" ? [Math.PI, 0] : x.n === "infty" ? [Infinity, 0] : at[x.n]; break;
        case "neg": v = go(x.a); v = [-v[0], -v[1]]; break;
        case "add": v = C.add(go(x.a), go(x.b)); break;
        case "mul": v = C.mul(go(x.a), go(x.b)); break;
        case "div": v = C.div(go(x.a), go(x.b)); break;
        case "pow": v = x.a.t === "sym" && x.a.n === "e" ? C.exp(go(x.b)) : C.pow(go(x.a), go(x.b)); break;
        case "fn": {
          const a = go(x.a);
          if (x.f === "abs") v = [C.abs(a), 0];
          else if (x.f === "log") v = C.div(C.log(a), C.log(go(x.b)));
          else if (x.f === "fact") v = factorial(a);
          else if (x.f === "binom") { const b = go(x.b); v = C.div(factorial(a), C.mul(factorial(b), factorial(C.sub(a, b)))); }
          else if (x.f === "floor" || x.f === "ceil") v = [Math[x.f](a[0]), Math[x.f](a[1])];
          else v = C[x.f](a);
          break;
        }
        default: throw new Bad("node");
      }
      if (peak) { const m = C.abs(v); if (m > peak.v) peak.v = m; }
      return v;
    };
    return go(e);
  }

  /* Fixed points in every quadrant, so ln(x^2) and 2 ln x, which differ off the positive axis, don't count as one. */
  const POINTS = [[0.731, 0.412], [-1.137, 0.683], [-0.562, -1.291], [1.618, -0.377], [0.293, 1.874], [2.171, 0.159], [-1.934, -0.246], [0.847, -1.507]];
  function zero(diff, names) {
    names = [...names].sort();
    const rounds = names.length ? POINTS.length : 1;
    let seen = 0;
    for (let r = 0; r < rounds; r++) {
      const at = {};
      names.forEach((n, i) => { const q = POINTS[(r + i * 3) % POINTS.length], k = 1 + 0.173 * i; at[n] = [q[0] * k, q[1] * k]; });
      const peak = { v: 1e-300 }, d = diff(at, peak), m = C.abs(d);
      if (!Number.isFinite(m) || !Number.isFinite(peak.v)) continue;
      seen++;
      if (m > peak.v * (names.length ? 1e-9 : 1e-12)) return false;
    }
    return seen >= (names.length ? 3 : 1);
  }
  const both = (a, b) => new Set([...free(a), ...free(b)]);
  function sameExpr(a, b) {
    if (zero((at, pk) => C.sub(evaluate(a, at, pk), evaluate(b, at, pk)), both(a, b))) return true;
    if (free(a).size || free(b).size) return false;   // only infinities are left
    const x = evaluate(a, {}), y = evaluate(b, {});
    return x[0] === y[0] && Math.abs(x[0]) === Infinity;
  }
  const FLIP = { "=": "=", "!=": "!=", "<": ">", ">": "<", "<=": ">=", ">=": "<=" };
  function same(a, b) {
    const ra = a.t === "rel", rb = b.t === "rel";
    if (!ra && !rb) return sameExpr(a, b);
    if (ra !== rb || a.ops.length !== b.ops.length) return false;
    const names = both(a, b), n = a.ops.length;
    const gap = (e, i, flip) => (at, pk) => { const l = evaluate(e.sides[i], at, pk), r = evaluate(e.sides[i + 1], at, pk); return flip ? C.sub(r, l) : C.sub(l, r); };
    const match = (pairs) => pairs.every(([i, j, flip]) => zero((at, pk) => C.sub(gap(a, i)(at, pk), gap(b, j, flip)(at, pk)), names));
    const ids = a.ops.map((_, i) => i);
    if (n === 1 && (a.ops[0] === "=" || a.ops[0] === "!=") && a.ops[0] === b.ops[0]) return match([[0, 0, false]]) || match([[0, 0, true]]);
    if (a.ops.every((o, i) => o === b.ops[i]) && match(ids.map((i) => [i, i, false]))) return true;
    return a.ops.every((o, i) => o === FLIP[b.ops[n - 1 - i]]) && match(ids.map((i) => [i, n - 1 - i, true]));
  }

  function check(accepts, answer) {
    const want = (accepts || []).map((a) => String(a).slice(0, MATH_MAX)).filter((a) => a.trim());
    answer = String(answer || "").slice(0, MATH_MAX);
    if (!answer.trim() || answer.includes("\\placeholder")) return "unreadable";
    if (!want.length) return "wrong";
    let got;
    try { got = parse(answer); }
    catch (e) { if (e instanceof Calculus) return "unsimplified"; return "unreadable"; }
    const wanted = [];
    for (const w of want) { try { wanted.push(parse(w)); } catch (e) { /* a broken key never counts */ } }
    if (!wanted.length) return "wrong";
    const fair = wanted.filter((w) => !dodge(got, w));
    if (!fair.length) return "unsimplified";
    return fair.some((w) => { try { return same(got, w); } catch (e) { return false; } }) ? "right" : "wrong";
  }

  G.PCMath = { check, parse, MATH_MAX };
})();
