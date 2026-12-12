# Care Guide BD

Full offline reproduction and Cloudflare Pages edge runtime for **Care Guide BD** (`careguidebd.com`), structured under the NI10 modular specification standard.

---

## Executive Summary

This repository contains the complete 79-route Next.js App Router build of Care Guide BD (`site/`), including public marketing pages, 24 career job pages, 23 blog posts, FAQ, food menu, authentication views, and the 13-route admin shell. It includes a zero-dependency Node.js local server (`server.mjs`), a Cloudflare Pages edge worker (`site/_worker.js`), and the verification toolchain (`scripts/`).

---

## Technical Documentation Index

| Document | Responsibility |
|---|---|
| [docs/AI_DEVELOPER_GUIDE.md](docs/AI_DEVELOPER_GUIDE.md) | Principal stakeholder profile, rules, architectural map, and AI onboarding |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System topology, RSC/_tree prefetching, HLS video, and stack matrix |
| [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md) | Mock-data entities, JWT session shape, and form submission schemas |
| [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md) | GitHub integration, Cloudflare Pages deployment, and verification |
| [docs/SECURITY_SPECS.md](docs/SECURITY_SPECS.md) | Demo authentication model, path safety, CORS, and privacy boundaries |
| [docs/REVERSE-ENGINEERING.md](docs/REVERSE-ENGINEERING.md) | Complete reverse-engineering findings and verification coverage |

---

## Key Architectural Highlights

- **79 Verified Routes:** Home, Company, 5 Services, Team, Leadership, Contact, Careers + 24 Job Details, Blog + 23 Posts, FAQ, Testimonials, Policies, Auth, Food Menu, and the 13-route Admin Shell.
- **Full RSC & `/_tree` Prefetching:** Serves captured React Server Component flight payloads (`site/_rsc/`) for seamless client-side App Router navigation.
- **Seeded Public API + Demo Auth:** Serves `site/mock-data/` for `/faq`, `/blog/sidebar`, `/food`, and `/food/categories`, and issues demo JWT sessions for `/auth/login` and `/auth/register`.
- **Cloudflare Pages Ready:** Preconfigured with `site/_worker.js` for edge deployment.

---

## Repository Directory Tree

```
careguide-bd/
|-- README.md
|-- package.json
|-- server.mjs
|-- .gitignore
|-- docs/
|   |-- AI_DEVELOPER_GUIDE.md
|   |-- ARCHITECTURE.md
|   |-- DATABASE_SCHEMA.md
|   |-- DEPLOYMENT_GUIDE.md
|   |-- SECURITY_SPECS.md
|   |-- REVERSE-ENGINEERING.md
|-- site/
|   |-- _worker.js
|   |-- _next/
|   |-- _rsc/
|   |-- assets/
|   |-- media/
|   |-- mock-data/
|   |-- index.html
|-- scripts/
|-- lib/
|-- data/
```

---

## Quick Start

### Prerequisites
- Node.js `>= 18`
- Wrangler CLI (for Cloudflare Pages deployment)

### Local Development
```bash
npm start
# Serves site/ at http://127.0.0.1:3000
```

### Cloudflare Pages Deployment
```bash
npx wrangler pages deploy ./site --project-name=careguide-bd
```

---

## Deployment Overview

- **GitHub Repository:** `stl-sahadat/careguide-bd`
- **Cloudflare Pages Project:** `careguide-bd`
- **Build Output Directory:** `site`
- **Edge Worker Entry:** `site/_worker.js`

---

## Contributors & Ownership

- **Md Sahadat Hossain** (`@stl-sahadat`) - Project Owner, Maintainer & Lead Contributor
