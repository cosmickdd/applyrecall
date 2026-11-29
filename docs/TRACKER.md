# Execution & Interruption Recovery Tracker

> **Purpose:** Single source of truth for **where we are right now**, **what was just completed**, **what broke / is blocked**, and **how to resume immediately after any interruption**.

---

## 1. Current Pointer (Updated: 2026-11-29)

| Field | Current State |
| --- | --- |
| **Active Phase** | **Phases 1–4 Complete** — Ready for **Phase 0 Production Smoke Test & Campus Launch** |
| **Last Completed Work** | Phase 4: Usage metering migration (`006_plans_and_usage.sql` + RLS), `usage_service.py` (`require_ai_credit` + atomic credit consumption + plan expiry/monthly cycle resets), `/api/billing/status` + `/api/billing/request-pass`, Apple Liquid Glass `PlacementPassModal`, live credit pills (`TopBar`, `Sidebar`, `/settings`), graceful `402` fallback in Chrome extension (`popup.js`), rebuilt `applyrecall-extension.zip`, and 3 new Phase 4 tests |
| **Latest Code Commit** | Updated on push of Phase 4 (`test_phase4_usage_metering.py` + Phase 4 implementation) |
| **Frontend Check** | `cd dashboard; npx tsc --noEmit` — **PASSED (0 errors)** |
| **Extension Prompt Tests** | `node scripts/test_extension_prompt_rules.js` — **PASSED** (`all project prompt cases passed`) |
| **Backend Tests (`pytest`)** | **63 passed, 13 skipped** (all local SQLite tests pass; live Postgres integration tests skip without `TEST_DATABASE_URL`) |
| **Next Immediate Action** | 1. Confirm production env vars (Vercel Supabase keys + Render `GEMINI_API_KEY`, `UPI_ID` / `ADMIN_TELEGRAM_CHAT_ID`, DB migrations `005` & `006`)<br>2. Run Phase 0 live smoke test & campus ATS audit (`Internshala`, `Wellfound`, `Unstop`, `Superset`) |

---

## 2. How to Resume After Any Interruption (3-Step Protocol)
If you come back after hours, days, or an unexpected session reset:
1. **Check Git & Working Tree:** Run `git status; git log -n 5 --oneline` to confirm whether uncommitted changes exist or what commit is live.
2. **Read Section 1 & Section 4 below:** Confirm the current active task, any open blockers, and environment checks.
3. **Run Baseline Sanity Check:**
   - Frontend: `cd dashboard; npx tsc --noEmit`
   - Backend: `cd backend; $env:PYTHONPATH="."; .\venv\Scripts\pytest.exe -v`
4. **Continue from the first `[ ]` or `[~]` item** in Section 3.

---

## 3. Master Task Tracker

Legend: `[x]` Done · `[~]` In Progress · `[!]` Blocked / Needs User Action · `[ ]` Pending

### Completed Foundation (Pre-Roadmap & Phase 0 Code)
- [x] **Google Search Console & Tag Manager Setup** (`38cbf91`, `c0c7206`)
  - Added static verification file `dashboard/public/google7f64a01a413f8199.html`.
  - Injected `GTM-WTMKFPCX` directly in `<head>` of `dashboard/app/layout.tsx`.
  - Expanded `sitemap.ts`, `robots.ts`, and fixed `manifest.ts` icon path.
- [x] **Overview PostgreSQL 500 Bugfix** (`f2dc642`)
  - Fixed SQLite-only `datetime(...)` function in `backend/app/routers/dashboard.py` to direct timestamp comparison (`due_at <= ?`, `r.reminder_at <= ?`).
- [x] **Landing Page Revamp** (`498c309`, `4577c22`, `436463c`, `02c5aa5`, `9ee32fb`, `67aa948`)
  - Fixed hero CTA spacing (`cold-email-crowd-hero.tsx`), removed kicker pill, updated tagline to *"Apply once. Recall everything."*.
  - Integrated shadcn `Card` (`components/ui/card.tsx`), `lib/utils.ts`, and bespoke `features-8.tsx` bento section with `#2142E7` vector graphics & simple copy.
  - Added bespoke `/answer-library.jpg` showcase in `#answers` section (text left, visual right) and moved ATS portal grid below it.
- [x] **Dashboard Calm Aesthetic + Apple Liquid Glass Revamp** (`f4386ff`, `ec67b99`, `1bccbaa`)
  - Unified `tailwind.config.js` (`background`, `foreground`, `card`, `muted`, `border`, `#F3F5FA` canvas, `20px`/`24px` radii, soft shadows).
  - Updated `Sidebar.tsx`, `TopBar.tsx`, and `AppShell.tsx` (with floating mobile pill bar).
  - Decluttered Overview (`fernly-project-dashboard.tsx` + `app/overview/page.tsx`): removed sprint stopwatch, inner duplicate tabs, and dummy seed views; added Apple Liquid Glass `AddAppDialog`.
  - Replaced raw technical Supabase/HTTP errors with user-friendly messages in `auth-context.tsx` and `api.ts`.
- [x] **Project Documentation & Tracker** (`docs/`)
  - Created `docs/README.md`, `PRODUCT_VISION.md`, `ARCHITECTURE.md`, `REVENUE_MODEL.md`, `ROADMAP.md`, and `TRACKER.md`.

### Phase 0 — Environment & Live Verification
- [!] **Vercel Environment Variables:** Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` in Vercel project settings *(User confirmed they will set this; currently shows friendly message `"Sign-in is temporarily unavailable"` if unset)*.
- [!] **Backend Environment Variables:** Confirm `GEMINI_API_KEY` and `AUTO_MIGRATE=true` (or run `005_outreach_autopilot.sql`) on production backend host (Render).
- [ ] **End-to-End Smoke Test on Live URLs:** Sign up → Upload resume → Pair extension → Autofill 1 form → Confirm logged in `/overview` and `/outreach`.
- [ ] **Indian Job Portal Audit (`extension/content.js`):** Test field detection on Internshala, Wellfound, Unstop, Superset alongside Greenhouse/Lever/Workday/Ashby.

### Phase 1 — Unified Gemini Brain & 30s Onboarding *(Completed)*
- [x] Refactor `backend/app/services/ai.py` with shared `generate_json(...)` Gemini helper + retry/fallback.
- [x] Upgrade `backend/app/services/resume_parser.py` (`parse_resume_with_ai_fallback`) to extract Profile + Experiences + Projects + up to 5 starter Answer Library items when `GEMINI_API_KEY` is present (with deterministic fallback).
- [x] Add atomic bulk-onboarding save endpoint (`POST /api/profile/resume-onboard`) in `backend/app/routers/profile.py`.
- [x] Update `dashboard/app/profile/page.tsx` with **"Review Resume Extraction"** + 1-click **"Save All to My Vault"** preview UI.
- [x] Write & pass unit/integration tests (`backend/tests/test_phase1_ai_onboarding.py` — 4/4 passed).

### Phase 2 — Smart Answer Matching, Tailoring & Self-Learning Autofill *(Completed)*
- [x] Add `POST /api/answers/tailor` in `backend/app/routers/answers.py` (uses `matching.py` first for exact recall, then `ai.tailor_answer_with_ai` respecting `max_chars`/`max_words`).
- [x] Add `POST /api/answers/learn` upsert endpoint in `backend/app/routers/answers.py` to capture edited/newly written essays without duplicates.
- [x] Add `POST /api/profile/map-fields` in `backend/app/routers/profile.py` (rule-based + Gemini mapping for unfamiliar ATS labels).
- [x] Add **Tailor** action + field mapping + self-learning edit capture in `extension/content.js`, `extension/background.js`, `extension/popup.js`, `extension/popup.css`, and rebuilt `dashboard/public/applyrecall-extension.zip`.
- [x] Verify Phase 2 tests (`backend/tests/test_phase2_smart_answers.py` — 4/4 passed; `scripts/test_extension_prompt_rules.js` — passed).

### Phase 3 — Fit Check, Referral DM, Interview Prep & NL Telegram *(Completed)*
- [x] Add `POST /api/applications/fit-check` + compact Fit Card in `extension/popup.html`, `extension/popup.js`, and `extension/content.js`.
- [x] Add LinkedIn Referral DM template/draft mode (`kind="referral_dm"`, `<65` words) in `backend/app/routers/outreach.py`, `backend/app/services/ai.py`, `dashboard/components/FollowUpModal.tsx`, and `dashboard/app/outreach/page.tsx`.
- [x] Add `POST /api/applications/{id}/prep` Interview Prep Brief generator + `InterviewPrepCard` in `dashboard/app/applications/page.tsx` + automatic Telegram push on status transition to `Interview`.
- [x] Add natural-language intent handling to `backend/app/services/telegram_service.py` (Gemini copilot + `/prep` interview brief + `/start CODE` deep linking + auto webhook registration + `@APPLYRECALLBOT` website links + mobile `/apply`, `/saved`, Share URLs, inline action buttons, screenshot & voice note multimodal capture via `application_capture.py`).
- [x] Verify Phase 3 tests (`backend/tests/test_phase3_features.py` — 4/4 passed) & rebuild `dashboard/public/applyrecall-extension.zip`.

### Phase 4 — Usage Metering & UPI Validation Readiness *(Completed)*
- [x] Add `006_plans_and_usage.sql` (`plan`, `plan_expires_at`, `ai_credits_used`, `ai_credits_reset_at`, `ai_resume_imports_used`, `bonus_ai_credits`, `usage_events` + RLS/grants + SQLite fallback parity).
- [x] Add `require_ai_credit` & `consume_ai_credit` in `backend/app/services/usage_service.py` across AI routes (Free tier: 10 AI credits + 1 AI resume import; exact Answer Library recall & basic autofill stay unlimited/₹0; Pro: unlimited).
- [x] Add billing/usage endpoints (`/api/billing/status`, `/api/billing/request-pass`), remaining-credits pills (`TopBar.tsx`, `Sidebar.tsx`, `settings/page.tsx`), Apple Liquid Glass `PlacementPassModal.tsx`, and Chrome extension `402` fallback (`popup.js`).
- [x] Verify Phase 4 tests (`backend/tests/test_phase4_usage_metering.py` — 3/3 passed) & rebuild `dashboard/public/applyrecall-extension.zip`.

---

## 4. Interruption & Incident Log (What Happened, Why, How Fixed)

| Date | Area | What Happened / Interrupted | Root Cause | Resolution / Current Status |
| --- | --- | --- | --- | --- |
| 2026-11-28 | Vercel Build | `app/og/route.tsx` failed build (`"size" is not a valid Route export field`) | Next.js only allows `size` export on `opengraph-image.tsx`, not `route.tsx` | **Resolved** (`bdbfb61`): renamed to `app/og/opengraph-image.tsx` & exported `Image()` |
| 2026-11-28 | Google Analytics | `GA4` measurement ID missing; user provided `GTM-WTMKFPCX` and saw "Data collection isn't active" | `next/script` injected dynamically in `<body>` + Brave Shields blocks `googletagmanager.com` | **Resolved** (`c0c7206`): placed `GTM-WTMKFPCX` directly in `<head>` of `layout.tsx`; user should test with Brave Shields off & verify GTM container is published |
| 2026-11-29 | Overview API | Dashboard showed `HTTP Error 500` & `Offline` badge after outreach push | `backend/app/routers/dashboard.py` used SQLite `datetime(...)` which fails in PostgreSQL (`PostgresConnectionWrapper` only translates `?` → `$n`) | **Resolved** (`f2dc642`): replaced with direct `due_at <= ?` and `r.reminder_at <= ?` |
| 2026-11-29 | Overview Modal | "Add a job application" modal was transparent with background text bleeding through | `bg-card`, `bg-muted`, `text-foreground`, `border-border` were missing in `tailwind.config.js` | **Resolved** (`ec67b99`): added surface tokens to `tailwind.config.js` + styled modal with Apple Liquid Glass CSS |
| 2026-11-29 | Auth UX | Login/Signup showed `"Supabase authentication is not configured. Please set NEXT_PUBLIC_SUPABASE_URL..."` | Raw developer error returned by `auth-context.tsx` when env vars aren't set on Vercel | **Code fixed** (`1bccbaa` shows friendly copy); **Env vars still need to be added in Vercel** |
| 2026-11-29 | Backend Tests | Local `pytest` check failed when calling bare `pytest` / `.venv` | Venv lives at `backend\venv\Scripts\pytest.exe` (and requires `PYTHONPATH=.` + Postgres test DB) | **Noted**: Use `cd backend; $env:PYTHONPATH="."; .\venv\Scripts\pytest.exe -v` |
| 2026-11-29 | FollowUpModal (`POST /api/outreach/preview` + `outreach.py`) | Opening Follow-up draft on a `Saved` application showed HTTP 500 (`"Something went wrong on our end..."`) | `outreach.py` compared PostgreSQL `UUID` columns (`contacts.id`, `outreach_messages.contact_id`) to empty string `''` (`COALESCE(?, '')`, `contact_id = ''`) and passed integers `0`/`1` into `ai_generated BOOLEAN` (`create_plan`, `draft_step`); `contacts.py` `move_contact` also checked `contact_id = ''` | **Resolved**: Removed `UUID = ''` comparisons in `outreach.py` & `contacts.py`, switched `ai_generated` params to Python `bool`, added PG type-safety regression test (`test_outreach_contact.py`) |
| 2026-11-29 | Telegram Bot (`@Applyrecallbot` `/start`) | Sending `/start` in Telegram produced no reply in production (`https://applyrecall.onrender.com/health` showed `webhook_url: "https://applyrecall.onrender.com"`) | `TELEGRAM_WEBHOOK_URL` was set to the root domain without `/api/telegram/webhook`, so Telegram sent updates to `/` instead of `/api/telegram/webhook` | **Resolved**: Normalized `effective_telegram_webhook_url` in `config.py` so root or `/telegram/webhook` URLs auto-append `/api/telegram/webhook` and re-register on Render startup |

---

## 5. Key Architectural Decisions Log

| Decision | Why We Chose It | Reference |
| --- | --- | --- |
| **Put `GTM-WTMKFPCX` directly in `<head>` with hardcoded fallback** | Matches Google's exact verification spec and works on Vercel even if env var isn't set | [layout.tsx](../dashboard/app/layout.tsx) |
| **Keep overview free of stopwatch & dummy Kanban/Calendar tabs** | Users reported clutter and useless widgets; real Applications/Outreach/Reminders pages already exist | [fernly-project-dashboard.tsx](../dashboard/components/ui/fernly-project-dashboard.tsx) |
| **Apple Liquid Glass modals (`rgba(255,255,255,0.92)` + `blur(32px)`)** | Gives tactile water-drop depth without sacrificing text legibility | [fernly-project-dashboard.tsx](../dashboard/components/ui/fernly-project-dashboard.tsx) |
| **Gemini optional with deterministic templates/regex fallbacks** | App never crashes or blocks users if `GEMINI_API_KEY` is missing or rate-limited; keeps free-tier margins ~90% | [ai.py](../backend/app/services/ai.py), [resume_parser.py](../backend/app/services/resume_parser.py) |
| **India-first UPI Season Pass instead of USD monthly card sub** | Matches student purchasing behavior (no credit card required, seasonal urgency) | [REVENUE_MODEL.md](./REVENUE_MODEL.md) |
