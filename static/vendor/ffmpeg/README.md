# ffmpeg.wasm wrapper

`@ffmpeg/ffmpeg` 0.12.15 (`dist/esm`, MIT, https://github.com/ffmpegwasm/ffmpeg.wasm), copied unchanged
except that the `.d.ts` files and `empty.mjs` were left out. The wrapper must be same-origin because it
starts its own module worker (`worker.js`).

The ~31 MB core (`@ffmpeg/core` 0.12.10, single-threaded, so no COOP/COEP headers are needed) is not
vendored: `static/activities/file-converter.html` fetches it from jsDelivr on first use and hands the
worker blob URLs. FFmpeg itself is LGPL/GPL (the core includes x264); it runs entirely in the visitor's
browser and the page credits it in its footer.

Upgrading: `npm pack @ffmpeg/ffmpeg`, copy `package/dist/esm/*.js` here and check `CORE_VERSION` in the
converter page still matches a published `@ffmpeg/core`.
