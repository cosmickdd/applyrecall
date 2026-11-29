from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from typing import Dict, Any, List
from app.database import get_db, now_iso, new_uuid, db_transaction
from app.routers.auth import get_current_user_id, ensure_profile_exists
from app.services import ai, usage_service
from app.services.resume_parser import (
    FIELD_ORDER,
    MAX_RESUME_BYTES,
    extract_resume_text,
    parse_resume_with_ai_fallback,
)
from app.models.schemas import (
    ProfileUpdate,
    ProfileResponse,
    ExperienceCreate,
    ExperienceResponse,
    ProjectCreate,
    ProjectResponse,
    ResumeOnboardRequest,
    FieldMapRequest,
    FieldMapResponse,
)

router = APIRouter(prefix="/profile", tags=["profile"])

@router.get("", response_model=Dict[str, Any])
async def get_profile(user_id: str = Depends(get_current_user_id), conn = Depends(get_db)):
    """Retrieves the complete profile, experiences, and projects for the student."""
    await ensure_profile_exists(conn, user_id)
    cursor = await conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,))
    p_row = await cursor.fetchone()
    if not p_row:
        raise HTTPException(status_code=404, detail="Profile not found.")
        
    profile = dict(p_row)
    
    # Get experiences
    cursor_exp = await conn.execute(
        "SELECT * FROM experiences WHERE user_id = ? ORDER BY start_date DESC",
        (user_id,)
    )
    exp_rows = await cursor_exp.fetchall()
    experiences = [dict(r) for r in exp_rows]
    
    # Get projects
    cursor_proj = await conn.execute(
        "SELECT * FROM projects WHERE user_id = ? ORDER BY created_at DESC",
        (user_id,)
    )
    proj_rows = await cursor_proj.fetchall()
    projects = [dict(r) for r in proj_rows]
    
    return {
        "profile": profile,
        "experiences": experiences,
        "projects": projects
    }

@router.patch("", response_model=Dict[str, Any])
async def update_profile(
    req: ProfileUpdate,
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db)
):
    """Updates student profile fields."""
    await ensure_profile_exists(conn, user_id)
    cursor = await conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,))
    existing = await cursor.fetchone()
    if not existing:
        raise HTTPException(status_code=404, detail="Profile not found.")
        
    update_data = req.model_dump(exclude_unset=True)
    if not update_data:
        return {"profile": dict(existing), "message": "No changes provided"}
        
    update_data["updated_at"] = now_iso()
    
    # Auto compute full_name if first_name / last_name provided
    if "first_name" in update_data or "last_name" in update_data:
        fn = update_data.get("first_name", existing["first_name"] or "")
        ln = update_data.get("last_name", existing["last_name"] or "")
        update_data["full_name"] = f"{fn} {ln}".strip()

    fields = [f"{k} = ?" for k in update_data.keys()]
    values = list(update_data.values())
    values.append(user_id)
    
    query = f"UPDATE profiles SET {', '.join(fields)} WHERE user_id = ?"
    await conn.execute(query, values)
    await conn.commit()
    
    cursor = await conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,))
    updated_row = await cursor.fetchone()
    return {"profile": dict(updated_row), "message": "Profile updated successfully."}

@router.post("/resume-autofill", response_model=Dict[str, Any])
async def resume_autofill(
    file: UploadFile = File(...),
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Reads an uploaded resume and returns the profile fields found in it.

    The dashboard uses the response to prefill the profile form, so students do not
    have to retype details that every application asks for anyway.
    """
    data = await file.read()
    if len(data) > MAX_RESUME_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Resume is larger than 5 MB. Please upload a smaller file."
        )

    try:
        text = extract_resume_text(file.filename or "", data)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    if len(text.strip()) < 20:
        raise HTTPException(
            status_code=400,
            detail="We could not read any text from that resume. If it is a scanned PDF, upload a text-based PDF, DOCX, or TXT file instead."
        )

    await usage_service.consume_ai_credit(conn, user_id, feature="resume_import", raise_http=True)
    parsed = await parse_resume_with_ai_fallback(text)
    return {
        "fields": parsed["fields"],
        "detected_fields": parsed["detected_fields"],
        "experiences": parsed["experiences"],
        "projects": parsed["projects"],
        "starter_answers": parsed["starter_answers"],
        "ai_enhanced": parsed["ai_enhanced"],
        "model": parsed["model"],
        "source_filename": file.filename,
    }


@router.post("/resume-onboard", response_model=Dict[str, Any])
async def resume_onboard(
    req: ResumeOnboardRequest,
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db),
):
    """Saves parsed profile fields, experiences, projects, and starter answers in one atomic pass."""
    await ensure_profile_exists(conn, user_id)
    now = now_iso()

    fields_updated = 0
    experiences_added = 0
    projects_added = 0
    answers_added = 0

    async with db_transaction(conn):
        cursor = await conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,))
        existing_row = await cursor.fetchone()
        existing_profile = dict(existing_row) if existing_row else {}

        update_data: Dict[str, Any] = {}
        for key, raw_val in (req.fields or {}).items():
            if key not in FIELD_ORDER:
                continue
            val = (raw_val or "").strip()
            if not val:
                continue
            current = str(existing_profile.get(key) or "").strip()
            if req.overwrite or not current:
                update_data[key] = val
                fields_updated += 1

        if update_data:
            fn = update_data.get("first_name", existing_profile.get("first_name") or "")
            ln = update_data.get("last_name", existing_profile.get("last_name") or "")
            full_name = f"{fn} {ln}".strip()
            if full_name:
                update_data["full_name"] = full_name
            update_data["updated_at"] = now
            cols = [f"{k} = ?" for k in update_data.keys()]
            vals = list(update_data.values()) + [user_id]
            await conn.execute(f"UPDATE profiles SET {', '.join(cols)} WHERE user_id = ?", vals)

        exp_rows = await (await conn.execute(
            "SELECT company, position FROM experiences WHERE user_id = ?", (user_id,)
        )).fetchall()
        seen_exp = {(str(r["company"]).strip().lower(), str(r["position"]).strip().lower()) for r in exp_rows}
        for exp in req.experiences[:10]:
            comp = exp.company.strip()
            pos = exp.position.strip()
            if not comp or not pos or (comp.lower(), pos.lower()) in seen_exp:
                continue
            seen_exp.add((comp.lower(), pos.lower()))
            await conn.execute(
                """INSERT INTO experiences (id, user_id, company, position, description, start_date, end_date, is_current, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (new_uuid(), user_id, comp, pos, exp.description, exp.start_date, exp.end_date, bool(exp.is_current), now),
            )
            experiences_added += 1

        proj_rows = await (await conn.execute(
            "SELECT name FROM projects WHERE user_id = ?", (user_id,)
        )).fetchall()
        seen_proj = {str(r["name"]).strip().lower() for r in proj_rows}
        for proj in req.projects[:10]:
            name = proj.name.strip()
            if not name or name.lower() in seen_proj:
                continue
            seen_proj.add(name.lower())
            await conn.execute(
                """INSERT INTO projects (id, user_id, name, description, project_url, technologies, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?)""",
                (new_uuid(), user_id, name, proj.description, proj.project_url, proj.technologies, now),
            )
            projects_added += 1

        ans_rows = await (await conn.execute(
            "SELECT question FROM answers WHERE user_id = ?", (user_id,)
        )).fetchall()
        seen_ans = {str(r["question"]).strip().lower() for r in ans_rows}
        for item in req.starter_answers[:5]:
            q = item.question.strip()
            a = item.answer.strip()
            if not q or not a or q.lower() in seen_ans:
                continue
            seen_ans.add(q.lower())
            await conn.execute(
                """INSERT INTO answers (id, user_id, question, answer, scope, company, role, tags, created_at, updated_at, last_used_at)
                   VALUES (?, ?, ?, ?, 'general', NULL, NULL, ?, ?, ?, ?)""",
                (new_uuid(), user_id, q, a, (item.tags or "resume-starter").strip(), now, now, now),
            )
            answers_added += 1

    full_profile = await get_profile(user_id=user_id, conn=conn)
    return {
        "fields_updated": fields_updated,
        "experiences_added": experiences_added,
        "projects_added": projects_added,
        "answers_added": answers_added,
        **full_profile,
    }


def _rule_based_field_map(labels: List[str]) -> Dict[str, str]:
    rules = (
        (("first name", "given name", "forename"), "first_name"),
        (("last name", "family name", "surname"), "last_name"),
        (("full name", "your name", "candidate name", "applicant name"), "full_name"),
        (("email", "e-mail"), "email"),
        (("phone", "mobile", "contact number", "whatsapp"), "phone"),
        (("current location", "current city", "base location", "hometown", "city"), "city"),
        (("country", "nationality"), "country"),
        (("university", "college", "institute", "school", "alma mater"), "college"),
        (("degree", "qualification", "highest education"), "degree"),
        (("major", "branch", "stream", "specialization", "discipline"), "branch"),
        (("graduation", "passing year", "passout", "batch"), "graduation_year"),
        (("linkedin",), "linkedin_url"),
        (("github", "git hub"), "github_url"),
        (("portfolio", "personal site", "website", "blog"), "portfolio_url"),
    )
    mapped: Dict[str, str] = {}
    for raw in labels:
        lbl = (raw or "").strip()
        low = lbl.lower()
        if not low:
            continue
        for needles, key in rules:
            if any(n in low for n in needles):
                mapped[lbl] = key
                break
    return mapped


@router.post("/map-fields", response_model=FieldMapResponse)
async def map_unknown_form_fields(
    req: FieldMapRequest,
    user_id: str = Depends(get_current_user_id),
    conn=Depends(get_db),
):
    """Maps unfamiliar ATS field labels to standard ApplyRecall profile keys."""
    labels = [str(l).strip()[:120] for l in (req.labels or []) if str(l).strip()][:25]
    if not labels:
        return FieldMapResponse(mappings={}, ai_enhanced=False, model="rule-based")

    rule_map = _rule_based_field_map(labels)
    remaining = [lbl for lbl in labels if lbl not in rule_map]

    if remaining and ai.is_configured():
        allowed, _ = await usage_service.consume_ai_credit(
            conn, user_id, feature="map_fields", raise_http=False
        )
        if allowed:
            ai_res = await ai.map_unknown_fields_with_ai(remaining)
            if ai_res:
                ai_map, model_used = ai_res
                valid_keys = set(FIELD_ORDER) | {"full_name"}
                clean_ai = {k: v for k, v in ai_map.items() if v in valid_keys}
                merged = {**rule_map, **clean_ai}
                return FieldMapResponse(mappings=merged, ai_enhanced=True, model=model_used)

    return FieldMapResponse(mappings=rule_map, ai_enhanced=False, model="rule-based")

@router.post("/experiences", response_model=ExperienceResponse)
async def add_experience(
    req: ExperienceCreate,
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db)
):
    """Adds a new work or internship experience."""
    await ensure_profile_exists(conn, user_id)
    exp_id = new_uuid()
    now = now_iso()
    await conn.execute("""
    INSERT INTO experiences (id, user_id, company, position, description, start_date, end_date, is_current, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        exp_id, user_id, req.company, req.position, req.description,
        req.start_date, req.end_date, bool(req.is_current), now
    ))
    await conn.commit()
    
    return ExperienceResponse(
        id=exp_id,
        user_id=user_id,
        company=req.company,
        position=req.position,
        description=req.description,
        start_date=req.start_date,
        end_date=req.end_date,
        is_current=req.is_current,
        created_at=now
    )

@router.delete("/experiences/{exp_id}")
async def delete_experience(
    exp_id: str,
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db)
):
    """Removes an experience entry."""
    await conn.execute("DELETE FROM experiences WHERE id = ? AND user_id = ?", (exp_id, user_id))
    await conn.commit()
    return {"success": True, "message": "Experience deleted."}

@router.post("/projects", response_model=ProjectResponse)
async def add_project(
    req: ProjectCreate,
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db)
):
    """Adds a project entry."""
    await ensure_profile_exists(conn, user_id)
    proj_id = new_uuid()
    now = now_iso()
    await conn.execute("""
    INSERT INTO projects (id, user_id, name, description, project_url, technologies, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (proj_id, user_id, req.name, req.description, req.project_url, req.technologies, now))
    await conn.commit()
    
    return ProjectResponse(
        id=proj_id,
        user_id=user_id,
        name=req.name,
        description=req.description,
        project_url=req.project_url,
        technologies=req.technologies,
        created_at=now
    )

@router.delete("/projects/{proj_id}")
async def delete_project(
    proj_id: str,
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db)
):
    """Removes a project entry."""
    await conn.execute("DELETE FROM projects WHERE id = ? AND user_id = ?", (proj_id, user_id))
    await conn.commit()
    return {"success": True, "message": "Project deleted."}

@router.get("/export")
async def export_all_user_data(
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db)
):
    """Exports all student data (profile, answers, applications, reminders, events)."""
    p = await conn.execute("SELECT * FROM profiles WHERE user_id = ?", (user_id,))
    profile = await p.fetchone()
    
    ans = await conn.execute("SELECT * FROM answers WHERE user_id = ?", (user_id,))
    answers = [dict(r) for r in await ans.fetchall()]
    
    apps = await conn.execute("SELECT * FROM applications WHERE user_id = ?", (user_id,))
    applications = [dict(r) for r in await apps.fetchall()]
    
    rems = await conn.execute("SELECT * FROM reminders WHERE user_id = ?", (user_id,))
    reminders = [dict(r) for r in await rems.fetchall()]
    
    evts = await conn.execute("SELECT * FROM application_events WHERE user_id = ?", (user_id,))
    events = [dict(r) for r in await evts.fetchall()]
    
    return {
        "exported_at": now_iso(),
        "user_id": user_id,
        "profile": dict(profile) if profile else None,
        "answers": answers,
        "applications": applications,
        "reminders": reminders,
        "events": events
    }

@router.delete("/account")
async def delete_account(
    user_id: str = Depends(get_current_user_id),
    conn = Depends(get_db)
):
    """Deletes all user records permanently."""
    await conn.execute("DELETE FROM profiles WHERE user_id = ?", (user_id,))
    await conn.commit()
    return {"success": True, "message": "Account and all associated records deleted."}
