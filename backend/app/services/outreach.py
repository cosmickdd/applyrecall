"""
Follow-up Autopilot: the scheduled, reviewable follow-up plan for each application.

Design
------
* `reminders` stays the single scheduling/notification engine. Every outreach step
  owns exactly one reminder, so the existing worker, leases and retries keep working.
* `outreach_messages` stores the step (kind, due date, contact, draft).
* `contacts` stores the people the student can write to at a company - extracted from
  the job page by the extension, added by hand in the dashboard, or added over Telegram.

Nothing is ever sent automatically: the student copies the draft, opens their mail
client, or taps "Mark sent" once they have sent it themselves.
"""

import logging
import re
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional

from app.config import settings
from app.database import db_transaction, new_uuid, now_iso
from app.services import ai

logger = logging.getLogger("applyrecall.outreach")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$")
CONTACT_KINDS = {"hr", "recruiter", "referral", "manager", "other"}
# More specific roles win when the same person is discovered twice (e.g. hr_email + page extract).
KIND_RANK = {"recruiter": 3, "hr": 2, "manager": 2, "referral": 2, "other": 0}
OUTREACH_STATUSES = {"scheduled", "sent", "skipped", "cancelled"}

PLAN_KINDS = ("follow_up", "nudge", "referral_ask")


# ----------------------------------------------------------------- contact utils

def clean_email(value: Optional[str]) -> Optional[str]:
    email = (value or "").strip().strip(".,;:<>()[]\"'")
    if not email or len(email) > 320 or not EMAIL_RE.match(email):
        return None
    return email.lower()


def clean_kind(value: Optional[str], title: Optional[str] = None) -> str:
    kind = (value or "").strip().lower()
    if kind in CONTACT_KINDS:
        return kind
    return ai.infer_kind_from_title(title)


def _from_iso(value: Optional[str]) -> Optional[datetime]:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def days_since(value: Optional[str]) -> Optional[int]:
    dt = _from_iso(value)
    if not dt:
        return None
    return max(0, (datetime.now(timezone.utc) - dt).days)


async def upsert_contact(
    conn,
    user_id: str,
    company: str,
    email: Optional[str] = None,
    name: Optional[str] = None,
    title: Optional[str] = None,
    kind: Optional[str] = None,
    linkedin_url: Optional[str] = None,
    notes: Optional[str] = None,
    source: str = "manual",
) -> Optional[Dict[str, Any]]:
    """
    Creates or refreshes a contact. Uniqueness is (user, company, lower(email)), or
    (user, company, lower(name)) when the contact has no email address.
    """
    company = (company or "").strip()
    if not company:
        return None
    email = clean_email(email)
    name = (name or "").strip() or None
    if not email and not name:
        return None

    resolved_kind = clean_kind(kind, title)

    if email:
        cursor = await conn.execute(
            "SELECT * FROM contacts WHERE user_id = ? AND lower(company) = ? AND lower(email) = ? LIMIT 1",
            (user_id, company.lower(), email),
        )
    else:
        cursor = await conn.execute(
            "SELECT * FROM contacts WHERE user_id = ? AND lower(company) = ? AND lower(name) = ? LIMIT 1",
            (user_id, company.lower(), name.lower()),
        )
    existing = await cursor.fetchone()

    now = now_iso()
    if existing:
        row = dict(existing)
        new_kind = resolved_kind if (kind or title) else (row.get("kind") or resolved_kind)
        if KIND_RANK.get(new_kind, 0) < KIND_RANK.get(row.get("kind") or "other", 0):
            new_kind = row.get("kind")
        updates = {
            "email": email or row.get("email"),
            "name": name or row.get("name"),
            "title": (title or "").strip() or row.get("title"),
            "linkedin_url": (linkedin_url or "").strip() or row.get("linkedin_url"),
            "notes": (notes or "").strip() or row.get("notes"),
            "kind": new_kind,
            "updated_at": now,
        }
        set_clause = ", ".join(f"{key} = ?" for key in updates)
        await conn.execute(
            f"UPDATE contacts SET {set_clause} WHERE id = ? AND user_id = ?",
            (*updates.values(), row["id"], user_id),
        )
        row.update(updates)
        return row

    contact_id = new_uuid()
    await conn.execute(
        """
        INSERT INTO contacts (id, user_id, company, name, title, email, linkedin_url, kind,
                              source, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            contact_id, user_id, company, name, (title or "").strip() or None, email,
            (linkedin_url or "").strip() or None, resolved_kind, source,
            (notes or "").strip() or None, now, now,
        ),
    )
    cursor = await conn.execute("SELECT * FROM contacts WHERE id = ?", (contact_id,))
    row = await cursor.fetchone()
    return dict(row) if row else None


async def list_contacts(conn, user_id: str, company: Optional[str] = None) -> List[Dict[str, Any]]:
    query = "SELECT * FROM contacts WHERE user_id = ?"
    params: List[Any] = [user_id]
    if company:
        query += " AND lower(company) LIKE ?"
        params.append(f"%{company.strip().lower()}%")
    query += " ORDER BY company ASC, kind ASC, created_at ASC"
    cursor = await conn.execute(query, params)
    return [dict(row) for row in await cursor.fetchall()]


async def best_email_contact(
    conn, user_id: str, company: str, exclude_id: Optional[str] = None
) -> Optional[Dict[str, Any]]:
    """Picks the person most likely to answer a status follow-up."""
    params: List[Any] = [user_id, company.strip().lower()]
    exclude_clause = ""
    if exclude_id:
        exclude_clause = "AND id <> ?"
        params.append(exclude_id)
    cursor = await conn.execute(
        f"""
        SELECT * FROM contacts
        WHERE user_id = ? AND lower(company) = ? AND email IS NOT NULL AND email <> ''
          {exclude_clause}
        ORDER BY CASE kind
                     WHEN 'recruiter' THEN 0
                     WHEN 'hr' THEN 1
                     WHEN 'manager' THEN 2
                     WHEN 'referral' THEN 3
                     ELSE 4
                 END,
                 created_at ASC
        LIMIT 1
        """,
        tuple(params),
    )
    row = await cursor.fetchone()
    return dict(row) if row else None


async def referral_contact(conn, user_id: str, company: str) -> Optional[Dict[str, Any]]:
    cursor = await conn.execute(
        """
        SELECT * FROM contacts
        WHERE user_id = ? AND lower(company) = ? AND kind = 'referral'
        ORDER BY created_at ASC LIMIT 1
        """,
        (user_id, company.strip().lower()),
    )
    row = await cursor.fetchone()
    return dict(row) if row else None


async def link_contact(
    conn,
    user_id: str,
    application_id: str,
    email: Optional[str],
    name: Optional[str] = None,
    kind: Optional[str] = None,
    outreach_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Saves an email typed in the composer as a contact for the application's company,
    then points the outstanding steps at it. Later steps, future plans, drafts and
    the Contacts views all read the same row, so the address is only typed once.
    """
    application = await _load_application(conn, user_id, application_id)
    if not application:
        return {"error": "Application not found."}

    contact = await upsert_contact(
        conn,
        user_id,
        company=application["company"],
        email=email,
        name=name,
        kind=kind or "hr",
        source="manual",
    )
    if not contact:
        return {"error": "Enter a valid email address."}

    now = now_iso()
    await conn.execute(
        "UPDATE applications SET hr_email = COALESCE(NULLIF(hr_email, ''), ?), updated_at = ? "
        "WHERE id = ? AND user_id = ?",
        (contact["email"], now, application_id, user_id),
    )

    linked = 0
    if application["status"] not in {"Rejected", "Withdrawn", "Offer"}:
        cursor = await conn.execute(
            """
            UPDATE outreach_messages SET contact_id = ?, updated_at = ?
            WHERE user_id = ? AND application_id = ? AND status = 'scheduled'
              AND contact_id IS NULL
            """,
            (contact["id"], now, user_id, application_id),
        )
        linked = cursor.rowcount or 0

    step: Optional[Dict[str, Any]] = None
    if outreach_id:
        step = await get_outreach(conn, user_id, outreach_id)
        if step and step.get("application_id") == application_id and step.get("contact_id") != contact["id"]:
            await conn.execute(
                "UPDATE outreach_messages SET contact_id = ?, updated_at = ? WHERE id = ? AND user_id = ?",
                (contact["id"], now, outreach_id, user_id),
            )
            step = await get_outreach(conn, user_id, outreach_id)
    await conn.commit()

    return {"contact": contact, "linked_steps": linked, "step": step}


# --------------------------------------------------------------------- planning

async def _load_application(conn, user_id: str, application_id: str) -> Optional[Dict[str, Any]]:
    cursor = await conn.execute(
        "SELECT * FROM applications WHERE id = ? AND user_id = ?", (application_id, user_id)
    )
    row = await cursor.fetchone()
    return dict(row) if row else None


async def create_plan(
    conn,
    user_id: str,
    application_id: str,
    first_days: Optional[int] = None,
    replace: bool = False,
) -> List[Dict[str, Any]]:
    """
    Schedules the default three-step follow-up plan:
      first follow-up -> short nudge -> referral ask (or a graceful close).
    Safe to call repeatedly: with replace=False it only fills the plan when none exists.
    """
    application = await _load_application(conn, user_id, application_id)
    if not application:
        return []
    if application["status"] in {"Rejected", "Withdrawn", "Offer"}:
        return []

    cursor = await conn.execute(
        "SELECT id FROM outreach_messages WHERE user_id = ? AND application_id = ? AND status = 'scheduled'",
        (user_id, application_id),
    )
    if await cursor.fetchone() and not replace:
        return []

    now = now_iso()
    async with db_transaction(conn):
        if replace:
            await conn.execute(
                """
                UPDATE reminders
                SET status = 'cancelled', claim_token = NULL, processing_started_at = NULL,
                    processing_expires_at = NULL, updated_at = ?
                WHERE application_id = ? AND user_id = ? AND status IN ('pending', 'snoozed', 'failed')
                """,
                (now, application_id, user_id),
            )
            await conn.execute(
                "UPDATE outreach_messages SET status = 'cancelled', updated_at = ? "
                "WHERE application_id = ? AND user_id = ? AND status = 'scheduled'",
                (now, application_id, user_id),
            )

    base_day = first_days if first_days and first_days > 0 else settings.FOLLOWUP_FIRST_DAYS
    offsets = [base_day, base_day + settings.FOLLOWUP_SECOND_DAYS, base_day + settings.FOLLOWUP_FINAL_DAYS]

    referral = await referral_contact(conn, user_id, application["company"])
    kinds = ["follow_up", "nudge", "referral_ask" if referral else "graceful_close"]
    email_contact = await best_email_contact(conn, user_id, application["company"])

    created: List[Dict[str, Any]] = []
    for offset, kind in zip(offsets, kinds):
        contact = referral if kind == "referral_ask" else email_contact
        due_at = (datetime.now(timezone.utc) + timedelta(days=offset)).isoformat()
        reminder_id = new_uuid()
        outreach_id = new_uuid()
        async with db_transaction(conn):
            await conn.execute(
                """
                INSERT INTO reminders (id, user_id, application_id, reminder_at, type, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
                """,
                (reminder_id, user_id, application_id, due_at, kind, now, now),
            )
            await conn.execute(
                """
                INSERT INTO outreach_messages (
                    id, user_id, application_id, contact_id, reminder_id, kind, status,
                    due_at, subject, body, ai_generated, model, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?, NULL, NULL, ?, NULL, ?, ?)
                """,
                (
                    outreach_id, user_id, application_id,
                    contact["id"] if contact else None, reminder_id, kind, due_at, False, now, now,
                ),
            )
        cursor = await conn.execute("SELECT * FROM outreach_messages WHERE id = ?", (outreach_id,))
        row = await cursor.fetchone()
        if row:
            created.append(dict(row))

    if created:
        await conn.execute(
            """
            INSERT INTO application_events (id, user_id, application_id, event_type, description, created_at)
            VALUES (?, ?, ?, 'followup_plan', ?, ?)
            """,
            (
                new_uuid(), user_id, application_id,
                f"Follow-up Autopilot scheduled {len(created)} steps.",
                now,
            ),
        )
        await conn.commit()

    return created


# -------------------------------------------------------------------- retrieving

OUTREACH_SELECT = """
    SELECT o.*, a.company, a.position, a.job_url, a.status AS application_status, a.applied_at,
           a.hr_email, a.notes AS application_notes,
           r.status AS reminder_status, r.reminder_at,
           c.name AS contact_name, c.email AS contact_email, c.title AS contact_title,
           c.kind AS contact_kind, c.linkedin_url AS contact_linkedin
    FROM outreach_messages o
    JOIN applications a ON a.id = o.application_id
    LEFT JOIN reminders r ON r.id = o.reminder_id
    LEFT JOIN contacts c ON c.id = o.contact_id
    WHERE o.user_id = ?
"""


async def get_outreach(conn, user_id: str, outreach_id: str) -> Optional[Dict[str, Any]]:
    cursor = await conn.execute(OUTREACH_SELECT + " AND o.id = ?", (user_id, outreach_id))
    row = await cursor.fetchone()
    return dict(row) if row else None


async def list_outreach(
    conn, user_id: str, status: Optional[str] = None, limit: int = 60
) -> List[Dict[str, Any]]:
    query = OUTREACH_SELECT
    params: List[Any] = [user_id]
    if status and status in OUTREACH_STATUSES:
        query += " AND o.status = ?"
        params.append(status)
    query += " ORDER BY CASE WHEN o.status = 'scheduled' THEN 0 ELSE 1 END, o.due_at ASC LIMIT ?"
    params.append(limit)
    cursor = await conn.execute(query, params)
    return [dict(row) for row in await cursor.fetchall()]


async def _student_name(conn, user_id: str) -> str:
    cursor = await conn.execute("SELECT full_name FROM profiles WHERE user_id = ?", (user_id,))
    row = await cursor.fetchone()
    name = (row["full_name"] if row else "") or ""
    return name.strip() or "Applicant"


async def build_draft(
    conn,
    user_id: str,
    outreach: Dict[str, Any],
    kind_override: Optional[str] = None,
    contact_override: Optional[Dict[str, Any]] = None,
    notes_override: Optional[str] = None,
) -> Dict[str, Any]:
    """Runs Gemini (or the template fallback) for one outreach step."""
    kind = kind_override or outreach.get("kind") or "follow_up"
    contact = contact_override or {
        "name": outreach.get("contact_name"),
        "title": outreach.get("contact_title"),
        "email": outreach.get("contact_email"),
    }
    student = await _student_name(conn, user_id)
    draft = await ai.generate_email_draft(
        kind=kind,
        company=outreach.get("company") or "",
        position=outreach.get("position") or "",
        student_name=student,
        contact_name=(contact or {}).get("name"),
        contact_title=(contact or {}).get("title"),
        days_since_apply=days_since(outreach.get("applied_at")),
        notes=notes_override or outreach.get("application_notes"),
        application_status=outreach.get("application_status") or "Applied",
    )
    recipient = (
        (contact or {}).get("email")
        or outreach.get("contact_email")
        or outreach.get("hr_email")
        or ""
    )
    links = ai.composer_links(draft["subject"], draft["body"], recipient)
    return {
        **draft,
        "recipient_email": recipient or None,
        "recipient_name": (contact or {}).get("name"),
        **links,
    }


async def draft_step(
    conn, user_id: str, outreach_id: str, regenerate: bool = False
) -> Optional[Dict[str, Any]]:
    outreach = await get_outreach(conn, user_id, outreach_id)
    if not outreach:
        return None
    if outreach.get("subject") and outreach.get("body") and not regenerate:
        links = ai.composer_links(
            outreach["subject"], outreach["body"],
            outreach.get("contact_email") or outreach.get("hr_email") or "",
        )
        return {
            **outreach,
            "ai_generated": bool(outreach.get("ai_generated")),
            "recipient_email": outreach.get("contact_email") or outreach.get("hr_email"),
            **links,
        }

    draft = await build_draft(conn, user_id, outreach)
    now = now_iso()
    await conn.execute(
        """
        UPDATE outreach_messages
        SET subject = ?, body = ?, ai_generated = ?, model = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
        """,
        (draft["subject"], draft["body"], bool(draft["ai_generated"]),
         draft["model"], now, outreach_id, user_id),
    )
    await conn.commit()
    refreshed = await get_outreach(conn, user_id, outreach_id)
    return {**(refreshed or outreach), **draft}


async def preview_draft(
    conn,
    user_id: str,
    application_id: str,
    kind: str = "follow_up",
    contact_id: Optional[str] = None,
    notes: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """One-off draft that is not persisted (used by the referral composer)."""
    application = await _load_application(conn, user_id, application_id)
    if not application:
        return None

    contact: Optional[Dict[str, Any]] = None
    if contact_id:
        cursor = await conn.execute(
            "SELECT * FROM contacts WHERE id = ? AND user_id = ?", (contact_id, user_id)
        )
        row = await cursor.fetchone()
        contact = dict(row) if row else None
    if contact is None:
        contact = (
            await referral_contact(conn, user_id, application["company"])
            if kind == "referral_ask"
            else await best_email_contact(conn, user_id, application["company"])
        )

    outreach = {
        **application,
        "company": application["company"],
        "position": application["position"],
        "contact_name": (contact or {}).get("name"),
        "contact_title": (contact or {}).get("title"),
        "contact_email": (contact or {}).get("email"),
        "hr_email": application.get("hr_email"),
        "application_status": application.get("status"),
        "application_notes": application.get("notes"),
    }
    draft = await build_draft(
        conn, user_id, outreach, kind_override=kind, contact_override=contact, notes_override=notes
    )
    # Tell the composer whether this recipient is already a saved contact for the company.
    draft["contact_id"] = (contact or {}).get("id")
    draft["contact_email"] = (contact or {}).get("email")
    return draft


# ------------------------------------------------------------------- transitions

async def mark_sent(conn, user_id: str, outreach_id: str) -> Optional[Dict[str, Any]]:
    outreach = await get_outreach(conn, user_id, outreach_id)
    if not outreach:
        return None
    now = now_iso()
    async with db_transaction(conn):
        await conn.execute(
            "UPDATE outreach_messages SET status = 'sent', sent_at = ?, updated_at = ? "
            "WHERE id = ? AND user_id = ?",
            (now, now, outreach_id, user_id),
        )
        if outreach.get("reminder_id"):
            await conn.execute(
                """
                UPDATE reminders
                SET status = 'completed', sent_at = ?, claim_token = NULL,
                    processing_started_at = NULL, processing_expires_at = NULL, updated_at = ?
                WHERE id = ? AND user_id = ?
                """,
                (now, now, outreach["reminder_id"], user_id),
            )
        await conn.execute(
            """
            INSERT INTO application_events (id, user_id, application_id, event_type, description, created_at)
            VALUES (?, ?, ?, 'follow_up_sent', ?, ?)
            """,
            (
                new_uuid(), user_id, outreach["application_id"],
                f"Follow-up sent to {outreach.get('company')} ({outreach.get('kind')}).", now,
            ),
        )
    return await get_outreach(conn, user_id, outreach_id)


async def skip_step(conn, user_id: str, outreach_id: str) -> Optional[Dict[str, Any]]:
    outreach = await get_outreach(conn, user_id, outreach_id)
    if not outreach:
        return None
    now = now_iso()
    async with db_transaction(conn):
        await conn.execute(
            "UPDATE outreach_messages SET status = 'skipped', updated_at = ? WHERE id = ? AND user_id = ?",
            (now, outreach_id, user_id),
        )
        if outreach.get("reminder_id"):
            await conn.execute(
                "UPDATE reminders SET status = 'cancelled', updated_at = ? WHERE id = ? AND user_id = ?",
                (now, outreach["reminder_id"], user_id),
            )
    return await get_outreach(conn, user_id, outreach_id)


async def snooze_step(conn, user_id: str, outreach_id: str, days: int = 3) -> Optional[Dict[str, Any]]:
    outreach = await get_outreach(conn, user_id, outreach_id)
    if not outreach or not outreach.get("reminder_id"):
        return outreach
    new_due = (datetime.now(timezone.utc) + timedelta(days=max(1, days))).isoformat()
    now = now_iso()
    async with db_transaction(conn):
        await conn.execute(
            "UPDATE reminders SET reminder_at = ?, status = 'snoozed', claim_token = NULL, updated_at = ? "
            "WHERE id = ? AND user_id = ?",
            (new_due, now, outreach["reminder_id"], user_id),
        )
        await conn.execute(
            "UPDATE outreach_messages SET due_at = ?, updated_at = ? WHERE id = ? AND user_id = ?",
            (new_due, now, outreach_id, user_id),
        )
    return await get_outreach(conn, user_id, outreach_id)


async def cancel_plan(conn, user_id: str, application_id: str) -> int:
    """Cancels outstanding steps when an application reaches a terminal status."""
    now = now_iso()
    cursor = await conn.execute(
        "SELECT id, reminder_id FROM outreach_messages "
        "WHERE user_id = ? AND application_id = ? AND status = 'scheduled'",
        (user_id, application_id),
    )
    rows = await cursor.fetchall()
    for row in rows:
        await conn.execute(
            "UPDATE outreach_messages SET status = 'cancelled', updated_at = ? WHERE id = ?",
            (now, row["id"]),
        )
        if row["reminder_id"]:
            await conn.execute(
                "UPDATE reminders SET status = 'cancelled', updated_at = ? WHERE id = ?",
                (now, row["reminder_id"]),
            )
    return len(rows)
