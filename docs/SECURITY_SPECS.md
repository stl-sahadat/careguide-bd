# Security Specifications

## Authentication & Demo Boundaries

- `/auth/login` and `/auth/register` issue unsigned (`alg: none`) demo JWT tokens purely to unlock client-side inspection of the 13-route admin shell.
- No production user credentials, database secrets, or live OAuth tokens are stored or contacted.
- `/auth/google` returns `501` in offline/edge demo mode.

---

## Path Traversal & Asset Isolation

- `server.mjs` normalizes paths via `path.posix.normalize` and rejects directory traversal outside `site/`.
- `site/_worker.js` delegates all static file reads to Cloudflare Pages `env.ASSETS.fetch(...)`.

---

## API & Input Boundaries

- Request bodies in `server.mjs` are bounded to `2 MB`.
- Invalid JSON payloads return `400 Bad Request` (`Invalid JSON body`).
- CORS headers are scoped to JSON API responses in `site/_worker.js`.
