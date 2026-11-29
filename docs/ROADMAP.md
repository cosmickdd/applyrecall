# Phased Engineering Roadmap (Phase 0 → Phase 4)

Built around the existing ApplyRecall stack (`backend/`, `dashboard/`, `extension/`) to reach a minimal, fully integrated AI SaaS ready for campus validation.

---

## Phase 0 — Production Stability & Core Loop Verification
**Why first:** Zero AI matters if auth fails, DB queries 500, or the extension breaks on real forms.

- **Checklist:**
  - Verify Vercel env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL`) are live and login/signup works end-to-end.
  - Verify production PostgreSQL has migrations `001`–`005` applied (`AUTO_MIGRATE=true` or `python -m app.cli migrate`).
  - Set `GEMINI_API_KEY` on backend host (Render).
  - Audit `extension/content.js` on Greenhouse, Lever, Workday, Ashby + Indian portals (Internshala, Wellfound, Unstop, Naukri).
- **Done when:** A brand-new user can sign up → pair extension → autofill a real form → see it in Overview & Outreach with zero errors.

---

## Phase 1 — Unified Gemini Brain & "30-Second Onboarding"
**Why:** Eliminates the empty-dashboard drop-off. One PDF upload sets up the entire user vault.

- **Backend changes:**
  - Refactor [backend/app/services/ai.py](../backend/app/services/ai.py) to export a reusable `generate_json(...)` helper using `gemini-2.5-flash` with strict fact-grounding and deterministic fallback.
  - Upgrade [backend/app/services/resume_parser.py](../backend/app/services/resume_parser.py) & [backend/app/routers/profile.py](../backend/app/routers/profile.py):
    - Keep `pypdf` / `python-docx` text extraction + regex fallback.
    - Add AI extraction pass returning `{ profile, experiences[], projects[], starter_answers[] }` (5 starter Answer Library entries derived strictly from real resume facts).
    - Add `POST /api/profile/resume-onboard` (or upgrade `/resume-autofill` + `/profile/bulk-save`) to commit Profile + Experiences + Projects + starter Answers cleanly.
- **Dashboard changes:**
  - Update [dashboard/app/profile/page.tsx](../dashboard/app/profile/page.tsx) to preview extracted Experiences, Projects, and starter Answers with a 1-click **"Save All to My Vault"** button.
- **Done when:** Uploading 1 PDF resume fills Profile, Experiences, Projects, and seeds 5 reusable answers in under 30 seconds.

---

## Phase 2 — Smart Answer Matching, Tailoring & Self-Learning Autofill
**Why:** This is the core product moat — answers sound like *you*, fit the role, and get smarter with every edit.

- **Backend changes:**
  - Keep fast rule-based matching in [backend/app/services/matching.py](../backend/app/services/matching.py) for exact/high-confidence hits (`₹0` cost).
  - Add `POST /api/answers/tailor` in [backend/app/routers/answers.py](../backend/app/routers/answers.py):
    - Accepts `{ question, company, position, job_description, max_chars, max_words }`.
    - Fetches user's `answers`, `projects`, and `experiences` → asks Gemini to either adapt the closest saved answer or draft a grounded answer within length constraints.
  - Add `POST /api/profile/map-fields` to map unfamiliar ATS field labels to profile keys.
- **Extension changes:**
  - Scrape page Job Description + character/word limits in [extension/content.js](../extension/content.js).
  - Render an inline **"✨ Tailor"** trigger on essay textareas.
  - Detect user edits to filled essays on submission and offer/auto-save the improved answer back to `/api/answers`.
- **Done when:** The extension can intelligently fill unseen essay prompts on any ATS and saves edited answers back into the library.

---

## Phase 3 — High-Urgency AI Features (Fit Check, Referrals, Interview Prep, NL Telegram)
**Why:** These are the outcomes Indian students actively pay for via UPI.

- **Features & endpoints:**
  1. **Pre-Apply Fit Check (`POST /api/applications/fit-check`):** Returns `{ match_summary, top_projects[], gap_to_address }` inside `extension/popup.js` before applying.
  2. **LinkedIn Referral DM Draft (`POST /api/outreach/preview` extension):** Generates a crisp <65-word referral/alumni ask tailored to the contact and role.
  3. **1-Click Interview Prep Brief (`POST /api/applications/{id}/prep`):** Triggered manually or when status changes to `Interview` in [applications.py](../backend/app/routers/applications.py); builds a 1-page prep sheet from the JD, saved projects, and submitted answers. Shown in `/applications` drawer & sent via Telegram.
  4. **Natural-Language Telegram Copilot:** Upgrade [telegram_service.py](../backend/app/services/telegram_service.py) to parse casual messages (*"Moved Stripe to interview"*, *"Draft follow-up for Linear"*) via Gemini intent extraction.
- **Done when:** Users get pre-apply clarity, one-click referral DMs, automatic interview cheat sheets, and conversational Telegram updates.

---

## Phase 4 — Minimal Usage Metering & Pro Gate (Validation Ready)
**Why:** Lets us measure funnel drop-off and test UPI Placement Pass willingness-to-pay with zero bloated billing code.

- **Database & Backend:**
  - Migration `006_plans_and_usage.sql`: add `plan` (`free` | `pro`), `plan_expires_at`, `ai_credits_used`, `ai_credits_reset_at` to `profiles`, plus lightweight `usage_events`.
  - Add reusable `require_ai_credit(user_id)` dependency on AI endpoints (Free tier: 10 free AI tailors/drafts + 1 AI resume import; Pro: unlimited).
- **Dashboard:**
  - Subtle remaining-credits pill + clean Apple Liquid Glass **"Upgrade to Placement Pass"** modal (UPI QR / WhatsApp activation link during early validation, Razorpay later).
- **Done when:** Free users experience full AI value up to a clear, fair limit and can upgrade cleanly.
