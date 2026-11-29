import html
import logging
from typing import Any, Dict

from fastapi import APIRouter, Depends

from app.config import settings
from app.database import get_db
from app.models.schemas import BillingStatusResponse, PassRequestPayload, PassRequestResponse
from app.routers.auth import get_current_user_id
from app.services import telegram_service, usage_service

logger = logging.getLogger("applyrecall.billing")

router = APIRouter(prefix="/billing", tags=["billing"])


@router.get("/status", response_model=BillingStatusResponse)
async def get_billing_status(
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Returns the student's active plan, remaining free AI credits, and recent usage events."""
    snapshot = await usage_service.get_billing_snapshot(conn, user_id, include_events=True)
    return BillingStatusResponse(**snapshot)


@router.post("/request-pass", response_model=PassRequestResponse)
async def request_placement_pass(
    req: PassRequestPayload,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Logs a manual UPI Placement Pass activation request for early validation."""
    amount = usage_service.UPI_TIER_PRICES_INR[req.tier]
    utr = (req.utr or "").strip()[:80]
    contact = (req.contact or "").strip()[:80]

    await usage_service.log_usage_event(
        conn,
        user_id,
        feature="upi_pass_request",
        ai_generated=False,
        model=None,
        credits_charged=0,
        metadata={"tier": req.tier, "amount_inr": amount, "utr": utr, "contact": contact},
    )

    if settings.ADMIN_TELEGRAM_CHAT_ID and settings.TELEGRAM_BOT_TOKEN:
        try:
            row = await (
                await conn.execute("SELECT full_name, email FROM profiles WHERE user_id = ?", (user_id,))
            ).fetchone()
            prof = dict(row) if row else {}
            msg = (
                f"💳 <b>Placement Pass Request (₹{amount})</b>\n"
                f"User: {html.escape(str(prof.get('full_name') or 'Student'))} "
                f"({html.escape(str(prof.get('email') or user_id))})\n"
                f"Tier: <code>{html.escape(req.tier)}</code>\n"
                f"UTR/Ref: <code>{html.escape(utr or 'not entered')}</code>\n"
                f"Contact: {html.escape(contact or 'none')}"
            )
            await telegram_service.send_telegram_message(settings.ADMIN_TELEGRAM_CHAT_ID, msg)
        except Exception as exc:
            logger.warning("Admin Telegram pass notification skipped: %s", exc)

    return PassRequestResponse(
        submitted=True,
        tier=req.tier,
        amount_inr=amount,
        message="UPI activation request logged! We will verify your payment and unlock Placement Pass shortly.",
    )
