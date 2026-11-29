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

import base64
import json
import logging
import re
import urllib.parse
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx

from app.config import settings

logger = logging.getLogger("applyrecall.ai")

GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
FALLBACK_MODELS = ("gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash")

_AI_RUNTIME: Dict[str, Optional[str]] = {
    "last_status": "untested",
    "last_model": None,
    "last_error": None,
    "last_checked_at": None,
}


def _record_telemetry(status: str, model: Optional[str], error: Optional[str] = None) -> None:
    _AI_RUNTIME["last_status"] = status
    _AI_RUNTIME["last_model"] = model
    _AI_RUNTIME["last_error"] = error
    _AI_RUNTIME["last_checked_at"] = datetime.now(timezone.utc).isoformat()

KIND_LABELS = {
    "follow_up": "first follow-up after applying",
    "nudge": "short, friendly second nudge on the same thread",
    "referral_ask": "referral request to a person at the company",
    "referral_dm": "short LinkedIn referral DM under 65 words, warm and ready to paste",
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

    if kind == "referral_dm":
        subject = f"LinkedIn DM — {position} at {company}"
        first_name = recipient.split()[0] if recipient != "Hiring Team" else "there"
        body = (
            f"Hi {first_name}, I saw the {position} opening at {company} and just applied. "
            f"Since you work on the team, I'd be grateful if you'd consider referring me or "
            f"sharing any quick tip on what your team values most. Happy to send my resume if helpful. Thanks — {student}"
        )
    elif kind == "referral_ask":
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
    if kind == "referral_dm":
        return (
            "Write ONE concise LinkedIn referral DM ready to paste into a message box.\n"
            f"Context (JSON): {json.dumps(context, ensure_ascii=False)}\n"
            "Rules: STRICTLY under 65 words for body, conversational warm tone, reference company "
            "and role naturally, no fabricated facts, put a short label in 'subject' like 'LinkedIn DM'."
        )
    return (
        "Write one email for this situation.\n"
        f"Context (JSON): {json.dumps(context, ensure_ascii=False)}\n"
        "Rules: reference the company and role naturally, at most one ask, no fabricated "
        "facts, subject under 80 characters, body 80-150 words with a blank line between "
        "paragraphs."
    )


EMAIL_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "subject": {"type": "STRING"},
        "body": {"type": "STRING"},
    },
    "required": ["subject", "body"],
}

RESUME_SYSTEM_INSTRUCTION = (
    "You extract structured career profile data and starter job-application answers from a resume. "
    "Use ONLY facts explicitly written in the resume text. NEVER invent companies, dates, GPAs, "
    "job titles, URLs, degrees, metrics, or projects. Leave any unknown string field as ''. "
    "For starter_answers, draft concise, genuine first-person answers (60-120 words each) strictly "
    "grounded in the applicant's real experiences, projects, and education from the resume. "
    "No emojis, no corporate buzzwords, no exclamation marks."
)

RESUME_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "fields": {
            "type": "OBJECT",
            "properties": {
                "first_name": {"type": "STRING"},
                "last_name": {"type": "STRING"},
                "email": {"type": "STRING"},
                "phone": {"type": "STRING"},
                "city": {"type": "STRING"},
                "country": {"type": "STRING"},
                "college": {"type": "STRING"},
                "degree": {"type": "STRING"},
                "branch": {"type": "STRING"},
                "graduation_year": {"type": "STRING"},
                "linkedin_url": {"type": "STRING"},
                "github_url": {"type": "STRING"},
                "portfolio_url": {"type": "STRING"},
                "summary": {"type": "STRING"},
            },
        },
        "experiences": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "company": {"type": "STRING"},
                    "position": {"type": "STRING"},
                    "start_date": {"type": "STRING"},
                    "end_date": {"type": "STRING"},
                    "is_current": {"type": "BOOLEAN"},
                    "description": {"type": "STRING"},
                },
                "required": ["company", "position"],
            },
        },
        "projects": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "name": {"type": "STRING"},
                    "technologies": {"type": "STRING"},
                    "project_url": {"type": "STRING"},
                    "description": {"type": "STRING"},
                },
                "required": ["name"],
            },
        },
        "starter_answers": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "question": {"type": "STRING"},
                    "answer": {"type": "STRING"},
                    "tags": {"type": "STRING"},
                },
                "required": ["question", "answer"],
            },
        },
    },
    "required": ["fields", "experiences", "projects", "starter_answers"],
}


def status_snapshot() -> Dict[str, Any]:
    """Non-secret snapshot of Gemini availability and most recent call outcome."""
    return {
        "configured": is_configured(),
        "model": settings.GEMINI_MODEL,
        "last_status": _AI_RUNTIME["last_status"],
        "last_model": _AI_RUNTIME["last_model"],
        "last_error": _AI_RUNTIME["last_error"],
        "last_checked_at": _AI_RUNTIME["last_checked_at"],
    }


async def ping_gemini() -> Dict[str, Any]:
    """Runs a minimal structured JSON request to confirm the configured key works live."""
    if not is_configured():
        return {**status_snapshot(), "live_ok": False}

    result = await generate_json(
        system_instruction="Return JSON matching the schema.",
        prompt="Respond with status='ok'.",
        response_schema={
            "type": "OBJECT",
            "properties": {"status": {"type": "STRING"}},
            "required": ["status"],
        },
        temperature=0.0,
        max_output_tokens=128,
    )
    snap = status_snapshot()
    return {
        **snap,
        "live_ok": bool(result),
        "active_model": result[1] if result else None,
    }


async def _call_gemini_raw(
    model: str,
    *,
    system_instruction: str,
    prompt: str,
    response_schema: Dict[str, Any],
    temperature: float,
    max_output_tokens: int,
    media_parts: Optional[List[Dict[str, Any]]] = None,
) -> Optional[Dict[str, Any]]:
    url = GEMINI_ENDPOINT.format(model=model)
    # Gemini 2.5 reasoning tokens share maxOutputTokens; reserve headroom so JSON never truncates.
    effective_max_tokens = max(max_output_tokens, 2048) if "2.5" in model else max_output_tokens
    user_parts: List[Dict[str, Any]] = list(media_parts or [])
    user_parts.append({"text": prompt})
    payload = {
        "systemInstruction": {"parts": [{"text": system_instruction}]},
        "contents": [{"role": "user", "parts": user_parts}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": effective_max_tokens,
            "responseMimeType": "application/json",
            "responseSchema": response_schema,
        },
    }
    async with httpx.AsyncClient(timeout=settings.GEMINI_TIMEOUT_SECONDS) as client:
        resp = await client.post(
            url,
            json=payload,
            headers={"x-goog-api-key": settings.GEMINI_API_KEY, "content-type": "application/json"},
        )
    if resp.status_code != 200:
        logger.warning(
            "[GEMINI_FAILED] model=%s status=%s body=%s", model, resp.status_code, resp.text[:300]
        )
        _record_telemetry("error", model, f"HTTP {resp.status_code}")
        return None

    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        logger.warning("[GEMINI_EMPTY] model=%s reason=%s", model, data.get("promptFeedback"))
        _record_telemetry("error", model, "empty_candidates")
        return None

    parts = candidates[0].get("content", {}).get("parts") or []
    raw = "".join(part.get("text", "") for part in parts if not part.get("thought")).strip()
    if not raw:
        _record_telemetry("error", model, "empty_text")
        return None

    # Response schema normally guarantees JSON; tolerate fenced output just in case.
    if raw.startswith("```"):
        raw = re.sub(r"^```[a-z]*\n?|```$", "", raw, flags=re.IGNORECASE).strip()
    parsed = json.loads(raw)
    if isinstance(parsed, dict):
        _record_telemetry("ok", model, None)
        return parsed
    _record_telemetry("error", model, "non_dict_json")
    return None


async def generate_json(
    *,
    system_instruction: str,
    prompt: str,
    response_schema: Dict[str, Any],
    temperature: float = 0.4,
    max_output_tokens: int = 1200,
    media_parts: Optional[List[Dict[str, Any]]] = None,
) -> Optional[Tuple[Dict[str, Any], str]]:
    """Shared Gemini JSON caller with automatic model fallback and error safety."""
    if not is_configured():
        return None
    models = [settings.GEMINI_MODEL] + [m for m in FALLBACK_MODELS if m != settings.GEMINI_MODEL]
    for model in models:
        try:
            parsed = await _call_gemini_raw(
                model,
                system_instruction=system_instruction,
                prompt=prompt,
                response_schema=response_schema,
                temperature=temperature,
                max_output_tokens=max_output_tokens,
                media_parts=media_parts,
            )
        except (httpx.HTTPError, json.JSONDecodeError, ValueError) as exc:
            logger.warning("[GEMINI_ERROR] model=%s error=%s", model, exc)
            _record_telemetry("error", model, type(exc).__name__)
            parsed = None
        except Exception as exc:
            logger.warning("[GEMINI_ERROR] model=%s error=%s", model, exc)
            _record_telemetry("error", model, type(exc).__name__)
            parsed = None
        if parsed is not None:
            return parsed, model
    return None


def _clean_ai_str(value: Any, limit: int = 500) -> str:
    text = str(value or "").strip()
    if text.lower() in {"null", "none", "n/a", "unknown"}:
        return ""
    return text[:limit]


async def extract_resume_with_ai(resume_text: str) -> Optional[Dict[str, Any]]:
    """Extracts structured profile fields, experiences, projects, and starter answers via Gemini."""
    trimmed = (resume_text or "").strip()[:16000]
    if len(trimmed) < 20 or not is_configured():
        return None

    prompt = (
        "Parse this resume into structured fields, work experiences, projects, and up to 5 starter "
        "job-application answers grounded strictly in the resume.\n\n"
        "Starter answer topics to cover when supported by the resume:\n"
        "1. Tell me about yourself\n"
        "2. Tell me about a technical project you built and are proud of\n"
        "3. Describe a challenging technical problem you solved\n"
        "4. What are your strongest technical skills?\n"
        "5. Why are you interested in this field / engineering?\n\n"
        f"RESUME TEXT:\n{trimmed}"
    )

    result = await generate_json(
        system_instruction=RESUME_SYSTEM_INSTRUCTION,
        prompt=prompt,
        response_schema=RESUME_RESPONSE_SCHEMA,
        temperature=0.15,
        max_output_tokens=2400,
    )
    if not result:
        return None

    parsed, model_used = result
    raw_fields = parsed.get("fields") or {}
    allowed_keys = (
        "first_name", "last_name", "email", "phone", "city", "country",
        "college", "degree", "branch", "graduation_year",
        "linkedin_url", "github_url", "portfolio_url", "summary",
    )
    fields: Dict[str, str] = {}
    for key in allowed_keys:
        val = _clean_ai_str(raw_fields.get(key), limit=800 if key == "summary" else 200)
        if val:
            fields[key] = val

    experiences: List[Dict[str, Any]] = []
    for exp in (parsed.get("experiences") or [])[:10]:
        if not isinstance(exp, dict):
            continue
        company = _clean_ai_str(exp.get("company"), 120)
        position = _clean_ai_str(exp.get("position"), 120)
        if not company or not position:
            continue
        experiences.append(
            {
                "company": company,
                "position": position,
                "start_date": _clean_ai_str(exp.get("start_date"), 40) or None,
                "end_date": _clean_ai_str(exp.get("end_date"), 40) or None,
                "is_current": bool(exp.get("is_current", False)),
                "description": _clean_ai_str(exp.get("description"), 1500) or None,
            }
        )

    projects: List[Dict[str, Any]] = []
    for proj in (parsed.get("projects") or [])[:10]:
        if not isinstance(proj, dict):
            continue
        name = _clean_ai_str(proj.get("name"), 120)
        if not name:
            continue
        projects.append(
            {
                "name": name,
                "technologies": _clean_ai_str(proj.get("technologies"), 200) or None,
                "project_url": _clean_ai_str(proj.get("project_url"), 300) or None,
                "description": _clean_ai_str(proj.get("description"), 1500) or None,
            }
        )

    starter_answers: List[Dict[str, str]] = []
    for ans in (parsed.get("starter_answers") or [])[:5]:
        if not isinstance(ans, dict):
            continue
        q = _clean_ai_str(ans.get("question"), 200)
        a = _clean_ai_str(ans.get("answer"), 2000)
        if q and a:
            starter_answers.append(
                {
                    "question": q,
                    "answer": a,
                    "tags": _clean_ai_str(ans.get("tags"), 120) or "resume-starter",
                }
            )

    return {
        "fields": fields,
        "experiences": experiences,
        "projects": projects,
        "starter_answers": starter_answers,
        "model": model_used,
    }


TAILOR_SYSTEM_INSTRUCTION = (
    "You help job applicants answer application essay questions in their own voice. "
    "Use ONLY facts from the user's saved answers, profile, experiences, and projects provided in the context. "
    "NEVER invent employers, skills, metrics, graduation dates, GPA, or achievements. "
    "No emojis, no clichés like 'thrilled to apply', and strictly respect any character or word limit."
)

TAILOR_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "answer": {"type": "STRING"},
        "matched_answer_id": {"type": "STRING"},
        "mode": {"type": "STRING"},
        "explanation": {"type": "STRING"},
    },
    "required": ["answer", "mode", "explanation"],
}

MAPPABLE_PROFILE_KEYS = (
    "first_name",
    "last_name",
    "full_name",
    "email",
    "phone",
    "city",
    "country",
    "college",
    "degree",
    "branch",
    "graduation_year",
    "linkedin_url",
    "github_url",
    "portfolio_url",
    "summary",
    "ignore",
)

FIELD_MAP_SYSTEM_INSTRUCTION = (
    "Map unfamiliar job-application form field labels to the closest standard profile key. "
    f"Valid keys are ONLY: {', '.join(MAPPABLE_PROFILE_KEYS)}. "
    "If a label asks for salary/CTC, EEO/demographic info, passwords, or anything not in the valid keys, map it to 'ignore'."
)

FIELD_MAP_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "mappings": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "label": {"type": "STRING"},
                    "profile_key": {"type": "STRING"},
                },
                "required": ["label", "profile_key"],
            },
        }
    },
    "required": ["mappings"],
}


async def tailor_answer_with_ai(
    *,
    question: str,
    company: Optional[str] = None,
    position: Optional[str] = None,
    job_description: Optional[str] = None,
    max_chars: Optional[int] = None,
    max_words: Optional[int] = None,
    answers_pool: Optional[List[Dict[str, Any]]] = None,
    profile: Optional[Dict[str, Any]] = None,
    experiences: Optional[List[Dict[str, Any]]] = None,
    projects: Optional[List[Dict[str, Any]]] = None,
) -> Optional[Dict[str, Any]]:
    """Selects/adapts a saved answer or drafts a grounded response for an unseen prompt."""
    if not is_configured() or not (question or "").strip():
        return None

    compact_answers = [
        {
            "id": str(a.get("id") or ""),
            "question": str(a.get("question") or "")[:200],
            "answer": str(a.get("answer") or "")[:900],
            "scope": a.get("scope") or "general",
            "company": a.get("company"),
        }
        for a in (answers_pool or [])[:15]
    ]
    compact_profile = {
        k: (profile or {}).get(k)
        for k in ("full_name", "college", "degree", "branch", "graduation_year", "city", "country", "summary")
        if (profile or {}).get(k)
    }
    compact_exp = [
        {
            "company": e.get("company"),
            "position": e.get("position"),
            "description": str(e.get("description") or "")[:400],
        }
        for e in (experiences or [])[:5]
    ]
    compact_proj = [
        {
            "name": p.get("name"),
            "technologies": p.get("technologies"),
            "description": str(p.get("description") or "")[:400],
        }
        for p in (projects or [])[:5]
    ]

    length_rules: List[str] = []
    if max_words and max_words > 0:
        length_rules.append(f"Keep strictly under {max_words} words.")
    if max_chars and max_chars > 0:
        length_rules.append(f"Keep strictly under {max_chars} characters.")
    if not length_rules:
        length_rules.append("Keep concise (75-150 words).")

    context = {
        "question": question.strip()[:500],
        "target_company": (company or "").strip() or None,
        "target_role": (position or "").strip() or None,
        "job_description_excerpt": (job_description or "").strip()[:2500] or None,
        "saved_answers": compact_answers,
        "profile": compact_profile,
        "experiences": compact_exp,
        "projects": compact_proj,
    }
    prompt = (
        "Answer this job-application question using ONLY the provided applicant context.\n"
        "If one of `saved_answers` already fits semantically, adapt it lightly for the target company/role "
        "(mode='adapted') and include its `id` as `matched_answer_id`. Otherwise draft a grounded first-person "
        "answer from profile/experiences/projects (mode='drafted', matched_answer_id='').\n"
        f"Length constraint: {' '.join(length_rules)}\n"
        f"Context (JSON): {json.dumps(context, ensure_ascii=False)}"
    )

    result = await generate_json(
        system_instruction=TAILOR_SYSTEM_INSTRUCTION,
        prompt=prompt,
        response_schema=TAILOR_RESPONSE_SCHEMA,
        temperature=0.35,
        max_output_tokens=1000,
    )
    if not result:
        return None

    parsed, model_used = result
    answer_text = _clean_ai_str(parsed.get("answer"), 4000)
    if not answer_text:
        return None
    if max_chars and max_chars > 0 and len(answer_text) > max_chars:
        answer_text = answer_text[:max_chars].rsplit(" ", 1)[0].strip() or answer_text[:max_chars]

    mode = _clean_ai_str(parsed.get("mode"), 30).lower()
    if mode not in {"adapted", "drafted", "recalled"}:
        mode = "adapted" if _clean_ai_str(parsed.get("matched_answer_id"), 80) else "drafted"

    return {
        "answer": answer_text,
        "matched_answer_id": _clean_ai_str(parsed.get("matched_answer_id"), 80) or None,
        "mode": mode,
        "explanation": _clean_ai_str(parsed.get("explanation"), 200) or "Tailored from your vault",
        "model": model_used,
    }


async def map_unknown_fields_with_ai(labels: List[str]) -> Optional[Tuple[Dict[str, str], str]]:
    """Maps unseen form field labels to valid ApplyRecall profile keys."""
    clean_labels = [str(lbl).strip()[:120] for lbl in (labels or []) if str(lbl).strip()][:25]
    if not clean_labels or not is_configured():
        return None

    prompt = (
        "Map each form field label to one valid profile_key (or 'ignore').\n"
        f"Labels: {json.dumps(clean_labels, ensure_ascii=False)}"
    )
    result = await generate_json(
        system_instruction=FIELD_MAP_SYSTEM_INSTRUCTION,
        prompt=prompt,
        response_schema=FIELD_MAP_SCHEMA,
        temperature=0.0,
        max_output_tokens=800,
    )
    if not result:
        return None

    parsed, model_used = result
    mapped: Dict[str, str] = {}
    allowed = set(MAPPABLE_PROFILE_KEYS)
    for item in parsed.get("mappings") or []:
        if not isinstance(item, dict):
            continue
        lbl = _clean_ai_str(item.get("label"), 120)
        key = _clean_ai_str(item.get("profile_key"), 40)
        if lbl and key in allowed and key != "ignore":
            mapped[lbl] = key
    return mapped, model_used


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
        result = await generate_json(
            system_instruction=SYSTEM_INSTRUCTION,
            prompt=prompt,
            response_schema=EMAIL_RESPONSE_SCHEMA,
            temperature=0.6,
            max_output_tokens=900,
        )
        if result:
            parsed, model = result
            subject = _normalise(parsed.get("subject"))
            body = _normalise(parsed.get("body"))
            if subject and body:
                return {
                    "subject": subject[:200],
                    "body": body[:6000],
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


TELEGRAM_COPILOT_SYSTEM_INSTRUCTION = (
    "You are ApplyRecall's friendly Telegram career assistant for a student job seeker. "
    "Use ONLY the real data inside USER_CONTEXT JSON (profile, experiences, projects, "
    "applications, followups, contacts, saved_answers). NEVER invent companies, interviews, "
    "contacts, metrics, or dates. Write concise, mobile-friendly plain text (under 160 words, "
    "bullet points with '•', NO markdown like **bold**, __italic__, or # headings). "
    "1) If the student says they just applied to a job or wants to save a job (even casually, "
    "e.g. 'applied to Zepto product intern on LinkedIn', 'save Razorpay backend role https://...'), "
    "set intent='log_application', extract company, position (use '' if unknown), "
    "new_status='Applied' (or 'Saved' if saving for later), plus source/job_url/hr_email/notes if given. "
    "2) If they report a progress change on an already-tracked company (e.g., OA/assessment, "
    "shortlisted for interview, offer, rejected, withdrew), set intent='update_status', "
    "company to the exact tracked company name, and new_status to one of "
    "Saved/Applied/Assessment/Interview/Offer/Rejected/Withdrawn. "
    "3) If they ask to draft a follow-up email or referral/cold DM for a company, set "
    "intent='draft_followup' or 'draft_referral' and company. "
    "4) If they ask for interview prep for a company, set intent='prep_tips' and company. "
    "5) Otherwise respond directly in 'reply' grounded in their real background."
)

TELEGRAM_COPILOT_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "intent": {
            "type": "STRING",
            "enum": [
                "chat_reply",
                "log_application",
                "update_status",
                "draft_followup",
                "draft_referral",
                "prep_tips",
            ],
        },
        "company": {"type": "STRING"},
        "position": {"type": "STRING"},
        "new_status": {
            "type": "STRING",
            "enum": ["", "Saved", "Applied", "Assessment", "Interview", "Offer", "Rejected", "Withdrawn"],
        },
        "source": {"type": "STRING"},
        "job_url": {"type": "STRING"},
        "hr_email": {"type": "STRING"},
        "notes": {"type": "STRING"},
        "reply": {"type": "STRING"},
    },
    "required": ["intent", "reply"],
}


async def telegram_copilot(
    *,
    message: str,
    context: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """Understands free-form Telegram messages using Gemini grounded in live student context."""
    text = (message or "").strip()
    if not text or not is_configured():
        return None
    prompt = (
        f"STUDENT_MESSAGE: {text[:1500]}\n"
        f"USER_CONTEXT (JSON): {json.dumps(context, ensure_ascii=False)[:8500]}"
    )
    result = await generate_json(
        system_instruction=TELEGRAM_COPILOT_SYSTEM_INSTRUCTION,
        prompt=prompt,
        response_schema=TELEGRAM_COPILOT_SCHEMA,
        temperature=0.35,
        max_output_tokens=1000,
    )
    if not result:
        return None
    parsed, model = result
    reply = _clean_ai_str(parsed.get("reply"), 1800)
    if not reply:
        return None
    return {
        "intent": _clean_ai_str(parsed.get("intent"), 40) or "chat_reply",
        "company": _clean_ai_str(parsed.get("company"), 160),
        "position": _clean_ai_str(parsed.get("position"), 160),
        "new_status": _clean_ai_str(parsed.get("new_status"), 40),
        "source": _clean_ai_str(parsed.get("source"), 80),
        "job_url": _clean_ai_str(parsed.get("job_url"), 900),
        "hr_email": _clean_ai_str(parsed.get("hr_email"), 200),
        "notes": _clean_ai_str(parsed.get("notes"), 400),
        "reply": reply,
        "model": model,
    }


SHARE_CAPTURE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "company": {"type": "STRING"},
        "position": {"type": "STRING"},
        "status": {"type": "STRING", "enum": ["Saved", "Applied"]},
        "source": {"type": "STRING"},
        "hr_email": {"type": "STRING"},
        "notes": {"type": "STRING"},
    },
    "required": ["company", "position", "status"],
}


async def extract_application_from_share(
    *,
    raw_text: str,
    url: Optional[str] = None,
    page_title: Optional[str] = None,
    site_name: Optional[str] = None,
    default_status: str = "Saved",
) -> Optional[Dict[str, str]]:
    """Extracts company, role, source, and status from a shared mobile job link or blurb."""
    if not is_configured():
        return None
    prompt = (
        f"MESSAGE_TEXT: {(raw_text or '')[:1500]}\n"
        f"SHARED_URL: {url or ''}\n"
        f"PAGE_TITLE: {page_title or ''}\n"
        f"SITE_NAME: {site_name or ''}\n"
        f"DEFAULT_STATUS: {default_status}\n"
        "Extract company, job position/title, status ('Applied' only if text clearly indicates they already applied, "
        "otherwise DEFAULT_STATUS), source platform (e.g. LinkedIn, Internshala, Wellfound, Unstop, Naukri, Direct), "
        "optional hr_email, and short notes. Leave unknown fields empty."
    )
    result = await generate_json(
        system_instruction=(
            "You extract structured job application metadata from shared URLs, page titles, "
            "or confirmation snippets. Never invent details that aren't present or obvious in the URL/title."
        ),
        prompt=prompt,
        response_schema=SHARE_CAPTURE_SCHEMA,
        temperature=0.15,
        max_output_tokens=600,
    )
    if not result:
        return None
    parsed = result[0]
    company = _clean_ai_str(parsed.get("company"), 160)
    if not company:
        return None
    return {
        "company": company,
        "position": _clean_ai_str(parsed.get("position"), 160),
        "status": "Applied" if parsed.get("status") == "Applied" else default_status,
        "source": _clean_ai_str(parsed.get("source"), 80),
        "hr_email": _clean_ai_str(parsed.get("hr_email"), 200),
        "notes": _clean_ai_str(parsed.get("notes"), 400),
    }


TELEGRAM_MEDIA_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "intent": {"type": "STRING", "enum": ["log_application", "update_status", "chat_reply"]},
        "company": {"type": "STRING"},
        "position": {"type": "STRING"},
        "new_status": {
            "type": "STRING",
            "enum": ["", "Saved", "Applied", "Assessment", "Interview", "Offer", "Rejected", "Withdrawn"],
        },
        "source": {"type": "STRING"},
        "job_url": {"type": "STRING"},
        "hr_email": {"type": "STRING"},
        "notes": {"type": "STRING"},
        "reply": {"type": "STRING"},
    },
    "required": ["intent", "reply"],
}


async def analyze_telegram_media(
    *,
    media_bytes: bytes,
    mime_type: str,
    caption: Optional[str] = None,
    context: Optional[Dict[str, Any]] = None,
) -> Optional[Dict[str, Any]]:
    """Parses Telegram screenshots (e.g. 'Application Submitted') or voice notes via multimodal Gemini."""
    if not media_bytes or not mime_type or not is_configured():
        return None
    b64_data = base64.b64encode(media_bytes).decode("ascii")
    is_audio = mime_type.startswith("audio/")
    kind_hint = "voice memo" if is_audio else "job application or campus placement screenshot"
    prompt = (
        f"Analyze this {kind_hint}. Caption: {(caption or '').strip()[:400]}\n"
        f"USER_CONTEXT (JSON): {json.dumps(context or {}, ensure_ascii=False)[:5000]}\n"
        "If it shows a submitted application or a job to save/track, set intent='log_application' with "
        "company, position, new_status ('Applied' if already submitted/applied, 'Saved' if just a job notice), "
        "and source/notes/hr_email/job_url. If it updates progress on an existing tracked company (e.g. interview "
        "shortlist, assessment, offer, rejection), set intent='update_status' and new_status. "
        "Otherwise set intent='chat_reply' with a helpful concise answer."
    )
    result = await generate_json(
        system_instruction=TELEGRAM_COPILOT_SYSTEM_INSTRUCTION,
        prompt=prompt,
        response_schema=TELEGRAM_MEDIA_SCHEMA,
        temperature=0.25,
        max_output_tokens=900,
        media_parts=[{"inlineData": {"mimeType": mime_type, "data": b64_data}}],
    )
    if not result:
        return None
    parsed, model = result
    reply = _clean_ai_str(parsed.get("reply"), 1800)
    if not reply:
        return None
    return {
        "intent": _clean_ai_str(parsed.get("intent"), 40) or "chat_reply",
        "company": _clean_ai_str(parsed.get("company"), 160),
        "position": _clean_ai_str(parsed.get("position"), 160),
        "new_status": _clean_ai_str(parsed.get("new_status"), 40),
        "source": _clean_ai_str(parsed.get("source"), 80),
        "job_url": _clean_ai_str(parsed.get("job_url"), 900),
        "hr_email": _clean_ai_str(parsed.get("hr_email"), 200),
        "notes": _clean_ai_str(parsed.get("notes"), 400),
        "reply": reply,
        "model": model,
    }


async def generate_interview_prep(
    *,
    company: str,
    position: str,
    description: Optional[str],
    notes: Optional[str],
    context: Dict[str, Any],
) -> Optional[str]:
    """Generates a focused, mobile-ready interview prep brief grounded in the student's profile."""
    if not is_configured():
        return None
    prompt = (
        f"Prepare a concise Telegram interview prep brief for {company} ({position}).\n"
        f"Role notes/JD: {(description or '')[:1800]} {(notes or '')[:400]}\n"
        f"Student background (JSON): {json.dumps(context, ensure_ascii=False)[:6000]}\n"
        "Include: (1) 2 topics/questions likely to come up for this role, "
        "(2) 2 talking points tying their real projects/experiences to this company, "
        "(3) 1 smart question to ask the interviewer. Plain text with '•' bullets, under 180 words."
    )
    result = await generate_json(
        system_instruction="You prepare concise, accurate interview briefs from real student background. No fabrication, no markdown syntax.",
        prompt=prompt,
        response_schema={
            "type": "OBJECT",
            "properties": {"brief": {"type": "STRING"}},
            "required": ["brief"],
        },
        temperature=0.45,
        max_output_tokens=900,
    )
    if not result:
        return None
    return _clean_ai_str(result[0].get("brief"), 1800) or None


_FIT_STOPWORDS = {
    "with", "that", "this", "from", "have", "your", "will", "work", "team", "role",
    "looking", "experience", "skills", "required", "preferred", "using", "about", "strong",
}


def _extract_keywords(text: str) -> List[str]:
    tokens = re.findall(r"[a-zA-Z][a-zA-Z0-9+#.-]{2,20}", (text or "").lower())
    seen: List[str] = []
    for tok in tokens:
        if tok not in _FIT_STOPWORDS and tok not in seen:
            seen.append(tok)
    return seen[:40]


def _clamp_str_list(items: Any, limit: int, max_len: int = 220) -> List[str]:
    if not isinstance(items, list):
        return []
    out: List[str] = []
    for item in items:
        s = _clean_ai_str(item, max_len)
        if s and s not in out:
            out.append(s)
        if len(out) >= limit:
            break
    return out


FIT_CHECK_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "fit_score": {"type": "INTEGER"},
        "verdict": {"type": "STRING", "enum": ["Strong fit", "Good fit", "Stretch"]},
        "match_summary": {"type": "STRING"},
        "top_projects": {"type": "ARRAY", "items": {"type": "STRING"}},
        "matched_skills": {"type": "ARRAY", "items": {"type": "STRING"}},
        "gap_to_address": {"type": "STRING"},
    },
    "required": ["fit_score", "verdict", "match_summary", "top_projects", "gap_to_address"],
}


async def evaluate_job_fit(
    *,
    company: str,
    position: Optional[str],
    job_description: Optional[str],
    profile: Dict[str, Any],
    experiences: List[Dict[str, Any]],
    projects: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Scores pre-apply fit strictly against the student's saved projects and experiences."""
    pos_label = (position or "this role").strip() or "this role"
    if is_configured():
        ctx = {
            "profile": {
                k: profile.get(k)
                for k in ("full_name", "college", "degree", "branch", "graduation_year", "summary")
                if profile.get(k)
            },
            "experiences": [
                {
                    "company": e.get("company"),
                    "position": e.get("position"),
                    "description": (e.get("description") or "")[:300],
                }
                for e in experiences[:8]
            ],
            "projects": [
                {
                    "name": p.get("name"),
                    "technologies": p.get("technologies"),
                    "description": (p.get("description") or "")[:300],
                }
                for p in projects[:8]
            ],
        }
        prompt = (
            f"Evaluate pre-apply fit for {company} — {pos_label}.\n"
            f"JOB_DESCRIPTION: {(job_description or '')[:3500]}\n"
            f"STUDENT_PROFILE (JSON): {json.dumps(ctx, ensure_ascii=False)[:6000]}\n"
            "Rules:\n"
            "1. fit_score: integer 0-100 honest readiness estimate.\n"
            "2. top_projects: ONLY real project/experience names from STUDENT_PROFILE that match best.\n"
            "3. match_summary: 1-2 crisp sentences (<= 40 words) referencing real overlap.\n"
            "4. gap_to_address: 1 concise honest gap or thing to emphasize (<= 30 words). Never invent skills."
        )
        result = await generate_json(
            system_instruction="You give realistic, honest pre-apply fit checks strictly grounded in student records.",
            prompt=prompt,
            response_schema=FIT_CHECK_SCHEMA,
            temperature=0.25,
            max_output_tokens=700,
        )
        if result:
            parsed, model = result
            score = parsed.get("fit_score")
            try:
                score_int = max(5, min(98, int(score)))
            except (TypeError, ValueError):
                score_int = 70
            verdict = _clean_ai_str(parsed.get("verdict"), 30)
            if verdict not in {"Strong fit", "Good fit", "Stretch"}:
                verdict = "Strong fit" if score_int >= 78 else ("Good fit" if score_int >= 58 else "Stretch")
            summary = _clean_ai_str(parsed.get("match_summary"), 260)
            gap = _clean_ai_str(parsed.get("gap_to_address"), 220)
            if summary:
                return {
                    "fit_score": score_int,
                    "verdict": verdict,
                    "match_summary": summary,
                    "top_projects": _clamp_str_list(parsed.get("top_projects"), 3, 120),
                    "matched_skills": _clamp_str_list(parsed.get("matched_skills"), 6, 40),
                    "gap_to_address": gap or "Emphasize relevant project outcomes in your application answers.",
                    "ai_generated": True,
                    "model": model,
                }

    # Deterministic rule-based fallback
    jd_text = f"{pos_label} {job_description or ''}"
    jd_keywords = set(_extract_keywords(jd_text))
    scored_projects: List[Tuple[int, str]] = []
    profile_tokens: set[str] = set(_extract_keywords(profile.get("summary") or ""))

    for exp in experiences:
        blob = f"{exp.get('company') or ''} {exp.get('position') or ''} {exp.get('description') or ''}"
        profile_tokens.update(_extract_keywords(blob))
    for proj in projects:
        name = str(proj.get("name") or "").strip()
        blob = f"{name} {proj.get('technologies') or ''} {proj.get('description') or ''}"
        toks = set(_extract_keywords(blob))
        profile_tokens.update(toks)
        if name:
            scored_projects.append((len(jd_keywords & toks), name))

    scored_projects.sort(key=lambda item: item[0], reverse=True)
    top_projects = [name for _, name in scored_projects[:2]]
    if not top_projects and experiences:
        top_projects = [f"{experiences[0].get('position')} at {experiences[0].get('company')}"]

    overlap = sorted(jd_keywords & profile_tokens) if jd_keywords else []
    ratio = (len(overlap) / max(1, min(len(jd_keywords), 12))) if jd_keywords else 0.5
    score_int = max(48, min(88, int(48 + ratio * 40))) if profile_tokens else 50
    verdict = "Strong fit" if score_int >= 75 else ("Good fit" if score_int >= 58 else "Stretch")
    summary = (
        f"Highlights {', '.join(top_projects[:2])} for {company}'s {pos_label} opening."
        if top_projects
        else f"Complete your projects & experiences in Profile for sharper fit matching on {company}."
    )
    gap = (
        f"Address domain specifics from {company}'s description in your custom answers."
        if jd_keywords
        else "Add a project description that quantifies impact and stack depth."
    )
    return {
        "fit_score": score_int,
        "verdict": verdict,
        "match_summary": summary,
        "top_projects": top_projects,
        "matched_skills": [s for s in overlap[:5]],
        "gap_to_address": gap,
        "ai_generated": False,
        "model": "rule-based",
    }


STRUCTURED_PREP_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "summary": {"type": "STRING"},
        "likely_questions": {"type": "ARRAY", "items": {"type": "STRING"}},
        "project_talking_points": {"type": "ARRAY", "items": {"type": "STRING"}},
        "questions_to_ask": {"type": "ARRAY", "items": {"type": "STRING"}},
    },
    "required": ["summary", "likely_questions", "project_talking_points", "questions_to_ask"],
}


async def generate_structured_interview_prep(
    *,
    company: str,
    position: str,
    job_description: Optional[str],
    notes: Optional[str],
    submitted_answers: List[Dict[str, Any]],
    profile: Dict[str, Any],
    experiences: List[Dict[str, Any]],
    projects: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Builds a 1-page structured interview prep sheet grounded strictly in saved facts."""
    if is_configured():
        ctx = {
            "profile": {
                k: profile.get(k)
                for k in ("full_name", "college", "degree", "branch", "summary")
                if profile.get(k)
            },
            "experiences": [
                {"company": e.get("company"), "position": e.get("position"), "description": (e.get("description") or "")[:300]}
                for e in experiences[:6]
            ],
            "projects": [
                {"name": p.get("name"), "technologies": p.get("technologies"), "description": (p.get("description") or "")[:300]}
                for p in projects[:6]
            ],
            "submitted_answers": [
                {"q": a.get("question"), "a": (a.get("answer") or "")[:240]}
                for a in submitted_answers[:5]
            ],
        }
        prompt = (
            f"Create a 1-page interview prep brief for {company} ({position}).\n"
            f"JOB_DESCRIPTION_AND_NOTES: {(job_description or '')[:2200]} {(notes or '')[:500]}\n"
            f"STUDENT_CONTEXT (JSON): {json.dumps(ctx, ensure_ascii=False)[:6500]}\n"
            "Rules: reference real projects/experiences/answers from STUDENT_CONTEXT without fabricating metrics. "
            "Provide 3-4 likely questions, 2-3 project talking points tailored to this company/role, "
            "and 2 sharp questions to ask the interviewer."
        )
        result = await generate_json(
            system_instruction="You prepare practical, concise interview prep briefs grounded strictly in the student's real records.",
            prompt=prompt,
            response_schema=STRUCTURED_PREP_SCHEMA,
            temperature=0.35,
            max_output_tokens=1100,
        )
        if result:
            parsed, model = result
            summary = _clean_ai_str(parsed.get("summary"), 360)
            likely_q = _clamp_str_list(parsed.get("likely_questions"), 4, 220)
            talking = _clamp_str_list(parsed.get("project_talking_points"), 3, 240)
            ask = _clamp_str_list(parsed.get("questions_to_ask"), 3, 220)
            if summary and likely_q:
                return {
                    "summary": summary,
                    "likely_questions": likely_q,
                    "project_talking_points": talking,
                    "questions_to_ask": ask,
                    "ai_generated": True,
                    "model": model,
                }

    # Deterministic fallback
    talking: List[str] = []
    for p in projects[:2]:
        tech = f" ({p.get('technologies')})" if p.get("technologies") else ""
        desc = (p.get("description") or "").strip()[:140]
        talking.append(f"{p.get('name')}{tech}: {desc}" if desc else f"{p.get('name')}{tech}")
    for e in experiences[:1]:
        talking.append(f"{e.get('position')} at {e.get('company')}: highlight scope, ownership, and outcomes.")
    if not talking:
        talking.append(f"Prepare a crisp 60-second walkthrough of your strongest hands-on project for {company}.")

    return {
        "summary": f"Focused interview prep for {position} at {company}, anchored in your real background and submitted answers.",
        "likely_questions": [
            f"Walk me through your best project and how it applies to {position} at {company}.",
            "Tell me about a tough technical or execution bottleneck you resolved.",
            f"Why {company}, and what drew you to this {position} role?",
        ],
        "project_talking_points": talking[:3],
        "questions_to_ask": [
            f"What does success look like in the first 90 days for this {position} role?",
            "How does the team ship, review work, and measure impact?",
        ],
        "ai_generated": False,
        "model": "rule-based",
    }
