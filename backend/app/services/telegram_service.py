import hashlib
import html
import logging
import re
import httpx
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, Optional, List, Tuple
from app.config import settings
from app.database import now_iso, new_uuid, db_transaction
from app.services import ai, outreach as outreach_service

logger = logging.getLogger("applyrecall.telegram")

TELEGRAM_API_BASE = "https://api.telegram.org/bot"
VALID_STATUSES = {"Saved", "Applied", "Assessment", "Interview", "Offer", "Rejected", "Withdrawn"}

_TG_RUNTIME: Dict[str, Any] = {
    "webhook_url": None,
    "webhook_ok": False,
    "pending_update_count": 0,
    "last_error": None,
    "checked_at": None,
    "bot_username": None,
    "last_webhook_at": None,
    "last_webhook_status": None,
    "last_webhook_detail": None,
    "last_send_ok": None,
    "last_send_detail": None,
}


def record_webhook_event(status: str, detail: Optional[str] = None) -> None:
    """Tracks the most recent incoming /api/telegram/webhook execution outcome."""
    _TG_RUNTIME["last_webhook_at"] = now_iso()
    _TG_RUNTIME["last_webhook_status"] = status
    _TG_RUNTIME["last_webhook_detail"] = (detail or "")[:180] or None


def status_snapshot() -> Dict[str, Any]:
    """Non-secret snapshot of Telegram bot & webhook readiness."""
    bot_username = _TG_RUNTIME["bot_username"] or settings.TELEGRAM_BOT_USERNAME
    return {
        "token_configured": bool(settings.TELEGRAM_BOT_TOKEN),
        "webhook_secret_configured": bool(settings.effective_telegram_webhook_secret),
        "bot_username": bot_username,
        "bot_url": f"https://t.me/{bot_username}",
        "target_webhook_url": settings.effective_telegram_webhook_url or None,
        "webhook_url": _TG_RUNTIME["webhook_url"],
        "webhook_ok": _TG_RUNTIME["webhook_ok"],
        "pending_update_count": _TG_RUNTIME["pending_update_count"],
        "last_error": _TG_RUNTIME["last_error"],
        "checked_at": _TG_RUNTIME["checked_at"],
        "last_webhook_at": _TG_RUNTIME["last_webhook_at"],
        "last_webhook_status": _TG_RUNTIME["last_webhook_status"],
        "last_webhook_detail": _TG_RUNTIME["last_webhook_detail"],
        "last_send_ok": _TG_RUNTIME["last_send_ok"],
        "last_send_detail": _TG_RUNTIME["last_send_detail"],
    }


async def refresh_webhook_info() -> Dict[str, Any]:
    """Fetches live Telegram getWebhookInfo (non-secret) for diagnostics."""
    token = settings.TELEGRAM_BOT_TOKEN
    if not token:
        return status_snapshot()
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{TELEGRAM_API_BASE}{token}/getWebhookInfo")
            data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
            if resp.status_code == 200 and data.get("ok"):
                res = data.get("result") or {}
                _TG_RUNTIME["webhook_url"] = str(res.get("url") or "") or None
                _TG_RUNTIME["pending_update_count"] = int(res.get("pending_update_count") or 0)
                _TG_RUNTIME["last_error"] = res.get("last_error_message")
                _TG_RUNTIME["webhook_ok"] = bool(_TG_RUNTIME["webhook_url"]) and not bool(_TG_RUNTIME["last_error"])
                _TG_RUNTIME["checked_at"] = now_iso()
    except Exception as exc:
        _TG_RUNTIME["last_error"] = f"getWebhookInfo: {type(exc).__name__}"
        _TG_RUNTIME["checked_at"] = now_iso()
    return status_snapshot()


async def ensure_telegram_webhook(force: bool = False) -> Dict[str, Any]:
    """
    Verifies bot identity and registers the HTTPS webhook with secret_token on startup.
    Never raises so backend startup stays resilient even if Telegram API is temporarily unreachable.
    """
    now = now_iso()
    _TG_RUNTIME["checked_at"] = now
    token = settings.TELEGRAM_BOT_TOKEN
    if not token:
        _TG_RUNTIME.update({"webhook_ok": False, "last_error": "TELEGRAM_BOT_TOKEN not set"})
        return status_snapshot()

    target_url = settings.effective_telegram_webhook_url
    secret = settings.effective_telegram_webhook_secret

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            me_resp = await client.get(f"{TELEGRAM_API_BASE}{token}/getMe")
            me_data = me_resp.json() if me_resp.headers.get("content-type", "").startswith("application/json") else {}
            if me_resp.status_code == 200 and me_data.get("ok"):
                uname = (me_data.get("result") or {}).get("username")
                if uname:
                    _TG_RUNTIME["bot_username"] = str(uname)
            else:
                desc = me_data.get("description") or f"HTTP {me_resp.status_code}"
                _TG_RUNTIME.update({"webhook_ok": False, "last_error": f"getMe: {desc}"})
                return status_snapshot()

            info_resp = await client.get(f"{TELEGRAM_API_BASE}{token}/getWebhookInfo")
            info_data = info_resp.json() if info_resp.headers.get("content-type", "").startswith("application/json") else {}
            info_res = info_data.get("result") or {} if info_data.get("ok") else {}
            current_url = str(info_res.get("url") or "")
            _TG_RUNTIME["webhook_url"] = current_url or None
            _TG_RUNTIME["pending_update_count"] = int(info_res.get("pending_update_count") or 0)
            last_tg_err = info_res.get("last_error_message")

            if target_url and (force or current_url != target_url or last_tg_err):
                payload: Dict[str, Any] = {
                    "url": target_url,
                    "allowed_updates": ["message", "edited_message", "callback_query"],
                }
                if secret:
                    payload["secret_token"] = secret
                set_resp = await client.post(f"{TELEGRAM_API_BASE}{token}/setWebhook", json=payload)
                set_data = set_resp.json() if set_resp.headers.get("content-type", "").startswith("application/json") else {}
                if set_resp.status_code == 200 and set_data.get("ok"):
                    _TG_RUNTIME["webhook_url"] = target_url
                    _TG_RUNTIME["webhook_ok"] = True
                    _TG_RUNTIME["last_error"] = None
                    logger.info("Telegram webhook registered cleanly at %s", target_url)
                else:
                    desc = set_data.get("description") or f"HTTP {set_resp.status_code}"
                    _TG_RUNTIME["webhook_ok"] = False
                    _TG_RUNTIME["last_error"] = f"setWebhook: {desc}"
                    logger.warning("Telegram setWebhook failed: %s", desc)
            elif target_url:
                _TG_RUNTIME["webhook_ok"] = True
                _TG_RUNTIME["last_error"] = None
            else:
                _TG_RUNTIME["webhook_ok"] = bool(current_url)
                _TG_RUNTIME["last_error"] = last_tg_err or (None if current_url else "No HTTPS webhook URL configured")
    except Exception as exc:
        _TG_RUNTIME["webhook_ok"] = False
        _TG_RUNTIME["last_error"] = type(exc).__name__
        logger.warning("Telegram webhook check failed: %s", exc)

    return status_snapshot()

class TelegramSendResult(tuple):
    """
    Subclasses 2-tuple (success, detail) so existing code:
      sent, detail = await send_telegram_message(...)
    continues to work without any modification, while also exposing:
      result.retryable
      result.message_id
    """
    def __new__(cls, success: bool, detail: str, retryable: bool = False, message_id: Optional[int] = None):
        instance = super(TelegramSendResult, cls).__new__(cls, (success, detail))
        instance.success = success
        instance.detail = detail
        instance.retryable = retryable
        instance.message_id = message_id
        return instance


def _record_send(success: bool, detail: str, *, retryable: bool = False, message_id: Optional[int] = None) -> TelegramSendResult:
    _TG_RUNTIME["last_send_ok"] = success
    _TG_RUNTIME["last_send_detail"] = detail[:180]
    return TelegramSendResult(success, detail, retryable=retryable, message_id=message_id)


async def send_telegram_message(
    chat_id: str,
    text: str,
    reply_markup: Optional[Dict[str, Any]] = None,
    parse_mode: Optional[str] = "HTML"
) -> TelegramSendResult:
    """
    Sends a message via the official Telegram Bot API.
    Returns TelegramSendResult (subclasses tuple: (success: bool, detail: str)).
    Never simulates success when token is missing.
    Correctly classifies errors into retryable (429, 5xx, timeout) vs non-retryable (400, 401, 403).
    """
    if not settings.TELEGRAM_BOT_TOKEN:
        return _record_send(False, "TELEGRAM_BOT_TOKEN is not configured on the server.", retryable=False)

    if not chat_id or not str(chat_id).strip():
        return _record_send(False, "Missing recipient chat_id.", retryable=False)
        
    url = f"{TELEGRAM_API_BASE}{settings.TELEGRAM_BOT_TOKEN}/sendMessage"
    payload = {
        "chat_id": str(chat_id),
        "text": text,
        "parse_mode": parse_mode
    }
    if reply_markup:
        payload["reply_markup"] = reply_markup
        
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, json=payload)
            data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
            
            if resp.status_code == 200 and data.get("ok") is True:
                msg_id = data.get("result", {}).get("message_id")
                return _record_send(True, "Message delivered successfully.", retryable=False, message_id=msg_id)
            
            error_desc = data.get("description", f"Telegram API error {resp.status_code}")

            # If HTML entity parsing fails on dynamic text, resend as clean plain text so the user still gets the reply.
            if parse_mode and resp.status_code == 400 and "parse entities" in error_desc.lower():
                stripped = re.sub(
                    r"</?(?:b|i|u|s|code|pre|a|tg-spoiler|blockquote)(?:\s[^>]*)?>",
                    "",
                    text,
                    flags=re.IGNORECASE,
                )
                plain_text = html.unescape(stripped)
                plain_payload: Dict[str, Any] = {"chat_id": str(chat_id), "text": plain_text}
                if reply_markup:
                    plain_payload["reply_markup"] = reply_markup
                retry_resp = await client.post(url, json=plain_payload)
                retry_data = (
                    retry_resp.json()
                    if retry_resp.headers.get("content-type", "").startswith("application/json")
                    else {}
                )
                if retry_resp.status_code == 200 and retry_data.get("ok") is True:
                    msg_id = retry_data.get("result", {}).get("message_id")
                    return _record_send(True, "Message delivered as plain text.", retryable=False, message_id=msg_id)
            
            # Rate limited or server errors are retryable
            if resp.status_code == 429 or resp.status_code in (500, 502, 503, 504):
                return _record_send(False, f"Telegram API error {resp.status_code}: {error_desc}", retryable=True)
                
            # Client errors (400 bad request, 401 unauthorized, 403 bot blocked) are NOT retryable
            return _record_send(False, f"Telegram API error {resp.status_code}: {error_desc}", retryable=False)
    except (httpx.TimeoutException, httpx.NetworkError, httpx.ConnectError) as e:
        return _record_send(False, f"Telegram network error: {str(e)}", retryable=True)
    except Exception as e:
        return _record_send(False, f"Telegram unexpected error: {str(e)}", retryable=False)

async def get_user_by_chat_id(conn, chat_id: str) -> Optional[str]:
    cursor = await conn.execute(
        "SELECT user_id FROM telegram_connections WHERE chat_id = ? AND is_active = TRUE",
        (str(chat_id),)
    )
    row = await cursor.fetchone()
    return str(row["user_id"]) if row else None

KIND_LABELS = {
    "follow_up": "first follow-up",
    "nudge": "second nudge",
    "referral_ask": "referral ask",
    "graceful_close": "final note",
    "thank_you": "thank you",
}


def _format_draft(company: str, position: str, draft: Dict[str, Any]) -> str:
    label = "Gemini draft" if draft.get("ai_generated") else "Draft"
    recipient = draft.get("recipient_email") or "no contact email yet"
    return (
        f"✉️ <b>{label} for {html.escape(company)} ({html.escape(position or '')})</b>\n"
        f"To: {html.escape(str(recipient))}\n\n"
        f"<b>Subject:</b> {html.escape(draft['subject'])}\n\n"
        f"<code>{html.escape(draft['body'])}</code>\n\n"
        f"<i>Nothing is sent automatically. Paste it into your mail client, then mark it sent in the dashboard.</i>"
    )


async def answer_callback_query(callback_query_id: str, text: Optional[str] = None) -> bool:
    """Stops Telegram's button spinner after an inline-keyboard tap."""
    if not settings.TELEGRAM_BOT_TOKEN or not callback_query_id:
        return False
    url = f"{TELEGRAM_API_BASE}{settings.TELEGRAM_BOT_TOKEN}/answerCallbackQuery"
    payload: Dict[str, Any] = {"callback_query_id": callback_query_id}
    if text:
        payload["text"] = text[:200]
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            await client.post(url, json=payload)
        return True
    except Exception:
        return False


async def handle_telegram_callback(conn, chat_id: str, data: str) -> str:
    """Handles the inline buttons on follow-up reminders."""
    user_id = await get_user_by_chat_id(conn, chat_id)
    if not user_id:
        return "🔒 Link your account first: open Settings → Telegram and send /link CODE."
    if hasattr(conn, "set_session_user"):
        await conn.set_session_user(user_id)

    action, _, outreach_id = (data or "").partition(":")
    if action not in {"draft", "sent", "snooze"} or not outreach_id:
        return "That button is out of date."

    step = await outreach_service.get_outreach(conn, user_id, outreach_id)
    if not step:
        return "That follow-up is no longer available."

    if action == "draft":
        draft = await outreach_service.draft_step(conn, user_id, outreach_id)
        if not draft:
            return "Could not draft that follow-up."
        return _format_draft(step["company"], step["position"], draft)

    if action == "sent":
        await outreach_service.mark_sent(conn, user_id, outreach_id)
        remaining = [
            item for item in await outreach_service.list_outreach(conn, user_id, "scheduled")
            if str(item["application_id"]) == str(step["application_id"])
        ]
        nxt = ""
        if remaining:
            nxt = f"\nNext step: {KIND_LABELS.get(remaining[0]['kind'], remaining[0]['kind'])} on {str(remaining[0].get('due_at') or '')[:10]}"
        return f"✅ Marked sent for <b>{html.escape(step['company'])}</b>.{nxt}"

    await outreach_service.snooze_step(conn, user_id, outreach_id, days=3)
    return f"⏰ Snoozed the <b>{html.escape(step['company'])}</b> follow-up by 3 days."


def _normalize_command(clean_text: str) -> str:
    """Normalizes /command@BotUsername to /command while preserving arguments."""
    if not clean_text.startswith("/"):
        return clean_text
    head, _, rest = clean_text.partition(" ")
    if "@" in head:
        head = head.split("@", 1)[0]
    return f"{head} {rest}".strip() if rest else head


async def _load_user_copilot_context(conn, user_id: str) -> Dict[str, Any]:
    """Loads compact, fact-safe user memory for Gemini replies and interview prep."""
    prof_row = await (
        await conn.execute(
            "SELECT full_name, first_name, college, degree, branch, graduation_year, summary "
            "FROM profiles WHERE user_id = ?",
            (user_id,),
        )
    ).fetchone()
    profile = dict(prof_row) if prof_row else {}

    app_rows = await (
        await conn.execute(
            "SELECT company, position, status, applied_at, notes FROM applications "
            "WHERE user_id = ? ORDER BY updated_at DESC LIMIT 15",
            (user_id,),
        )
    ).fetchall()
    exp_rows = await (
        await conn.execute(
            "SELECT company, position, description FROM experiences WHERE user_id = ? LIMIT 6",
            (user_id,),
        )
    ).fetchall()
    proj_rows = await (
        await conn.execute(
            "SELECT name, technologies, description FROM projects WHERE user_id = ? LIMIT 6",
            (user_id,),
        )
    ).fetchall()
    ans_rows = await (
        await conn.execute(
            "SELECT question, answer, company FROM answers WHERE user_id = ? ORDER BY updated_at DESC LIMIT 8",
            (user_id,),
        )
    ).fetchall()
    steps = await outreach_service.list_outreach(conn, user_id, "scheduled", limit=8)
    contacts = await outreach_service.list_contacts(conn, user_id)

    return {
        "profile": {k: v for k, v in profile.items() if v},
        "applications": [
            {
                "company": r["company"],
                "position": r["position"],
                "status": r["status"],
                "applied_at": str(r["applied_at"])[:10] if r["applied_at"] else None,
                "notes": (r["notes"] or "")[:160] or None,
            }
            for r in app_rows
        ],
        "scheduled_followups": [
            {
                "company": s["company"],
                "kind": s["kind"],
                "due": str(s.get("due_at") or "")[:10],
                "contact_email": s.get("contact_email") or s.get("hr_email"),
            }
            for s in steps
        ],
        "contacts": [
            {"company": c["company"], "name": c.get("name"), "kind": c.get("kind"), "email": c.get("email")}
            for c in contacts[:12]
        ],
        "experiences": [
            {"company": e["company"], "position": e["position"], "summary": (e["description"] or "")[:160]}
            for e in exp_rows
        ],
        "projects": [
            {"name": p["name"], "tech": p["technologies"], "summary": (p["description"] or "")[:160]}
            for p in proj_rows
        ],
        "saved_answers": [
            {"question": a["question"], "answer": (a["answer"] or "")[:240]}
            for a in ans_rows
        ],
    }


async def _pair_telegram_account(conn, chat_id: str, raw_code: str) -> str:
    """Consumes a one-time pairing code and welcomes the student with their live summary."""
    code = raw_code.strip().upper()
    code_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()

    cursor = await conn.execute(
        "SELECT id, user_id, expires_at, used_at FROM pairing_codes "
        "WHERE code_hash = ? AND device_type = 'telegram' AND used_at IS NULL",
        (code_hash,),
    )
    pairing = await cursor.fetchone()
    if not pairing:
        return "❌ Invalid or unrecognized code. Please generate a new pairing code from your Dashboard Settings."

    now_dt = datetime.now(timezone.utc)
    expires_dt = datetime.fromisoformat(str(pairing["expires_at"]).replace("Z", "+00:00"))
    if expires_dt.tzinfo is None:
        expires_dt = expires_dt.replace(tzinfo=timezone.utc)
    if now_dt > expires_dt:
        return "⚠️ This pairing code has expired. Please generate a new one from your dashboard."

    matched_user_id = str(pairing["user_id"])
    if hasattr(conn, "set_session_user"):
        await conn.set_session_user(matched_user_id)
    now = now_iso()

    async with db_transaction(conn):
        result = await conn.execute(
            "UPDATE pairing_codes SET used_at = ? WHERE id = ? AND used_at IS NULL",
            (now, pairing["id"]),
        )
        if result.rowcount == 0:
            return "❌ This code has already been used. Please generate a fresh code from your dashboard."

        await conn.execute(
            """
            INSERT INTO telegram_connections (id, user_id, chat_id, connected_at, is_active)
            VALUES (?, ?, ?, ?, TRUE)
            ON CONFLICT(chat_id) DO UPDATE SET user_id = excluded.user_id, is_active = TRUE, connected_at = excluded.connected_at;
            """,
            (new_uuid(), matched_user_id, str(chat_id), now),
        )

    prof = await (
        await conn.execute("SELECT first_name, full_name FROM profiles WHERE user_id = ?", (matched_user_id,))
    ).fetchone()
    first = ((prof["first_name"] or prof["full_name"] or "") if prof else "").strip().split(" ")[0]
    greeting_name = f", {html.escape(first)}" if first else ""

    apps_row = await (
        await conn.execute("SELECT count(*) as c FROM applications WHERE user_id = ?", (matched_user_id,))
    ).fetchone()
    total_apps = int(apps_row["c"]) if apps_row else 0

    return (
        f"✅ <b>Account successfully linked{greeting_name}!</b>\n"
        f"ApplyRecall is now connected to your personal application memory "
        f"(<b>{total_apps}</b> application{'s' if total_apps != 1 else ''} tracked).\n\n"
        "You can talk to me naturally anytime:\n"
        "• <i>\"What should I follow up on today?\"</i>\n"
        "• <i>\"Draft a follow-up for [Company]\"</i>\n"
        "• <i>\"Prep me for my [Company] interview\"</i>\n"
        "• <i>\"Update [Company] to Interview\"</i>\n\n"
        "Type /help for all shortcuts."
    )


async def _apply_status_update(conn, user_id: str, target_company: str, matched_status: str) -> str:
    """Finds the matching application and records a status update transactionally."""
    cursor = await conn.execute(
        "SELECT id, company, position, status FROM applications WHERE user_id = ? AND lower(company) LIKE ?",
        (user_id, f"%{target_company.lower()}%"),
    )
    apps = await cursor.fetchall()
    if not apps:
        return f"I couldn't find an application for '{html.escape(target_company)}'. Please check the company name."

    if len(apps) > 1:
        lines = [
            f"You have {len(apps)} applications matching '{html.escape(target_company)}'. Which one would you like to update?\n"
        ]
        for i, a in enumerate(apps, 1):
            lines.append(
                f"{i}. <b>{html.escape(a['company'])}</b> — {html.escape(a['position'])} (<i>{html.escape(a['status'])}</i>)"
            )
        lines.append(
            f"\nPlease be specific, e.g.: \"Update {html.escape(apps[0]['company'])} {html.escape(apps[0]['position'])} to {matched_status}\""
        )
        return "\n".join(lines)

    app = apps[0]
    old_status = app["status"]
    app_id = app["id"]
    now = now_iso()

    async with db_transaction(conn):
        await conn.execute(
            "UPDATE applications SET status = ?, updated_at = ? WHERE id = ?",
            (matched_status, now, app_id),
        )
        await conn.execute(
            """
            INSERT INTO application_events (id, user_id, application_id, event_type, previous_value, new_value, description, created_at)
            VALUES (?, ?, ?, 'status_change', ?, ?, 'Status updated via Telegram Assistant', ?);
            """,
            (new_uuid(), user_id, app_id, old_status, matched_status, now),
        )
        if matched_status in {"Rejected", "Withdrawn", "Offer"}:
            await conn.execute(
                """
                UPDATE reminders
                SET status = 'cancelled', claim_token = NULL, processing_started_at = NULL, processing_expires_at = NULL, updated_at = ?
                WHERE application_id = ? AND status IN ('pending', 'snoozed', 'processing')
                """,
                (now, app_id),
            )
            await outreach_service.cancel_plan(conn, user_id, str(app_id))

    return (
        f"✅ <b>Updated {html.escape(app['company'])}!</b>\n\n"
        f"Role: {html.escape(app['position'])}\n"
        f"Previous status: {html.escape(old_status)}\n"
        f"New status: <b>{html.escape(matched_status)}</b>"
    )


async def _draft_followup_for_company(conn, user_id: str, target_company: str) -> Optional[str]:
    cursor = await conn.execute(
        "SELECT id, company, position FROM applications WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
        (user_id, f"%{target_company.lower()}%"),
    )
    app = await cursor.fetchone()
    if not app:
        return None
    scheduled = await outreach_service.list_outreach(conn, user_id, "scheduled")
    step = next(
        (item for item in scheduled if str(item["application_id"]) == str(app["id"])),
        None,
    )
    if step:
        draft = await outreach_service.draft_step(conn, user_id, step["id"])
    else:
        draft = await outreach_service.preview_draft(conn, user_id, str(app["id"]), kind="follow_up")
    if not draft:
        return "I couldn't draft that follow-up. Please try again from the dashboard."
    return _format_draft(app["company"], app["position"], draft)


async def _prep_for_company(conn, user_id: str, target_company: str) -> str:
    cursor = await conn.execute(
        "SELECT id, company, position, description, notes FROM applications "
        "WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
        (user_id, f"%{target_company.lower()}%"),
    )
    app = await cursor.fetchone()
    if not app:
        return f"I couldn't find an application matching '{html.escape(target_company)}'."

    ctx = await _load_user_copilot_context(conn, user_id)
    brief = await ai.generate_interview_prep(
        company=app["company"],
        position=app["position"],
        description=app["description"],
        notes=app["notes"],
        context=ctx,
    )
    if brief:
        return (
            f"🎯 <b>Gemini Interview Prep — {html.escape(app['company'])} ({html.escape(app['position'])})</b>\n\n"
            f"{html.escape(brief)}"
        )
    return (
        f"🎯 <b>Interview Prep — {html.escape(app['company'])} ({html.escape(app['position'])})</b>\n\n"
        "• Review 2 projects from your ApplyRecall profile that match this role.\n"
        "• Prepare a crisp 60-second walkthrough of why you want this team.\n"
        "• Ask one question about what success looks like in the first 90 days."
    )


async def handle_telegram_text(conn, chat_id: str, text: str) -> str:
    """
    Parses and handles Telegram conversational commands and Gemini natural-language queries.
    Enforces authenticated user RLS context for all student queries and updates.
    """
    clean_text = _normalize_command(text.strip())
    user_id = await get_user_by_chat_id(conn, chat_id)
    if user_id and hasattr(conn, "set_session_user"):
        await conn.set_session_user(user_id)

    bot_handle = status_snapshot()["bot_username"]

    # 1. /start (handles deep-link ?start=CODE auto-pairing!)
    if clean_text.startswith("/start"):
        parts = clean_text.split(maxsplit=1)
        if len(parts) == 2 and parts[1].strip():
            return await _pair_telegram_account(conn, chat_id, parts[1])
        if user_id:
            return (
                "👋 <b>Welcome back to ApplyRecall!</b>\n\n"
                "Your account is connected. Ask me anything naturally:\n"
                "• <i>\"What's happening with my applications?\"</i>\n"
                "• <i>\"Any update from Acme?\"</i>\n"
                "• <i>\"Update Acme to interview\"</i>\n"
                "• <i>\"Draft a follow-up for Acme\"</i>\n"
                "• <i>\"Prep me for Acme interview\"</i>\n"
                "• <i>\"Show my follow-ups\"</i>"
            )
        return (
            "👋 <b>Welcome to ApplyRecall!</b>\n\n"
            "I'm your AI job application assistant.\n\n"
            "To connect your account, open your ApplyRecall dashboard <b>Settings</b>, "
            "click <b>Generate Code</b> under Telegram, and either tap <b>Open @"
            f"{html.escape(bot_handle)}</b> or send:\n\n"
            "<code>/link YOUR_CODE</code>"
        )

    if clean_text.startswith("/help"):
        return (
            "📌 <b>ApplyRecall Bot Commands</b>\n\n"
            "/summary - Application status overview\n"
            "/applications - List all active applications\n"
            "/reminders - Check pending follow-up reminders\n"
            "/followups - Your follow-up queue\n"
            "/prep &lt;company&gt; - Gemini interview prep brief\n"
            "/contacts [company] - People you can email\n"
            "/addcontact Company | Name | email | kind\n"
            "/referral Company - Draft a referral ask\n"
            "/link &lt;code&gt; - Connect your dashboard account\n\n"
            "<b>Or just chat naturally (powered by Gemini):</b>\n"
            "• <i>\"What should I focus on today?\"</i>\n"
            "• <i>\"Got shortlisted at Michelin\"</i>\n"
            "• <i>\"Help me answer why Razorpay\"</i>\n"
            "• <i>\"Draft a follow-up for Acme\"</i>"
        )

    if clean_text.startswith("/link"):
        parts = clean_text.split()
        if len(parts) < 2:
            return "Please provide your one-time code: <code>/link YOUR_CODE</code>"
        return await _pair_telegram_account(conn, chat_id, parts[1])

    # If user is not linked, reject other commands
    if not user_id:
        return (
            "🔒 Your Telegram is not yet linked to an ApplyRecall account.\n\n"
            "Generate a code from your <b>Web Dashboard > Settings</b> and send:\n"
            "<code>/link YOUR_CODE</code>"
        )

    # 2. Summary request
    lower_text = clean_text.lower()
    if clean_text.startswith("/summary") or "what's happening" in lower_text or "summary" in lower_text or "pending" in lower_text or "how many" in lower_text:
        cursor = await conn.execute(
            "SELECT status, count(*) as count FROM applications WHERE user_id = ? GROUP BY status",
            (user_id,),
        )
        rows = await cursor.fetchall()
        counts = {r["status"]: r["count"] for r in rows}
        total = sum(counts.values())

        awaiting = counts.get("Applied", 0) + counts.get("Saved", 0)
        interviews = counts.get("Interview", 0)
        rejected = counts.get("Rejected", 0)
        offers = counts.get("Offer", 0)

        now_time = now_iso()
        cursor = await conn.execute(
            "SELECT count(*) as due_count FROM reminders WHERE user_id = ? AND status = 'pending' AND reminder_at <= ?",
            (user_id, now_time),
        )
        due_row = await cursor.fetchone()
        due_followups = due_row["due_count"] if due_row else 0

        return (
            f"Here's your current application summary.\n\n"
            f"<b>{total}</b> applications tracked.\n\n"
            f"• <b>{awaiting}</b> awaiting responses\n"
            f"• <b>{interviews}</b> interviews\n"
            f"• <b>{rejected}</b> rejected\n"
            f"• <b>{offers}</b> offers\n\n"
            f"You have <b>{due_followups}</b> follow-ups due."
        )

    # 3. List applications
    if clean_text.startswith("/applications") or "what applications" in lower_text or "list applications" in lower_text:
        cursor = await conn.execute(
            "SELECT company, position, status, applied_at FROM applications WHERE user_id = ? ORDER BY created_at DESC LIMIT 10",
            (user_id,),
        )
        apps = await cursor.fetchall()
        if not apps:
            return "You haven't saved any applications yet. Open a job in Chrome to save one!"

        lines = ["<b>Your recent applications:</b>\n"]
        for a in apps:
            lines.append(
                f"• <b>{html.escape(a['company'])}</b> — {html.escape(a['position'])} (<i>{html.escape(a['status'])}</i>)"
            )
        return "\n".join(lines)

    # 4. Show interviews
    if "interview" in lower_text and ("show" in lower_text or "what" in lower_text or "my" in lower_text):
        cursor = await conn.execute(
            "SELECT company, position, notes FROM applications WHERE user_id = ? AND status = 'Interview'",
            (user_id,),
        )
        apps = await cursor.fetchall()
        if not apps:
            return "No interviews currently scheduled. Keep going!"
        lines = ["🎯 <b>Your active interviews:</b>\n"]
        for a in apps:
            lines.append(f"• <b>{html.escape(a['company'])}</b> — {html.escape(a['position'])}")
            if a["notes"]:
                lines.append(f"  <i>Note: {html.escape(a['notes'])}</i>")
        return "\n".join(lines)

    # 5. Check reminders
    if clean_text.startswith("/reminders") or "follow up on today" in lower_text or "reminders" in lower_text:
        cursor = await conn.execute(
            """
            SELECT r.id, r.reminder_at, a.company, a.position
            FROM reminders r
            JOIN applications a ON r.application_id = a.id
            WHERE r.user_id = ? AND r.status = 'pending'
            ORDER BY r.reminder_at ASC LIMIT 5
            """,
            (user_id,),
        )
        reminders = await cursor.fetchall()
        if not reminders:
            return "🎉 Nothing needs your attention right now! No pending follow-up reminders."

        lines = ["⏰ <b>Upcoming Follow-ups:</b>\n"]
        for r in reminders:
            dt = str(r["reminder_at"] or "")[:10]
            lines.append(f"• <b>{html.escape(r['company'])}</b> ({html.escape(r['position'])}) — Due: {dt}")
        return "\n".join(lines)

    # 5b. Interview Prep command
    if clean_text.startswith("/prep"):
        target = clean_text[len("/prep"):].strip()
        if not target:
            return "Usage: <code>/prep Company Name</code>"
        return await _prep_for_company(conn, user_id, target)

    # 6. Status update query: e.g. "Update Acme to interview"
    update_match = re.search(r"update\s+(.+?)\s+to\s+([a-zA-Z\s]+)", clean_text, re.IGNORECASE)
    if update_match:
        target_company = update_match.group(1).strip()
        new_status_raw = update_match.group(2).strip().capitalize()
        matched_status = next((s for s in VALID_STATUSES if s.lower() == new_status_raw.lower()), None)
        if not matched_status:
            return (
                f"Unknown status '{html.escape(new_status_raw)}'. "
                "Valid statuses are: Saved, Applied, Assessment, Interview, Offer, Rejected, Withdrawn."
            )
        return await _apply_status_update(conn, user_id, target_company, matched_status)

    # 7. Follow-up draft generation: e.g. "Draft a follow-up for Acme"
    if "follow-up" in lower_text or "follow up" in lower_text:
        comp_match = re.search(r"for\s+(.+)", clean_text, re.IGNORECASE)
        target_company = comp_match.group(1).strip() if comp_match else ""
        if not target_company:
            words = [w for w in clean_text.split() if w.lower() not in ["draft", "a", "follow-up", "follow", "up", "for", "email"]]
            target_company = " ".join(words).strip()
        if target_company:
            draft_msg = await _draft_followup_for_company(conn, user_id, target_company)
            if draft_msg:
                return draft_msg

    # 8. Follow-up Autopilot queue
    if clean_text.startswith("/followups") or clean_text.startswith("/outreach") or "show my follow" in lower_text:
        steps = await outreach_service.list_outreach(conn, user_id, "scheduled")
        if not steps:
            return (
                "🎉 No follow-ups scheduled.\n\n"
                "Mark an application as applied (extension or dashboard) and I'll plan "
                "three reviewable follow-ups for you."
            )
        lines = ["📮 <b>Your follow-up queue</b>\n"]
        for step in steps[:8]:
            due = str(step.get("due_at") or "")[:10]
            contact = step.get("contact_email") or step.get("hr_email") or "no contact yet"
            lines.append(
                f"• <b>{html.escape(step['company'])}</b> — "
                f"{KIND_LABELS.get(step['kind'], step['kind'])} · due {due}\n"
                f"  <i>{html.escape(contact)}</i>"
            )
        lines.append("\nDraft one: <i>\"Draft a follow-up for [Company]\"</i>")
        return "\n".join(lines)

    # 9. Contacts
    if clean_text.startswith("/addcontact"):
        body = clean_text[len("/addcontact"):].strip()
        parts = [part.strip() for part in body.split("|")]
        email_candidate = parts[2] if len(parts) >= 3 else ""
        if len(parts) < 3 or not outreach_service.clean_email(email_candidate):
            return (
                "Add a contact like this:\n"
                "<code>/addcontact Acme Corp | Jane Doe | jane@acme.com | recruiter</code>\n\n"
                "The last field is optional: hr, recruiter, referral, manager, other."
            )
        row = await outreach_service.upsert_contact(
            conn,
            user_id,
            company=parts[0],
            name=parts[1],
            email=email_candidate,
            kind=parts[3] if len(parts) > 3 else None,
            source="telegram",
        )
        if not row:
            return "I couldn't save that contact. Check the email address and try again."
        await conn.commit()
        return (
            f"✅ Saved <b>{html.escape(row.get('name') or row.get('email') or 'contact')}</b> "
            f"at {html.escape(row['company'])} ({html.escape(str(row.get('kind') or 'other'))}).\n\n"
            f"<i>Use \"Draft a follow-up for {html.escape(row['company'])}\" when you're ready.</i>"
        )

    if clean_text.startswith("/contacts"):
        target = clean_text[len("/contacts"):].strip()
        rows = await outreach_service.list_contacts(conn, user_id, target or None)
        if not rows:
            return (
                "👥 No contacts saved yet.\n\n"
                "Add one: <code>/addcontact Acme | Jane Doe | jane@acme.com | recruiter</code>"
            )
        lines = ["👥 <b>Your contacts</b>\n"]
        for contact in rows[:12]:
            who = contact.get("name") or contact.get("email") or "Unnamed"
            lines.append(
                f"• <b>{html.escape(contact['company'])}</b> — {html.escape(who)} "
                f"({html.escape(str(contact.get('kind') or 'other'))}) · {html.escape(contact.get('email') or 'no email')}"
            )
        return "\n".join(lines)

    if clean_text.startswith("/referral"):
        target = clean_text[len("/referral"):].strip()
        if not target:
            return "Usage: <code>/referral Acme Corp</code>"
        cursor = await conn.execute(
            "SELECT id, company, position FROM applications WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
            (user_id, f"%{target.lower()}%"),
        )
        app = await cursor.fetchone()
        if not app:
            return f"I couldn't find an application for '{html.escape(target)}'."
        draft = await outreach_service.preview_draft(
            conn, user_id, str(app["id"]), kind="referral_ask"
        )
        if not draft:
            return "I couldn't draft that referral ask. Please try again."
        if not draft.get("recipient_email"):
            return (
                "I need a referral contact at that company first.\n\n"
                f"Add one: <code>/addcontact {html.escape(app['company'])} | Name | email | referral</code>\n\n"
                "Or add them in the dashboard Outreach page, then try again."
            )
        return _format_draft(app["company"], app["position"], draft)

    # 10. Company query: e.g. "Any update from Acme?" or "When did I apply to Acme?"
    clean_words = [re.sub(r"[^\w]", "", w) for w in clean_text.split()]
    words = [w for w in clean_words if len(w) > 2 and w.lower() not in STOPWORDS_TG]
    if words and any(phrase in lower_text for phrase in ("update", "status", "when did", "applied")):
        for candidate in words:
            cursor = await conn.execute(
                "SELECT id, company, position, status, applied_at FROM applications WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
                (user_id, f"%{candidate.lower()}%"),
            )
            app = await cursor.fetchone()
            if app:
                days_ago = ""
                if app["applied_at"]:
                    try:
                        app_dt = datetime.fromisoformat(str(app["applied_at"]).replace("Z", "+00:00"))
                        if app_dt.tzinfo is None:
                            app_dt = app_dt.replace(tzinfo=timezone.utc)
                        delta = (datetime.now(timezone.utc) - app_dt).days
                        days_ago = f"You applied {delta} days ago."
                    except Exception:
                        pass

                return (
                    f"Your last recorded status for <b>{html.escape(app['company'])}</b> is <b>{html.escape(app['status'])}</b>.\n\n"
                    f"Role: {html.escape(app['position'])}\n"
                    f"{days_ago} No new employer update has been recorded.\n\n"
                    f"Would you like me to prepare a follow-up? Reply: <i>\"Draft a follow-up for {html.escape(app['company'])}\"</i>"
                )

    # 11. Gemini natural-language copilot for conversational queries, coaching, prep, indirect status updates
    if ai.is_configured():
        ctx = await _load_user_copilot_context(conn, user_id)
        copilot = await ai.telegram_copilot(message=clean_text, context=ctx)
        if copilot:
            intent = copilot.get("intent")
            comp = copilot.get("company") or ""
            new_st = copilot.get("new_status") or ""
            if intent == "update_status" and comp and new_st in VALID_STATUSES:
                return await _apply_status_update(conn, user_id, comp, new_st)
            if intent == "draft_followup" and comp:
                draft_msg = await _draft_followup_for_company(conn, user_id, comp)
                if draft_msg:
                    return draft_msg
            if intent == "prep_tips" and comp:
                return await _prep_for_company(conn, user_id, comp)
            return html.escape(copilot["reply"])

    # Deterministic company fallback if Gemini is off
    if words:
        for candidate in words:
            cursor = await conn.execute(
                "SELECT id, company, position, status, applied_at FROM applications WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
                (user_id, f"%{candidate.lower()}%"),
            )
            app = await cursor.fetchone()
            if app:
                return (
                    f"Your last recorded status for <b>{html.escape(app['company'])}</b> is <b>{html.escape(app['status'])}</b>.\n"
                    f"Role: {html.escape(app['position'])}"
                )

    # Final fallback menu
    return (
        "I'm here to help with your applications. You can ask:\n"
        "• <i>\"What's happening with my applications?\"</i>\n"
        "• <i>\"Any update from [Company]?\"</i>\n"
        "• <i>\"Update [Company] to Interview\"</i>\n"
        "• <i>\"Draft a follow-up for [Company]\"</i>\n"
        "• <i>\"Prep me for [Company] interview\"</i>\n"
        "Type /help for all options."
    )

STOPWORDS_TG = {
    "any", "update", "from", "when", "did", "apply", "what", "is", "the", "status",
    "of", "my", "application", "at", "to", "for", "tell", "me", "about"
}
