"""
Shared job-application capture & deduplication helpers.

Used by mobile surfaces (Telegram /apply, /saved, share links, screenshots,
voice notes) so every captured job lands in the same `applications` table, logs
timeline events, links contacts, and starts Follow-up Autopilot automatically.
"""

import html
import ipaddress
import logging
import re
import socket
import urllib.parse
from typing import Any, Dict, List, Optional

import httpx

from app.database import db_transaction, new_uuid, now_iso
from app.services import outreach

logger = logging.getLogger("applyrecall.capture")

URL_RE = re.compile(r"https?://[^\s<>()\"']+", re.IGNORECASE)
TITLE_RE = re.compile(r"<title[^>]*>(.*?)</title>", re.IGNORECASE | re.DOTALL)
META_OG_TITLE_RE = re.compile(
    r'<meta[^>]+(?:property|name)=["\']og:title["\'][^>]+content=["\'](.*?)["\']',
    re.IGNORECASE | re.DOTALL,
)
META_OG_SITE_RE = re.compile(
    r'<meta[^>]+(?:property|name)=["\']og:site_name["\'][^>]+content=["\'](.*?)["\']',
    re.IGNORECASE | re.DOTALL,
)

SOURCE_HOST_MAP = (
    ("linkedin.com", "LinkedIn"),
    ("internshala.com", "Internshala"),
    ("wellfound.com", "Wellfound"),
    ("angel.co", "Wellfound"),
    ("unstop.com", "Unstop"),
    ("naukri.com", "Naukri"),
    ("greenhouse.io", "Greenhouse"),
    ("lever.co", "Lever"),
    ("myworkdayjobs.com", "Workday"),
    ("ashbyhq.com", "Ashby"),
    ("smartrecruiters.com", "SmartRecruiters"),
    ("indeed.", "Indeed"),
    ("glassdoor.", "Glassdoor"),
)

VALID_CAPTURE_STATUSES = {"Saved", "Applied"}


def extract_first_url(text: Optional[str]) -> Optional[str]:
    match = URL_RE.search(text or "")
    if not match:
        return None
    return match.group(0).rstrip(".,;:!?)")


def infer_source_from_url(url: Optional[str]) -> Optional[str]:
    if not url:
        return None
    try:
        host = (urllib.parse.urlparse(url).hostname or "").lower()
    except ValueError:
        return None
    for domain, label in SOURCE_HOST_MAP:
        if domain in host:
            return label
    if host.startswith("www."):
        host = host[4:]
    return host or None


def _is_safe_public_url(url: str) -> bool:
    """Blocks local/private targets before fetching any shared link metadata."""
    try:
        parsed = urllib.parse.urlparse(url)
    except ValueError:
        return False
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "0.0.0.0", "::1"} or host.endswith((".local", ".internal")):
        return False
    try:
        ip = ipaddress.ip_address(host)
        return not (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast)
    except ValueError:
        pass
    try:
        infos = socket.getaddrinfo(host, parsed.port or (443 if parsed.scheme == "https" else 80))
        for info in infos[:3]:
            addr = info[4][0]
            ip = ipaddress.ip_address(addr)
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False
    except OSError:
        return True
    return True


def _clean_html_snippet(raw: Optional[str], limit: int = 200) -> Optional[str]:
    if not raw:
        return None
    text = html.unescape(re.sub(r"\s+", " ", raw)).strip()
    return text[:limit] or None


async def fetch_public_job_preview(url: str) -> Dict[str, Optional[str]]:
    """
    Lightweight, timeout-bounded fetch for shared job links (<title>, og:title, og:site_name).
    Returns {} cleanly if a portal (e.g. LinkedIn) blocks unauthenticated scrapers.
    """
    source = infer_source_from_url(url)
    if not _is_safe_public_url(url):
        return {"source": source}

    try:
        async with httpx.AsyncClient(
            timeout=3.5,
            follow_redirects=False,
            headers={"User-Agent": "Mozilla/5.0 (compatible; ApplyRecallBot/1.0)"},
        ) as client:
            resp = await client.get(url)
            if resp.status_code != 200:
                return {"source": source}
            ctype = (resp.headers.get("content-type") or "").lower()
            if "text/html" not in ctype and "application/xhtml" not in ctype:
                return {"source": source}
            snippet = resp.text[:65536]
    except Exception:
        return {"source": source}

    og_title = META_OG_TITLE_RE.search(snippet)
    title = TITLE_RE.search(snippet)
    site_name = META_OG_SITE_RE.search(snippet)
    return {
        "title": _clean_html_snippet((og_title or title).group(1) if (og_title or title) else None),
        "site_name": _clean_html_snippet(site_name.group(1) if site_name else None, limit=80),
        "source": source,
    }


async def _find_existing_application(
    conn,
    user_id: str,
    company: str,
    position: Optional[str],
) -> Optional[Dict[str, Any]]:
    comp_lower = company.strip().lower()
    if position and position.strip():
        cursor = await conn.execute(
            "SELECT * FROM applications WHERE user_id = ? AND lower(company) = ? AND lower(position) = ? LIMIT 1",
            (user_id, comp_lower, position.strip().lower()),
        )
        row = await cursor.fetchone()
        if row:
            return dict(row)

    # If exact (company, position) wasn't found and user didn't pass a specific title (or only 1 Saved row exists),
    # allow upgrading that company's single Saved application instead of creating a duplicate.
    cursor = await conn.execute(
        "SELECT * FROM applications WHERE user_id = ? AND lower(company) = ? ORDER BY updated_at DESC",
        (user_id, comp_lower),
    )
    rows = [dict(r) for r in await cursor.fetchall()]
    saved_rows = [r for r in rows if r.get("status") == "Saved"]
    if len(saved_rows) == 1 and (not position or not position.strip() or position.strip().lower() == "general role"):
        return saved_rows[0]
    if not position and len(rows) == 1:
        return rows[0]
    return None


async def _ensure_autopilot_for_applied(conn, user_id: str, app_id: str) -> List[Dict[str, Any]]:
    steps = await outreach.create_plan(conn, user_id, app_id, replace=False)
    if steps:
        return steps
    existing = await outreach.list_outreach(conn, user_id, "scheduled")
    return [s for s in existing if str(s.get("application_id")) == str(app_id)]


async def log_or_upgrade_application(
    conn,
    user_id: str,
    *,
    company: str,
    position: Optional[str] = None,
    status: str = "Applied",
    source: Optional[str] = None,
    job_url: Optional[str] = None,
    hr_email: Optional[str] = None,
    notes: Optional[str] = None,
    event_source: str = "telegram",
) -> Dict[str, Any]:
    """
    Creates a new tracked application or upgrades a matching Saved role to Applied.
    Automatically links any extracted contact and starts Follow-up Autopilot when Applied.
    """
    clean_company = (company or "").strip()[:160]
    if not clean_company:
        raise ValueError("Company name is required.")

    clean_status = status if status in VALID_CAPTURE_STATUSES else "Applied"
    clean_position = (position or "").strip()[:160] or "General Role"
    clean_url = (job_url or "").strip()[:1000] or None
    clean_source = (source or "").strip()[:80] or infer_source_from_url(clean_url) or event_source.title()
    clean_email = outreach.clean_email(hr_email)
    clean_notes = (notes or "").strip()[:2000] or None
    now = now_iso()

    existing = await _find_existing_application(conn, user_id, clean_company, clean_position)
    if existing:
        app_id = str(existing["id"])
        if existing.get("status") == "Saved" and clean_status == "Applied":
            async with db_transaction(conn):
                await conn.execute(
                    """
                    UPDATE applications
                    SET status = 'Applied',
                        applied_at = COALESCE(applied_at, ?),
                        job_url = COALESCE(NULLIF(job_url, ''), ?),
                        source = COALESCE(NULLIF(source, ''), ?),
                        hr_email = COALESCE(NULLIF(hr_email, ''), ?),
                        notes = COALESCE(NULLIF(notes, ''), ?),
                        updated_at = ?
                    WHERE id = ? AND user_id = ?
                    """,
                    (now, clean_url, clean_source, clean_email, clean_notes, now, app_id, user_id),
                )
                await conn.execute(
                    """
                    INSERT INTO application_events (
                        id, user_id, application_id, event_type, previous_value, new_value, description, created_at
                    ) VALUES (?, ?, ?, 'status_change', 'Saved', 'Applied', ?, ?)
                    """,
                    (new_uuid(), user_id, app_id, f"Marked applied via {event_source}.", now),
                )
            if clean_email:
                await outreach.upsert_contact(
                    conn, user_id, company=existing["company"], email=clean_email, kind="hr", source=event_source
                )
            steps = await _ensure_autopilot_for_applied(conn, user_id, app_id)
            await conn.commit()
            row = await (await conn.execute("SELECT * FROM applications WHERE id = ?", (app_id,))).fetchone()
            return {
                "outcome": "upgraded",
                "application": dict(row),
                "steps": steps,
                "next_due": str(steps[0].get("due_at") or "")[:10] if steps else None,
            }

        steps = await _ensure_autopilot_for_applied(conn, user_id, app_id) if existing.get("status") == "Applied" else []
        return {
            "outcome": "already_tracked",
            "application": existing,
            "steps": steps,
            "next_due": str(steps[0].get("due_at") or "")[:10] if steps else None,
        }

    app_id = new_uuid()
    applied_at = now if clean_status == "Applied" else None
    async with db_transaction(conn):
        await conn.execute(
            """
            INSERT INTO applications (
                id, user_id, company, position, job_url, source, status,
                applied_at, hr_email, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                app_id, user_id, clean_company, clean_position, clean_url,
                clean_source, clean_status, applied_at, clean_email, clean_notes, now, now,
            ),
        )
        await conn.execute(
            """
            INSERT INTO application_events (
                id, user_id, application_id, event_type, previous_value, new_value, description, created_at
            ) VALUES (?, ?, ?, 'created', NULL, ?, ?, ?)
            """,
            (new_uuid(), user_id, app_id, clean_status, f"Logged via {event_source}.", now),
        )

    if clean_email:
        await outreach.upsert_contact(
            conn, user_id, company=clean_company, email=clean_email, kind="hr", source=event_source
        )

    steps = await _ensure_autopilot_for_applied(conn, user_id, app_id) if clean_status == "Applied" else []
    await conn.commit()
    row = await (await conn.execute("SELECT * FROM applications WHERE id = ?", (app_id,))).fetchone()
    return {
        "outcome": "created",
        "application": dict(row),
        "steps": steps,
        "next_due": str(steps[0].get("due_at") or "")[:10] if steps else None,
    }


async def upgrade_saved_to_applied_by_id(
    conn, user_id: str, app_id: str, *, event_source: str = "telegram"
) -> Optional[Dict[str, Any]]:
    cursor = await conn.execute(
        "SELECT * FROM applications WHERE id = ? AND user_id = ?", (app_id, user_id)
    )
    existing = await cursor.fetchone()
    if not existing:
        return None
    row = dict(existing)
    if row["status"] != "Applied":
        now = now_iso()
        async with db_transaction(conn):
            await conn.execute(
                "UPDATE applications SET status = 'Applied', applied_at = COALESCE(applied_at, ?), updated_at = ? "
                "WHERE id = ? AND user_id = ?",
                (now, now, app_id, user_id),
            )
            await conn.execute(
                """
                INSERT INTO application_events (
                    id, user_id, application_id, event_type, previous_value, new_value, description, created_at
                ) VALUES (?, ?, ?, 'status_change', ?, 'Applied', ?, ?)
                """,
                (new_uuid(), user_id, app_id, row["status"], f"Marked applied via {event_source}.", now),
            )
    steps = await _ensure_autopilot_for_applied(conn, user_id, app_id)
    await conn.commit()
    refreshed = await (await conn.execute("SELECT * FROM applications WHERE id = ?", (app_id,))).fetchone()
    return {
        "outcome": "upgraded" if row["status"] != "Applied" else "already_tracked",
        "application": dict(refreshed or row),
        "steps": steps,
        "next_due": str(steps[0].get("due_at") or "")[:10] if steps else None,
    }


async def undo_application_by_id(conn, user_id: str, app_id: str) -> Optional[Dict[str, Any]]:
    cursor = await conn.execute(
        "SELECT id, company, position FROM applications WHERE id = ? AND user_id = ?",
        (app_id, user_id),
    )
    row = await cursor.fetchone()
    if not row:
        return None
    async with db_transaction(conn):
        await conn.execute(
            "DELETE FROM applications WHERE id = ? AND user_id = ?", (app_id, user_id)
        )
    return dict(row)
