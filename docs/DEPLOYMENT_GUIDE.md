# Deployment Guide

## Platform Overview

- **Source Control:** GitHub (`stl-sahadat/careguide-bd`)
- **Production Hosting:** Cloudflare Pages (`careguide-bd.pages.dev`)
- **Build Output:** `site` (prebuilt static application + `_worker.js`)

---

## Deploying to Cloudflare Pages

### CLI Deployment
```bash
npx wrangler pages deploy ./site --project-name=careguide-bd
```

### GitHub Integration Settings (if connected in Cloudflare Dashboard)
- **Production branch:** `main`
- **Build command:** *(leave empty)*
- **Build output directory:** `site`

---

## Caching & Routing Rules

- HTML documents: `Cache-Control: public, max-age=0, must-revalidate`
- RSC payloads: `Cache-Control: no-store, must-revalidate`
- Canonical trailing slashes: `/path` redirects with `308` to `/path/` when `/path/index.html` exists

---

## Post-Deployment Verification Checklist

1. `GET /` returns `200 text/html; charset=utf-8`
2. `GET /career/` returns `200 text/html; charset=utf-8`
3. `GET /api/faq` returns `200 application/json` with seeded FAQ items
4. `POST /api/auth/login` returns `200` with a valid demo JWT token
5. `GET /dashboard/` renders the admin shell without 500 errors
