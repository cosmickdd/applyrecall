"""
Usage metering, plan resolution, and free-tier quota checks for Phase 4.

Keeps high-frequency rule-based features (exact Answer Library recall, cached
outreach drafts, form filling, mobile application logging) free at Rs 0 while
metering Gemini-powered generations cleanly across Web and Chrome extension.
"""

import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

from fastapi import Depends, HTTPException

from app.config import settings
from app.database import get_db, new_uuid, now_iso
from app.routers.auth import ensure_profile_exists, get_current_user_id
from app.services import ai

logger = logging.getLogger("applyrecall.usage")

UPI_TIER_PRICES_INR = {
    "micro_49": 49,
    "season_149": 149,
    "quarter_349": 349,
}


def _parse_dt(value: Any) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _iso_dt(value: Any) -> Optional[str]:
    if not value:
        return None
    if isinstance(value, datetime):
        dt = value if value.tzinfo else value.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    return str(value)


async def _normalize_plan_cycle(conn, user_id: str) -> Dict[str, Any]:
    """Loads profile plan state and applies plan expiry / monthly credit cycle resets."""
    await ensure_profile_exists(conn, user_id)
    row = await (
        await conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,))
    ).fetchone()
    profile = dict(row) if row else {"user_id": user_id}

    now_dt = datetime.now(timezone.utc)
    now_str = now_dt.isoformat()

    raw_plan = str(profile.get("plan") or "free").lower()
    if raw_plan not in {"free", "pro"}:
        raw_plan = "free"
    plan_expires_dt = _parse_dt(profile.get("plan_expires_at"))
    reset_dt = _parse_dt(profile.get("ai_credits_reset_at"))
    used = int(profile.get("ai_credits_used") or 0)
    resume_used = int(profile.get("ai_resume_imports_used") or 0)
    bonus = max(0, int(profile.get("bonus_ai_credits") or 0))

    updates: Dict[str, Any] = {}

    if raw_plan == "pro" and plan_expires_dt and plan_expires_dt <= now_dt:
        raw_plan = "free"
        updates["plan"] = "free"
        updates["plan_expires_at"] = None

    if reset_dt is None:
        next_reset = (now_dt + timedelta(days=settings.AI_CREDITS_CYCLE_DAYS)).isoformat()
        updates["ai_credits_reset_at"] = next_reset
        profile["ai_credits_reset_at"] = next_reset
    elif reset_dt <= now_dt:
        next_reset = (now_dt + timedelta(days=settings.AI_CREDITS_CYCLE_DAYS)).isoformat()
        used = 0
        updates["ai_credits_used"] = 0
        updates["ai_credits_reset_at"] = next_reset
        profile["ai_credits_used"] = 0
        profile["ai_credits_reset_at"] = next_reset

    if updates:
        updates["updated_at"] = now_str
        cols = [f"{k} = ?" for k in updates.keys()]
        vals = list(updates.values()) + [user_id]
        await conn.execute(f"UPDATE profiles SET {', '.join(cols)} WHERE user_id = ?", vals)
        await conn.commit()

    is_pro = raw_plan == "pro"
    credit_limit: Optional[int] = None if is_pro else (settings.FREE_AI_CREDITS_LIMIT + bonus)
    credits_remaining: Optional[int] = None if is_pro else max(0, credit_limit - used)
    resume_limit: Optional[int] = None if is_pro else settings.FREE_RESUME_IMPORTS_LIMIT
    resume_remaining: Optional[int] = None if is_pro else max(0, settings.FREE_RESUME_IMPORTS_LIMIT - resume_used)

    return {
        "plan": raw_plan,
        "is_pro": is_pro,
        "plan_expires_at": _iso_dt(updates.get("plan_expires_at", profile.get("plan_expires_at"))),
        "ai_credits_used": used,
        "ai_credits_limit": credit_limit,
        "ai_credits_remaining": credits_remaining,
        "ai_credits_reset_at": _iso_dt(profile.get("ai_credits_reset_at")),
        "resume_imports_used": resume_used,
        "resume_imports_limit": resume_limit,
        "resume_imports_remaining": resume_remaining,
    }


async def log_usage_event(
    conn,
    user_id: str,
    *,
    feature: str,
    ai_generated: bool = False,
    model: Optional[str] = None,
    credits_charged: int = 0,
    metadata: Optional[Dict[str, Any]] = None,
) -> None:
    """Records a lightweight usage telemetry row without ever failing the main request."""
    try:
        await conn.execute(
            """
            INSERT INTO usage_events (id, user_id, feature, ai_generated, model, credits_charged, metadata_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                new_uuid(),
                user_id,
                feature,
                bool(ai_generated),
                model,
                int(credits_charged),
                json.dumps(metadata, ensure_ascii=False) if metadata else None,
                now_iso(),
            ),
        )
        await conn.commit()
    except Exception as exc:
        logger.warning("Usage event log skipped user=%s feature=%s err=%s", user_id, feature, exc)


async def get_billing_snapshot(
    conn, user_id: str, *, include_events: bool = True, limit: int = 12
) -> Dict[str, Any]:
    """Returns current plan, remaining AI credits, payment config, and recent usage."""
    state = await _normalize_plan_cycle(conn, user_id)
    events: List[Dict[str, Any]] = []
    if include_events:
        rows = await (
            await conn.execute(
                "SELECT id, feature, ai_generated, model, credits_charged, metadata_json, created_at "
                "FROM usage_events WHERE user_id = ? ORDER BY created_at DESC LIMIT ?",
                (user_id, limit),
            )
        ).fetchall()
        events = [
            {
                "id": str(r["id"]),
                "feature": r["feature"],
                "ai_generated": bool(r["ai_generated"]),
                "model": r["model"],
                "credits_charged": int(r["credits_charged"] or 0),
                "created_at": _iso_dt(r["created_at"]),
            }
            for r in rows
        ]

    return {
        **state,
        "upi_id": settings.UPI_ID or None,
        "upi_merchant_name": settings.UPI_MERCHANT_NAME,
        "support_whatsapp": settings.SUPPORT_WHATSAPP or None,
        "recent_usage": events,
    }


async def consume_ai_credit(
    conn,
    user_id: str,
    *,
    feature: str,
    charge_when_unconfigured: bool = False,
    raise_http: bool = True,
    metadata: Optional[Dict[str, Any]] = None,
) -> Tuple[bool, Dict[str, Any]]:
    """
    Atomically checks & consumes one AI credit on free tier, or allows unlimited on Pro.
    When Gemini is unconfigured, deterministic local fallbacks cost 0 credits.
    """
    state = await _normalize_plan_cycle(conn, user_id)

    if not ai.is_configured() and not charge_when_unconfigured:
        return True, state

    if state["is_pro"]:
        if feature == "resume_import":
            await conn.execute(
                "UPDATE profiles SET ai_resume_imports_used = ai_resume_imports_used + 1, updated_at = ? WHERE user_id = ?",
                (now_iso(), user_id),
            )
            await conn.commit()
        await log_usage_event(
            conn,
            user_id,
            feature=feature,
            ai_generated=True,
            credits_charged=0,
            metadata=metadata,
        )
        return True, await _normalize_plan_cycle(conn, user_id)

    now = now_iso()
    if feature == "resume_import":
        res = await conn.execute(
            """
            UPDATE profiles
            SET ai_resume_imports_used = ai_resume_imports_used + 1, updated_at = ?
            WHERE user_id = ? AND plan = 'free' AND ai_resume_imports_used < ?
            """,
            (now, user_id, settings.FREE_RESUME_IMPORTS_LIMIT),
        )
        if not res.rowcount:
            if raise_http:
                raise HTTPException(
                    status_code=402,
                    detail=(
                        f"You have used your {settings.FREE_RESUME_IMPORTS_LIMIT} free AI resume import. "
                        "Unlock the Placement Pass via UPI for unlimited AI resume parsing."
                    ),
                )
            return False, state
    else:
        res = await conn.execute(
            """
            UPDATE profiles
            SET ai_credits_used = ai_credits_used + 1, updated_at = ?
            WHERE user_id = ? AND plan = 'free' AND ai_credits_used < (? + COALESCE(bonus_ai_credits, 0))
            """,
            (now, user_id, settings.FREE_AI_CREDITS_LIMIT),
        )
        if not res.rowcount:
            if raise_http:
                limit_num = state.get("ai_credits_limit") or settings.FREE_AI_CREDITS_LIMIT
                raise HTTPException(
                    status_code=402,
                    detail=(
                        f"You have used all {limit_num} free AI credits for this cycle. "
                        "Unlock the Placement Pass via UPI for unlimited AI tailoring, outreach & interview prep."
                    ),
                )
            return False, state

    await conn.commit()
    await log_usage_event(
        conn,
        user_id,
        feature=feature,
        ai_generated=True,
        credits_charged=1,
        metadata=metadata,
    )
    return True, await _normalize_plan_cycle(conn, user_id)


def require_ai_credit(feature: str = "general"):
    """FastAPI dependency enforcing and consuming one AI credit for metered routes."""

    async def _dependency(
        user_id: str = Depends(get_current_user_id),
        conn=Depends(get_db),
    ) -> Dict[str, Any]:
        _, state = await consume_ai_credit(conn, user_id, feature=feature, raise_http=True)
        return state

    return _dependency
