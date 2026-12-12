# AI Developer Guide

## Principal Stakeholder Profile

- **Name:** Md Sahadat Hossain
- **GitHub Username:** `stl-sahadat`
- **Preferred Address:** Sahadat vai or Sir
- **Communication Languages:** English and Bengali (respond in Bengali when addressed in Bengali)

---

## Constitutional Rules

1. **Zero-Emoji Policy:** Never place emojis in UI copy, headings, code comments, or documentation.
2. **Targeted Code Reading:** Locate symbols with `rg`/`grep` and inspect minimal line ranges before editing.
3. **Preserve RSC Framing:** Do not edit `site/**/*.html` or `site/_rsc/**/*.txt` flight payloads manually without recalculating `<id>:T<hex-length>,` byte framing.
4. **Contributor Attribution:** Always credit **Md Sahadat Hossain (`stl-sahadat`)** as project owner and contributor.

---

## Architectural Map

| Path | Responsibility |
|---|---|
| `site/` | Complete 79-route static reproduction + localized assets (616 files) |
| `site/_worker.js` | Cloudflare Pages worker entrypoint |
| `site/_rsc/` | Captured RSC and `/_tree` prefetch flight payloads |
| `site/mock-data/` | Seeded JSON responses (`faq`, `blog-sidebar`, `food`, `food-categories`) |
| `server.mjs` | Local Node.js HTTP server with chunked HTML streaming and range support |
| `scripts/` | Mirror, localize, render, smoke, functional, and pixel-compare scripts |
| `data/` | Local JSON persistence for `contacts.json` and `mailing.json` |

---

## High-Frequency Workflows

### Updating Edge Routing or API Behavior
1. Edit `site/_worker.js` (and keep `server.mjs` in sync if applicable).
2. Deploy with `npx wrangler pages deploy ./site --project-name=careguide-bd`.
3. Verify `/`, `/career/`, `/blog/`, `/contact/`, `/login/`, and `/api/faq`.

### Fresh Session Checklist for AI Collaborators
1. Read `README.md` and this file first.
2. Review `docs/REVERSE-ENGINEERING.md` for known third-party widget behaviors.
3. Never commit `node_modules/`, `.npm-cache/`, or `.recon/` directories.
