import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone

from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.database import get_db_context, init_db, new_uuid, now_iso
from app.main import app
from app.routers import profile as profile_router
from app.services import ai


async def _create_isolated_user() -> tuple[str, dict[str, str]]:
    uid = str(uuid.uuid4())
    now = now_iso()
    async with get_db_context() as conn:
        await conn.execute(
            """
            INSERT INTO profiles (id, user_id, full_name, email, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (new_uuid(), uid, "Test Student", f"{uid[:8]}@campus.edu", now, now),
        )
        await conn.commit()
    return uid, {"Authorization": f"Bearer {uid}"}


def test_free_tier_ai_credits_limit_and_exact_recall_remains_free(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setattr(settings, "FREE_AI_CREDITS_LIMIT", 3)

    async def fake_generate_json(**kwargs):
        schema_props = (kwargs.get("response_schema") or {}).get("properties", {})
        if "fit_score" in schema_props:
            return (
                {
                    "fit_score": 82,
                    "verdict": "Strong fit",
                    "match_summary": "Strong backend fit for Python and FastAPI.",
                    "top_projects": ["ApplyRecall"],
                    "matched_skills": ["Python"],
                    "gap_to_address": "Highlight production load tests.",
                },
                "gemini-2.5-flash",
            )
        return (
            {"subject": "Quick question", "body": "Hi team, applied for the role and excited to connect."},
            "gemini-2.5-flash",
        )

    monkeypatch.setattr(ai, "generate_json", fake_generate_json)

    async def _run():
        await init_db()
        uid, headers = await _create_isolated_user()
        transport = ASGITransport(app=app)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            initial = await client.get("/api/billing/status", headers=headers)
            assert initial.status_code == 200, initial.text
            b0 = initial.json()
            assert b0["plan"] == "free"
            assert b0["is_pro"] is False
            assert b0["ai_credits_used"] == 0
            assert b0["ai_credits_limit"] == 3
            assert b0["ai_credits_remaining"] == 3
            assert b0["resume_imports_limit"] == 1

            # 1. Exact answer recall uses 0 AI credits
            unique_q = f"What excites you about distributed systems {uid[:6]}?"
            saved_text = "I enjoy building predictable distributed workflows."
            ans_res = await client.post(
                "/api/answers",
                json={"question": unique_q, "answer": saved_text, "scope": "general", "tags": "systems"},
                headers=headers,
            )
            assert ans_res.status_code == 200, ans_res.text

            recall_before = await client.post(
                "/api/answers/tailor",
                json={"question": unique_q, "company": "Acme", "role": "SWE"},
                headers=headers,
            )
            assert recall_before.status_code == 200
            assert recall_before.json()["mode"] == "recalled"
            assert recall_before.json()["ai_generated"] is False

            after_recall = (await client.get("/api/billing/status", headers=headers)).json()
            assert after_recall["ai_credits_used"] == 0

            # 2. Create an application and spend all 3 free AI credits
            created = await client.post(
                "/api/applications",
                json={"company": "Razorpay", "position": "Backend Intern", "status": "Applied"},
                headers=headers,
            )
            assert created.status_code == 200
            app_id = created.json()["id"]

            r1 = await client.post(
                "/api/applications/fit-check",
                json={"company": "Razorpay", "position": "Backend Intern", "job_description": "Python FastAPI"},
                headers=headers,
            )
            assert r1.status_code == 200, r1.text

            r2 = await client.post(
                "/api/outreach/preview",
                json={"application_id": app_id, "kind": "referral_dm"},
                headers=headers,
            )
            assert r2.status_code == 200, r2.text

            r3 = await client.post(
                "/api/applications/fit-check",
                json={"company": "Stripe", "position": "SWE Intern"},
                headers=headers,
            )
            assert r3.status_code == 200, r3.text

            summary = (await client.get("/api/dashboard/summary", headers=headers)).json()
            assert summary["plan"] == "free"
            assert summary["ai_credits_used"] == 3
            assert summary["ai_credits_limit"] == 3
            assert summary["ai_credits_remaining"] == 0

            # 3. 4th metered AI call returns 402 Payment Required
            r4 = await client.post(
                "/api/applications/fit-check",
                json={"company": "Linear", "position": "Product Engineer"},
                headers=headers,
            )
            assert r4.status_code == 402, r4.text
            assert "free AI credits" in r4.json()["detail"]

            # 4. Exact Answer Library recall STILL works at Rs 0 even after exhaustion
            recall_after = await client.post(
                "/api/answers/tailor",
                json={"question": unique_q, "company": "Acme", "role": "SWE"},
                headers=headers,
            )
            assert recall_after.status_code == 200, recall_after.text
            assert recall_after.json()["mode"] == "recalled"
            assert recall_after.json()["answer"] == saved_text

    asyncio.run(_run())


def test_free_resume_import_limit_and_pro_bypass(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setattr(settings, "FREE_RESUME_IMPORTS_LIMIT", 1)

    async def fake_parse_resume(text: str):
        return {
            "fields": {"first_name": "Priya", "last_name": "Sharma", "email": "priya@iitb.ac.in"},
            "detected_fields": ["first_name", "last_name", "email"],
            "experiences": [],
            "projects": [{"name": "CampusBot", "technologies": "Python", "description": "Built a campus helper"}],
            "starter_answers": [],
            "ai_enhanced": True,
            "model": "gemini-2.5-flash",
        }

    async def fake_generate_json(**kwargs):
        return (
            {
                "fit_score": 88,
                "verdict": "Strong fit",
                "match_summary": "Relevant project experience.",
                "top_projects": ["CampusBot"],
                "matched_skills": ["Python"],
                "gap_to_address": "None",
            },
            "gemini-2.5-flash",
        )

    monkeypatch.setattr(profile_router, "parse_resume_with_ai_fallback", fake_parse_resume)
    monkeypatch.setattr(ai, "generate_json", fake_generate_json)

    sample_resume = b"Priya Sharma\nBTech CSE\nBuilt CampusBot in Python and FastAPI for 500 students.\n"

    async def _run():
        await init_db()
        uid, headers = await _create_isolated_user()
        transport = ASGITransport(app=app)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            first = await client.post(
                "/api/profile/resume-autofill",
                files={"file": ("resume.txt", sample_resume, "text/plain")},
                headers=headers,
            )
            assert first.status_code == 200, first.text

            second = await client.post(
                "/api/profile/resume-autofill",
                files={"file": ("resume.txt", sample_resume, "text/plain")},
                headers=headers,
            )
            assert second.status_code == 402, second.text
            assert "resume import" in second.json()["detail"].lower()

            # Upgrade user to Placement Pass (pro) and confirm unlimited access
            async with get_db_context() as conn:
                await conn.execute(
                    "UPDATE profiles SET plan = 'pro', plan_expires_at = ?, updated_at = ? WHERE user_id = ?",
                    ((datetime.now(timezone.utc) + timedelta(days=30)).isoformat(), now_iso(), uid),
                )
                await conn.commit()

            third = await client.post(
                "/api/profile/resume-autofill",
                files={"file": ("resume.txt", sample_resume, "text/plain")},
                headers=headers,
            )
            assert third.status_code == 200, third.text

            fit_pro = await client.post(
                "/api/applications/fit-check",
                json={"company": "Zepto", "position": "Backend Engineer"},
                headers=headers,
            )
            assert fit_pro.status_code == 200, fit_pro.text

            status_pro = (await client.get("/api/billing/status", headers=headers)).json()
            assert status_pro["is_pro"] is True
            assert status_pro["plan"] == "pro"
            assert status_pro["ai_credits_limit"] is None
            assert status_pro["resume_imports_limit"] is None

    asyncio.run(_run())


def test_expired_pro_downgrades_cycle_resets_and_upi_request():
    async def _run():
        await init_db()
        uid, headers = await _create_isolated_user()
        past_iso = "2020-01-01T00:00:00+00:00"

        async with get_db_context() as conn:
            await conn.execute(
                """
                UPDATE profiles
                SET plan = 'pro', plan_expires_at = ?, ai_credits_used = 9, ai_credits_reset_at = ?, updated_at = ?
                WHERE user_id = ?
                """,
                (past_iso, past_iso, now_iso(), uid),
            )
            await conn.commit()

        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            billing = (await client.get("/api/billing/status", headers=headers)).json()
            assert billing["plan"] == "free"
            assert billing["is_pro"] is False
            assert billing["plan_expires_at"] is None
            assert billing["ai_credits_used"] == 0
            assert billing["ai_credits_remaining"] == settings.FREE_AI_CREDITS_LIMIT

            req_res = await client.post(
                "/api/billing/request-pass",
                json={"tier": "season_149", "utr": "412398765432", "contact": "@student_beta"},
                headers=headers,
            )
            assert req_res.status_code == 200, req_res.text
            req_data = req_res.json()
            assert req_data["submitted"] is True
            assert req_data["amount_inr"] == 149
            assert req_data["tier"] == "season_149"

            after = (await client.get("/api/billing/status", headers=headers)).json()
            features = [ev["feature"] for ev in after["recent_usage"]]
            assert "upi_pass_request" in features

    asyncio.run(_run())
