# Revenue Model & India Go-To-Market

## 1. Core Pricing Insight (India-First)
Western **\$15–\$29/month credit-card subscriptions** fail with Indian students and freshers because:
- Most undergrads use **UPI** (no international credit card / fear of recurring auto-debit).
- Willingness-to-pay spikes around **urgency & outcomes** (placement season, off-campus referral silence, upcoming interviews), not generic productivity.

## 2. What Indian Students Actually Pay For
1. **Breaking off-campus silence:** Cold referral DMs & recruiter follow-ups that earn callbacks.
2. **Interview panic:** 1-page tailored prep briefs generated from the JD + their real projects + submitted answers.
3. **Placement season speed:** Filling 15–20 multi-page portals/week without rewriting essays from scratch.

## 3. Four-Layer Revenue Architecture

| Tier | Price (INR) | Payment | What's Included | Strategic Purpose |
| --- | --- | --- | --- | --- |
| **Free Forever** | ₹0 | None | Extension basic autofill, up to 25 apps, 10 saved answers, 1 basic resume parse, template follow-ups, limited free AI credits (e.g. 10) | Campus WhatsApp virality wedge |
| **Urgency Micro-Pack** | ₹49 – ₹99 | One-time UPI | +15 AI answer tailors & interview prep packs | Zero-friction impulse purchase before a big deadline |
| **Placement Season Pass** | ₹149/mo or ₹349 / 3 mos | One-time UPI | Unlimited AI tailors, AI Resume-to-Vault, AI outreach/referral drafts, Interview Prep Briefs, Telegram Copilot | Primary B2C cash-flow engine |
| **Campus / Bootcamp Cohort** | ₹15k – ₹50k / batch | B2B Invoice | Batch license (200–500 students) for College TPOs & coding bootcamps to lift placement % | High-retention B2B2C ARR |

## 4. Unit Economics (Why Margins Stay ~85–90%)
- **₹0 Rule-Based Layer (80% of requests):** Form filling (`extension/content.js`), exact/keyword answer hits (`matching.py`), and regex resume extraction (`resume_parser.py`) cost zero LLM tokens.
- **Targeted Gemini Layer (20% of requests):** `gemini-2.5-flash` / `flash-lite` runs only on high-value AI steps (resume-to-vault import, answer tailoring, outreach drafts, interview briefs) with cached results.
- **Estimated cost per active Pro student:** ₹5–₹15/month vs. ₹116–₹149/month revenue.

## 5. Pre-Billing Validation Playbook
Before integrating Razorpay / Cashfree Checkout:
1. Onboard **20–30 active batchmates/seniors** during internship/off-campus season.
2. Track where they hit limits (`Phase 4` usage metering).
3. Put a lightweight **"Unlock Placement Pass"** modal pointing to a **UPI QR / WhatsApp activation**, manually flipping `plan = 'pro'` in Supabase.
4. Once **10–20 users pay via UPI**, automate checkout with Razorpay UPI.
