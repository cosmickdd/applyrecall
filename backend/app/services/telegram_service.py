import hashlib
import html
import re
import httpx
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, Optional, List, Tuple
from app.config import settings
from app.database import now_iso, new_uuid, db_transaction
from app.services import outreach as outreach_service

TELEGRAM_API_BASE = "https://api.telegram.org/bot"

class TelegramSendResult(tuple):
    """
    Subclasses 2-tuple (success, detail) so existing code:
      sent, detail = await send_telegram_message(...)
    continues to work without any modification, while also exposing:
      result.retryable
      result.message_id
    """
    def __new__(cls, success: bool, detail: str, retryable: bool = False, message_id: Optional[int] = None):
        instance = super(TelegramSendResult, cls).__new__(cls, (success, detail))
        instance.success = success
        instance.detail = detail
        instance.retryable = retryable
        instance.message_id = message_id
        return instance


async def send_telegram_message(
    chat_id: str,
    text: str,
    reply_markup: Optional[Dict[str, Any]] = None,
    parse_mode: Optional[str] = "HTML"
) -> TelegramSendResult:
    """
    Sends a message via the official Telegram Bot API.
    Returns TelegramSendResult (subclasses tuple: (success: bool, detail: str)).
    Never simulates success when token is missing.
    Correctly classifies errors into retryable (429, 5xx, timeout) vs non-retryable (400, 401, 403).
    """
    if not settings.TELEGRAM_BOT_TOKEN:
        return TelegramSendResult(False, "TELEGRAM_BOT_TOKEN is not configured on the server.", retryable=False)

    if not chat_id or not str(chat_id).strip():
        return TelegramSendResult(False, "Missing recipient chat_id.", retryable=False)
        
    url = f"{TELEGRAM_API_BASE}{settings.TELEGRAM_BOT_TOKEN}/sendMessage"
    payload = {
        "chat_id": str(chat_id),
        "text": text,
        "parse_mode": parse_mode
    }
    if reply_markup:
        payload["reply_markup"] = reply_markup
        
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(url, json=payload)
            data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
            
            if resp.status_code == 200 and data.get("ok") is True:
                msg_id = data.get("result", {}).get("message_id")
                return TelegramSendResult(True, "Message delivered successfully.", retryable=False, message_id=msg_id)
            
            error_desc = data.get("description", f"Telegram API error {resp.status_code}")
            
            # Rate limited or server errors are retryable
            if resp.status_code == 429 or resp.status_code in (500, 502, 503, 504):
                return TelegramSendResult(False, f"Telegram API error {resp.status_code}: {error_desc}", retryable=True)
                
            # Client errors (400 bad request, 401 unauthorized, 403 bot blocked) are NOT retryable
            return TelegramSendResult(False, f"Telegram API error {resp.status_code}: {error_desc}", retryable=False)
    except (httpx.TimeoutException, httpx.NetworkError, httpx.ConnectError) as e:
        return TelegramSendResult(False, f"Telegram network error: {str(e)}", retryable=True)
    except Exception as e:
        return TelegramSendResult(False, f"Telegram unexpected error: {str(e)}", retryable=False)

async def get_user_by_chat_id(conn, chat_id: str) -> Optional[str]:
    cursor = await conn.execute(
        "SELECT user_id FROM telegram_connections WHERE chat_id = ? AND is_active = TRUE",
        (str(chat_id),)
    )
    row = await cursor.fetchone()
    return str(row["user_id"]) if row else None

KIND_LABELS = {
    "follow_up": "first follow-up",
    "nudge": "second nudge",
    "referral_ask": "referral ask",
    "graceful_close": "final note",
    "thank_you": "thank you",
}


def _format_draft(company: str, position: str, draft: Dict[str, Any]) -> str:
    label = "Gemini draft" if draft.get("ai_generated") else "Draft"
    recipient = draft.get("recipient_email") or "no contact email yet"
    return (
        f"✉️ <b>{label} for {html.escape(company)} ({html.escape(position or '')})</b>\n"
        f"To: {html.escape(str(recipient))}\n\n"
        f"<b>Subject:</b> {html.escape(draft['subject'])}\n\n"
        f"<code>{html.escape(draft['body'])}</code>\n\n"
        f"<i>Nothing is sent automatically. Paste it into your mail client, then mark it sent in the dashboard.</i>"
    )


async def answer_callback_query(callback_query_id: str, text: Optional[str] = None) -> bool:
    """Stops Telegram's button spinner after an inline-keyboard tap."""
    if not settings.TELEGRAM_BOT_TOKEN or not callback_query_id:
        return False
    url = f"{TELEGRAM_API_BASE}{settings.TELEGRAM_BOT_TOKEN}/answerCallbackQuery"
    payload: Dict[str, Any] = {"callback_query_id": callback_query_id}
    if text:
        payload["text"] = text[:200]
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            await client.post(url, json=payload)
        return True
    except Exception:
        return False


async def handle_telegram_callback(conn, chat_id: str, data: str) -> str:
    """Handles the inline buttons on follow-up reminders."""
    user_id = await get_user_by_chat_id(conn, chat_id)
    if not user_id:
        return "🔒 Link your account first: open Settings → Telegram and send /link CODE."
    if hasattr(conn, "set_session_user"):
        await conn.set_session_user(user_id)

    action, _, outreach_id = (data or "").partition(":")
    if action not in {"draft", "sent", "snooze"} or not outreach_id:
        return "That button is out of date."

    step = await outreach_service.get_outreach(conn, user_id, outreach_id)
    if not step:
        return "That follow-up is no longer available."

    if action == "draft":
        draft = await outreach_service.draft_step(conn, user_id, outreach_id)
        if not draft:
            return "Could not draft that follow-up."
        return _format_draft(step["company"], step["position"], draft)

    if action == "sent":
        await outreach_service.mark_sent(conn, user_id, outreach_id)
        remaining = [
            item for item in await outreach_service.list_outreach(conn, user_id, "scheduled")
            if str(item["application_id"]) == str(step["application_id"])
        ]
        nxt = ""
        if remaining:
            nxt = f"\nNext step: {KIND_LABELS.get(remaining[0]['kind'], remaining[0]['kind'])} on {str(remaining[0].get('due_at') or '')[:10]}"
        return f"✅ Marked sent for <b>{html.escape(step['company'])}</b>.{nxt}"

    await outreach_service.snooze_step(conn, user_id, outreach_id, days=3)
    return f"⏰ Snoozed the <b>{html.escape(step['company'])}</b> follow-up by 3 days."


async def handle_telegram_text(conn, chat_id: str, text: str) -> str:
    """
    Parses and handles Telegram conversational commands and queries.
    Friendly, short, informative and direct.
    Enforces authenticated user RLS context for all student queries and updates.
    """
    clean_text = text.strip()
    user_id = await get_user_by_chat_id(conn, chat_id)
    if user_id and hasattr(conn, "set_session_user"):
        await conn.set_session_user(user_id)
    
    # 1. Unauthenticated commands
    if clean_text.startswith("/start"):
        if user_id:
            return (
                "👋 <b>Welcome back to ApplyRecall!</b>\n\n"
                "Your account is connected. You can ask me:\n"
                "• <i>\"What's happening with my applications?\"</i>\n"
                "• <i>\"Any update from Acme?\"</i>\n"
                "• <i>\"Update Acme to interview\"</i>\n"
                "• <i>\"Draft a follow-up for Acme\"</i>\n"
                "• <i>\"Show my follow-ups\"</i>\n"
                "• <i>\"Show my interviews\"</i>"
            )
        return (
            "👋 <b>Welcome to ApplyRecall!</b>\n\n"
            "I'm your personal job application assistant.\n\n"
            "To connect your account, open your ApplyRecall dashboard settings, "
            "generate a one-time Telegram pairing code, and send it here:\n\n"
            "<code>/link YOUR_CODE</code>"
        )
        
    if clean_text.startswith("/help"):
        return (
            "📌 <b>ApplyRecall Bot Commands</b>\n\n"
            "/summary - Application status overview\n"
            "/applications - List all active applications\n"
            "/reminders - Check pending follow-up reminders\n"
            "/followups - Your follow-up queue\n"
            "/contacts [company] - People you can email\n"
            "/addcontact Company | Name | email | kind\n"
            "/referral Company - Draft a referral ask\n"
            "/link &lt;code&gt; - Connect your dashboard account\n\n"
            "<b>Conversational actions:</b>\n"
            "• <i>\"Any update from [Company]?\"</i>\n"
            "• <i>\"Update [Company] to [Status]\"</i>\n"
            "• <i>\"Draft a follow-up for [Company]\"</i>\n"
            "• <i>\"Remind me about [Company] tomorrow\"</i>"
        )

    if clean_text.startswith("/link"):
        parts = clean_text.split()
        if len(parts) < 2:
            return "Please provide your one-time code: <code>/link YOUR_CODE</code>"
        code = parts[1].strip().upper()
        code_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()
        
        # Verify code using the hash atomically
        cursor = await conn.execute(
            "SELECT id, user_id, expires_at, used_at FROM pairing_codes WHERE code_hash = ? AND device_type = 'telegram' AND used_at IS NULL",
            (code_hash,)
        )
        pairing = await cursor.fetchone()

        if not pairing:
            return "❌ Invalid or unrecognized code. Please generate a new pairing code from your Dashboard Settings."
            
        now_dt = datetime.now(timezone.utc)
        expires_dt = datetime.fromisoformat(pairing["expires_at"].replace("Z", "+00:00"))
        if now_dt > expires_dt:
            return "⚠️ This pairing code has expired. Please generate a new one from your dashboard."
            
        matched_user_id = str(pairing["user_id"])
        if hasattr(conn, "set_session_user"):
            await conn.set_session_user(matched_user_id)
        now = now_iso()
        
        # Mark code used atomically and bind telegram connection in a single transaction
        async with db_transaction(conn):
            result = await conn.execute(
                "UPDATE pairing_codes SET used_at = ? WHERE id = ? AND used_at IS NULL",
                (now, pairing["id"])
            )
            if result.rowcount == 0:
                return "❌ This code has already been used. Please generate a fresh code from your dashboard."
            
            # Insert or update telegram connection
            await conn.execute("""
            INSERT INTO telegram_connections (id, user_id, chat_id, connected_at, is_active)
            VALUES (?, ?, ?, ?, TRUE)
            ON CONFLICT(chat_id) DO UPDATE SET user_id = excluded.user_id, is_active = TRUE, connected_at = excluded.connected_at;
            """, (new_uuid(), matched_user_id, str(chat_id), now))
        
        return "✅ <b>Account successfully linked!</b>\nApplyRecall is now connected to your personal application memory."

    # If user is not linked, reject other commands
    if not user_id:
        return (
            "🔒 Your Telegram is not yet linked to an ApplyRecall account.\n\n"
            "Generate a code from your <b>Web Dashboard > Settings</b> and send:\n"
            "<code>/link YOUR_CODE</code>"
        )

    # 2. Summary request
    lower_text = clean_text.lower()
    if clean_text.startswith("/summary") or "what's happening" in lower_text or "summary" in lower_text or "pending" in lower_text or "how many" in lower_text:
        cursor = await conn.execute(
            "SELECT status, count(*) as count FROM applications WHERE user_id = ? GROUP BY status",
            (user_id,)
        )
        rows = await cursor.fetchall()
        counts = {r["status"]: r["count"] for r in rows}
        total = sum(counts.values())
        
        awaiting = counts.get("Applied", 0) + counts.get("Saved", 0)
        interviews = counts.get("Interview", 0)
        rejected = counts.get("Rejected", 0)
        offers = counts.get("Offer", 0)
        
        # Pending reminders
        now_time = now_iso()
        cursor = await conn.execute(
            "SELECT count(*) as due_count FROM reminders WHERE user_id = ? AND status = 'pending' AND reminder_at <= ?",
            (user_id, now_time)
        )
        due_row = await cursor.fetchone()
        due_followups = due_row["due_count"] if due_row else 0
        
        return (
            f"Here's your current application summary.\n\n"
            f"<b>{total}</b> applications tracked.\n\n"
            f"• <b>{awaiting}</b> awaiting responses\n"
            f"• <b>{interviews}</b> interviews\n"
            f"• <b>{rejected}</b> rejected\n"
            f"• <b>{offers}</b> offers\n\n"
            f"You have <b>{due_followups}</b> follow-ups due."
        )

    # 3. List applications
    if clean_text.startswith("/applications") or "what applications" in lower_text or "list applications" in lower_text:
        cursor = await conn.execute(
            "SELECT company, position, status, applied_at FROM applications WHERE user_id = ? ORDER BY created_at DESC LIMIT 10",
            (user_id,)
        )
        apps = await cursor.fetchall()
        if not apps:
            return "You haven't saved any applications yet. Open a job in Chrome to save one!"
            
        lines = ["<b>Your recent applications:</b>\n"]
        for a in apps:
            lines.append(f"• <b>{a['company']}</b> — {a['position']} (<i>{a['status']}</i>)")
        return "\n".join(lines)

    # 4. Show interviews
    if "interview" in lower_text and ("show" in lower_text or "what" in lower_text or "my" in lower_text):
        cursor = await conn.execute(
            "SELECT company, position, notes FROM applications WHERE user_id = ? AND status = 'Interview'",
            (user_id,)
        )
        apps = await cursor.fetchall()
        if not apps:
            return "No interviews currently scheduled. Keep going!"
        lines = ["🎯 <b>Your active interviews:</b>\n"]
        for a in apps:
            lines.append(f"• <b>{a['company']}</b> — {a['position']}")
            if a["notes"]:
                lines.append(f"  <i>Note: {a['notes']}</i>")
        return "\n".join(lines)

    # 5. Check reminders
    if clean_text.startswith("/reminders") or "follow up on today" in lower_text or "reminders" in lower_text:
        cursor = await conn.execute("""
        SELECT r.id, r.reminder_at, a.company, a.position 
        FROM reminders r
        JOIN applications a ON r.application_id = a.id
        WHERE r.user_id = ? AND r.status = 'pending'
        ORDER BY r.reminder_at ASC LIMIT 5
        """, (user_id,))
        reminders = await cursor.fetchall()
        if not reminders:
            return "🎉 Nothing needs your attention right now! No pending follow-up reminders."
            
        lines = ["⏰ <b>Upcoming Follow-ups:</b>\n"]
        for r in reminders:
            dt = r["reminder_at"][:10]
            lines.append(f"• <b>{r['company']}</b> ({r['position']}) — Due: {dt}")
        return "\n".join(lines)

    # 6. Status update query: e.g. "Update Acme to interview" or "Update Razorpay to Interview"
    update_match = re.search(r"update\s+(.+?)\s+to\s+([a-zA-Z\s]+)", clean_text, re.IGNORECASE)
    if update_match:
        target_company = update_match.group(1).strip()
        new_status_raw = update_match.group(2).strip().capitalize()
        
        # Normalize status
        valid_statuses = {"Saved", "Applied", "Assessment", "Interview", "Offer", "Rejected", "Withdrawn"}
        matched_status = None
        for s in valid_statuses:
            if s.lower() == new_status_raw.lower():
                matched_status = s
                break
                
        if not matched_status:
            return f"Unknown status '{new_status_raw}'. Valid statuses are: Saved, Applied, Assessment, Interview, Offer, Rejected, Withdrawn."
            
        # Find matching applications — handle ambiguous matches cleanly
        cursor = await conn.execute(
            "SELECT id, company, position, status FROM applications WHERE user_id = ? AND lower(company) LIKE ?",
            (user_id, f"%{target_company.lower()}%")
        )
        apps = await cursor.fetchall()
        
        if not apps:
            return f"I couldn't find an application for '{target_company}'. Please check the company name."
        
        if len(apps) > 1:
            lines = [f"You have {len(apps)} applications matching '{target_company}'. Which one would you like to update?\n"]
            for i, a in enumerate(apps, 1):
                lines.append(f"{i}. <b>{a['company']}</b> — {a['position']} (<i>{a['status']}</i>)")
            lines.append(f"\nPlease be specific, e.g.: \"Update {apps[0]['company']} {apps[0]['position']} to {matched_status}\"")
            return "\n".join(lines)

        app = apps[0]
        old_status = app["status"]
        app_id = app["id"]
        
        # Update the application and log event in a single atomic transaction
        now = now_iso()
        async with db_transaction(conn):
            await conn.execute("UPDATE applications SET status = ?, updated_at = ? WHERE id = ?", (matched_status, now, app_id))
            
            # Log event in application_events
            await conn.execute("""
            INSERT INTO application_events (id, user_id, application_id, event_type, previous_value, new_value, description, created_at)
            VALUES (?, ?, ?, 'status_change', ?, ?, 'Status updated via Telegram Assistant', ?);
            """, (new_uuid(), user_id, app_id, old_status, matched_status, now))

            # If transition to terminal status (Rejected, Withdrawn, Offer), cancel pending/in-flight reminders
            if matched_status in {"Rejected", "Withdrawn", "Offer"}:
                await conn.execute("""
                UPDATE reminders
                SET status = 'cancelled', claim_token = NULL, processing_started_at = NULL, processing_expires_at = NULL, updated_at = ?
                WHERE application_id = ? AND status IN ('pending', 'snoozed', 'processing')
                """, (now, app_id))
        
        return (
            f"✅ <b>Updated {app['company']}!</b>\n\n"
            f"Role: {app['position']}\n"
            f"Previous status: {old_status}\n"
            f"New status: <b>{matched_status}</b>"
        )

    # 7. Follow-up draft generation: e.g. "Draft a follow-up for Acme"
    if "follow-up" in lower_text or "follow up" in lower_text:
        comp_match = re.search(r"for\s+(.+)", clean_text, re.IGNORECASE)
        target_company = comp_match.group(1).strip() if comp_match else ""
        if not target_company:
            # Try to extract company word
            words = [w for w in clean_text.split() if w.lower() not in ["draft", "a", "follow-up", "follow", "up", "for", "email"]]
            target_company = " ".join(words).strip()
            
        if target_company:
            cursor = await conn.execute(
                "SELECT id, company, position, applied_at, hr_email FROM applications WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
                (user_id, f"%{target_company.lower()}%")
            )
            app = await cursor.fetchone()
            if app:
                # Prefer the scheduled Autopilot step so the draft matches its stage.
                scheduled = await outreach_service.list_outreach(conn, user_id, "scheduled")
                step = next(
                    (item for item in scheduled if str(item["application_id"]) == str(app["id"])),
                    None,
                )
                if step:
                    draft = await outreach_service.draft_step(conn, user_id, step["id"])
                else:
                    draft = await outreach_service.preview_draft(
                        conn, user_id, str(app["id"]), kind="follow_up"
                    )
                if not draft:
                    return "I couldn't draft that follow-up. Please try again from the dashboard."

                return _format_draft(app["company"], app["position"], draft)

    # 8. Follow-up Autopilot queue
    if clean_text.startswith("/followups") or clean_text.startswith("/outreach") or "show my follow" in lower_text:
        steps = await outreach_service.list_outreach(conn, user_id, "scheduled")
        if not steps:
            return (
                "🎉 No follow-ups scheduled.\n\n"
                "Mark an application as applied (extension or dashboard) and I'll plan "
                "three reviewable follow-ups for you."
            )
        lines = ["📮 <b>Your follow-up queue</b>\n"]
        for step in steps[:8]:
            due = str(step.get("due_at") or "")[:10]
            contact = step.get("contact_email") or step.get("hr_email") or "no contact yet"
            lines.append(
                f"• <b>{html.escape(step['company'])}</b> — "
                f"{KIND_LABELS.get(step['kind'], step['kind'])} · due {due}\n"
                f"  <i>{html.escape(contact)}</i>"
            )
        lines.append("\nDraft one: <i>\"Draft a follow-up for [Company]\"</i>")
        return "\n".join(lines)

    # 9. Contacts
    if clean_text.startswith("/addcontact"):
        body = clean_text[len("/addcontact"):].strip()
        parts = [part.strip() for part in body.split("|")]
        email_candidate = parts[2] if len(parts) >= 3 else ""
        if len(parts) < 3 or not outreach_service.clean_email(email_candidate):
            return (
                "Add a contact like this:\n"
                "<code>/addcontact Acme Corp | Jane Doe | jane@acme.com | recruiter</code>\n\n"
                "The last field is optional: hr, recruiter, referral, manager, other."
            )
        row = await outreach_service.upsert_contact(
            conn,
            user_id,
            company=parts[0],
            name=parts[1],
            email=email_candidate,
            kind=parts[3] if len(parts) > 3 else None,
            source="telegram",
        )
        if not row:
            return "I couldn't save that contact. Check the email address and try again."
        await conn.commit()
        return (
            f"✅ Saved <b>{html.escape(row.get('name') or row.get('email') or 'contact')}</b> "
            f"at {html.escape(row['company'])} ({row.get('kind')}).\n\n"
            f"<i>Use \"Draft a follow-up for {html.escape(row['company'])}\" when you're ready.</i>"
        )

    if clean_text.startswith("/contacts"):
        target = clean_text[len("/contacts"):].strip()
        rows = await outreach_service.list_contacts(conn, user_id, target or None)
        if not rows:
            return (
                "👥 No contacts saved yet.\n\n"
                "Add one: <code>/addcontact Acme | Jane Doe | jane@acme.com | recruiter</code>"
            )
        lines = ["👥 <b>Your contacts</b>\n"]
        for contact in rows[:12]:
            who = contact.get("name") or contact.get("email") or "Unnamed"
            lines.append(
                f"• <b>{html.escape(contact['company'])}</b> — {html.escape(who)} "
                f"({contact.get('kind')}) · {html.escape(contact.get('email') or 'no email')}"
            )
        return "\n".join(lines)

    if clean_text.startswith("/referral"):
        target = clean_text[len("/referral"):].strip()
        if not target:
            return "Usage: <code>/referral Acme Corp</code>"
        cursor = await conn.execute(
            "SELECT id, company, position FROM applications WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
            (user_id, f"%{target.lower()}%"),
        )
        app = await cursor.fetchone()
        if not app:
            return f"I couldn't find an application for '{html.escape(target)}'."
        draft = await outreach_service.preview_draft(
            conn, user_id, str(app["id"]), kind="referral_ask"
        )
        if not draft:
            return "I couldn't draft that referral ask. Please try again."
        if not draft.get("recipient_email"):
            return (
                "I need a referral contact at that company first.\n\n"
                f"Add one: <code>/addcontact {html.escape(app['company'])} | Name | email | referral</code>\n\n"
                "Or add them in the dashboard Outreach page, then try again."
            )
        return _format_draft(app["company"], app["position"], draft)

    # 10. Company query: e.g. "Any update from Acme?" or "When did I apply to Acme?"
    clean_words = [re.sub(r"[^\w]", "", w) for w in clean_text.split()]
    words = [w for w in clean_words if len(w) > 2 and w.lower() not in STOPWORDS_TG]
    if words:
        for candidate in words:
            cursor = await conn.execute(
                "SELECT id, company, position, status, applied_at FROM applications WHERE user_id = ? AND lower(company) LIKE ? LIMIT 1",
                (user_id, f"%{candidate.lower()}%")
            )
            app = await cursor.fetchone()
            if app:
                days_ago = ""
                if app["applied_at"]:
                    try:
                        app_dt = datetime.fromisoformat(app["applied_at"].replace("Z", "+00:00"))
                        now_dt = datetime.now(timezone.utc)
                        delta = (now_dt - app_dt).days
                        days_ago = f"You applied {delta} days ago."
                    except Exception:
                        pass
                        
                return (
                    f"Your last recorded status for <b>{app['company']}</b> is <b>{app['status']}</b>.\n\n"
                    f"Role: {app['position']}\n"
                    f"{days_ago} No new employer update has been recorded.\n\n"
                    f"Would you like me to prepare a follow-up? Reply: <i>\"Draft a follow-up for {app['company']}\"</i>"
                )

    # Fallback
    return (
        "I'm here to help with your applications. You can ask:\n"
        "• <i>\"What's happening with my applications?\"</i>\n"
        "• <i>\"Any update from [Company]?\"</i>\n"
        "• <i>\"Update [Company] to Interview\"</i>\n"
        "• <i>\"Draft a follow-up for [Company]\"</i>\n"
        "Type /help for all options."
    )

STOPWORDS_TG = {
    "any", "update", "from", "when", "did", "apply", "what", "is", "the", "status",
    "of", "my", "application", "at", "to", "for", "tell", "me", "about"
}
