import asyncio
import json
import uuid

from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.database import init_db
from app.main import app
from app.services import ai, resume_parser

DEV_USER_ID = "00000000-0000-0000-0000-000000000001"
HEADERS = {"Authorization": f"Bearer {DEV_USER_ID}"}

SAMPLE_RESUME_TEXT = """
Aarav Sharma
aarav.sharma@iitb.ac.in | +91 98765 43210 | Bengaluru, India
https://linkedin.com/in/aaravsharma | https://github.com/aaravsharma

EDUCATION
Indian Institute of Technology Bombay
B.Tech in Computer Science and Engineering, 2026

EXPERIENCE
Stripe — Software Engineering Intern (May 2025 - Jul 2025)
Built idempotent webhook retry pipeline in Python and PostgreSQL, cutting alert noise by 40%.

PROJECTS
ApplyRecall | FastAPI, Next.js, PostgreSQL
Built an application memory platform with Chrome autofill and 7-day recruiter follow-up drafts.
"""


def test_parse_resume_with_ai_fallback_without_gemini_key(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")

    async def _run():
        result = await resume_parser.parse_resume_with_ai_fallback(SAMPLE_RESUME_TEXT)
        assert result["ai_enhanced"] is False
        assert result["model"] == "rule-based"
        assert result["fields"]["email"] == "aarav.sharma@iitb.ac.in"
        assert result["fields"]["graduation_year"] == "2026"
        assert "linkedin.com/in/aaravsharma" in result["fields"]["linkedin_url"]
        assert len(result["starter_answers"]) >= 1
        assert result["starter_answers"][0]["question"] == "Tell me about yourself"

    asyncio.run(_run())


def test_parse_resume_with_ai_fallback_merges_ai_extraction(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")

    async def fake_extract(text: str):
        return {
            "fields": {
                "first_name": "Aarav",
                "last_name": "Sharma",
                "email": "wrong-ai-email@example.com",
                "city": "Bengaluru",
                "country": "India",
                "college": "IIT Bombay",
                "degree": "B.Tech",
                "branch": "Computer Science and Engineering",
                "summary": "Final-year CS student focused on backend systems.",
            },
            "experiences": [
                {
                    "company": "Stripe",
                    "position": "Software Engineering Intern",
                    "start_date": "May 2025",
                    "end_date": "Jul 2025",
                    "is_current": False,
                    "description": "Built idempotent webhook retry pipeline.",
                }
            ],
            "projects": [
                {
                    "name": "ApplyRecall",
                    "technologies": "FastAPI, Next.js, PostgreSQL",
                    "project_url": None,
                    "description": "Application memory platform.",
                }
            ],
            "starter_answers": [
                {
                    "question": "Tell me about yourself",
                    "answer": "I am Aarav Sharma, a B.Tech CS student at IIT Bombay who interned at Stripe.",
                    "tags": "intro",
                }
            ],
            "model": "gemini-2.5-flash",
        }

    monkeypatch.setattr(ai, "extract_resume_with_ai", fake_extract)

    async def _run():
        result = await resume_parser.parse_resume_with_ai_fallback(SAMPLE_RESUME_TEXT)
        assert result["ai_enhanced"] is True
        assert result["model"] == "gemini-2.5-flash"
        # Regex-validated email stays authoritative over AI guess
        assert result["fields"]["email"] == "aarav.sharma@iitb.ac.in"
        assert result["fields"]["college"] == "IIT Bombay"
        assert len(result["experiences"]) == 1
        assert len(result["projects"]) == 1
        assert len(result["starter_answers"]) == 1

    asyncio.run(_run())


def test_extract_resume_with_ai_filters_null_strings(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")

    async def fake_generate_json(**kwargs):
        return (
            {
                "fields": {
                    "first_name": "Neha",
                    "last_name": "null",
                    "email": "N/A",
                    "college": "BITS Pilani",
                },
                "experiences": [{"company": "Razorpay", "position": "Backend Intern", "start_date": "null"}],
                "projects": [{"name": "PayFlow", "technologies": "Go, Redis"}],
                "starter_answers": [
                    {"question": "Tell me about yourself", "answer": "I am Neha from BITS Pilani.", "tags": "intro"}
                ],
            },
            "gemini-2.5-flash",
        )

    monkeypatch.setattr(ai, "generate_json", fake_generate_json)

    async def _run():
        res = await ai.extract_resume_with_ai("Neha at BITS Pilani, Razorpay intern, built PayFlow.")
        assert res is not None
        assert res["fields"]["first_name"] == "Neha"
        assert "last_name" not in res["fields"]
        assert "email" not in res["fields"]
        assert res["experiences"][0]["start_date"] is None
        assert res["projects"][0]["name"] == "PayFlow"
        assert len(res["starter_answers"]) == 1

    asyncio.run(_run())


def test_resume_onboard_endpoint_saves_and_deduplicates():
    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        unique = uuid.uuid4().hex[:6]
        exp_company = f"OnboardCo {unique}"
        proj_name = f"VaultProj {unique}"
        ans_q = f"What excites you about {unique}?"

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            payload = {
                "fields": {
                    "first_name": "Riya",
                    "last_name": "Verma",
                    "college": "NIT Trichy",
                    "unknown_ignored_column": "should_not_break_sql",
                },
                "overwrite": True,
                "experiences": [
                    {
                        "company": exp_company,
                        "position": "SWE Intern",
                        "description": "Shipped API monitoring.",
                        "is_current": False,
                    }
                ],
                "projects": [
                    {
                        "name": proj_name,
                        "technologies": "Python, React",
                        "description": "Resume workflow tool.",
                    }
                ],
                "starter_answers": [
                    {
                        "question": ans_q,
                        "answer": "I enjoy building developer productivity tools with measurable impact.",
                        "tags": "resume-starter",
                    }
                ],
            }

            first = await client.post("/api/profile/resume-onboard", json=payload, headers=HEADERS)
            assert first.status_code == 200, first.text
            data1 = first.json()
            assert data1["experiences_added"] == 1
            assert data1["projects_added"] == 1
            assert data1["answers_added"] == 1
            assert data1["profile"]["first_name"] == "Riya"
            assert data1["profile"]["college"] == "NIT Trichy"

            # Re-posting the exact same data must deduplicate cleanly
            second = await client.post("/api/profile/resume-onboard", json=payload, headers=HEADERS)
            assert second.status_code == 200, second.text
            data2 = second.json()
            assert data2["experiences_added"] == 0
            assert data2["projects_added"] == 0
            assert data2["answers_added"] == 0

            # Verify starter answer was actually saved in Answer Library
            answers_res = await client.get("/api/answers", headers=HEADERS)
            assert answers_res.status_code == 200
            questions = {a["question"] for a in answers_res.json()}
            assert ans_q in questions

    asyncio.run(_run())


def test_health_and_ai_status_endpoints(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-secret-key")
    monkeypatch.setattr(settings, "GEMINI_MODEL", "gemini-2.5-flash")

    async def fake_generate_json(**kwargs):
        ai._record_telemetry("ok", "gemini-2.5-flash", None)
        return ({"status": "ok"}, "gemini-2.5-flash")

    monkeypatch.setattr(ai, "generate_json", fake_generate_json)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            health = await client.get("/health")
            assert health.status_code == 200
            body = health.json()
            assert body["status"] == "healthy"
            assert body["gemini"]["configured"] is True
            assert body["gemini"]["model"] == "gemini-2.5-flash"
            assert "test-secret-key" not in health.text

            unauth = await client.get("/api/ai/status")
            assert unauth.status_code == 401

            live = await client.get("/api/ai/status?live=true", headers=HEADERS)
            assert live.status_code == 200
            live_data = live.json()
            assert live_data["live_ok"] is True
            assert live_data["active_model"] == "gemini-2.5-flash"
            assert live_data["last_status"] == "ok"

    asyncio.run(_run())


def test_call_gemini_raw_filters_thought_parts_and_reserves_tokens(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    captured = {}

    class _FakeResp:
        status_code = 200
        text = "{}"

        def json(self):
            return {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {"text": "Internal reasoning...", "thought": True},
                                {"text": '{"subject": "Hello", "body": "World"}'},
                            ]
                        }
                    }
                ]
            }

    class _FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, json=None, headers=None):
            captured["url"] = url
            captured["payload"] = json
            captured["headers"] = headers
            return _FakeResp()

    monkeypatch.setattr(ai.httpx, "AsyncClient", _FakeClient)

    async def _run():
        parsed = await ai._call_gemini_raw(
            "gemini-2.5-flash",
            system_instruction="sys",
            prompt="prompt",
            response_schema={"type": "OBJECT"},
            temperature=0.4,
            max_output_tokens=700,
        )
        assert parsed == {"subject": "Hello", "body": "World"}
        assert captured["payload"]["generationConfig"]["maxOutputTokens"] == 2048
        assert captured["headers"]["x-goog-api-key"] == "test-key"
        assert ai.status_snapshot()["last_status"] == "ok"

    asyncio.run(_run())
