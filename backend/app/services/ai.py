"""
Gemini-powered follow-up drafting.

Every draft is reviewed by the student before anything is sent. The service never
invents facts (no interview dates, referrals or achievements); when Gemini is not
configured or unavailable, it falls back to a deterministic template so the
Follow-up Autopilot keeps working without a key.

Configuration (backend/.env):
    GEMINI_API_KEY=...
    GEMINI_MODEL=gemini-2.5-flash   # optional
"""

import json
import logging
import re
import urllib.parse
from typing import Any, Dict, Optional

import httpx

from app.config import settings

logger = logging.getLogger("applyrecall.ai")

GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
FALLBACK_MODELS = ("gemini-2.5-flash", "gemini-2.0-flash")

KIND_LABELS = {
    "follow_up": "first follow-up after applying",
    "nudge": "short, friendly second nudge on the same thread",
    "referral_ask": "referral request to a person at the company",
    "graceful_close": "respectful final note that keeps the door open",
    "thank_you": "thank-you note after an interview",
}

SYSTEM_INSTRUCTION = (
    "You write follow-up emails for job applicants. Use only the facts in the context. "
    "Never invent interview dates, offers, referrals, meetings, achievements or names. "
    "If a detail is missing, write around it. Keep the email 80-150 words, warm and "
    "specific, no emojis, no exclamation marks, no corporate cliches, and no markdown. "
    "Address the recipient by name when one is provided, otherwise use 'Hiring Team'. "
    "Sign off with the applicant's name only. Return JSON with 'subject' and 'body'."
)


def is_configured() -> bool:
    return bool(settings.GEMINI_API_KEY)


def infer_kind_from_title(title: Optional[str]) -> str:
    """Classifies a contact by their job title."""
    text = (title or "").lower()
    if any(word in text for word in ("recruit", "talent", "sourcer", "hiring")):
        return "recruiter"
    if any(word in text for word in ("human resources", "people ops", "people operations", "hr")):
        return "hr"
    if any(word in text for word in ("engineer", "developer", "designer", "manager", "analyst", "scientist")):
        return "referral"
    return "other"


def _normalise(text: Optional[str]) -> str:
    return re.sub(r"\s+\n", "\n", (text or "").strip())


def _fallback_draft(
    kind: str,
    company: str,
    position: str,
    student_name: str,
    contact_name: Optional[str] = None,
    days_since_apply: Optional[int] = None,
    notes: Optional[str] = None,
) -> Dict[str, str]:
    """Deterministic, fact-safe draft used when Gemini is unavailable."""
    student = (student_name or "Applicant").strip() or "Applicant"
    company = (company or "the company").strip()
    position = (position or "the role").strip()
    recipient = (contact_name or "").strip() or "Hiring Team"
    applied_line = (
        f"I applied for the {position} role at {company} about {days_since_apply} days ago"
        if days_since_apply and days_since_apply > 0
        else f"I recently applied for the {position} role at {company}"
    )

    if kind == "referral_ask":
        subject = f"Quick question about the {position} role at {company}"
        body = "\n".join(
            [
                f"Hi {recipient},",
                "",
                f"I hope you don't mind the direct note. {applied_line} and I wanted to ask "
                f"whether you'd be open to sharing how your team hires for this kind of role, "
                f"or pointing me to the right person if that's not you.",
                "",
                "I'm happy to send a short summary of my background if that's useful. Either "
                "way, I appreciate your time.",
                "",
                "Best,",
                student,
            ]
        )
    elif kind == "nudge":
        subject = f"Following up on the {position} role - {student}"
        body = "\n".join(
            [
                f"Hi {recipient},",
                "",
                f"Just a light bump on my application for the {position} role at {company}. "
                f"I know hiring timelines move around, so no rush at all.",
                "",
                "If it helps, I'm glad to share anything else that would make the decision "
                "easier. Thanks for your time.",
                "",
                "Best,",
                student,
            ]
        )
    elif kind == "graceful_close":
        subject = f"Thanks for considering my {position} application"
        body = "\n".join(
            [
                f"Hi {recipient},",
                "",
                f"I wanted to close the loop on my {position} application at {company}. "
                f"It sounds like the team may have moved forward with other candidates, "
                f"and that's completely fine.",
                "",
                "I'd still love to stay in touch for future openings. Thanks again for "
                "the consideration.",
                "",
                "Best,",
                student,
            ]
        )
    elif kind == "thank_you":
        subject = f"Thank you for the conversation - {position}"
        body = "\n".join(
            [
                f"Hi {recipient},",
                "",
                f"Thank you for taking the time to talk with me about the {position} role "
                f"at {company}. I enjoyed hearing how the team works and left more "
                f"interested in the opportunity.",
                "",
                "Happy to answer anything else that would help. Thanks again.",
                "",
                "Best,",
                student,
            ]
        )
    else:
        subject = f"Following up on my {position} application - {student}"
        body = "\n".join(
            [
                f"Hi {recipient},",
                "",
                f"{applied_line}. I wanted to check in on where things stand and whether "
                f"there's anything else I can share to help with the review.",
                "",
                "I'm still very interested in the role and would appreciate any update you "
                "can give on next steps.",
                "",
                "Best,",
                student,
            ]
        )

    if notes and notes.strip():
        body = body.replace("\n\nBest,", f"\n\n{notes.strip()}\n\nBest,")

    return {"subject": subject, "body": body}


def _build_prompt(
    kind: str,
    company: str,
    position: str,
    student_name: str,
    contact_name: Optional[str],
    contact_title: Optional[str],
    days_since_apply: Optional[int],
    notes: Optional[str],
    application_status: str,
) -> str:
    context = {
        "email_kind": KIND_LABELS.get(kind, KIND_LABELS["follow_up"]),
        "company": company,
        "role": position,
        "applicant_name": student_name or "Applicant",
        "recipient_name": contact_name or "Hiring Team",
        "recipient_title": contact_title or None,
        "days_since_applying": days_since_apply,
        "application_status": application_status,
        "student_notes": (notes or "").strip() or None,
    }
    return (
        "Write one email for this situation.\n"
        f"Context (JSON): {json.dumps(context, ensure_ascii=False)}\n"
        "Rules: reference the company and role naturally, at most one ask, no fabricated "
        "facts, subject under 80 characters, body 80-150 words with a blank line between "
        "paragraphs."
    )


async def _call_gemini(model: str, prompt: str) -> Optional[Dict[str, str]]:
    url = GEMINI_ENDPOINT.format(model=model)
    payload = {
        "systemInstruction": {"parts": [{"text": SYSTEM_INSTRUCTION}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.6,
            "maxOutputTokens": 900,
            "responseMimeType": "application/json",
            "responseSchema": {
                "type": "OBJECT",
                "properties": {
                    "subject": {"type": "STRING"},
                    "body": {"type": "STRING"},
                },
                "required": ["subject", "body"],
            },
        },
    }
    async with httpx.AsyncClient(timeout=settings.GEMINI_TIMEOUT_SECONDS) as client:
        resp = await client.post(
            url,
            json=payload,
            headers={"x-goog-api-key": settings.GEMINI_API_KEY, "content-type": "application/json"},
        )
    if resp.status_code == 404:
        return None
    if resp.status_code != 200:
        logger.warning(
            "[GEMINI_FAILED] model=%s status=%s body=%s", model, resp.status_code, resp.text[:300]
        )
        return None

    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        logger.warning("[GEMINI_EMPTY] model=%s reason=%s", model, data.get("promptFeedback"))
        return None

    parts = candidates[0].get("content", {}).get("parts") or []
    raw = "".join(part.get("text", "") for part in parts).strip()
    if not raw:
        return None

    # Response schema normally guarantees JSON; tolerate fenced output just in case.
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-z]*\n?|```$", "", raw, flags=re.IGNORECASE).strip()
    parsed = json.loads(raw)
    subject = _normalise(parsed.get("subject"))
    body = _normalise(parsed.get("body"))
    if not subject or not body:
        return None
    return {"subject": subject[:200], "body": body[:6000]}


async def generate_email_draft(
    *,
    kind: str = "follow_up",
    company: str,
    position: str,
    student_name: str = "Applicant",
    contact_name: Optional[str] = None,
    contact_title: Optional[str] = None,
    days_since_apply: Optional[int] = None,
    notes: Optional[str] = None,
    application_status: str = "Applied",
) -> Dict[str, Any]:
    """
    Returns {subject, body, ai_generated, model} for one follow-up email.
    Falls back to a template draft when Gemini is not configured or fails.
    """
    kind = kind if kind in KIND_LABELS else "follow_up"

    if is_configured():
        prompt = _build_prompt(
            kind, company, position, student_name, contact_name, contact_title,
            days_since_apply, notes, application_status,
        )
        models = [settings.GEMINI_MODEL] + [m for m in FALLBACK_MODELS if m != settings.GEMINI_MODEL]
        for model in models:
            try:
                draft = await _call_gemini(model, prompt)
            except (httpx.HTTPError, json.JSONDecodeError, ValueError) as exc:
                logger.warning("[GEMINI_ERROR] model=%s error=%s", model, exc)
                draft = None
            except Exception as exc:  # never let AI availability break a follow-up
                logger.warning("[GEMINI_ERROR] model=%s error=%s", model, exc)
                draft = None
            if draft:
                return {
                    "subject": draft["subject"],
                    "body": draft["body"],
                    "ai_generated": True,
                    "model": model,
                }

    fallback = _fallback_draft(
        kind, company, position, student_name, contact_name, days_since_apply, notes
    )
    return {
        "subject": fallback["subject"],
        "body": fallback["body"],
        "ai_generated": False,
        "model": "template",
    }


def composer_links(subject: str, body: str, email: str) -> Dict[str, str]:
    """Gmail and mailto links with the draft pre-filled."""
    target = (email or "").strip()
    mailto_url = "mailto:" + target + "?" + urllib.parse.urlencode({"subject": subject, "body": body})
    gmail_url = "https://mail.google.com/mail/?" + urllib.parse.urlencode(
        {"view": "cm", "fs": "1", "to": target, "su": subject, "body": body}
    )
    return {"mailto_url": mailto_url, "gmail_url": gmail_url}
