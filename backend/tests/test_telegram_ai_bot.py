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


def test_telegram_start_deep_link_pairs_and_sends_reply(monkeypatch):
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "test-tg-secret-xyz")

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        chat_id = f"99{uuid.uuid4().int % 1000000}"
        update_id = 90000000 + (uuid.uuid4().int % 1000000)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            pair = await client.post(
                "/api/auth/pair/generate",
                json={"device_type": "telegram"},
                headers=HEADERS,
            )
            assert pair.status_code == 200, pair.text
            code = pair.json()["code"]

            with patch(
                "app.routers.telegram_router.send_telegram_message",
                new=AsyncMock(
                    return_value=telegram_service.TelegramSendResult(True, "Sent OK", message_id=101)
                ),
            ) as mock_send:
                webhook_res = await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-secret-xyz"},
                    json={
                        "update_id": update_id,
                        "message": {"chat": {"id": int(chat_id)}, "text": f"/start {code}"},
                    },
                )
                assert webhook_res.status_code == 200, webhook_res.text
                assert webhook_res.json()["status"] == "ok"
                assert mock_send.await_count == 1
                sent_chat, sent_text = mock_send.await_args.args
                assert sent_chat == chat_id
                assert "successfully linked" in sent_text

            summary = await client.get("/api/dashboard/summary", headers=HEADERS)
            assert summary.status_code == 200
            assert summary.json()["telegram_connected"] is True

    asyncio.run(_run())


def test_telegram_gemini_natural_language_and_prep(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")

    async def fake_copilot(*, message: str, context: dict):
        if "shortlisted" in message.lower():
            return {
                "intent": "update_status",
                "company": "FlipkartTestCo",
                "new_status": "Interview",
                "reply": "Moving FlipkartTestCo to Interview.",
                "model": "gemini-2.5-flash",
            }
        return {
            "intent": "chat_reply",
            "company": "",
            "new_status": "",
            "reply": "Focus on your FlipkartTestCo interview prep today.",
            "model": "gemini-2.5-flash",
        }

    async def fake_prep(**kwargs):
        return "• Review your distributed systems project.\n• Ask about team ownership."

    monkeypatch.setattr(ai, "telegram_copilot", fake_copilot)
    monkeypatch.setattr(ai, "generate_interview_prep", fake_prep)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        chat_id = f"tg_gemini_{uuid.uuid4().hex[:6]}"
        company = f"FlipkartTestCo {uuid.uuid4().hex[:4]}"

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            created = await client.post(
                "/api/applications",
                json={"company": company, "position": "Backend & AI Intern", "status": "Applied"},
                headers=HEADERS,
            )
            assert created.status_code == 200

            pair = await client.post(
                "/api/auth/pair/generate",
                json={"device_type": "telegram"},
                headers=HEADERS,
            )
            code = pair.json()["code"]
            link_res = await client.post(
                "/api/telegram/simulate",
                json={"chat_id": chat_id, "text": f"/link@APPLYRECALLBOT {code}"},
            )
            assert "successfully linked" in link_res.json()["reply"]

            # Adjust copilot mock dynamically to exact company name created above
            async def fake_copilot_exact(*, message: str, context: dict):
                if "shortlisted" in message.lower():
                    return {
                        "intent": "update_status",
                        "company": company,
                        "new_status": "Interview",
                        "reply": f"Moved {company} to Interview.",
                        "model": "gemini-2.5-flash",
                    }
                return {
                    "intent": "chat_reply",
                    "company": "",
                    "new_status": "",
                    "reply": f"Focus on {company} interview prep today.",
                    "model": "gemini-2.5-flash",
                }

            monkeypatch.setattr(ai, "telegram_copilot", fake_copilot_exact)

            nl_update = await client.post(
                "/api/telegram/simulate",
                json={"chat_id": chat_id, "text": f"I got shortlisted at {company}!"},
            )
            assert nl_update.status_code == 200
            assert "Updated" in nl_update.json()["reply"]
            assert "Interview" in nl_update.json()["reply"]

            app_detail = (await client.get(f"/api/applications/{created.json()['id']}", headers=HEADERS)).json()
            assert app_detail["application"]["status"] == "Interview"

            nl_chat = await client.post(
                "/api/telegram/simulate",
                json={"chat_id": chat_id, "text": "What should I focus on today?"},
            )
            assert company in nl_chat.json()["reply"]

            prep = await client.post(
                "/api/telegram/simulate",
                json={"chat_id": chat_id, "text": f"/prep {company}"},
            )
            assert "Gemini Interview Prep" in prep.json()["reply"]
            assert "distributed systems" in prep.json()["reply"]

    asyncio.run(_run())


def test_telegram_send_retries_plain_text_on_html_parse_error(monkeypatch):
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "dummy:bot-token")
    calls = []

    class _Resp:
        def __init__(self, status_code, payload):
            self.status_code = status_code
            self._payload = payload
            self.headers = {"content-type": "application/json"}

        def json(self):
            return self._payload

    class _Client:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, json=None):
            calls.append(json)
            if len(calls) == 1:
                return _Resp(400, {"ok": False, "description": "Bad Request: can't parse entities"})
            return _Resp(200, {"ok": True, "result": {"message_id": 42}})

    monkeypatch.setattr(telegram_service.httpx, "AsyncClient", _Client)

    async def _run():
        res = await telegram_service.send_telegram_message("12345", "<b>AT&T < 5</b>")
        assert res.success is True
        assert res.message_id == 42
        assert len(calls) == 2
        assert "parse_mode" in calls[0]
        assert "parse_mode" not in calls[1]
        assert calls[1]["text"] == "AT&T < 5"

    asyncio.run(_run())


def test_health_and_config_webhook_defaults(monkeypatch):
    with monkeypatch.context() as m:
        m.setattr(settings, "TELEGRAM_BOT_USERNAME", "APPLYRECALLBOT")
        m.setattr(settings, "TELEGRAM_WEBHOOK_URL", "")
        m.setattr(settings, "RENDER_EXTERNAL_URL", "https://applyrecall.onrender.com")
        m.setattr(settings, "APP_ENV", "production")
        m.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "")
        m.setattr(settings, "TELEGRAM_BOT_TOKEN", "12345:abc-secret-token")

        assert settings.effective_telegram_webhook_url == "https://applyrecall.onrender.com/api/telegram/webhook"
        m.setattr(settings, "TELEGRAM_WEBHOOK_URL", "https://applyrecall.onrender.com/")
        assert settings.effective_telegram_webhook_url == "https://applyrecall.onrender.com/api/telegram/webhook"
        m.setattr(settings, "TELEGRAM_WEBHOOK_URL", "https://applyrecall.onrender.com/telegram/webhook")
        assert settings.effective_telegram_webhook_url == "https://applyrecall.onrender.com/api/telegram/webhook"
        derived = settings.effective_telegram_webhook_secret
        assert len(derived) == 48
        assert derived == settings.effective_telegram_webhook_secret

    monkeypatch.setattr(settings, "TELEGRAM_BOT_USERNAME", "APPLYRECALLBOT")
    monkeypatch.setattr(settings, "TELEGRAM_BOT_TOKEN", "12345:abc-secret-token")

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            health = await client.get("/health")
            assert health.status_code == 200
            tg = health.json()["telegram"]
            assert tg["bot_username"] == "APPLYRECALLBOT"
            assert tg["bot_url"] == "https://t.me/APPLYRECALLBOT"
            assert "12345:abc-secret-token" not in health.text

            unauth = await client.get("/api/telegram/status")
            assert unauth.status_code == 401
            auth = await client.get("/api/telegram/status", headers=HEADERS)
            assert auth.status_code == 200
            assert auth.json()["bot_url"] == "https://t.me/APPLYRECALLBOT"

    asyncio.run(_run())
