# Reverse-engineering report — careguidebd.com

Capture window: 2026-12-11 23:20 → 2026-12-12 01:30 (Asia/Dhaka).
Target: `https://careguidebd.com/` and the resources it loads.

This document records what was observed, how it was verified, and what remains
unknown. Findings are separated into **observed** (returned by the target),
**derived** (inferred from static analysis) and **chosen** (reproduction decisions).

---

## 1. Delivery stack

Observed from response headers on `GET /`:

```
server: cloudflare
via: 1.1 Caddy
x-nextjs-cache: HIT
x-nextjs-prerender: 1
x-nextjs-stale-time: 300
vary: rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch
content-security-policy: frame-ancestors 'self'; base-uri 'self'; object-src 'none'; upgrade-insecure-requests
```

Derived: a Next.js **App Router** application, statically prerendered, behind Caddy and
Cloudflare. Client chunks are Turbopack output (`/_next/static/chunks/<build-id>.js`,
`turbopack-*.js` bootstrap). React 19 streaming with RSC flight payloads.

The document is delivered **streamed** (`transfer-encoding: chunked`, 40+ flushes over
~500 ms); this matters for hydration (see §6).

## 2. Route inventory

43 URLs in `sitemap.xml`; crawling the rendered link graph added the rest. 80 documents
were captured (79 routes plus the custom 404):

- `/`, `/about/`, `/service/`, `/team/`, `/nusrat-shova/`, `/contact/`, `/career/`,
  `/blog/`, `/faq/`, `/testimonial/`
- 5 service pages under `/service/` (web-development, digital-marketing,
  back-office-support, image-video-editing, seo)
- 23 blog posts under `/blog/…`
- 24 job pages under `/career/…` (several are not in the sitemap)
- `/privacy-policy/`, `/terms-and-conditions/`, `/disclaimer/`
- `/login/`, `/register/`, `/forgot-password/`, `/food-menu/`, `/dashboard/`,
  12 further admin shell routes under `/dashboard/…`

`robots.txt` disallows `/dashboard/` and `/api/`. There is no `/api/*` route on the web
origin: the browser calls a **separate API host** (§4).

## 3. Static resources

Observed while crawling:

- 37–41 JavaScript chunks per document, 4 global stylesheets plus
  `/assets/css/{font-faces,tailwind,bootstrap-icons.subset,theme,magnific-popup}.css`
- Google Fonts served from `fonts.gstatic.com`: **80 woff2 files** (Fira Sans + Poppins,
  multiple weights and unicode subsets) referenced from `font-faces.css`
- Images from three CDNs: `images.careguidebd.com` (14), `images.cottagehome.care` (55),
  `res.cloudinary.com` (59)
- Two 1080p **HLS** videos on `videos.cottagehome.care` (master → variant → `.ts`
  segments, 14 files, ~81 MB)
- `/manifest.webmanifest`, `/favicon.ico`, `/robots.txt`, `/sitemap.xml`, `/og/default.png`

The reproduction localizes all of the above: 548 files, 112.5 MB under `site/`.

## 4. API contract

Derived by static analysis of the client bundle (REA `analyze_web_bundle`, 42 scripts)
and confirmed against the origin:

```
base     https://api.careguidebd.com
headers  X-API-Key: cottageadminmrdev        (public storefront key, shipped in the bundle)
         Authorization: Bearer <jwt>          (admin calls)
         X-Captcha-Token: <turnstile token>   (forms)
```

| Method | Path | Used by |
| --- | --- | --- |
| POST | `/contact/` | contact form `{name, email, phone, preferredCallTime, helpWith, message, website?}` |
| POST | `/mailing` | footer newsletter `{email, website?}` |
| POST | `/auth/login` | admin login `{email, password}` → `{token, email, name, picture, role}` |
| POST | `/auth/register` | admin registration |
| POST | `/auth/forgot-password` | password reset request |
| POST | `/auth/google` | Google credential exchange |
| GET | `/faq` | FAQ data (page is also prerendered with it) |
| GET | `/blog/sidebar` | blog categories / recent posts |
| GET | `/food`, `/food/categories` | food menu (requires sign-in to show items) |
| GET | `/food-orders/my-orders`, POST `/food-orders` | ordering |
| GET/POST | `/blog/${id}/comments`, `/blog/comments/${id}/reply` | comments |
| GET | `/contact?page=&size=` | admin message list |
| DELETE | `/contact/${id}`, PATCH `/contact/status/${id}` | admin message actions |
| DELETE | `/employee/${id}` | admin employee actions |

Reads require `Origin: https://careguidebd.com` (or a referer) in addition to the key;
without it the API answers `403 {"message":"Access Denied! Unauthorized Access."}`.

## 5. Client behaviour

- **Forms** use react-hook-form + a toast library. Submit is disabled until a Cloudflare
  Turnstile token exists; the token is sent as `X-Captcha-Token`.
- **Auth** stores a JWT in `localStorage.cg_admin_token`; the provider decodes
  `token.split('.')[1]` client-side to restore the session and checks `exp`. Roles are
  capitalised: `"Admin"` and `"Editor"`. Login redirects to `/dashboard` (Editor →
  `/dashboard/admin-blog`); the dashboard layout redirects unauthenticated users to
  `/login/`.
- **Router** prefetches visible links with `Next-Router-Segment-Prefetch: /_tree` and
  receives a small route-tree flight payload (≈400–900 bytes) rather than the page payload
  (≈20–35 KB). Serving the full payload for a segment prefetch makes the client retry
  forever.
- **Third party**: Google Tag Manager (`GTM-T3GX235F`), Turnstile
  (`0x4AAAAAAFinm8a4FlURP7EB`), Google Identity Services, a Google Maps embed on
  `/contact/`, and a chat widget on
  `chatbot-555466617522.asia-southeast1.run.app`.

## 6. Reproduction decisions

**Chosen:** mirror the bytes and re-implement only the server semantics, instead of
rewriting the application from scratch. Reason: the shipped client is the ground truth for
behaviour; a source rewrite could not be verified against it.

Three non-obvious problems had to be solved:

1. **Flight framing.** RSC text rows are `<id>:T<hex-length>,<text>` where the length is the
   character count of the following text. Rewriting a CDN URL inside a row without
   updating the prefix corrupts framing; the client then throws
   `Cannot read properties of null (reading 'enqueueModel')` and shows the
   "This page couldn't load" boundary. `scripts/render.mjs` parses the stream row by row,
   rewrites payloads, and re-emits correct prefixes, refilling the original
   `self.__next_f.push(...)` calls in place so streaming order is preserved.
2. **Segment prefetch payloads.** Captured separately with
   `Next-Router-Segment-Prefetch: /_tree`; served only when that header is present.
3. **Streaming.** Serving an HTML document in one write makes React hydrate after the whole
   document (including late flight data) is parsed, which produces a Suspense hydration
   mismatch (`React #418`). Flushing the document incrementally — as the origin does —
   removes it.

**Mocked locally** (cannot exist without the production backend): the API itself, the
Turnstile challenge, GTM, Google Identity Services. Public reads (`/food`, `/faq`,
`/blog/sidebar`) were captured from the origin and are served verbatim; the admin data
endpoints return empty collections.

## 7. Verification

Desktop viewport 1440×900, three scroll positions per route, animations frozen,
carousels reset. Reports: `.recon/smoke.json`, `.recon/functional.json`,
`.recon/visual-report.json`; screenshots in `.recon/visual/`.

| Check | Result |
| --- | --- |
| `scripts/smoke.mjs` — 79 routes | **79/79** load with title, h1, images intact; **0** console errors, **0** failed requests, **0** broken images |
| `scripts/functional.mjs` | 3-step SPA navigation + back stay in one document; newsletter success; login → `/dashboard/`; custom 404 with status 404; prefetch settles at 19 requests and stops |
| Contact + newsletter forms | submit against the local API and persist to `./data` |
| HLS video | plays locally at 1080p, duration 19.6 s, same segments as the origin |
| `scripts/offline.mjs` | **9/9** sampled routes render with every non-local request aborted; 0 broken local images |
| `scripts/compare.mjs` — desktop | **63/79 pixel-identical**; 1 at 0.15 % (Google sign-in iframe on `/food-menu/`); 15 differ only on the login card. With time-dependent carousels hidden, every carousel page measures **0.000 %** |
| `scripts/compare.mjs` — mobile 390×844 (sample) | 5/6 pixel-identical (`/`, `/about/`, `/contact/`, `/career/`, a blog post); `/service/` differs only in the carousel |
| Chunk integrity | local chunks match the origin byte-for-byte except the deliberately patched API/GTM/Turnstile references |

The two remaining differences are explained, not defects:

1. **Login card (and every `/dashboard/*` route, which redirects there when signed
   out).** Cloudflare Turnstile cannot issue a token to an automated browser at an
   unregistered origin, so the live page stays on "Running security check…". The local
   shim issues the token immediately, so the form is usable. With the card masked the
   pages differ by 0.046 % (one corner widget). This is the only place where the
   reproduction is deliberately *more* functional than the headless original.
2. **Carousels (home events slider, `/service/` slider).** Swiper autoplay advances and
   reorders slides in the DOM, so two captures can land on different slides. Slide
   content, images and geometry are identical (same slides, text and boxes). Masking the
   carousels makes both pages measure **0.000 %**; the same pages also measured 0.000 %
   without masking when both captures happened to land on the same slide.

`/food-menu/` shows a Google Identity Services button inside a third-party iframe; the
0.15 % difference is inside that iframe.

## 8. Coverage and unknowns

- Content is a snapshot; the origin changes. Re-running `refresh.mjs` + `render.mjs`
  re-syncs it.
- The admin dashboard's data views were not exercised against production (no credentials,
  and doing so would be outside a public-site reproduction). Only its public shell is
  mirrored.
- OAuth, maps and the chat widget require their third-party origins; they degrade
  gracefully offline.
- Server-side behaviour of the original API (validation, rate limiting, storage) is not
  reproduced — the local API accepts and persists submissions in `./data`.
- No authentic signature/verification material is reproduced; the injected JWT is a local
  placeholder with `alg: none` semantics.
