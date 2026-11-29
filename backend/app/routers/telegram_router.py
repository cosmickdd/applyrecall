import hmac
import logging
from fastapi import APIRouter, Depends, Request, HTTPException, Header
from typing import Dict, Any, Optional
from app.config import settings
from app.database import get_db, get_db_context, now_iso, db_transaction
from app.routers.auth import get_current_user_id
from app.services.telegram_service import (
    answer_callback_query,
    download_telegram_file,
    ensure_telegram_webhook,
    handle_telegram_callback_rich,
    handle_telegram_media_rich,
    handle_telegram_text,
    handle_telegram_text_rich,
    record_webhook_event,
    send_telegram_message,
    status_snapshot,
)

logger = logging.getLogger("applyrecall.telegram_router")
router = APIRouter(prefix="/telegram", tags=["telegram"])


async def _claim_update(conn, update_id: Optional[int]) -> Optional[str]:
    """Marks update processing; returns 'duplicate' or 'in_progress' if already handled."""
    if update_id is None:
        return None
    try:
        cursor = await conn.execute(
            "SELECT update_id, status FROM telegram_processed_updates WHERE update_id = ?",
            (update_id,),
        )
        existing = await cursor.fetchone()
        if existing:
            st = existing["status"] if isinstance(existing, dict) or hasattr(existing, "__getitem__") else existing[1]
            if st == "processed":
                return "duplicate"
            if st == "processing":
                return "in_progress"

        now = now_iso()
        async with db_transaction(conn):
            await conn.execute(
                "INSERT INTO telegram_processed_updates (update_id, status, created_at) VALUES (?, 'processing', ?)"
                " ON CONFLICT(update_id) DO UPDATE SET status = 'processing';",
                (update_id, now),
            )
    except Exception as exc:
        logger.warning("Idempotency claim skipped for update=%s: %s", update_id, exc)
        record_webhook_event("idempotency_warn", f"{type(exc).__name__}: {exc}")
    return None


async def _mark_update(conn, update_id: Optional[int], status: str) -> None:
    if update_id is None:
        return
    try:
        async with db_transaction(conn):
            if status == "processed":
                await conn.execute(
                    "UPDATE telegram_processed_updates SET status = 'processed', processed_at = ? WHERE update_id = ?",
                    (now_iso(), update_id),
                )
            else:
                await conn.execute(
                    "UPDATE telegram_processed_updates SET status = 'failed' WHERE update_id = ?",
                    (update_id,),
                )
    except Exception as exc:
        logger.warning("Idempotency mark skipped for update=%s: %s", update_id, exc)


def _extract_media_spec(message: Dict[str, Any]) -> Optional[tuple[str, str]]:
    """Extracts (file_id, mime_type) for Telegram screenshots or voice notes."""
    photos = message.get("photo")
    if isinstance(photos, list) and photos:
        best = photos[-1]
        if best.get("file_id"):
            return str(best["file_id"]), "image/jpeg"
    voice = message.get("voice") or message.get("audio")
    if isinstance(voice, dict) and voice.get("file_id"):
        return str(voice["file_id"]), str(voice.get("mime_type") or "audio/ogg")
    doc = message.get("document")
    if isinstance(doc, dict) and doc.get("file_id"):
        mime = str(doc.get("mime_type") or "")
        if mime.startswith("image/") or mime.startswith("audio/"):
            return str(doc["file_id"]), mime
    return None


@router.post("/webhook")
async def telegram_webhook(
    request: Request,
    x_telegram_bot_api_secret_token: Optional[str] = Header(None, alias="X-Telegram-Bot-Api-Secret-Token"),
):
    """
    Receives webhook updates from Telegram Bot API with constant-time secret verification
    and transactional idempotency lifecycle (received -> processing -> processed / failed).
    """
    # 1. Webhook secret verification BEFORE touching the database
    expected_secret = settings.effective_telegram_webhook_secret
    if settings.is_production and not expected_secret:
        record_webhook_event("500", "missing_webhook_secret")
        raise HTTPException(status_code=500, detail="TELEGRAM_WEBHOOK_SECRET must be configured in production.")

    if expected_secret:
        if not x_telegram_bot_api_secret_token or not hmac.compare_digest(
            x_telegram_bot_api_secret_token, expected_secret
        ):
            record_webhook_event("403", "secret_mismatch")
            raise HTTPException(status_code=403, detail="Invalid or missing webhook secret token.")

    data = await request.json()
    update_id = data.get("update_id")

    async with get_db_context() as conn:
        claim_state = await _claim_update(conn, update_id)
        if claim_state == "duplicate":
            return {"status": "duplicate_ignored", "update_id": update_id}
        if claim_state == "in_progress":
            return {"status": "in_progress", "update_id": update_id}

        # Inline keyboard buttons on follow-up reminders & captured application cards
        callback = data.get("callback_query")
        if callback:
            callback_id = str(callback.get("id") or "")
            callback_chat = str((callback.get("message") or {}).get("chat", {}).get("id") or "")
            callback_data = str(callback.get("data") or "")
            try:
                reply, markup = await handle_telegram_callback_rich(conn, callback_chat, callback_data)
                await answer_callback_query(callback_id)
                if callback_chat:
                    send_res = await send_telegram_message(callback_chat, reply, reply_markup=markup)
                    if not send_res.success:
                        logger.warning("Telegram callback send failed chat=%s detail=%s", callback_chat, send_res.detail)
                        record_webhook_event("send_failed", send_res.detail)
                    else:
                        record_webhook_event("ok", "callback")
                await _mark_update(conn, update_id, "processed")
            except Exception as e:
                logger.error(f"Error handling Telegram callback {callback_data}: {e}", exc_info=True)
                record_webhook_event("500", f"{type(e).__name__}: {e}")
                await _mark_update(conn, update_id, "failed")
            return {"status": "ok"}

        message = data.get("message") or data.get("edited_message")
        if not message:
            await _mark_update(conn, update_id, "processed")
            return {"status": "ignored"}

        chat = message.get("chat", {})
        chat_id = str(chat["id"]) if chat.get("id") is not None else ""
        text = (message.get("text") or message.get("caption") or "").strip()
        media_spec = _extract_media_spec(message)

        if chat_id and media_spec:
            file_id, mime_type = media_spec
            try:
                media_bytes = await download_telegram_file(file_id)
                if media_bytes:
                    reply, markup = await handle_telegram_media_rich(
                        conn, chat_id, media_bytes=media_bytes, mime_type=mime_type, caption=text or None
                    )
                else:
                    reply, markup = (
                        "I couldn't download that file (limit 5 MB). You can log it in one line with <code>/apply Company | Role</code>.",
                        None,
                    )
                send_res = await send_telegram_message(chat_id, reply, reply_markup=markup)
                if not send_res.success:
                    logger.warning("Telegram media reply failed chat=%s detail=%s", chat_id, send_res.detail)
                    record_webhook_event("send_failed", send_res.detail)
                else:
                    record_webhook_event("ok", f"media:{mime_type}")
                await _mark_update(conn, update_id, "processed")
            except Exception as e:
                logger.error(f"Error processing Telegram media update {update_id}: {e}", exc_info=True)
                record_webhook_event("500", f"{type(e).__name__}: {e}")
                await _mark_update(conn, update_id, "failed")
                raise HTTPException(status_code=500, detail="Failed to process Telegram media update.")
        elif chat_id and text:
            try:
                reply, markup = await handle_telegram_text_rich(conn, chat_id, text)
                send_res = await send_telegram_message(chat_id, reply, reply_markup=markup)
                if not send_res.success:
                    logger.warning("Telegram reply failed chat=%s detail=%s", chat_id, send_res.detail)
                    record_webhook_event("send_failed", send_res.detail)
                else:
                    record_webhook_event("ok", f"replied:{text[:24]}")
                await _mark_update(conn, update_id, "processed")
            except Exception as e:
                logger.error(f"Error processing Telegram update {update_id}: {e}", exc_info=True)
                record_webhook_event("500", f"{type(e).__name__}: {e}")
                await _mark_update(conn, update_id, "failed")
                raise HTTPException(status_code=500, detail="Failed to process Telegram update.")
        else:
            await _mark_update(conn, update_id, "processed")

    return {"status": "ok"}


@router.get("/status", response_model=Dict[str, Any])
async def get_telegram_status(
    refresh: bool = False,
    user_id: str = Depends(get_current_user_id),
):
    """Returns non-secret bot/webhook status for the authenticated dashboard."""
    if refresh:
        return await ensure_telegram_webhook()
    return status_snapshot()


@router.post("/register-webhook", response_model=Dict[str, Any])
async def register_webhook_endpoint(
    user_id: str = Depends(get_current_user_id),
):
    """Re-registers the Telegram webhook URL and secret token with Telegram Bot API."""
    return await ensure_telegram_webhook(force=True)


@router.post("/simulate")
async def simulate_telegram_message(
    request: Request,
    conn=Depends(get_db),
):
    """
    Test/Simulation endpoint: allows testing Telegram bot conversations
    directly from tests, CLI, or the web dashboard.
    ONLY available in development mode.
    Payload: {"chat_id": "12345", "text": "/summary"}
    """
    if settings.is_production:
        raise HTTPException(
            status_code=403,
            detail="Telegram simulation is not available in production.",
        )

    data = await request.json()
    chat_id = str(data.get("chat_id", "simulated_chat_1"))
    text = data.get("text", "")

    if not text:
        raise HTTPException(status_code=400, detail="Text is required.")

    reply = await handle_telegram_text(conn, chat_id, text)
    return {
        "chat_id": chat_id,
        "input": text,
        "reply": reply,
    }
