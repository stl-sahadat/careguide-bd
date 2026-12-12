# Database & Data Schema Specification

## Storage Layer Hierarchy

1. **Seeded Public Snapshots (`site/mock-data/*.json`):**
   Static JSON files (`faq.json`, `blog-sidebar.json`, `food.json`, `food-categories.json`) served by `site/_worker.js` and `server.mjs`.
2. **Local Persistence (`data/*.json`):**
   `contacts.json` and `mailing.json` updated by `server.mjs` on local form submissions.
3. **Browser Session Storage (`localStorage`):**
   Stores `cg_admin_token` (JWT-shaped demo token) for the 13-route admin shell.

---

## Entity & Payload Schemas

### Contact Form (`POST /contact` or `POST /api/contact`)
```json
{
  "name": "string",
  "email": "string",
  "phone": "string",
  "preferredCallTime": "string",
  "helpWith": "string",
  "message": "string"
}
```

### Newsletter (`POST /mailing` or `POST /api/mailing`)
```json
{
  "email": "string"
}
```

### Demo Admin Session Token (`POST /auth/login`)
```json
{
  "token": "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0...",
  "email": "string",
  "name": "string",
  "role": "Admin",
  "localDemo": true
}
```
