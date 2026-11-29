'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import TopBar from '@/components/TopBar';
import FollowUpModal from '@/components/FollowUpModal';
import { Calendar, CheckCircle, Mail, Trash2, RefreshCw, AlertCircle, ArrowRight, Send, ExternalLink } from 'lucide-react';
import { api } from '@/lib/api';

const KIND_LABELS: Record<string, string> = {
  follow_up: 'First follow-up',
  nudge: 'Second nudge',
  referral_ask: 'Referral ask',
  graceful_close: 'Final note',
  thank_you: 'Thank you',
};

export default function RemindersPage() {
  const [reminders, setReminders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'today' | 'upcoming' | 'snoozed' | 'completed'>('today');
  const [followupTarget, setFollowupTarget] = useState<{ application: any; stepId?: string | null } | null>(null);
  const [workerMessage, setWorkerMessage] = useState<string | null>(null);

  const loadReminders = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await api.getReminders({ tab: activeTab });
      setReminders(res);
    } catch (e: any) {
      setError(e?.message || 'Could not load your reminders.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReminders();
  }, [activeTab]);

  /** Autopilot steps keep their outreach row in sync; plain reminders behave as before. */
  const completeReminder = async (rem: any) => {
    try {
      if (rem.outreach_id) await api.markOutreachSent(rem.outreach_id);
      else await api.updateReminder(rem.id, { status: 'completed' });
      setReminders((prev) => prev.filter((item) => item.id !== rem.id));
    } catch (e: any) {
      setWorkerMessage(e?.message || 'Could not complete that follow-up.');
    }
  };

  const snoozeReminder = async (rem: any) => {
    try {
      if (rem.outreach_id) await api.snoozeOutreach(rem.outreach_id, 3);
      else await api.snoozeReminder(rem.id, 1);
      setReminders((prev) => prev.filter((item) => item.id !== rem.id));
    } catch (e: any) {
      setWorkerMessage(e?.message || 'Could not snooze that follow-up.');
    }
  };

  const deleteReminder = async (rem: any) => {
    if (!confirm('Remove this reminder? The application itself is not deleted.')) return;
    try {
      if (rem.outreach_id) await api.skipOutreach(rem.outreach_id);
      else await api.deleteReminder(rem.id);
      setReminders((prev) => prev.filter((item) => item.id !== rem.id));
    } catch (e: any) {
      setWorkerMessage(e?.message || 'Could not remove that reminder.');
    }
  };

  const handleTriggerWorker = async () => {
    try {
      const res = await api.checkRemindersNow();
      if (res && res.processed > 0) {
        setWorkerMessage(`${res.processed} follow-up reminder${res.processed > 1 ? 's' : ''} updated.`);
      } else {
        setWorkerMessage('All reminders are up to date.');
      }
      setTimeout(() => setWorkerMessage(null), 3500);
      loadReminders();
    } catch (e) {
      setWorkerMessage('Could not sync reminders. Please try again.');
    }
  };

  return (
    <>
      <TopBar title="Reminders" />

      <main className="flex-1 p-8 max-w-[1304px] w-full mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink-primary">Reminders</h1>
            <p className="text-sm text-ink-secondary mt-1">
              Scheduled follow-ups and custom reminders in one place.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <a
              href="https://t.me/APPLYRECALLBOT"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3.5 py-2 bg-sky-50 text-sky-700 border border-sky-200 rounded-btn text-xs font-semibold hover:bg-sky-100 transition-colors shadow-subtle"
              title="Chat with @APPLYRECALLBOT on Telegram"
            >
              <Send className="w-3.5 h-3.5" />
              <span>@APPLYRECALLBOT</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            <Link
              href="/outreach"
              className="flex items-center gap-2 px-3.5 py-2 bg-brand-surface text-ink-primary border border-edge-default rounded-btn text-xs font-semibold hover:bg-brand-subtle transition-colors shadow-subtle"
            >
              <Mail className="w-3.5 h-3.5 text-brand-blue" />
              <span>Open Outreach</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
            <button
              onClick={handleTriggerWorker}
              className="flex items-center gap-2 px-3.5 py-2 bg-brand-surface text-ink-primary border border-edge-default rounded-btn text-xs font-semibold hover:bg-brand-subtle transition-colors shadow-subtle shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 text-brand-blue" />
              <span>Check due now</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 text-xs font-medium bg-rose-50 text-status-error border border-rose-200 rounded-btn flex items-center justify-between">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              {error}
            </span>
            <button onClick={loadReminders} className="font-semibold underline">
              Retry
            </button>
          </div>
        )}

        {workerMessage && (
          <div className="p-3 text-xs font-medium bg-brand-light text-brand-deep border border-blue-200 rounded-btn">
            {workerMessage}
          </div>
        )}

        <div className="flex items-center gap-2 border-b border-edge-default pb-3 flex-wrap">
          {[
            { id: 'today', label: 'Due today / overdue' },
            { id: 'upcoming', label: 'Upcoming' },
            { id: 'snoozed', label: 'Snoozed' },
            { id: 'completed', label: 'Completed' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-btn transition-colors ${
                activeTab === tab.id
                  ? 'bg-brand-blue text-white shadow-subtle'
                  : 'bg-white text-ink-secondary border border-edge-default hover:text-ink-primary'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <div className="p-12 text-center text-sm text-ink-muted">Checking scheduled reminders…</div>
        ) : reminders.length === 0 ? (
          <div className="bg-brand-surface p-12 text-center rounded-card border border-edge-default shadow-subtle space-y-3">
            <CheckCircle className="w-8 h-8 text-emerald-600 mx-auto" />
            <p className="text-sm font-semibold text-ink-primary">Nothing needs your attention right now.</p>
            <p className="text-xs text-ink-muted max-w-sm mx-auto">
                                Mark an application as applied and ApplyRecall schedules three follow-ups here automatically — check
                  the Upcoming tab to see what is already queued.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {reminders.map((rem) => (
              <div
                key={rem.id}
                className="bg-brand-surface p-5 rounded-card border border-edge-default shadow-subtle flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-sm text-ink-primary">{rem.company}</span>
                    <span className="text-xs text-ink-secondary">({rem.position})</span>
                    <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-light text-brand-deep border border-blue-200">
                      {KIND_LABELS[rem.outreach_kind] || (rem.type || 'follow_up').replace(/_/g, ' ')}
                    </span>
                    {rem.outreach_id && (
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-subtle text-ink-muted">
                        Auto
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 text-xs text-ink-muted mt-1.5 flex-wrap">
                    <span className="flex items-center gap-1 tabular-nums">
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Due: {rem.reminder_at.substring(0, 16).replace('T', ' ')}</span>
                    </span>
                    <span>•</span>
                    <span className="capitalize">{rem.status}</span>
                    {rem.contact_email && (
                      <>
                        <span>•</span>
                        <span className="truncate">{rem.contact_email}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={() =>
                      setFollowupTarget({
                        application: { id: rem.application_id, company: rem.company, position: rem.position },
                        stepId: rem.outreach_id || null
                      })
                    }
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-primary hover:bg-brand-subtle"
                  >
                    <Mail className="w-3.5 h-3.5 text-brand-blue" />
                    <span>{rem.outreach_id ? 'Open draft' : 'Draft email'}</span>
                  </button>

                  {rem.status !== 'completed' && (
                    <>
                      <button
                        onClick={() => snoozeReminder(rem)}
                        className="px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-secondary hover:text-ink-primary"
                      >
                        Snooze {rem.outreach_id ? '3d' : '1d'}
                      </button>
                      <button
                        onClick={() => completeReminder(rem)}
                        className="px-3 py-1.5 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep shadow-subtle"
                      >
                        {rem.outreach_id ? 'Mark sent' : 'Complete'}
                      </button>
                    </>
                  )}

                  <button
                    onClick={() => deleteReminder(rem)}
                    className="p-1.5 text-ink-muted hover:text-status-error"
                    title="Remove reminder"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      {followupTarget && (
        <FollowUpModal
          application={followupTarget.application}
          stepId={followupTarget.stepId}
          onClose={() => setFollowupTarget(null)}
          onSent={loadReminders}
        />
      )}
    </>
  );
}
