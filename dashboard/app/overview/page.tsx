'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import TopBar from '@/components/TopBar';
import FollowUpModal from '@/components/FollowUpModal';
import {
  Briefcase,
  Clock,
  Award,
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Send,
  Puzzle,
  Sparkles,
} from 'lucide-react';
import { api } from '@/lib/api';

const KIND_LABELS: Record<string, string> = {
  follow_up: 'First follow-up',
  nudge: 'Second nudge',
  referral_ask: 'Referral ask',
  graceful_close: 'Final note',
  thank_you: 'Thank you',
};

function isDue(step: any) {
  if (step.status !== 'scheduled' || !step.due_at) return false;
  return new Date(step.due_at).getTime() <= Date.now();
}

export default function OverviewPage() {
  const [summary, setSummary] = useState<any>(null);
  const [applications, setApplications] = useState<any[]>([]);
  const [steps, setSteps] = useState<any[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAppForFollowup, setSelectedAppForFollowup] = useState<{ application: any; stepId?: string | null } | null>(null);

  const loadData = async () => {
    try {
      setLoading(true);
      setError(null);
      const [summaryRes, appsRes, queueRes, activityRes] = await Promise.all([
        api.getSummary(),
        api.getApplications({ sort: 'newest' }),
        api.getOutreach(),
        api.getActivity(),
      ]);
      setSummary(summaryRes);
      setApplications(appsRes);
      setSteps(queueRes || []);
      setActivity(activityRes);
    } catch (e: any) {
      setError(e?.message || 'Could not reach ApplyRecall. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const dueSteps = steps.filter(isDue).slice(0, 4);
  const scheduledCount = steps.filter((step) => step.status === 'scheduled').length;
  const nextStepFor = (applicationId: string) =>
    steps.find((step) => step.application_id === applicationId && step.status === 'scheduled') || null;

  const statusColors: Record<string, string> = {
    Saved: 'bg-slate-100 text-slate-700 border-slate-200',
    Applied: 'bg-blue-50 text-brand-blue border-blue-200',
    Assessment: 'bg-purple-50 text-purple-700 border-purple-200',
    Interview: 'bg-amber-50 text-amber-700 border-amber-200',
    Offer: 'bg-emerald-50 text-status-success border-emerald-200',
    Rejected: 'bg-rose-50 text-rose-700 border-rose-200',
    Withdrawn: 'bg-slate-100 text-slate-500 border-slate-200',
  };

  const snoozeStep = async (step: any) => {
    try {
      await api.snoozeOutreach(step.id, 3);
      setSteps((prev) => prev.filter((item) => item.id !== step.id));
    } catch (e: any) {
      setError(e?.message || 'Could not snooze that follow-up.');
    }
  };

  return (
    <>
      <TopBar title="Overview" />

      <main className="flex-1 p-8 max-w-[1304px] w-full mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-primary">
            Your applications, in one place.
          </h1>
          <p className="text-sm text-ink-secondary mt-1">
            Keep track of where you&apos;ve applied and what needs your attention.
          </p>
        </div>

        {error && (
          <div className="p-3 text-xs font-medium bg-rose-50 text-status-error border border-rose-200 rounded-btn flex items-center justify-between">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              {error}
            </span>
            <button onClick={loadData} className="font-semibold underline">
              Retry
            </button>
          </div>
        )}

        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-brand-surface p-5 rounded-card border border-edge-default shadow-subtle flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-muted mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Total Tracked</span>
              <Briefcase className="w-4 h-4 text-brand-blue" strokeWidth={2} />
            </div>
            <div className="text-3xl font-bold text-ink-primary tabular-nums">
              {loading ? '—' : summary?.total_applications ?? 0}
            </div>
            <span className="text-xs text-ink-muted mt-2 block">Applications saved or applied</span>
          </div>

          <div className="bg-brand-surface p-5 rounded-card border border-edge-default shadow-subtle flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-muted mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Awaiting Response</span>
              <Clock className="w-4 h-4 text-sky-600" strokeWidth={2} />
            </div>
            <div className="text-3xl font-bold text-ink-primary tabular-nums">
              {loading ? '—' : summary?.awaiting_response ?? 0}
            </div>
            <span className="text-xs text-ink-muted mt-2 block">Submitted, no update yet</span>
          </div>

          <div className="bg-brand-surface p-5 rounded-card border border-edge-default shadow-subtle flex flex-col justify-between">
            <div className="flex items-center justify-between text-ink-muted mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Interviews</span>
              <Award className="w-4 h-4 text-amber-600" strokeWidth={2} />
            </div>
            <div className="text-3xl font-bold text-ink-primary tabular-nums text-amber-700">
              {loading ? '—' : summary?.interviews ?? 0}
            </div>
            <span className="text-xs text-ink-muted mt-2 block">In technical &amp; behavioral loops</span>
          </div>

          <Link
            href="/outreach"
            className="group bg-brand-surface p-5 rounded-card border border-edge-default shadow-subtle flex flex-col justify-between hover:border-brand-blue/40 hover:shadow-hover transition-all"
          >
            <div className="flex items-center justify-between text-ink-muted mb-2">
              <span className="text-xs font-semibold uppercase tracking-wider">Follow-ups Due</span>
              <AlertCircle className="w-4 h-4 text-brand-blue" strokeWidth={2} />
            </div>
            <div className={`text-3xl font-bold tabular-nums ${summary?.follow_ups_due > 0 ? 'text-brand-blue' : 'text-ink-primary'}`}>
              {loading ? '—' : summary?.follow_ups_due ?? 0}
            </div>
            <span className="text-xs text-ink-muted mt-2 flex items-center gap-1 group-hover:text-brand-blue transition-colors">
              {summary?.follow_ups_due > 0 ? 'Draft them now' : `${summary?.outreach_scheduled ?? 0} scheduled`}
              <ArrowRight className="w-3 h-3" />
            </span>
          </Link>
        </section>

        <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-brand-blue" />
              <h2 className="text-base font-semibold text-ink-primary">Follow-ups that need you</h2>
            </div>
            <Link href="/outreach" className="text-xs font-semibold text-brand-blue hover:text-brand-deep flex items-center gap-1">
              <span>Open Outreach</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {loading ? (
            <div className="py-6 text-center text-xs text-ink-muted">Checking your follow-up plan…</div>
          ) : dueSteps.length === 0 ? (
            <div className="py-6 text-center bg-brand-soft rounded-card border border-dashed border-edge-default">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 mx-auto mb-2" />
              <p className="text-sm font-medium text-ink-primary">Nothing needs your attention right now.</p>
              <p className="text-xs text-ink-muted mt-0.5">
                {scheduledCount > 0
                  ? `${scheduledCount} follow-ups are scheduled. Each one shows up here on its due date.`
                  : 'Mark an application as applied and three follow-ups are scheduled for you.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {dueSteps.map((step) => (
                <div key={step.id} className="p-4 bg-brand-soft rounded-btn border border-edge-default flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <span className="text-xs font-bold text-brand-blue uppercase tracking-wider block">
                      {KIND_LABELS[step.kind] || step.kind}
                    </span>
                    <span className="text-sm font-semibold text-ink-primary">{step.company}</span>
                    <span className="text-xs text-ink-secondary ml-2">({step.position})</span>
                    <p className="text-xs text-ink-muted mt-0.5 truncate">
                      {step.contact_email || step.hr_email || 'No contact email yet — add one in Outreach'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setSelectedAppForFollowup({
                        application: { id: step.application_id, company: step.company, position: step.position },
                        stepId: step.id,
                      })}
                      className="px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-primary hover:bg-brand-subtle flex items-center gap-1.5"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-brand-blue" />
                      <span>Open draft</span>
                    </button>
                    <button
                      onClick={() => snoozeStep(step)}
                      className="px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-secondary hover:text-ink-primary"
                    >
                      Snooze 3d
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <section className="lg:col-span-2 bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-ink-primary">Recent Applications</h2>
                <Link href="/applications" className="text-xs font-semibold text-brand-blue hover:text-brand-deep flex items-center gap-1">
                  <span>View all</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              {applications.length === 0 ? (
                <div className="py-10 text-center text-ink-muted text-sm">
                  No applications saved yet. Open a job in Chrome or add one manually.
                </div>
              ) : (
                <div className="divide-y divide-edge-default">
                  {applications.slice(0, 5).map((app) => {
                    const nextStep = nextStepFor(app.id);
                    return (
                      <div key={app.id} className="py-3.5 flex items-center justify-between first:pt-0 last:pb-0">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-ink-primary">{app.company}</span>
                            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${statusColors[app.status] || 'bg-slate-100 text-slate-700'}`}>
                              {app.status}
                            </span>
                          </div>
                          <div className="text-xs text-ink-secondary mt-0.5">
                            {app.position} •{' '}
                            <span className="text-ink-muted">
                              {app.applied_at ? `Applied ${app.applied_at.substring(0, 10)}` : 'Not applied yet'}
                            </span>
                          </div>
                        </div>

                        <button
                          onClick={() => setSelectedAppForFollowup({ application: app, stepId: null })}
                          className="px-2.5 py-1 text-xs font-medium text-ink-secondary hover:text-ink-primary border border-edge-default rounded-btn hover:bg-brand-subtle"
                          title={nextStep ? `${KIND_LABELS[nextStep.kind] || nextStep.kind} ready` : 'Draft a follow-up'}
                        >
                          {nextStep ? 'Follow-up' : 'Draft email'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          <div className="space-y-6">
            <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle">
              <h2 className="text-base font-semibold text-ink-primary mb-4">Pipeline Distribution</h2>
              {summary?.pipeline ? (
                <div className="space-y-2.5">
                  {Object.entries(summary.pipeline as Record<string, number>).map(([status, count]) => {
                    const total = summary.total_applications || 1;
                    const percentage = Math.round((count / total) * 100);
                    return (
                      <div key={status}>
                        <div className="flex justify-between text-xs mb-1">
                          <span className="font-medium text-ink-secondary">{status}</span>
                          <span className="font-bold text-ink-primary tabular-nums">
                            {count} ({percentage}%)
                          </span>
                        </div>
                        <div className="w-full bg-brand-subtle h-2 rounded-full overflow-hidden">
                          <div
                            className="bg-brand-blue h-full rounded-full transition-all duration-300"
                            style={{ width: `${percentage}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="text-xs text-ink-muted">Loading pipeline…</div>
              )}
            </section>

            <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle">
              <h2 className="text-base font-semibold text-ink-primary mb-3">Connected Surfaces</h2>
              <div className="space-y-3">
                <Link
                  href="/extension"
                  className="flex items-center justify-between p-3 rounded-btn bg-brand-soft border border-edge-default hover:border-brand-blue/30 transition-colors group"
                >
                  <div className="flex items-center gap-2.5">
                    <Puzzle className="w-4 h-4 text-brand-blue" />
                    <div>
                      <span className="text-xs font-semibold text-ink-primary block leading-tight group-hover:text-brand-blue transition-colors">
                        Chrome Extension
                      </span>
                      <span className="text-[11px] text-ink-muted">Autofill &amp; contact capture</span>
                    </div>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    summary?.extension_connected ? 'bg-emerald-100 text-status-success' : 'bg-brand-light text-brand-blue'
                  }`}>
                    {summary?.extension_connected ? 'Ready' : 'Download & Link'}
                  </span>
                </Link>

                <div className="flex items-center justify-between p-3 rounded-btn bg-brand-soft border border-edge-default">
                  <div className="flex items-center gap-2.5">
                    <Send className="w-4 h-4 text-sky-600" />
                    <div>
                      <span className="text-xs font-semibold text-ink-primary block leading-tight">Telegram Bot</span>
                      <span className="text-[11px] text-ink-muted">Drafts &amp; reminders on your phone</span>
                    </div>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    summary?.telegram_connected ? 'bg-emerald-100 text-status-success' : 'bg-slate-200 text-slate-600'
                  }`}>
                    {summary?.telegram_connected ? 'Ready' : 'Link in Settings'}
                  </span>
                </div>
              </div>
            </section>
          </div>
        </div>

        <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle">
          <h2 className="text-base font-semibold text-ink-primary mb-4">Application Activity Log</h2>
          {activity.length === 0 ? (
            <p className="text-xs text-ink-muted">No activity events recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {activity.map((event) => (
                <div key={event.id} className="flex items-start gap-3 text-xs">
                  <div className="w-2 h-2 rounded-full bg-brand-blue mt-1.5 shrink-0" />
                  <div className="flex-1">
                    <span className="font-semibold text-ink-primary">{event.company}</span>
                    <span className="text-ink-secondary"> — {event.description}</span>
                    <span className="text-ink-muted ml-2 font-mono text-[10px]">
                      {event.created_at ? event.created_at.substring(0, 16).replace('T', ' ') : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      {selectedAppForFollowup && (
        <FollowUpModal
          application={selectedAppForFollowup.application}
          stepId={selectedAppForFollowup.stepId}
          onClose={() => setSelectedAppForFollowup(null)}
          onSent={loadData}
        />
      )}
    </>
  );
}
