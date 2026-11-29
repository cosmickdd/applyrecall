-- Migration 005: Follow-up Autopilot (contacts + scheduled outreach steps)
--
-- Adds the people you can write to at a company and the reviewable follow-up plan
-- that is created when an application is confirmed as applied. Reminders remain the
-- single scheduling/delivery engine; every outreach step owns one reminder row.

CREATE TABLE IF NOT EXISTS contacts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    company TEXT NOT NULL,
    name TEXT,
    title TEXT,
    email TEXT,
    linkedin_url TEXT,
    kind TEXT NOT NULL DEFAULT 'other' CHECK (kind IN ('hr', 'recruiter', 'referral', 'manager', 'other')),
    source TEXT DEFAULT 'manual',
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outreach_messages (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    application_id UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    contact_id UUID REFERENCES contacts(id) ON DELETE SET NULL,
    reminder_id UUID REFERENCES reminders(id) ON DELETE SET NULL,
    kind TEXT NOT NULL DEFAULT 'follow_up',
    status TEXT NOT NULL DEFAULT 'scheduled'
        CHECK (status IN ('scheduled', 'sent', 'skipped', 'cancelled')),
    due_at TIMESTAMPTZ,
    subject TEXT,
    body TEXT,
    ai_generated BOOLEAN DEFAULT FALSE,
    model TEXT,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contacts_user_company ON contacts(user_id, lower(company));
CREATE INDEX IF NOT EXISTS idx_contacts_email ON contacts(user_id, lower(email));
CREATE INDEX IF NOT EXISTS idx_outreach_user_status ON outreach_messages(user_id, status, due_at);
CREATE INDEX IF NOT EXISTS idx_outreach_application ON outreach_messages(application_id);
CREATE INDEX IF NOT EXISTS idx_outreach_reminder ON outreach_messages(reminder_id);

-- Runtime application role: full DML on the new tables, subject to RLS below.
GRANT SELECT, INSERT, UPDATE, DELETE ON contacts TO applyrecall_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON outreach_messages TO applyrecall_app;

-- Worker role: may only read the identifiers it needs to name the follow-up step.
-- Draft bodies, subjects and contact email addresses stay invisible to the worker.
REVOKE ALL ON contacts FROM applyrecall_worker;
REVOKE ALL ON outreach_messages FROM applyrecall_worker;
GRANT SELECT (id, user_id, reminder_id, kind, status) ON outreach_messages TO applyrecall_worker;

ALTER TABLE contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE outreach_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE outreach_messages FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
    DROP POLICY IF EXISTS "Users can only access own contacts" ON contacts;
    CREATE POLICY "Users can only access own contacts" ON contacts
        FOR ALL TO applyrecall_app, authenticated
        USING (user_id = get_current_user_id())
        WITH CHECK (user_id = get_current_user_id());

    DROP POLICY IF EXISTS "Users can only access own outreach_messages" ON outreach_messages;
    CREATE POLICY "Users can only access own outreach_messages" ON outreach_messages
        FOR ALL TO applyrecall_app, authenticated
        USING (user_id = get_current_user_id())
        WITH CHECK (user_id = get_current_user_id());

    DROP POLICY IF EXISTS "Worker can view outreach step labels" ON outreach_messages;
    CREATE POLICY "Worker can view outreach step labels" ON outreach_messages
        FOR SELECT TO applyrecall_worker
        USING (true);
END $$;
