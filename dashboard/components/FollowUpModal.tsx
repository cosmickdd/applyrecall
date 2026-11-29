'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  X,
  Copy,
  Mail,
  ExternalLink,
  Check,
  Sparkles,
  RefreshCw,
  Clock,
  SkipForward,
  AlertCircle,
  UserPlus,
} from 'lucide-react';

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;
import { api } from '@/lib/api';

const KIND_LABELS: Record<string, string> = {
  follow_up: 'First follow-up',
  nudge: 'Second nudge',
  referral_ask: 'Referral ask',
  referral_dm: 'LinkedIn referral DM',
  graceful_close: 'Final note',
  thank_you: 'Thank you',
};

interface FollowUpModalProps {
  application: { id: string; company: string; position?: string | null };
  /** Open a specific Autopilot step (from the Reminders or Outreach page). */
  stepId?: string | null;
  onClose: () => void;
  onSent?: () => void;
}

function gmailHref(draft: { recipient?: string; subject: string; body: string }) {
  const query = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to: draft.recipient || '',
    su: draft.subject,
    body: draft.body,
  });
  return `https://mail.google.com/mail/?${query.toString()}`;
}

function mailtoHref(draft: { recipient?: string; subject: string; body: string }) {
  const query = new URLSearchParams({ subject: draft.subject, body: draft.body });
  return `mailto:${draft.recipient || ''}?${query.toString()}`;
}

export default function FollowUpModal({ application, stepId, onClose, onSent }: FollowUpModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [recipient, setRecipient] = useState('');
  const [aiGenerated, setAiGenerated] = useState(false);
  const [model, setModel] = useState<string | null>(null);
  const [outreachId, setOutreachId] = useState<string | null>(stepId || null);
  const [kind, setKind] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The email already stored on this company's contact row (none when the step has no contact yet).
  const [savedContact, setSavedContact] = useState<string | null>(null);

  const applyDraft = (draft: any, resolvedStepId: string | null, resolvedKind: string | null) => {
    setSubject(draft.subject || '');
    setBody(draft.body || '');
    setRecipient(draft.recipient_email || '');
    setAiGenerated(!!draft.ai_generated);
    setModel(draft.model || null);
    setOutreachId(resolvedStepId);
    setKind(resolvedKind);
    setSavedContact(draft.contact_email || null);
  };

  const load = useCallback(async () => {
    if (!application?.id) return;
    setLoading(true);
    setError(null);
    try {
      if (stepId) {
        const draft = await api.getOutreachDraft(stepId);
        applyDraft(draft, stepId, draft.kind || null);
        return;
      }

      // Prefer the application's next scheduled Autopilot step; otherwise draft on demand.
      const queue = await api.getOutreach();
      const step = (queue || []).find(
        (item: any) => item.application_id === application.id && item.status === 'scheduled'
      );
      if (step) {
        const draft = await api.getOutreachDraft(step.id);
        applyDraft(draft, step.id, step.kind || null);
        return;
      }

      const preview = await api.previewOutreachDraft({ application_id: application.id, kind: 'follow_up' });
      applyDraft(preview, null, 'follow_up');
    } catch (err: any) {
      setError(err?.message || 'Could not prepare this draft. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  }, [application?.id, stepId]);

  useEffect(() => {
    load();
  }, [load]);

  const regenerate = async () => {
    setBusy('regenerate');
    setNotice(null);
    try {
      if (outreachId && kind !== 'referral_dm') {
        const draft = await api.getOutreachDraft(outreachId, true);
        applyDraft(draft, outreachId, kind);
        setNotice(draft.ai_generated ? 'Fresh draft from Gemini.' : 'Fresh draft from the built-in template.');
      } else {
        const preview = await api.previewOutreachDraft({ application_id: application.id, kind: kind || 'follow_up' });
        applyDraft(preview, kind === 'referral_dm' ? null : outreachId, kind);
        setNotice(preview.ai_generated ? 'Fresh draft from Gemini.' : 'Fresh draft from the built-in template.');
      }
    } catch (err: any) {
      setNotice(err?.message || 'Could not regenerate the draft.');
    } finally {
      setBusy(null);
    }
  };

  const switchMode = async (nextKind: 'follow_up' | 'referral_dm') => {
    if (nextKind === kind || busy) return;
    setBusy('regenerate');
    setNotice(null);
    try {
      const preview = await api.previewOutreachDraft({ application_id: application.id, kind: nextKind });
      applyDraft(preview, nextKind === 'referral_dm' ? null : outreachId, nextKind);
      setNotice(
        nextKind === 'referral_dm'
          ? 'Drafted a concise LinkedIn DM (<65 words). Paste directly in LinkedIn.'
          : 'Switched back to email follow-up draft.'
      );
    } catch (err: any) {
      setNotice(err?.message || 'Could not switch draft mode.');
    } finally {
      setBusy(null);
    }
  };

  const handleCopy = async () => {
    try {
      const textToCopy = kind === 'referral_dm' ? body : `Subject: ${subject}\n\n${body}`;
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (_) {
      setNotice('Copy failed — select the text and copy manually.');
    }
  };

  const markSent = async () => {
    if (!outreachId) return;
    setBusy('sent');
    try {
      await api.markOutreachSent(outreachId);
      onSent?.();
      onClose();
    } catch (err: any) {
      setNotice(err?.message || 'Could not mark it sent.');
    } finally {
      setBusy(null);
    }
  };

  const snooze = async () => {
    if (!outreachId) return;
    setBusy('snooze');
    try {
      await api.snoozeOutreach(outreachId, 3);
      setNotice('Snoozed by 3 days.');
      onSent?.();
    } catch (err: any) {
      setNotice(err?.message || 'Could not snooze this follow-up.');
    } finally {
      setBusy(null);
    }
  };

  const skip = async () => {
    if (!outreachId) return;
    setBusy('skip');
    try {
      await api.skipOutreach(outreachId);
      onSent?.();
      onClose();
    } catch (err: any) {
      setNotice(err?.message || 'Could not skip this step.');
    } finally {
      setBusy(null);
    }
  };

  const trimmedRecipient = recipient.trim();
  const canSaveContact = EMAIL_RE.test(trimmedRecipient) && trimmedRecipient.toLowerCase() !== (savedContact || '').toLowerCase();
  const contactSaved = !!savedContact && trimmedRecipient.toLowerCase() === savedContact.toLowerCase();

  const saveContact = async () => {
    if (!application?.id || !canSaveContact) return;
    setBusy('contact');
    setNotice(null);
    try {
      const result = await api.saveOutreachContact({
        application_id: application.id,
        email: trimmedRecipient,
        outreach_id: outreachId || undefined,
      });
      const email = result?.contact?.email || trimmedRecipient.toLowerCase();
      const linked = Number(result?.linked_steps || 0);
      setRecipient(email);
      setSavedContact(email);
      setNotice(
        `Saved ${email} to ${application.company}'s contacts.` +
          (linked ? ` ${linked} scheduled step${linked === 1 ? '' : 's'} will use it too.` : '')
      );
      onSent?.(); // the step's contact changed, so refill the list behind the composer
    } catch (err: any) {
      setNotice(err?.message || 'Could not save that email to your contacts.');
    } finally {
      setBusy(null);
    }
  };

  const draft = { recipient, subject, body };

  return (
    <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-brand-surface w-full max-w-xl rounded-card border border-edge-default shadow-hover overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-6 py-4 border-b border-edge-default flex items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink-primary">
              Follow-up — {application?.company}
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              {kind ? KIND_LABELS[kind] || kind : 'Draft'}
              {application?.position ? ` · ${application.position}` : ''}
            </p>
          </div>
          <button onClick={onClose} className="text-ink-muted hover:text-ink-primary p-1 rounded-sm" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          {loading ? (
            <div className="py-10 text-center text-sm text-ink-muted">Writing your draft…</div>
          ) : error ? (
            <div className="p-4 rounded-btn bg-rose-50 border border-rose-200 text-xs text-status-error flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p>{error}</p>
                <button onClick={load} className="font-semibold underline">
                  Try again
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-semibold ${
                      aiGenerated
                        ? 'bg-brand-light text-brand-deep border-blue-200'
                        : 'bg-brand-subtle text-ink-secondary border-edge-default'
                    }`}
                  >
                    {aiGenerated ? <Sparkles className="w-3 h-3" /> : null}
                    {aiGenerated ? `Gemini · ${model || 'ai'}` : 'Template draft'}
                  </span>
                  {kind === 'referral_dm' ? (
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded-full border font-semibold ${
                        (body.trim() ? body.trim().split(/\s+/).length : 0) <= 65
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border-amber-200'
                      }`}
                    >
                      {body.trim() ? body.trim().split(/\s+/).length : 0}/65 words
                    </span>
                  ) : null}
                </div>
                <div className="inline-flex items-center rounded-btn border border-edge-default bg-brand-subtle p-0.5">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => switchMode('follow_up')}
                    className={`px-2 py-0.5 rounded-[5px] font-semibold transition-colors ${
                      kind !== 'referral_dm'
                        ? 'bg-white text-ink-primary shadow-subtle'
                        : 'text-ink-muted hover:text-ink-primary'
                    }`}
                  >
                    Follow-up Email
                  </button>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => switchMode('referral_dm')}
                    className={`px-2 py-0.5 rounded-[5px] font-semibold transition-colors ${
                      kind === 'referral_dm'
                        ? 'bg-white text-brand-deep shadow-subtle'
                        : 'text-ink-muted hover:text-ink-primary'
                    }`}
                  >
                    LinkedIn DM
                  </button>
                </div>
              </div>
              {kind === 'referral_dm' && application?.company ? (
                <div className="flex items-center justify-between px-2.5 py-1.5 rounded-btn bg-brand-subtle border border-edge-default text-[11px]">
                  <span className="text-ink-secondary">
                    Short referral DM — copy and paste directly on LinkedIn.
                  </span>
                  <a
                    href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(application.company)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold text-brand-blue hover:underline ml-2 shrink-0"
                  >
                    Find people at {application.company} ↗
                  </a>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <label htmlFor="followup-recipient" className="text-xs font-semibold text-ink-secondary shrink-0">
                    To:
                  </label>
                  <input
                    id="followup-recipient"
                    type="email"
                    value={recipient}
                    onChange={(event) => setRecipient(event.target.value)}
                    placeholder="Add a recipient email"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
                  />
                  {contactSaved ? (
                    <span className="flex items-center gap-1 px-2 py-1.5 text-[11px] font-semibold text-status-success whitespace-nowrap">
                      <Check className="w-3.5 h-3.5" />
                      Saved
                    </span>
                  ) : (
                    <button
                      onClick={saveContact}
                      disabled={!canSaveContact || !!busy}
                      title={`Save this address to ${application.company}'s contacts`}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-brand-blue bg-white border border-edge-default rounded-btn hover:bg-brand-subtle disabled:opacity-50 whitespace-nowrap"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      {busy === 'contact' ? 'Saving…' : 'Save to contacts'}
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-ink-muted pl-7">
                  {contactSaved
                    ? `Saved for ${application.company} — later steps and other pages reuse this address.`
                    : `Only this message uses it until you save it to ${application.company}'s contacts.`}
                </p>
              </div>

              {notice && (
                <div className="px-3 py-2 text-[11px] font-medium bg-brand-light text-brand-deep border border-blue-200 rounded-btn">
                  {notice}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-ink-secondary mb-1">Subject</label>
                <input
                  type="text"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                  className="w-full px-3 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink-secondary mb-1">Message</label>
                <textarea
                  rows={9}
                  value={body}
                  onChange={(event) => setBody(event.target.value)}
                  className="w-full px-3 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue resize-none leading-relaxed"
                />
              </div>

              <p className="text-[11px] text-ink-muted">
                Nothing is sent automatically. Send it from your inbox, then mark it sent so the next step stays on
                schedule.
              </p>
            </>
          )}
        </div>

        <div className="px-6 py-3.5 bg-brand-soft border-t border-edge-default flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              disabled={loading || !!error}
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-ink-secondary hover:text-ink-primary border border-edge-default rounded-btn bg-white transition-colors disabled:opacity-50"
            >
              {copied ? <Check className="w-4 h-4 text-status-success" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              onClick={regenerate}
              disabled={busy === 'regenerate' || loading || !!error}
              className="p-2 text-ink-muted hover:text-brand-blue border border-edge-default rounded-btn bg-white disabled:opacity-50"
              title="Regenerate the draft"
            >
              <RefreshCw className={`w-4 h-4 ${busy === 'regenerate' ? 'animate-spin' : ''}`} />
            </button>
            {outreachId && (
              <>
                <button
                  onClick={snooze}
                  disabled={!!busy}
                  className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold border border-edge-default rounded-btn bg-white text-ink-secondary hover:text-ink-primary disabled:opacity-50"
                  title="Move this step 3 days out"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>Snooze 3d</span>
                </button>
                <button
                  onClick={skip}
                  disabled={!!busy}
                  className="p-2 text-ink-muted hover:text-status-error border border-edge-default rounded-btn bg-white disabled:opacity-50"
                  title="Skip this step"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2">
            <a
              href={mailtoHref(draft)}
              className="flex items-center gap-2 px-3 py-2 text-xs font-semibold text-ink-primary bg-white border border-edge-default rounded-btn hover:bg-brand-subtle transition-colors"
            >
              <Mail className="w-4 h-4 text-ink-muted" />
              <span>Mail app</span>
            </a>
            <a
              href={gmailHref(draft)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-brand-blue rounded-btn hover:bg-brand-deep transition-colors shadow-subtle"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Gmail</span>
            </a>
            {outreachId && (
              <button
                onClick={markSent}
                disabled={!!busy}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-ink-primary text-white rounded-btn hover:bg-black disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {busy === 'sent' ? 'Saving…' : 'I sent it'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
