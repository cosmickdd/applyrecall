import asyncio
import uuid
from unittest.mock import AsyncMock, patch

from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.database import get_db_context, init_db
from app.main import app
from app.services import ai, application_capture, telegram_service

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


def test_telegram_apply_saved_upgrade_and_undo_buttons(monkeypatch):
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "test-tg-secret-capture")

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        chat_id = f"tg_cap_{uuid.uuid4().hex[:6]}"
        company = f"ZeptoCapture {uuid.uuid4().hex[:4]}"

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            code = (
                await client.post("/api/auth/pair/generate", json={"device_type": "telegram"}, headers=HEADERS)
            ).json()["code"]

            with patch(
                "app.routers.telegram_router.send_telegram_message",
                new=AsyncMock(return_value=telegram_service.TelegramSendResult(True, "Sent", message_id=1)),
            ) as mock_send:
                # Pair via /start CODE
                await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-secret-capture"},
                    json={"update_id": 91000001 + uuid.uuid4().int % 10000, "message": {"chat": {"id": int(uuid.uuid4().int % 900000 + 100000)}, "text": f"/start {code}"}},
                )
                paired_chat_id = mock_send.await_args.args[0]

                # 1. /saved creates Saved role with Mark Applied button (callback_data <= 64 bytes)
                saved_res = await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-secret-capture"},
                    json={
                        "update_id": 92000001 + uuid.uuid4().int % 10000,
                        "message": {
                            "chat": {"id": int(paired_chat_id)},
                            "text": f"/saved {company} | Product Intern | https://www.linkedin.com/jobs/view/999",
                        },
                    },
                )
                assert saved_res.status_code == 200
                reply_text = mock_send.await_args.args[1]
                markup = mock_send.await_args.kwargs["reply_markup"]
                assert "Saved for later" in reply_text
                btn_callbacks = [b["callback_data"] for b in markup["inline_keyboard"][0]]
                assert all(len(c.encode("utf-8")) <= 64 for c in btn_callbacks)
                apply_cb = next(c for c in btn_callbacks if c.startswith("apply:"))
                app_id = apply_cb.split(":", 1)[1]

                # 2. /apply with hr email upgrades Saved -> Applied, saves contact & queues 3 follow-up steps
                applied_res = await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-secret-capture"},
                    json={
                        "update_id": 93000001 + uuid.uuid4().int % 10000,
                        "message": {
                            "chat": {"id": int(paired_chat_id)},
                            "text": f"/apply {company} | Product Intern | talent@zepto.test",
                        },
                    },
                )
                assert applied_res.status_code == 200
                assert "Marked Applied" in mock_send.await_args.args[1]
                assert "3 steps queued" in mock_send.await_args.args[1]

            detail = (await client.get(f"/api/applications/{app_id}", headers=HEADERS)).json()
            assert detail["application"]["status"] == "Applied"
            assert detail["application"]["hr_email"] == "talent@zepto.test"
            assert detail["application"]["source"] == "LinkedIn"

            # 3. Verify Undo button removes it cleanly
            async with get_db_context() as conn:
                undo_reply = await telegram_service.handle_telegram_callback(conn, paired_chat_id, f"undo:{app_id}")
                assert "Removed" in undo_reply

            missing = await client.get(f"/api/applications/{app_id}", headers=HEADERS)
            assert missing.status_code == 404

    asyncio.run(_run())


def test_telegram_casual_gemini_and_share_link_logging(monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")

    async def fake_copilot(*, message: str, context: dict):
        if "zepto" in message.lower():
            return {
                "intent": "log_application",
                "company": "ZeptoCasual",
                "position": "Product Intern",
                "new_status": "Applied",
                "source": "LinkedIn",
                "job_url": "",
                "hr_email": "",
                "notes": "Applied on mobile",
                "reply": "Logged ZeptoCasual!",
                "model": "gemini-2.5-flash",
            }
        return {"intent": "chat_reply", "reply": "Ok!", "model": "gemini-2.5-flash"}

    async def fake_preview(url: str):
        return {"title": "Backend Intern - RazorpayShare | LinkedIn", "site_name": "LinkedIn", "source": "LinkedIn"}

    async def fake_share_extract(**kwargs):
        return {
            "company": f"RazorpayShare {kwargs.get('raw_text', '')[-4:]}",
            "position": "Backend Intern",
            "status": "Saved",
            "source": "LinkedIn",
            "hr_email": "",
            "notes": "",
        }

    monkeypatch.setattr(ai, "telegram_copilot", fake_copilot)
    monkeypatch.setattr(application_capture, "fetch_public_job_preview", fake_preview)
    monkeypatch.setattr(ai, "extract_application_from_share", fake_share_extract)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        chat_id = f"tg_nl_{uuid.uuid4().hex[:6]}"
        async with AsyncClient(transport=transport, base_url="http://test") as client:
            code = (
                await client.post("/api/auth/pair/generate", json={"device_type": "telegram"}, headers=HEADERS)
            ).json()["code"]
            async with get_db_context() as conn:
                await telegram_service.handle_telegram_text_rich(conn, chat_id, f"/link {code}")

                # 1. Natural language logging
                reply1, markup1 = await telegram_service.handle_telegram_text_rich(
                    conn, chat_id, "Just applied to Zepto as Product Intern on LinkedIn"
                )
                assert "ZeptoCasual" in reply1
                assert "Follow-up #1" in reply1
                assert markup1 and markup1["inline_keyboard"][0][0]["callback_data"].startswith("draft:")

                # 2. Shared mobile job URL -> saves + shows Mark Applied inline button -> tap button upgrades!
                tag = uuid.uuid4().hex[:4]
                reply2, markup2 = await telegram_service.handle_telegram_text_rich(
                    conn, chat_id, f"Check out this job https://www.linkedin.com/jobs/view/12345 #{tag}"
                )
                assert "Saved for later" in reply2
                apply_cb = next(
                    b["callback_data"]
                    for b in markup2["inline_keyboard"][0]
                    if b["callback_data"].startswith("apply:")
                )
                reply3, _ = await telegram_service.handle_telegram_callback_rich(conn, chat_id, apply_cb)
                assert "Marked Applied" in reply3

    asyncio.run(_run())


def test_telegram_photo_and_voice_note_webhook_capture(monkeypatch):
    monkeypatch.setattr(settings, "TELEGRAM_WEBHOOK_SECRET", "test-tg-media-sec")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")

    async def fake_download(file_id: str):
        return b"fake-media-bytes"

    async def fake_media_analyze(*, media_bytes: bytes, mime_type: str, caption=None, context=None):
        if mime_type.startswith("audio/"):
            return {
                "intent": "log_application",
                "company": "SwiggyVoiceCo",
                "position": "Backend Intern",
                "new_status": "Applied",
                "source": "Telegram Voice",
                "job_url": "",
                "hr_email": "",
                "notes": "Voice note capture",
                "reply": "Tracked SwiggyVoiceCo.",
                "model": "gemini-2.5-flash",
            }
        return {
            "intent": "log_application",
            "company": "MeeshoShotCo",
            "position": "SDE Intern",
            "new_status": "Applied",
            "source": "Screenshot",
            "job_url": "",
            "hr_email": "",
            "notes": "",
            "reply": "Tracked MeeshoShotCo.",
            "model": "gemini-2.5-flash",
        }

    monkeypatch.setattr(telegram_service, "download_telegram_file", fake_download)
    monkeypatch.setattr("app.routers.telegram_router.download_telegram_file", fake_download)
    monkeypatch.setattr(ai, "analyze_telegram_media", fake_media_analyze)

    async def _run():
        await init_db()
        transport = ASGITransport(app=app)
        chat_num = int(uuid.uuid4().int % 800000 + 100000)

        async with AsyncClient(transport=transport, base_url="http://test") as client:
            code = (
                await client.post("/api/auth/pair/generate", json={"device_type": "telegram"}, headers=HEADERS)
            ).json()["code"]

            with patch(
                "app.routers.telegram_router.send_telegram_message",
                new=AsyncMock(return_value=telegram_service.TelegramSendResult(True, "Sent", message_id=9)),
            ) as mock_send:
                await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-media-sec"},
                    json={"update_id": 94000001 + uuid.uuid4().int % 10000, "message": {"chat": {"id": chat_num}, "text": f"/link {code}"}},
                )

                # Photo screenshot webhook
                r_photo = await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-media-sec"},
                    json={
                        "update_id": 95000001 + uuid.uuid4().int % 10000,
                        "message": {
                            "chat": {"id": chat_num},
                            "photo": [{"file_id": "small_1"}, {"file_id": "large_1"}],
                            "caption": "just submitted!",
                        },
                    },
                )
                assert r_photo.status_code == 200
                assert "MeeshoShotCo" in mock_send.await_args.args[1]

                # Voice memo webhook
                r_voice = await client.post(
                    "/api/telegram/webhook",
                    headers={"X-Telegram-Bot-Api-Secret-Token": "test-tg-media-sec"},
                    json={
                        "update_id": 96000001 + uuid.uuid4().int % 10000,
                        "message": {
                            "chat": {"id": chat_num},
                            "voice": {"file_id": "voice_1", "mime_type": "audio/ogg"},
                        },
                    },
                )
                assert r_voice.status_code == 200
                assert "SwiggyVoiceCo" in mock_send.await_args.args[1]

    asyncio.run(_run())


def test_ssrf_blocks_private_urls_in_share_preview():
    assert application_capture._is_safe_public_url("https://www.linkedin.com/jobs/view/123") is True
    assert application_capture._is_safe_public_url("http://127.0.0.1:8000/secret") is False
    assert application_capture._is_safe_public_url("http://localhost/admin") is False
    assert application_capture._is_safe_public_url("http://169.254.169.254/latest/meta-data/") is False
    assert application_capture._is_safe_public_url("file:///etc/passwd") is False
