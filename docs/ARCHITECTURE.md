# Architecture Specification

## System Topology

```
Client Browser
   |
   v
Cloudflare Pages Edge Network
   |
   +--> site/_worker.js
           |-- RSC / _tree prefetch  --> site/_rsc/<route>/(prefetch|index).txt
           |-- API requests          --> /mock-data/*.json + demo auth + form stubs
           |-- Trailing-slash check  --> 308 redirect /path -> /path/
           |-- Static assets         --> env.ASSETS (HTML, CSS, JS, fonts, HLS video)
           |-- Unknown routes        --> /404/index.html (404)
```

---

## Frontend & Edge Subsystems

### 1. Next.js App Router Presentation (`site/`)
- Prerendered Turbopack chunks with React 19 streaming SSR.
- All external Google Fonts, Cloudinary/CDN images, and HLS videos localized under `/assets/` and `/media/`.

### 2. Edge Routing Layer (`site/_worker.js`)
- Strips `/api/` prefix to normalize backend client requests.
- Serves RSC payloads with `text/x-component; charset=utf-8` and `Next-Router-Segment-Prefetch` headers.
- Delegates byte-range video requests (`Range: bytes=...`) directly to `env.ASSETS.fetch(request)`.

### 3. Local Development Server (`server.mjs`)
- Zero-dependency Node.js server (`node >= 18`) with chunked HTML streaming (`8 KB` chunks, `6 ms` interval) and local JSON persistence under `data/`.

---

## Technology Stack Matrix

| Layer | Technology |
|---|---|
| Frontend | Next.js App Router, React 19, Tailwind CSS, Bootstrap Icons |
| Edge Hosting | Cloudflare Pages + `_worker.js` |
| Local Runtime | Node.js ESM (`server.mjs`) |
| Verification | Puppeteer Core (`scripts/smoke.mjs`, `scripts/functional.mjs`, `scripts/compare.mjs`) |
