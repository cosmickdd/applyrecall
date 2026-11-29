from pydantic import BaseModel, Field
from typing import Optional, List, Dict, Any

# Profile Schemas
class ProfileBase(BaseModel):
    full_name: Optional[str] = None
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    city: Optional[str] = None
    country: Optional[str] = None
    college: Optional[str] = None
    degree: Optional[str] = None
    branch: Optional[str] = None
    graduation_year: Optional[str] = None
    linkedin_url: Optional[str] = None
    portfolio_url: Optional[str] = None
    github_url: Optional[str] = None
    summary: Optional[str] = None
    timezone: Optional[str] = "UTC"

class ProfileUpdate(ProfileBase):
    pass

class ProfileResponse(ProfileBase):
    id: str
    user_id: str
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

class ExperienceCreate(BaseModel):
    company: str
    position: str
    description: Optional[str] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    is_current: Optional[bool] = False

class ExperienceResponse(ExperienceCreate):
    id: str
    user_id: str
    created_at: Optional[str] = None

class ProjectCreate(BaseModel):
    name: str
    description: Optional[str] = None
    project_url: Optional[str] = None
    technologies: Optional[str] = None

class ProjectResponse(ProjectCreate):
    id: str
    user_id: str
    created_at: Optional[str] = None

# Answer Schemas
class AnswerCreate(BaseModel):
    question: str
    answer: str
    scope: str = Field(..., pattern="^(general|company|application)$")
    company: Optional[str] = None
    role: Optional[str] = None
    tags: Optional[str] = None

class AnswerUpdate(BaseModel):
    question: Optional[str] = None
    answer: Optional[str] = None
    scope: Optional[str] = None
    company: Optional[str] = None
    role: Optional[str] = None
    tags: Optional[str] = None

class AnswerResponse(BaseModel):
    id: str
    user_id: str
    question: str
    answer: str
    scope: str
    company: Optional[str] = None
    role: Optional[str] = None
    tags: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    last_used_at: Optional[str] = None

class AnswerMatchRequest(BaseModel):
    question: str
    company: Optional[str] = None
    role: Optional[str] = None

class AnswerMatchResponse(BaseModel):
    matched: bool
    answer: Optional[AnswerResponse] = None
    confidence: float = 0.0
    match_type: str = "none"  # "exact", "keyword", "fuzzy", "none"
    explanation: Optional[str] = None

# Application Schemas
class ApplicationCreate(BaseModel):
    company: str
    position: str
    job_url: Optional[str] = None
    source: Optional[str] = None
    description: Optional[str] = None
    location: Optional[str] = None
    employment_type: Optional[str] = None
    status: Optional[str] = "Saved"
    applied_at: Optional[str] = None
    hr_email: Optional[str] = None
    notes: Optional[str] = None

class ApplicationUpdate(BaseModel):
    company: Optional[str] = None
    position: Optional[str] = None
    job_url: Optional[str] = None
    source: Optional[str] = None
    description: Optional[str] = None
    location: Optional[str] = None
    employment_type: Optional[str] = None
    status: Optional[str] = None
    applied_at: Optional[str] = None
    hr_email: Optional[str] = None
    notes: Optional[str] = None

class ApplicationResponse(BaseModel):
    id: str
    user_id: str
    company: str
    position: str
    job_url: Optional[str] = None
    source: Optional[str] = None
    description: Optional[str] = None
    location: Optional[str] = None
    employment_type: Optional[str] = None
    status: str
    applied_at: Optional[str] = None
    hr_email: Optional[str] = None
    notes: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

class ApplicationAnswerCreate(BaseModel):
    question: str
    answer: str
    source_answer_id: Optional[str] = None

class ApplicationAnswerResponse(BaseModel):
    id: str
    user_id: str
    application_id: str
    question: str
    answer: str
    source_answer_id: Optional[str] = None
    created_at: str

class ExtractedContact(BaseModel):
    email: Optional[str] = None
    name: Optional[str] = None
    title: Optional[str] = None
    kind: Optional[str] = None
    linkedin_url: Optional[str] = None

class ConfirmAppliedRequest(BaseModel):
    applied_at: Optional[str] = None
    create_reminder: bool = True
    reminder_days: int = 7
    used_answers: Optional[List[ApplicationAnswerCreate]] = None
    hr_email: Optional[str] = None
    contacts: Optional[List[ExtractedContact]] = None
    followup_first_days: Optional[int] = None

class ApplicationEventCreate(BaseModel):
    event_type: str
    previous_value: Optional[str] = None
    new_value: Optional[str] = None
    description: Optional[str] = None

class ApplicationEventResponse(BaseModel):
    id: str
    user_id: str
    application_id: str
    event_type: str
    previous_value: Optional[str] = None
    new_value: Optional[str] = None
    description: Optional[str] = None
    created_at: str

# Reminder Schemas
class ReminderCreate(BaseModel):
    application_id: str
    reminder_at: str
    type: Optional[str] = "follow_up"

class ReminderUpdate(BaseModel):
    reminder_at: Optional[str] = None
    status: Optional[str] = None

class ReminderResponse(BaseModel):
    id: str
    user_id: str
    application_id: str
    reminder_at: str
    type: str
    status: str
    sent_at: Optional[str] = None
    attempts: Optional[int] = 0
    error_message: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    company: Optional[str] = None
    position: Optional[str] = None
    outreach_id: Optional[str] = None
    outreach_kind: Optional[str] = None
    contact_email: Optional[str] = None

# Follow-up Email Schemas
class FollowUpDraftRequest(BaseModel):
    recipient_name: Optional[str] = "Hiring Team"
    hr_email: Optional[str] = None
    notes: Optional[str] = None

class FollowUpDraftResponse(BaseModel):
    subject: str
    body: str
    recipient_email: Optional[str] = None
    mailto_url: str
    gmail_url: str

# Contact Schemas
class ContactCreate(BaseModel):
    company: str
    name: Optional[str] = None
    title: Optional[str] = None
    email: Optional[str] = None
    linkedin_url: Optional[str] = None
    kind: Optional[str] = None
    notes: Optional[str] = None

class ContactUpdate(BaseModel):
    company: Optional[str] = None
    name: Optional[str] = None
    title: Optional[str] = None
    email: Optional[str] = None
    linkedin_url: Optional[str] = None
    kind: Optional[str] = None
    notes: Optional[str] = None

class ContactMoveRequest(BaseModel):
    company: str

class ContactResponse(BaseModel):
    id: str
    user_id: str
    company: str
    name: Optional[str] = None
    title: Optional[str] = None
    email: Optional[str] = None
    linkedin_url: Optional[str] = None
    kind: Optional[str] = None
    source: Optional[str] = None
    notes: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None

class ContactExtractRequest(BaseModel):
    company: str
    application_id: Optional[str] = None
    source: Optional[str] = "extension"
    contacts: List[ExtractedContact] = []

# Follow-up Autopilot Schemas
class OutreachDraftUpdate(BaseModel):
    subject: Optional[str] = None
    body: Optional[str] = None

class OutreachPreviewRequest(BaseModel):
    application_id: str
    kind: str = "follow_up"
    contact_id: Optional[str] = None
    notes: Optional[str] = None

class OutreachContactRequest(BaseModel):
    application_id: str
    email: str
    name: Optional[str] = None
    kind: Optional[str] = None
    outreach_id: Optional[str] = None

# Pairing Schemas
class GeneratePairingCodeRequest(BaseModel):
    device_type: str = Field(..., pattern="^(extension|telegram)$")

class GeneratePairingCodeResponse(BaseModel):
    code: str
    device_type: str
    expires_at: str

class VerifyPairingCodeRequest(BaseModel):
    code: str
    device_type: str = Field(..., pattern="^(extension|telegram)$")
    chat_id: Optional[str] = None
    device_name: Optional[str] = None

class VerifyPairingCodeResponse(BaseModel):
    success: bool
    user_id: str
    token: str
    message: str
    profile: Optional[Dict[str, Any]] = None

# Device Connection Schemas
class DeviceConnectionResponse(BaseModel):
    id: str
    device_type: str
    device_name: Optional[str] = None
    is_active: bool | int
    created_at: Optional[str] = None
    last_used_at: Optional[str] = None

# Dashboard Schemas
class DashboardSummaryResponse(BaseModel):
    total_applications: int
    awaiting_response: int
    interviews: int
    follow_ups_due: int
    pipeline: Dict[str, int]
    telegram_connected: bool
    extension_connected: bool
    outreach_scheduled: int = 0
    contacts_count: int = 0
    plan: str = "free"
    ai_credits_used: int = 0
    ai_credits_limit: Optional[int] = 10
    ai_credits_remaining: Optional[int] = 10


class StarterAnswerItem(BaseModel):
    question: str
    answer: str
    tags: Optional[str] = "resume-starter"


class ResumeOnboardRequest(BaseModel):
    fields: Dict[str, Optional[str]] = Field(default_factory=dict)
    overwrite: bool = False
    experiences: List[ExperienceCreate] = Field(default_factory=list)
    projects: List[ProjectCreate] = Field(default_factory=list)
    starter_answers: List[StarterAnswerItem] = Field(default_factory=list)


class AnswerTailorRequest(BaseModel):
    question: str
    company: Optional[str] = None
    role: Optional[str] = None
    job_description: Optional[str] = None
    max_chars: Optional[int] = None
    max_words: Optional[int] = None


class AnswerTailorResponse(BaseModel):
    tailored: bool
    answer: Optional[str] = None
    matched_answer_id: Optional[str] = None
    mode: str = "none"  # "recalled", "adapted", "drafted", "none"
    ai_generated: bool = False
    model: str = "none"
    explanation: Optional[str] = None


class AnswerLearnRequest(BaseModel):
    question: str
    answer: str
    company: Optional[str] = None
    role: Optional[str] = None
    tags: Optional[str] = "learned"


class FieldMapRequest(BaseModel):
    labels: List[str] = Field(default_factory=list)


class FieldMapResponse(BaseModel):
    mappings: Dict[str, str] = Field(default_factory=dict)
    ai_enhanced: bool = False
    model: str = "rule-based"


class FitCheckRequest(BaseModel):
    company: str
    position: Optional[str] = None
    job_description: Optional[str] = None
    location: Optional[str] = None


class FitCheckResponse(BaseModel):
    fit_score: int
    verdict: str
    match_summary: str
    top_projects: List[str] = Field(default_factory=list)
    matched_skills: List[str] = Field(default_factory=list)
    gap_to_address: str = ""
    ai_generated: bool = False
    model: str = "rule-based"


class InterviewPrepResponse(BaseModel):
    application_id: str
    company: str
    position: str
    summary: str
    likely_questions: List[str] = Field(default_factory=list)
    project_talking_points: List[str] = Field(default_factory=list)
    questions_to_ask: List[str] = Field(default_factory=list)
    ai_generated: bool = False
    model: str = "rule-based"
    telegram_sent: bool = False


class UsageEventResponse(BaseModel):
    id: str
    feature: str
    ai_generated: bool = False
    model: Optional[str] = None
    credits_charged: int = 0
    created_at: Optional[str] = None


class BillingStatusResponse(BaseModel):
    plan: str
    is_pro: bool
    plan_expires_at: Optional[str] = None
    ai_credits_used: int
    ai_credits_limit: Optional[int] = None
    ai_credits_remaining: Optional[int] = None
    ai_credits_reset_at: Optional[str] = None
    resume_imports_used: int
    resume_imports_limit: Optional[int] = None
    resume_imports_remaining: Optional[int] = None
    upi_id: Optional[str] = None
    upi_merchant_name: str = "ApplyRecall"
    support_whatsapp: Optional[str] = None
    recent_usage: List[UsageEventResponse] = Field(default_factory=list)


class PassRequestPayload(BaseModel):
    tier: str = Field(..., pattern="^(micro_49|season_149|quarter_349)$")
    utr: Optional[str] = None
    contact: Optional[str] = None


class PassRequestResponse(BaseModel):
    submitted: bool
    tier: str
    amount_inr: int
    message: str
