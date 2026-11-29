# Technical Architecture & Codebase Map

## 1. Repository Layout

```text
applyrecall/
├── backend/                     # FastAPI (Python) API + Reminder Worker
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, router registration
│   │   ├── config.py            # Settings loaded from env (Supabase, Postgres, Gemini, Telegram)
│   │   ├── database.py          # Dual SQLite (dev/test) + asyncpg PostgreSQL (prod) wrapper & RLS
│   │   ├── cli.py               # Migration CLI (`python -m app.cli migrate`)
│   │   ├── migrations/          # Immutable versioned SQL migrations (001–005)
│   │   ├── models/schemas.py    # Pydantic request/response models
│   │   ├── routers/             # auth, dashboard, applications, answers, profile, contacts, outreach, reminders, telegram_router
│   │   └── services/            # ai, resume_parser, matching, outreach, followup, reminder_service, telegram_service
│   └── tests/                   # pytest suite (test_contact_move.py, test_outreach_contact.py)
├── dashboard/                   # Next.js 14 App Router + Tailwind + TypeScript (Vercel)
│   ├── app/                     # overview, applications, answers, outreach, reminders, profile, settings, extension, login, signup, og
│   ├── components/              # AppShell, Sidebar, TopBar, LandingView, AuthModal, FollowUpModal, ui/*
│   ├── lib/                     # api.ts, auth-context.tsx, supabase.ts, utils.ts
│   └── public/                  # google7f64a01a413f8199.html, answer-library.jpg, og-image.jpg, favicon.svg, applyrecall-extension.zip
├── extension/                   # Chrome / Chromium MV3 Extension
│   ├── manifest.json            # Extension permissions & entry points
│   ├── background.js            # Auth/token sync & tab-isolated state
│   ├── content.js               # Form detection, safe autofill, prompt matching, contact scraping
│   └── popup.{html,css,js}      # Extension popup UI
├── docs/                        # Project memory, roadmap & live execution tracker
└── render.yaml                  # Render backend service deployment config
```

## 2. Database & Migrations (`backend/app/migrations/`)
All PostgreSQL migrations are checksum-verified in `schema_migrations` and immutable once applied:
1. `001_initial_schema.sql` — Core tables (`profiles`, `experiences`, `projects`, `answers`, `applications`, `application_events`, `reminders`, `pairing_codes`, `device_connections`, `telegram_connections`).
2. `002_enable_rls_and_policies.sql` — Row Level Security across tables.
3. `003_add_reminder_lease_columns.sql` — Atomic worker lease locking (`claim_token`, `processing_expires_at`).
4. `004_non_spoofable_rls_and_role_grants.sql` — Strict 3-role DB split (`applyrecall_migrator`, `applyrecall_app`, `applyrecall_worker`).
5. `005_outreach_autopilot.sql` — `contacts` and `outreach_messages` tables + RLS + role grants.

### Critical Database Portability Rule (SQLite ↔ PostgreSQL)
- `PostgresConnectionWrapper` in [database.py](../backend/app/database.py) **only** translates `?` placeholders to `$1, $2, ...` and adapts ISO timestamp strings to `datetime` objects.
- **Never** use SQLite-only functions like `datetime(col)`, `strftime(...)`, `IFNULL(...)`, or `INSERT OR REPLACE` inside router/service SQL queries. Use direct timestamp comparisons (`col <= ?`).

## 3. Authentication, SEO & Analytics
- **Auth:** Supabase Auth (`JWT HS256`) on Dashboard + SHA-256 hashed `X-Device-Token` for Chrome Extension + `/link CODE` for Telegram.
- **User-Friendly Errors:** [auth-context.tsx](../dashboard/lib/auth-context.tsx) and [api.ts](../dashboard/lib/api.ts) translate raw Supabase / HTTP 500 strings into friendly copy.
- **Google Analytics / Tag Manager:** `GTM-WTMKFPCX` injected directly in `<head>` in [layout.tsx](../dashboard/app/layout.tsx) (configurable via `NEXT_PUBLIC_GTM_ID`).
- **Google Search Console:** Verified via static file [google7f64a01a413f8199.html](../dashboard/public/google7f64a01a413f8199.html), plus dynamic [sitemap.ts](../dashboard/app/sitemap.ts) and [robots.ts](../dashboard/app/robots.ts).

## 4. Environment Variables Checklist

### Dashboard (Vercel / `dashboard/.env.local`)
| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | Yes | Backend API base URL (e.g. Render URL `/api`) |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase public anon key |
| `NEXT_PUBLIC_GTM_ID` | Optional | Defaults to `GTM-WTMKFPCX` in `layout.tsx` |

### Backend (Render / `backend/.env`)
| Variable | Required | Purpose |
| --- | --- | --- |
| `APP_ENV` | Yes | `development` or `production` |
| `DATABASE_URL` | Yes | `applyrecall_app` Postgres DSN |
| `MIGRATION_DATABASE_URL` | Yes (prod) | `applyrecall_migrator` DSN (or set `AUTO_MIGRATE=true`) |
| `SUPABASE_URL`, `SUPABASE_JWT_SECRET` | Yes | JWT verification |
| `GEMINI_API_KEY` | Optional (Phase 1+ AI) | Powers Gemini drafting, AI resume import, tailoring & prep |
| `GEMINI_MODEL` | Optional | Defaults to `gemini-2.5-flash` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` | Optional | Telegram notifications & commands |
