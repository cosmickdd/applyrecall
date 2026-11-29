import asyncio
import uuid
from unittest.mock import AsyncMock, patch

from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.database import init_db
from app.main import app
from app.services import ai, telegram_service

DEV_USER_ID = "00000000-0000-0000-0000-000000000001"
HEADERS = {"Authorization": f"Bearer {DEV_USER_ID}"}


def test_fit_check_deterministic_fallback(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        proj_name = f"ApplyRecall Autofill {uuid.uuid4().hex[:5]}"

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            proj = await client.post(
                "/api/profile/projects",
                json={
                    "name": proj_name,
                    "technologies": "Python, FastAPI, PostgreSQL, TypeScript",
                    "description": "Built automated application autofill and PostgreSQL tracking APIs.",
                },
                headers=HEADERS,
            )
            assert proj.status_code == 200, proj.text

            res = await client.post(
                "/api/applications/fit-check",
                json={
                    "company": "Stripe",
                    "position": "Backend Software Engineer Intern",
                    "job_description": "Seeking experience with Python, FastAPI, PostgreSQL, and distributed APIs.",
                },
                headers=HEADERS,
            )
            assert res.status_code == 200, res.text
            data = res.json()
            assert data["ai_generated"] is False
            assert data["model"] == "rule-based"
            assert 5 <= data["fit_score"] <= 98
            assert data["verdict"] in {"Strong fit", "Good fit", "Stretch"}
            assert proj_name in data["top_projects"]
            assert any(skill in {"python", "fastapi", "postgresql"} for skill in data["matched_skills"])
            assert data["match_summary"]
            assert data["gap_to_address"]

    asyncio.run(_run())


def test_fit_check_with_mocked_gemini(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")

    async def fake_generate_json(**kwargs):
        return (
            {
                "fit_score": 115,
                "verdict": "Strong fit",
                "match_summary": "ApplyRecall Autofill aligns closely with backend API reliability needs.",
                "top_projects": ["ApplyRecall Autofill", "Distributed Cache"],
                "matched_skills": ["Python", "FastAPI", "PostgreSQL"],
                "gap_to_address": "Highlight production payment or concurrency testing experience.",
            },
            "gemini-2.5-flash",
        )

    monkeypatch.setattr(ai, "generate_json", fake_generate_json)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.post(
                "/api/applications/fit-check",
                json={
                    "company": "Razorpay",
                    "position": "SDE Intern",
                    "job_description": "Python FastAPI microservices.",
                },
                headers=HEADERS,
            )
            assert res.status_code == 200, res.text
            data = res.json()
            assert data["ai_generated"] is True
            assert data["model"] == "gemini-2.5-flash"
            assert data["fit_score"] == 98
            assert data["verdict"] == "Strong fit"
            assert "ApplyRecall Autofill" in data["top_projects"]

    asyncio.run(_run())


def test_referral_dm_preview_fallback_and_gemini(monkeypatch):
    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        company = f"Linear-{uuid.uuid4().hex[:5]}"

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            created = await client.post(
                "/api/applications",
                json={
                    "company": company,
                    "position": "Software Engineer Intern",
                    "status": "Applied",
                    "source": "dashboard",
                },
                headers=HEADERS,
            )
            assert created.status_code == 200, created.text
            app_id = created.json()["id"]

            monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
            fallback_res = await client.post(
                "/api/outreach/preview",
                json={"application_id": app_id, "kind": "referral_dm"},
                headers=HEADERS,
            )
            assert fallback_res.status_code == 200, fallback_res.text
            fb = fallback_res.json()
            assert fb["ai_generated"] is False
            assert company in fb["body"]
            assert len(fb["body"].split()) <= 65

            monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")

            async def fake_generate_json(**kwargs):
                return (
                    {
                        "subject": f"Referral ask — {company}",
                        "body": f"Hi! I applied for Software Engineer Intern at {company} and built FastAPI tools in Python. Would love a quick referral if helpful!",
                    },
                    "gemini-2.5-flash",
                )

            monkeypatch.setattr(ai, "generate_json", fake_generate_json)
            ai_res = await client.post(
                "/api/outreach/preview",
                json={"application_id": app_id, "kind": "referral_dm"},
                headers=HEADERS,
            )
            assert ai_res.status_code == 200, ai_res.text
            ai_data = ai_res.json()
            assert ai_data["ai_generated"] is True
            assert ai_data["model"] == "gemini-2.5-flash"
            assert company in ai_data["body"]
            assert len(ai_data["body"].split()) <= 65

    asyncio.run(_run())


def test_interview_prep_endpoint_and_status_transition_pushes_telegram(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "test-tg-secret-prep")

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        chat_id = f"88{uuid.uuid4().int % 1000000}"
        update_id = 80000000 + (uuid.uuid4().int % 1000000)
        company = f"Vercel-{uuid.uuid4().hex[:5]}"

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            # 1. Pair a Telegram chat cleanly
            pair = await client.post(
                "/api/auth/pair/generate",
                json={"device_type": "telegram"},
                headers=HEADERS,
            )
            assert pair.status_code == 200, pair.text
            code = pair.json()["code"]

            with patch(
                "app.routers.telegram_router.send_telegram_message",
                new=AsyncMock(return_value=telegram_service.TelegramSendResult(True, "Sent", message_id=1)),
            ):
                tg_res = await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-secret-prep"},
                    json={
                        "update_id": update_id,
                        "message": {"chat": {"id": int(chat_id)}, "text": f"/start {code}"},
                    },
                )
                assert tg_res.status_code == 200, tg_res.text

            # 2. Seed an application & recorded answer
            created = await client.post(
                "/api/applications",
                json={
                    "company": company,
                    "position": "Frontend Engineer Intern",
                    "description": "Next.js, TypeScript, Edge rendering performance.",
                    "status": "Applied",
                    "source": "dashboard",
                },
                headers=HEADERS,
            )
            assert created.status_code == 200, created.text
            app_id = created.json()["id"]

            ans = await client.post(
                f"/api/applications/{app_id}/answers",
                json={
                    "question": "Why this team?",
                    "answer": "I enjoy optimizing developer tools and TypeScript latency.",
                },
                headers=HEADERS,
            )
            assert ans.status_code == 200, ans.text

            # 3. Call /prep without sending Telegram
            prep_res = await client.post(f"/api/applications/{app_id}/prep", headers=HEADERS)
            assert prep_res.status_code == 200, prep_res.text
            prep_data = prep_res.json()
            assert prep_data["application_id"] == app_id
            assert prep_data["company"] == company
            assert prep_data["telegram_sent"] is False
            assert len(prep_data["likely_questions"]) >= 2
            assert len(prep_data["questions_to_ask"]) >= 1

            # 4. Call /prep with send_telegram=true
            with patch(
                "app.services.telegram_service.send_telegram_message",
                new=AsyncMock(return_value=telegram_service.TelegramSendResult(True, "Sent", message_id=2)),
            ) as mock_push:
                prep_tg = await client.post(
                    f"/api/applications/{app_id}/prep?send_telegram=true",
                    headers=HEADERS,
                )
                assert prep_tg.status_code == 200, prep_tg.text
                assert prep_tg.json()["telegram_sent"] is True
                assert mock_push.await_count == 1
                sent_chat, sent_msg = mock_push.await_args.args
                assert sent_chat == chat_id
                assert company in sent_msg

            # 5. Transition status Applied -> Interview triggers automatic Telegram prep push
            with patch(
                "app.services.telegram_service.send_telegram_message",
                new=AsyncMock(return_value=telegram_service.TelegramSendResult(True, "Sent", message_id=3)),
            ) as auto_push:
                patch_res = await client.patch(
                    f"/api/applications/{app_id}",
                    json={"status": "Interview"},
                    headers=HEADERS,
                )
                assert patch_res.status_code == 200, patch_res.text
                assert patch_res.json()["status"] == "Interview"
                assert auto_push.await_count == 1
                pushed_chat, pushed_msg = auto_push.await_args.args
                assert pushed_chat == chat_id
                assert company in pushed_msg
                assert "Interview Prep" in pushed_msg

    asyncio.run(_run())
