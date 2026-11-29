import asyncio
import uuid

from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.database import init_db
from app.main import app
from app.services import ai

DEV_USER_ID = "00000000-0000-0000-0000-000000000001"
HEADERS = {"Authorization": f"Bearer {DEV_USER_ID}"}


def test_tailor_recalls_exact_match_without_ai(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")

    called = {"ai": False}

    async def should_not_run(**kwargs):
        called["ai"] = True
        return None

    monkeypatch.setattr(ai, "tailor_answer_with_ai", should_not_run)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        unique_q = f"What drives your interest in {uuid.uuid4().hex[:6]}?"
        saved_text = "I love building reliable developer workflows with fast feedback loops."

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            created = await client.post(
                "/api/answers",
                json={"question": unique_q, "answer": saved_text, "scope": "general", "tags": "why"},
                headers=HEADERS,
            )
            assert created.status_code == 200, created.text

            tailored = await client.post(
                "/api/answers/tailor",
                json={"question": unique_q, "company": "Acme", "role": "SWE"},
                headers=HEADERS,
            )
            assert tailored.status_code == 200, tailored.text
            data = tailored.json()
            assert data["tailored"] is True
            assert data["mode"] == "recalled"
            assert data["ai_generated"] is False
            assert data["answer"] == saved_text
            assert called["ai"] is False

    asyncio.run(_run())


def test_tailor_uses_ai_and_respects_max_chars(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")

    async def fake_generate_json(**kwargs):
        return (
            {
                "answer": "I built ApplyRecall in FastAPI and Next.js to automate form filling cleanly for students.",
                "matched_answer_id": "",
                "mode": "drafted",
                "explanation": "Drafted from your ApplyRecall project.",
            },
            "gemini-2.5-flash",
        )

    monkeypatch.setattr(ai, "generate_json", fake_generate_json)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.post(
                "/api/answers/tailor",
                json={
                    "question": f"Unseen prompt about systems {uuid.uuid4().hex[:6]}",
                    "company": "Stripe",
                    "role": "Backend Intern",
                    "job_description": "Looking for Python and PostgreSQL experience.",
                    "max_chars": 45,
                },
                headers=HEADERS,
            )
            assert res.status_code == 200, res.text
            data = res.json()
            assert data["tailored"] is True
            assert data["ai_generated"] is True
            assert data["mode"] == "drafted"
            assert len(data["answer"]) <= 45

    asyncio.run(_run())


def test_learn_upserts_edited_answer_without_duplicating():
    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        unique_q = f"Describe a bug you fixed in {uuid.uuid4().hex[:6]}"

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            first = await client.post(
                "/api/answers/learn",
                json={
                    "question": unique_q,
                    "answer": "First version of my debugging story in Python.",
                    "company": "Linear",
                    "role": "Product Engineer",
                },
                headers=HEADERS,
            )
            assert first.status_code == 200, first.text
            d1 = first.json()
            assert d1["action"] == "created"
            ans_id = d1["answer"]["id"]

            # Editing the answer for the same normalized prompt updates the existing row
            second = await client.post(
                "/api/answers/learn",
                json={
                    "question": f"  {unique_q.lower()}? ",
                    "answer": "Refined version explaining root cause and PostgreSQL fix.",
                    "company": "Vercel",
                    "role": "Frontend Engineer",
                },
                headers=HEADERS,
            )
            assert second.status_code == 200, second.text
            d2 = second.json()
            assert d2["action"] == "updated"
            assert d2["answer"]["id"] == ans_id
            assert "PostgreSQL fix" in d2["answer"]["answer"]

    asyncio.run(_run())


def test_map_fields_combines_rules_and_ai(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")

    async def fake_ai_map(labels):
        return ({"Where do you currently reside?": "city", "Expected CTC": "ignore"}, "gemini-2.5-flash")

    monkeypatch.setattr(ai, "map_unknown_fields_with_ai", fake_ai_map)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            res = await client.post(
                "/api/profile/map-fields",
                json={
                    "labels": [
                        "Candidate Email",
                        "Passout Batch",
                        "Where do you currently reside?",
                        "Expected CTC",
                    ]
                },
                headers=HEADERS,
            )
            assert res.status_code == 200, res.text
            data = res.json()
            assert data["mappings"]["Candidate Email"] == "email"
            assert data["mappings"]["Passout Batch"] == "graduation_year"
            assert data["mappings"]["Where do you currently reside?"] == "city"
            assert "Expected CTC" not in data["mappings"]
            assert data["ai_enhanced"] is True

    asyncio.run(_run())
