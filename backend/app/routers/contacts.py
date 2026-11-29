from fastapi import APIRouter, Depends, HTTPException, Query
from typing import Any, Dict, List, Optional

from app.database import get_db, now_iso
from app.models.schemas import (
    ContactCreate,
    ContactExtractRequest,
    ContactMoveRequest,
    ContactResponse,
    ContactUpdate,
)
from app.routers.auth import get_current_user_id
from app.services import outreach

router = APIRouter(prefix="/contacts", tags=["contacts"])


def _public(row: Dict[str, Any]) -> ContactResponse:
    return ContactResponse(**{k: v for k, v in row.items() if k in ContactResponse.model_fields})


@router.get("", response_model=List[ContactResponse])
async def list_contacts(
    company: Optional[str] = Query(None, description="Filter by company name"),
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """People the student can reach at each company (HR, recruiters, referrals)."""
    rows = await outreach.list_contacts(conn, user_id, company)
    return [_public(row) for row in rows]


@router.post("", response_model=ContactResponse)
async def create_contact(
    req: ContactCreate,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Adds a contact manually (dashboard, Telegram or a referral you know)."""
    if not req.company.strip():
        raise HTTPException(status_code=400, detail="Company is required.")
    row = await outreach.upsert_contact(
        conn,
        user_id,
        company=req.company,
        email=req.email,
        name=req.name,
        title=req.title,
        kind=req.kind,
        linkedin_url=req.linkedin_url,
        notes=req.notes,
        source="manual",
    )
    if not row:
        raise HTTPException(status_code=400, detail="Provide a name or a valid email address.")
    await conn.commit()
    return _public(row)


@router.post("/extract", response_model=List[ContactResponse])
async def extract_contacts(
    req: ContactExtractRequest,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """
    Stores contacts discovered by the extension on the job page. Only real email
    addresses found on the page are accepted; nothing is guessed or generated.
    """
    company = (req.company or "").strip()
    if not company:
        raise HTTPException(status_code=400, detail="Company is required.")

    if req.application_id:
        cursor = await conn.execute(
            "SELECT id FROM applications WHERE id = ? AND user_id = ?",
            (req.application_id, user_id),
        )
        if not await cursor.fetchone():
            raise HTTPException(status_code=404, detail="Application not found.")

    saved: List[Dict[str, Any]] = []
    first_email: Optional[str] = None
    for candidate in req.contacts:
        email = outreach.clean_email(candidate.email)
        if not email:
            continue
        row = await outreach.upsert_contact(
            conn,
            user_id,
            company=company,
            email=email,
            name=candidate.name,
            title=candidate.title,
            kind=candidate.kind,
            linkedin_url=candidate.linkedin_url,
            source=req.source or "extension",
        )
        if row:
            saved.append(row)
            if not first_email and row.get("kind") in {"hr", "recruiter"}:
                first_email = row.get("email")

    if req.application_id and first_email:
        await conn.execute(
            "UPDATE applications SET hr_email = COALESCE(NULLIF(hr_email, ''), ?), updated_at = ? "
            "WHERE id = ? AND user_id = ?",
            (first_email, now_iso(), req.application_id, user_id),
        )

    await conn.commit()
    return [_public(row) for row in saved]


@router.patch("/{contact_id}", response_model=ContactResponse)
async def update_contact(
    contact_id: str,
    req: ContactUpdate,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    cursor = await conn.execute(
        "SELECT * FROM contacts WHERE id = ? AND user_id = ?", (contact_id, user_id)
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found.")

    data = req.model_dump(exclude_unset=True)
    # A saved contact stays with the company whose steps reference it; moving it would orphan them.
    requested_company = (data.pop("company", None) or "").strip()
    if requested_company and requested_company.lower() != row["company"].strip().lower():
        raise HTTPException(
            status_code=400,
            detail="Company can't be changed for a saved contact. Add a new contact instead.",
        )
    if "email" in data:
        data["email"] = outreach.clean_email(data["email"])
    # A cleared text field is removed, not stored as an empty string.
    for field in ("name", "title", "linkedin_url", "notes"):
        if field in data:
            data[field] = (data[field] or "").strip() or None
    if "kind" in data and data["kind"]:
        data["kind"] = outreach.clean_kind(data["kind"], data.get("title") or row["title"])
    if not data:
        return _public(dict(row))

    data["updated_at"] = now_iso()
    assignments = ", ".join(f"{key} = ?" for key in data)
    await conn.execute(
        f"UPDATE contacts SET {assignments} WHERE id = ? AND user_id = ?",
        (*data.values(), contact_id, user_id),
    )

    # Keep the application's stored HR address in step with the corrected contact.
    old_email = (row["email"] or "").lower()
    new_email = data.get("email")
    if new_email and new_email != old_email:
        await conn.execute(
            "UPDATE applications SET hr_email = ?, updated_at = ? "
            "WHERE user_id = ? AND lower(company) = ? AND lower(hr_email) = ?",
            (new_email, data["updated_at"], user_id, row["company"].lower(), old_email),
        )
    await conn.commit()

    cursor = await conn.execute("SELECT * FROM contacts WHERE id = ?", (contact_id,))
    return _public(dict(await cursor.fetchone()))


@router.post("/{contact_id}/move", response_model=Dict[str, Any])
async def move_contact(
    contact_id: str,
    req: ContactMoveRequest,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """
    Moves a contact to the right company. The old company's scheduled steps let go of it
    and fall back to another person there (or to no contact), the new company's waiting
    steps pick it up, and each application's stored HR address follows. Completed steps
    keep the contact they were actually sent to.
    """
    cursor = await conn.execute(
        "SELECT * FROM contacts WHERE id = ? AND user_id = ?", (contact_id, user_id)
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found.")

    company = req.company.strip()
    if not company:
        raise HTTPException(status_code=400, detail="Company is required.")
    origin = row["company"].strip()
    if company.lower() == origin.lower():
        return {"contact": _public(dict(row)), "linked_steps": 0, "released_steps": 0}

    # Whoever else is reachable at the old company keeps its steps pointing somewhere real.
    fallback = await outreach.best_email_contact(
        conn, user_id, origin, exclude_id=contact_id
    )
    fallback_email = (fallback or {}).get("email")

    now = now_iso()
    await conn.execute(
        "UPDATE contacts SET company = ?, updated_at = ? WHERE id = ? AND user_id = ?",
        (company, now, contact_id, user_id),
    )
    # Outstanding steps at the old company must not keep queuing an address that left it;
    # sent and skipped steps stay untouched as the record of who was really contacted.
    cursor = await conn.execute(
        """
        UPDATE outreach_messages SET contact_id = ?, updated_at = ?
        WHERE user_id = ? AND contact_id = ? AND status = 'scheduled'
          AND application_id IN (
              SELECT id FROM applications WHERE user_id = ? AND lower(company) = ?
          )
        """,
        ((fallback or {}).get("id"), now, user_id, contact_id, user_id, origin.lower()),
    )
    released = cursor.rowcount or 0
    if row["email"]:
        await conn.execute(
            "UPDATE applications SET hr_email = ?, updated_at = ? "
            "WHERE user_id = ? AND lower(company) = ? AND lower(hr_email) = ?",
            (fallback_email, now, user_id, origin.lower(), row["email"].lower()),
        )

    cursor = await conn.execute(
        """
        UPDATE outreach_messages SET contact_id = ?, updated_at = ?
        WHERE user_id = ? AND status = 'scheduled' AND (contact_id IS NULL OR contact_id = '')
          AND application_id IN (
              SELECT id FROM applications WHERE user_id = ? AND lower(company) = ?
          )
        """,
        (contact_id, now, user_id, user_id, company.lower()),
    )
    linked = cursor.rowcount or 0
    if row["email"]:
        await conn.execute(
            "UPDATE applications SET hr_email = ?, updated_at = ? "
            "WHERE user_id = ? AND lower(company) = ? AND (hr_email IS NULL OR hr_email = '')",
            (row["email"], now, user_id, company.lower()),
        )
    await conn.commit()

    cursor = await conn.execute("SELECT * FROM contacts WHERE id = ?", (contact_id,))
    return {
        "contact": _public(dict(await cursor.fetchone())),
        "linked_steps": linked,
        "released_steps": released,
        "fallback_email": fallback_email,
    }


@router.delete("/{contact_id}")
async def delete_contact(
    contact_id: str,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    cursor = await conn.execute(
        "SELECT * FROM contacts WHERE id = ? AND user_id = ?", (contact_id, user_id)
    )
    row = await cursor.fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Contact not found.")
    await conn.execute(
        "UPDATE outreach_messages SET contact_id = NULL WHERE contact_id = ? AND user_id = ?",
        (contact_id, user_id),
    )
    # A deleted contact must not keep feeding drafts through the application's stored address.
    if row["email"]:
        await conn.execute(
            "UPDATE applications SET hr_email = NULL, updated_at = ? "
            "WHERE user_id = ? AND lower(company) = ? AND lower(hr_email) = ?",
            (now_iso(), user_id, row["company"].lower(), row["email"].lower()),
        )
    await conn.execute("DELETE FROM contacts WHERE id = ? AND user_id = ?", (contact_id, user_id))
    await conn.commit()
    return {"success": True}
