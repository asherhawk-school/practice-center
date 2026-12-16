# jolt (vendored)

`jolt.wasm` is the `jolt-web` crate from https://github.com/asherhawk-school/jolt (MIT, see `LICENSE`),
built from the `jolt-main.zip` snapshot with:

```bash
cargo build -p jolt-web --lib --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/jolt_web.wasm jolt.wasm
```

It is loaded by `static/activities/jolt-runtime.js` (the Java Sandbox's fast path). No JS glue from the
jolt repo is used; the worker talks to the raw exports (`jolt_alloc`, `jolt_free`, `jolt_run`,
`jolt_input`, `jolt_eof`) and provides the `env.host_*` imports.
