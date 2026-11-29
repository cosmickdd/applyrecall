# ApplyRecall

> **Apply once. Remember everything. Stay in control.**

ApplyRecall is an intelligent job application management and memory platform designed for students and job seekers applying across dozens of careers portals and ATS platforms.

> **Project Documentation & Live Tracker:** See [docs/README.md](./docs/README.md) for product strategy, architecture, revenue model, phased roadmap, and **[docs/TRACKER.md](./docs/TRACKER.md)** to see exact current status or resume after any interruption.

---

## 01. Architecture Overview

ApplyRecall connects three user surfaces backed by a single source of truth:

```
+-------------------------------------------------------------------------------+
|                             CHROME EXTENSION                                  |
|   * Content script (detects job postings, JSON-LD, form fields)               |
|   * Tab-isolated application context (prevents multi-tab state corruption)    |
|   * Safe autofill (preserves existing field inputs; skips sensitive fields)   |
|   * Answer memory (matches approved answers, saves unmapped prompts)          |
|   * Submission detection (prompts to confirm submission & schedules reminders)|
+---------------------------------------+---------------------------------------+
                                        | (HTTPS / X-Device-Token)
                                        v
+-------------------------------------------------------------------------------+
|                           FASTAPI PYTHON BACKEND                              |
|   * Supabase JWT verification (signature, issuer, expiration, sub claim)      |
|   * Device token engine (SHA-256 hashed tokens, atomic single-use pairing)    |
|   * Strict scoping rules (universal vs company-specific vs application)       |
|   * Reminders engine (exponential backoff retry, terminal status guard)       |
|   * Telegram assistant router (webhook secret check, update_id deduplication) |
|   * Strict CORS enforcement (no wildcards in production)                      |
+-------------------+---------------------------------------+-------------------+
                    |                                       |
                    v                                       v
+---------------------------------------+   +-----------------------------------+
|         SUPABASE POSTGRESQL           |   |       TELEGRAM BOT ASSISTANT      |
|   * Row Level Security (RLS) on all   |   |   * Quick status queries          |
|     12 production tables              |   |   * Conversational updates        |
|   * Profiles, Experiences, Projects   |   |   * Follow-up draft generation    |
|   * Answer library with scope flags   |   |   * Follow-up reminder alerts     |
|   * Applications & Timeline audit log |   |   * Authenticated via /link CODE  |
|   * Hashed pairing codes & devices    |   +-----------------------------------+
+-------------------+-------------------+
                    ^
                    | (HTTPS / JWT / Proxy)
+-------------------+-----------------------------------------------------------+
|                           NEXT.JS 14 DASHBOARD                                |
|   * Arcade-inspired, high-density minimal UI (38px touch targets, Inter)      |
|   * Pipeline overview (Saved, Applied, Assessment, Interview, Offer, Rejected)|
|   * Answer Library manager (general vs company-specific vs role-specific)     |
|   * Follow-up draft modal with Gmail & Mailto pre-filled composer links       |
|   * Device pairing & connection settings (with real-time simulator)           |
+-------------------------------------------------------------------------------+
```

---

## 01b. Follow-up Autopilot

The Autopilot turns "I applied" into a finished follow-up, without the student having to remember anyone's address or write a first draft.

**How it flows**

1. **The extension collects the people.** While you fill a job application, the content script reads only addresses that are actually printed on the page - `mailto:` links, Schema.org `hiringOrganization` contact details, and visible text - scores them against the company domain, drops placeholders (`no-reply`, `example.`, assets), and keeps the best four. Nothing is guessed or generated.
2. **Confirming the application starts the plan.** `POST /api/applications/{id}/confirm-applied` saves those contacts (`contacts`), sets `hr_email` when a recruiting inbox was found, and schedules three reviewable steps: first follow-up (+7 days), a short nudge (+5 more), then either a referral ask (if a referral contact exists) or a graceful final note (+12). Each step owns one row in `reminders`, so the existing worker, leases and retries still drive delivery.
3. **Gemini writes the draft.** `POST /api/outreach/{id}/draft` returns a subject and body built only from stored facts (company, role, your name, days since applying, contact name/title). Without `GEMINI_API_KEY`, a deterministic template draft is returned instead - the feature never breaks.
4. **You stay in control.** The `/outreach` dashboard shows what is due, who you know at each company, the editable draft, Gmail/mail-client links, and Mark sent / Snooze / Skip. Nothing is ever sent automatically.
5. **Telegram works the same.** `/followups`, `/contacts`, `/addcontact Company | Name | email | kind`, `/referral Company`, plus the reminder nudge itself arrives with inline buttons: **Draft follow-up**, **I sent it**, **Snooze 3 days**.

**New API surface**

| Method | Path | Purpose |
| --- | --- | --- |
| `GET/POST` | `/api/contacts` | List people (filter by company) or add one by hand |
| `POST` | `/api/contacts/extract` | Store addresses found by the extension (validated, de-duplicated) |
| `PATCH/DELETE` | `/api/contacts/{id}` | Edit or remove a contact |
| `GET` | `/api/outreach` | The follow-up queue with application, contact and reminder state |
| `POST` | `/api/outreach/plan/{application_id}` | (Re)schedule the three steps |
| `POST` | `/api/outreach/{id}/draft` | Gemini draft, cached per step (`?regenerate=true` to refresh) |
| `PATCH` | `/api/outreach/{id}` | Save edits to subject/body |
| `POST` | `/api/outreach/{id}/sent` \| `/skip` \| `/snooze` | Record the outcome, keep the plan honest |
| `POST` | `/api/outreach/preview` | One-off draft (e.g. a referral ask) without scheduling |

**Configuration**

```bash
GEMINI_API_KEY=            # optional; https://aistudio.google.com/apikey
GEMINI_MODEL=gemini-2.5-flash
FOLLOWUP_FIRST_DAYS=7      # first follow-up
FOLLOWUP_SECOND_DAYS=5     # gap before the nudge
FOLLOWUP_FINAL_DAYS=12     # gap before the referral ask / final note
```

---

## 02. Security & Remediation Enhancements

A rigorous technical audit identified and resolved all production blockers across Phases 3 and 3.1:

1. **Authentication & Identity**:
   - Removed all default user ID fallbacks in production.
   - Integrated Supabase JWT verification (`HS256` validation against `SUPABASE_JWT_SECRET`, checking `sub`, `exp`, `iat`, and `iss`).
   - Device pairing issues high-entropy cryptographically random device tokens (`secrets.token_urlsafe(32)`) with SHA-256 hashes stored in `device_connections`.
   - Pairing codes expire in 5 minutes and are single-use enforced atomically.
   - Connected devices can be viewed and revoked via `/api/auth/devices`.

2. **Production PostgreSQL Architecture & Non-Spoofable Row Level Security (RLS)**:
   - **Three Distinct Database Roles**:
     * `applyrecall_migrator`: Owns schema DDL; used exclusively by `python -m app.cli migrate` and deployment release phases (`preDeployCommand`). Runs under `pg_advisory_lock` with SHA-256 migration checksum verification.
     * `applyrecall_app`: Web runtime role (FastAPI & Telegram webhook). Non-superuser, non-bypassrls, subject to `FORCE ROW LEVEL SECURITY`. Uses transaction-local student identity (`app.current_user_id`).
     * `applyrecall_worker`: Background worker role. Least-privilege role with column-level `SELECT` on `applications` (`id`, `company`, `position`, `status`, `applied_at`), outcome `UPDATE` on `reminders`, and `SELECT` on `telegram_connections`. Explicitly revoked from `profiles`, `answers`, `experiences`, `projects`, and pairing credentials.
   - **Elimination of Spoofable GUC Flags**: Removed all reliance on custom configuration flags (`app.is_worker`, `app.is_system`). Privilege boundaries are strictly enforced at the PostgreSQL engine level via column/table grants and role-targeted policies (`TO applyrecall_app, authenticated` vs `TO applyrecall_worker`).
   - **`FORCE ROW LEVEL SECURITY`**: Enabled across all 11 user-facing tables, ensuring even table owners are subjected to RLS policies.
   - **Transaction-Local Identity Propagation**: Student identity is set transaction-locally via `SELECT set_config('app.current_user_id', $1, true)`. In `get_db()` and `get_db_context()`, `reset_contexts()` is called in the `finally` block to strictly guarantee zero identity leakage across asyncpg pooled connections.
   - **Migration Checksum Integrity & Immutability**: All migrations (`000` through `004`) are tracked in `schema_migrations` with SHA-256 checksums. Modifying an applied migration file halts startup with an integrity violation error. Runtime services execute `check_schema_compatibility()` on startup without executing independent DDL.

3. **Background Reminder Worker & Concurrency Control**:
   - **Bounded Batch Processing**: Configurable `WORKER_BATCH_SIZE` (default: 10) prevents worker starvation and excessive memory consumption.
   - **Atomic Leases**: Claims acquire reminders with `FOR UPDATE OF r SKIP LOCKED`, assigning a unique `claim_token` and `processing_expires_at` lease window (`WORKER_LEASE_MINUTES`, default: 5 minutes).
   - **Active Lease Protection**: Stale recovery (`recover_stale_processing_reminders`) recovers ONLY expired leases or abandoned records without touching active leases belonging to healthy workers.
   - **Outcome Lease Guard**: All delivery outcome recordings match `WHERE id = ? AND claim_token = ?`, ensuring expired or reassigned leases cannot overwrite newer state.
   - **Immediate Pre-Delivery Race Protection**: Before dispatching to Telegram, the worker performs an immediate pre-delivery reload of the application status inside a transaction. If the student transitioned the application to a terminal status (`Offer`, `Rejected`, `Withdrawn`), the reminder is automatically cancelled and Telegram dispatch is skipped.
   - **Structured Production Logging**: Structured events (`[WORKER_CLAIM]`, `[REMINDER_DELIVERY_SUCCESS]`, `[REMINDER_DELIVERY_RETRY]`, `[REMINDER_DELIVERY_FAILED]`, `[REMINDER_CANCELLED]`) output non-sensitive telemetry without logging student PII, tokens, or email addresses.
   - **Retry Schedule**: Exponential backoff (5m, 20m, 80m; 4 total attempts) with truthful classification of retryable (HTTP 429, 5xx) vs non-retryable errors.

4. **Chrome Extension Improvements**:
   - Tab-isolated context: State is scoped per tab (`tab_${tabId}_application` and `tab_${tabId}_submission_pending`), preventing tab crosstalk when applying to multiple jobs simultaneously.
   - Safe autofill: Does NOT overwrite existing form field inputs unless explicitly forced.
   - Sensitive field skipping: Passwords, CVV, OTP, tokens, SSN, bank routing, and salary expectation fields are automatically bypassed.
   - Verification feedback: Form inputs are validated after injection to verify DOM value update.
   - Unanswered question detection: Long-form questions on the active page are surfaced for instant review and saving to the answer library.

5. **Telegram Assistant**:
   - Webhook security: Validates incoming requests using `X-Telegram-Bot-Api-Secret-Token` and `hmac.compare_digest`.
   - Update deduplication: Tracks `update_id` in `telegram_processed_updates` to prevent duplicate processing.
   - Ambiguous company disambiguation: Handles multiple applications at the same company cleanly.
   - Dev-gate simulation: `/api/telegram/simulate` is strictly disabled in production.

6. **Secrets & Hygiene**:
   - `.env` and `*.db` files removed from git tracking and added to `.gitignore`.
   - Clean `.env.example` templates created for both backend and dashboard.

---

## 03. Getting Started (Local Development)

### Prerequisites
- Python 3.11+
- Node.js 18+ and npm
- Chrome or Chromium-based browser

### 1. Backend Setup
```bash
cd backend
python -m venv venv
# On Windows:
.\venv\Scripts\activate
# On macOS/Linux:
source venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Start the API server
python run.py
```
API runs at `http://127.0.0.1:8000`. Documentation available at `http://127.0.0.1:8000/docs`.

### 2. Background Reminder Worker
```bash
cd backend
# With venv activated:
python -m app.worker
```

### 3. Web Dashboard
```bash
cd dashboard
npm install
npm run dev
```
Dashboard opens at `http://localhost:3000`.

### 4. Chrome Extension
1. Open Chrome and navigate to `chrome://extensions/`.
2. Toggle on **Developer mode** (top right).
3. Click **Load unpacked** and select the `extension/` directory.
4. Pin the ApplyRecall extension icon to your browser toolbar.

---

## 04. Production Deployment

### Database (Supabase)
1. Create a project on [Supabase](https://supabase.com).
2. Open the SQL Editor and execute `backend/supabase_schema.sql`.
3. In Project Settings > API, copy the **Project URL**, **Anon Key**, **Service Role Key**, and **JWT Secret**.

### Backend (Render / Railway / Fly.io)
1. Connect your repository to Render.
2. Use the included `render.yaml` blueprint or configure a Web Service:
   - Root Directory: `backend`
   - Build Command: `pip install -r requirements.txt`
   - Start Command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
3. Configure environment variables from `backend/.env.example`.
4. Deploy the Background Worker service using start command: `python -m app.worker`.

### Web Dashboard (Vercel)
1. Import repository to [Vercel](https://vercel.com).
2. Set Root Directory to `dashboard`.
3. Framework preset: **Next.js**.
4. Configure environment variables:
   - `BACKEND_PROXY_URL`: URL of your deployed FastAPI service.

### Follow-up Autopilot (Gemini)
1. Optional but recommended: create a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey) and set `GEMINI_API_KEY` on the backend service.
2. Without it, drafts fall back to the built-in template and every other part of the Autopilot keeps working.
3. Contact data and draft bodies live in `contacts` / `outreach_messages`; the worker role may read only step labels, never addresses or drafts.

### Telegram Assistant (BotFather) & Webhook CLI
1. Message `@BotFather` on Telegram and create a new bot via `/newbot`.
2. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` in backend environment variables.
3. Use the built-in management CLI to configure, verify, or remove webhooks:
   ```bash
   # Register webhook and verify live registration
   python -m app.cli register-webhook --url https://your-api.onrender.com/api/telegram/webhook

   # Inspect webhook health and pending updates
   python -m app.cli get-webhook-info

   # Remove webhook if returning to polling mode
   python -m app.cli remove-webhook
   ```

### Database Management & Migrations CLI
Apply migrations, provision database roles, and test database connectivity:
```bash
# Provision the three production roles (applyrecall_migrator, applyrecall_app, applyrecall_worker)
python -m app.cli provision-roles

# Run all pending migrations with SHA-256 integrity verification
python -m app.cli migrate

# Verify database connection, table row counts, and schema compatibility
python -m app.cli db-check
```

---

## 05. Verification & Testing

Run all unit, integration, security, and end-to-end tests:

```bash
cd backend
# Set pythonpath and run pytest
$env:PYTHONPATH="."
$env:TEST_DATABASE_URL="postgresql://postgres@127.0.0.1:5432/postgres"
.\venv\Scripts\pytest.exe -v
```

Current test suite: **46 tests passing (100%)**, covering:
- Native multi-statement PostgreSQL migration execution, `pg_advisory_lock` mutual exclusion, and SHA-256 migration checksum verification
- Checksum tamper detection: modifying an applied migration file raises a critical integrity error and halts startup
- Genuine PostgreSQL type adaptation (native UUIDs, TIMESTAMPTZ with timezones, JSON dict/list, booleans, scalars, and nulls)
- Explicit transaction rollback and commit boundaries (`db_transaction`) across multi-step mutations
- PostgreSQL Row Level Security (RLS) two-user isolation under non-superuser runtime role (`applyrecall_app`)
- Non-spoofable worker permissions: `applyrecall_worker` is denied reading `profiles` or `answers`, denied updates/deletes to `applications`, and denied deleting `reminders` even if spoofing GUC flags
- True worker concurrency: two independent worker connections claiming from the same pending queue without duplicate deliveries
- Controlled mid-flight race protection: pre-delivery reload detects when application transitions to terminal status (`Offer`, `Rejected`, `Withdrawn`) and cancels reminder without calling Telegram
- Worker batch claiming (`WORKER_BATCH_SIZE`), unique `claim_token` assignments, and active vs expired lease isolation
- Database initialization, schema migration, and starter seeding
- Robust SQL placeholder conversion scanner (`?` to `$1`, `$2` preserving quotes and comments)
- Unauthorized request rejection (missing token, malformed token, unknown user)
- Supabase JWT cryptographic validation (`HS256`, audience `authenticated`, project issuer verification)
- Atomic pairing code generation, SHA-256 hashing, single-use, and expiration
- Opaque device token authentication and device revocation
- Semantic, keyword, and strict scoping answer matching
- Follow-up email draft generation with Gmail and Mailto deep links
- Conversational Telegram Assistant queries and status updates
- Telegram webhook secret verification and `update_id` deduplication
- 4-attempt exponential backoff retry schedule (`[5m, 20m, 80m]`) and terminal failure handling
- Stale processing claim recovery for crashed workers
- Truthful Telegram delivery error classification (retryable 429/5xx vs permanent 400/401/403)
- Strict user data privacy and tenant isolation
- Full cross-surface end-to-end workflow simulation

---

## 06. License

Proprietary — ApplyRecall Team. All rights reserved.
