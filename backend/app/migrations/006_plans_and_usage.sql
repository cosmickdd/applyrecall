-- Migration 006: Usage Metering, Plans & UPI Placement Pass Readiness
-- Adds subscription/trial plan fields to profiles and a lightweight usage_events audit log.

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS plan TEXT NOT NULL DEFAULT 'free';
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'profiles_plan_check'
    ) THEN
        ALTER TABLE profiles ADD CONSTRAINT profiles_plan_check CHECK (plan IN ('free', 'pro'));
    END IF;
END $$;

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS plan_expires_at TIMESTAMPTZ;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS ai_credits_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS ai_credits_reset_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '30 days');
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS ai_resume_imports_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS bonus_ai_credits INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS usage_events (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES profiles(user_id) ON DELETE CASCADE,
    feature TEXT NOT NULL,
    ai_generated BOOLEAN DEFAULT FALSE,
    model TEXT,
    credits_charged INTEGER NOT NULL DEFAULT 1,
    metadata_json TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_usage_events_user_created ON usage_events(user_id, created_at DESC);

-- Runtime application role: full DML on usage_events, scoped strictly to owner via RLS.
GRANT SELECT, INSERT, UPDATE, DELETE ON usage_events TO applyrecall_app;

-- Worker role must never inspect AI usage or billing telemetry.
REVOKE ALL ON usage_events FROM applyrecall_worker;

ALTER TABLE usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_events FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
    DROP POLICY IF EXISTS "Users can only access own usage_events" ON usage_events;
    CREATE POLICY "Users can only access own usage_events" ON usage_events
        FOR ALL TO applyrecall_app, authenticated
        USING (user_id = get_current_user_id())
        WITH CHECK (user_id = get_current_user_id());
END $$;
