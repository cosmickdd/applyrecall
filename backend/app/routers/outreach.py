from fastapi import APIRouter, Depends, HTTPException, Query
from typing import Any, Dict, List, Optional

from app.database import get_db, now_iso
from app.models.schemas import (
    OutreachContactRequest,
    OutreachDraftUpdate,
    OutreachPreviewRequest,
)
from app.routers.auth import get_current_user_id
from app.services import outreach, usage_service

router = APIRouter(prefix="/outreach", tags=["outreach"])


@router.get("", response_model=List[Dict[str, Any]])
async def list_steps(
    status: Optional[str] = Query(None, description="scheduled, sent, skipped, cancelled"),
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """The Follow-up Autopilot queue, newest due first."""
    return await outreach.list_outreach(conn, user_id, status)


@router.post("/plan/{application_id}", response_model=List[Dict[str, Any]])
async def plan_application(
    application_id: str,
    replace: bool = Query(False, description="Cancel outstanding steps and reschedule"),
    first_days: Optional[int] = Query(None, description="Days until the first follow-up"),
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Schedules the follow-up plan for an application (idempotent)."""
    cursor = await conn.execute(
        "SELECT id FROM applications WHERE id = ? AND user_id = ?", (application_id, user_id)
    )
    if not await cursor.fetchone():
        raise HTTPException(status_code=404, detail="Application not found.")
    steps = await outreach.create_plan(
        conn, user_id, application_id, first_days=first_days, replace=replace
    )
    return steps


@router.post("/preview", response_model=Dict[str, Any])
async def preview_draft(
    req: OutreachPreviewRequest,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
    _credit: Dict[str, Any] = Depends(usage_service.require_ai_credit("outreach_draft")),
):
    """Drafts a one-off message (e.g. a referral ask) without saving it."""
    if req.kind not in {"follow_up", "nudge", "referral_ask", "referral_dm", "graceful_close", "thank_you"}:
        raise HTTPException(status_code=400, detail="Unknown message kind.")
    draft = await outreach.preview_draft(
        conn, user_id, req.application_id, kind=req.kind,
        contact_id=req.contact_id, notes=req.notes,
    )
    if not draft:
        raise HTTPException(status_code=404, detail="Application not found.")
    return draft


@router.post("/contact", response_model=Dict[str, Any])
async def save_contact_for_steps(
    req: OutreachContactRequest,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """
    Saves a recipient typed in the composer as a company contact and attaches it to
    the application's scheduled steps, so later steps reuse it.
    """
    result = await outreach.link_contact(
        conn,
        user_id,
        application_id=req.application_id,
        email=req.email,
        name=req.name,
        kind=req.kind,
        outreach_id=req.outreach_id,
    )
    if result.get("error"):
        status = 404 if result["error"] == "Application not found." else 400
        raise HTTPException(status_code=status, detail=result["error"])
    return result


@router.get("/{outreach_id}", response_model=Dict[str, Any])
async def get_step(
    outreach_id: str,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    step = await outreach.get_outreach(conn, user_id, outreach_id)
    if not step:
        raise HTTPException(status_code=404, detail="Follow-up step not found.")
    return step


@router.post("/{outreach_id}/draft", response_model=Dict[str, Any])
async def generate_draft(
    outreach_id: str,
    regenerate: bool = Query(False, description="Replace an existing draft"),
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Returns the step's draft, generating it with Gemini on first use."""
    existing_step = await outreach.get_outreach(conn, user_id, outreach_id)
    if not existing_step:
        raise HTTPException(status_code=404, detail="Follow-up step not found.")
    needs_generation = regenerate or not (existing_step.get("subject") and existing_step.get("body"))
    if needs_generation:
        await usage_service.consume_ai_credit(conn, user_id, feature="outreach_draft", raise_http=True)
    draft = await outreach.draft_step(conn, user_id, outreach_id, regenerate=regenerate)
    if not draft:
        raise HTTPException(status_code=404, detail="Follow-up step not found.")
    return draft


@router.patch("/{outreach_id}", response_model=Dict[str, Any])
async def update_draft(
    outreach_id: str,
    req: OutreachDraftUpdate,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Saves the student's edits to the draft."""
    step = await outreach.get_outreach(conn, user_id, outreach_id)
    if not step:
        raise HTTPException(status_code=404, detail="Follow-up step not found.")

    data = req.model_dump(exclude_unset=True)
    if not data:
        return step
    data["updated_at"] = now_iso()
    assignments = ", ".join(f"{key} = ?" for key in data)
    await conn.execute(
        f"UPDATE outreach_messages SET {assignments} WHERE id = ? AND user_id = ?",
        (*data.values(), outreach_id, user_id),
    )
    await conn.commit()
    return await outreach.get_outreach(conn, user_id, outreach_id)


@router.post("/{outreach_id}/sent", response_model=Dict[str, Any])
async def mark_step_sent(
    outreach_id: str,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Marks the step as sent (after the student sent it themselves)."""
    step = await outreach.mark_sent(conn, user_id, outreach_id)
    if not step:
        raise HTTPException(status_code=404, detail="Follow-up step not found.")
    return step


@router.post("/{outreach_id}/skip", response_model=Dict[str, Any])
async def skip_step(
    outreach_id: str,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    step = await outreach.skip_step(conn, user_id, outreach_id)
    if not step:
        raise HTTPException(status_code=404, detail="Follow-up step not found.")
    return step


@router.post("/{outreach_id}/snooze", response_model=Dict[str, Any])
async def snooze_step(
    outreach_id: str,
    days: int = Query(3, ge=1, le=60),
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    step = await outreach.snooze_step(conn, user_id, outreach_id, days=days)
    if not step:
        raise HTTPException(status_code=404, detail="Follow-up step not found.")
    return step
