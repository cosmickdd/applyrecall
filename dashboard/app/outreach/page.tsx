'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import TopBar from '@/components/TopBar';
import { api } from '@/lib/api';
import {
  Sparkles,
  Mail,
  Check,
  Clock,
  CalendarClock,
  Copy,
  ExternalLink,
  UserPlus,
  X,
  SkipForward,
  RefreshCw,
  Users,
  AlertCircle,
  Pencil,
  Trash2,
} from 'lucide-react';

const KIND_LABELS: Record<string, string> = {
  follow_up: 'First follow-up',
  nudge: 'Second nudge',
  referral_ask: 'Referral ask',
  referral_dm: 'LinkedIn referral DM',
  graceful_close: 'Final note',
  thank_you: 'Thank you',
};

const CONTACT_KINDS = ['hr', 'recruiter', 'referral', 'manager', 'other'];

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/;

function formatDate(iso?: string | null) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function isDue(step: any) {
  if (step.status !== 'scheduled' || !step.due_at) return false;
  return new Date(step.due_at).getTime() <= Date.now();
}

function gmailHref(draft: any) {
  const query = new URLSearchParams({
    view: 'cm',
    fs: '1',
    to: draft?.recipient || '',
    su: draft?.subject || '',
    body: draft?.body || '',
  });
  return `https://mail.google.com/mail/?${query.toString()}`;
}

function mailtoHref(draft: any) {
  const query = new URLSearchParams({ subject: draft?.subject || '', body: draft?.body || '' });
  return `mailto:${draft?.recipient || ''}?${query.toString()}`;
}

export default function OutreachPage() {
  const [steps, setSteps] = useState<any[]>([]);
  const [contacts, setContacts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'due' | 'upcoming' | 'done'>('due');
  const [activeStep, setActiveStep] = useState<any>(null);
  const [draft, setDraft] = useState<any>(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contactForm, setContactForm] = useState<
    null | { id?: string; company: string; name: string; title: string; email: string; kind: string }
  >(null);
  const [savingContact, setSavingContact] = useState(false);
  const [movingTo, setMovingTo] = useState<string | null>(null);
  const contactFormRef = useRef<HTMLDivElement>(null);

  const closeContactForm = () => {
    setContactForm(null);
    setMovingTo(null);
  };

  // The contact editor lives above the queue, so bring it into view when opened from a card.
  const openContactForm = (form: { id?: string; company: string; name: string; title: string; email: string; kind: string }  ) => {
    setContactForm(form);
    setMovingTo(null);
    if (typeof window !== 'undefined') {
      requestAnimationFrame(() => contactFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    }
  };

  const load = async () => {
    try {
      setLoading(true);
      setError(null);
      const [queue, people] = await Promise.all([api.getOutreach(), api.getContacts()]);
      setSteps(queue || []);
      setContacts(people || []);
    } catch (err: any) {
      setError(err?.message || 'Could not load your follow-up plan. Check your connection and retry.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const notify = (message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 3200);
  };

  const scheduled = useMemo(() => steps.filter((step) => step.status === 'scheduled'), [steps]);
  const dueSteps = useMemo(() => scheduled.filter(isDue), [scheduled]);
  const upcomingSteps = useMemo(() => scheduled.filter((step) => !isDue(step)), [scheduled]);
  const doneSteps = useMemo(() => steps.filter((step) => step.status !== 'scheduled'), [steps]);

  const visible = filter === 'due' ? dueSteps : filter === 'upcoming' ? upcomingSteps : doneSteps;

  const openDraft = async (step: any) => {
    setActiveStep(step);
    setDraft(null);
    setDraftLoading(true);
    try {
      const result = await api.getOutreachDraft(step.id);
      setDraft({
        id: result.id,
        subject: result.subject || '',
        body: result.body || '',
        recipient: result.recipient_email || step.contact_email || step.hr_email || '',
        contact_email: result.contact_email || step.contact_email || null,
        ai_generated: !!result.ai_generated,
        model: result.model,
      });
    } catch (error) {
      console.error(error);
      notify('Could not draft that follow-up.');
    } finally {
      setDraftLoading(false);
    }
  };

  const regenerate = async () => {
    if (!activeStep) return;
    setDraftLoading(true);
    try {
      if (draft?.kind === 'referral_dm') {
        const result = await api.previewOutreachDraft({ application_id: activeStep.application_id, kind: 'referral_dm' });
        setDraft({
          id: null,
          kind: 'referral_dm',
          subject: result.subject || '',
          body: result.body || '',
          recipient: '',
          contact_email: null,
          ai_generated: !!result.ai_generated,
          model: result.model,
        });
        notify(result.ai_generated ? 'Fresh LinkedIn DM from Gemini.' : 'Fresh LinkedIn DM template.');
      } else {
        const result = await api.getOutreachDraft(activeStep.id, true);
        setDraft({
          id: result.id,
          subject: result.subject || '',
          body: result.body || '',
          recipient: result.recipient_email || activeStep.contact_email || activeStep.hr_email || '',
          contact_email: result.contact_email || activeStep.contact_email || null,
          ai_generated: !!result.ai_generated,
          model: result.model,
        });
        notify(result.ai_generated ? 'Fresh draft from Gemini.' : 'Fresh template draft.');
      }
    } catch (error) {
      console.error(error);
      notify('Could not regenerate the draft.');
    } finally {
      setDraftLoading(false);
    }
  };

  const saveDraft = async () => {
    if (!draft?.id) return;
    setBusy('save');
    try {
      await api.updateOutreachDraft(draft.id, { subject: draft.subject, body: draft.body });
      notify('Draft saved.');
    } catch (error) {
      console.error(error);
      notify('Could not save the draft.');
    } finally {
      setBusy(null);
    }
  };

  const saveRecipientContact = async () => {
    if (!draft || !activeStep) return;
    const email = (draft.recipient || '').trim();
    if (!EMAIL_RE.test(email)) return;
    setSavingContact(true);
    try {
      const result = await api.saveOutreachContact({
        application_id: activeStep.application_id,
        email,
        outreach_id: draft.id || activeStep.id,
      });
      const saved = result?.contact?.email || email.toLowerCase();
      const linked = Number(result?.linked_steps || 0);
      setDraft({ ...draft, recipient: saved, contact_email: saved });
      notify(
        `Saved ${saved} to ${activeStep.company}'s contacts.` +
          (linked ? ` ${linked} scheduled step${linked === 1 ? '' : 's'} will use it too.` : '')
      );
      await load();
    } catch (error: any) {
      notify(error?.message || 'Could not save that email to your contacts.');
    } finally {
      setSavingContact(false);
    }
  };

  const markSent = async (step: any) => {
    setBusy(step.id);
    try {
      await api.markOutreachSent(step.id);
      notify(`Marked sent for ${step.company}.`);
      if (activeStep?.id === step.id) setActiveStep(null);
      await load();
    } catch (error) {
      console.error(error);
      notify('Could not mark it sent.');
    } finally {
      setBusy(null);
    }
  };

  const snooze = async (step: any) => {
    setBusy(step.id);
    try {
      await api.snoozeOutreach(step.id, 3);
      notify(`Snoozed ${step.company} by 3 days.`);
      await load();
    } catch (error) {
      console.error(error);
      notify('Could not snooze that follow-up.');
    } finally {
      setBusy(null);
    }
  };

  const skip = async (step: any) => {
    if (!confirm(`Skip the ${KIND_LABELS[step.kind] || 'follow-up'} for ${step.company}?`)) return;
    setBusy(step.id);
    try {
      await api.skipOutreach(step.id);
      notify(`Skipped this step for ${step.company}.`);
      if (activeStep?.id === step.id) setActiveStep(null);
      await load();
    } catch (error) {
      console.error(error);
      notify('Could not skip that step.');
    } finally {
      setBusy(null);
    }
  };

  const referralAsk = async (step: any) => {
    const hasReferral = contacts.some(
      (person) => person.company?.toLowerCase() === step.company?.toLowerCase() && person.kind === 'referral'
    );
    if (!hasReferral) {
      openContactForm({ company: step.company, name: '', title: '', email: '', kind: 'referral' });
      notify('Add a referral contact at this company first.');
      return;
    }
    setDraftLoading(true);
    setActiveStep(step);
    try {
      const result = await api.previewOutreachDraft({ application_id: step.application_id, kind: 'referral_ask' });
      setDraft({
        id: null,
        subject: result.subject || '',
        body: result.body || '',
        recipient: result.recipient_email || '',
        contact_email: result.contact_email || null,
        ai_generated: !!result.ai_generated,
        model: result.model,
      });
    } catch (error) {
      console.error(error);
      notify('Could not draft the referral ask.');
    } finally {
      setDraftLoading(false);
    }
  };

  const referralDm = async (step: any) => {
    setDraftLoading(true);
    setActiveStep(step);
    try {
      const result = await api.previewOutreachDraft({ application_id: step.application_id, kind: 'referral_dm' });
      setDraft({
        id: null,
        kind: 'referral_dm',
        subject: result.subject || '',
        body: result.body || '',
        recipient: '',
        contact_email: null,
        ai_generated: !!result.ai_generated,
        model: result.model,
      });
      notify('LinkedIn referral DM drafted (<65 words). Copy & paste directly in LinkedIn.');
    } catch (error: any) {
      notify(error?.message || 'Could not draft LinkedIn referral DM.');
    } finally {
      setDraftLoading(false);
    }
  };

  const editContact = (person: any) => {
    openContactForm({
      id: person.id,
      company: person.company || '',
      name: person.name || '',
      title: person.title || '',
      email: person.email || '',
      kind: person.kind || 'other',
    });
  };

  const removeContact = async (person: { id: string; company?: string; name?: string; email?: string }) => {
    const label = person.name || person.email || 'this contact';
    if (!confirm(`Delete ${label} from ${person.company} contacts? Drafts will stop using this address.`)) return;
    setBusy(person.id);
    try {
      await api.deleteContact(person.id);
      if (draft?.contact_email && draft.contact_email.toLowerCase() === (person.email || '').toLowerCase()) {
        setDraft({ ...draft, contact_email: null });
      }
      if (contactForm?.id === person.id) closeContactForm();
      notify(`Deleted ${label} from ${person.company} contacts.`);
      await load();
    } catch (error: any) {
      notify(error?.message || 'Could not delete that contact.');
    } finally {
      setBusy(null);
    }
  };

  const submitContact = async () => {
    if (!contactForm) return;
    const email = contactForm.email.trim();
    if (email && !EMAIL_RE.test(email)) return;
    setBusy('contact');
    try {
      if (contactForm.id) {
        await api.updateContact(contactForm.id, {
          name: contactForm.name,
          title: contactForm.title,
          email,
          kind: contactForm.kind,
        });
        notify(`Updated ${email || contactForm.name} at ${contactForm.company}.`);
      } else {
        await api.createContact(contactForm);
        notify(`Saved contact at ${contactForm.company}.`);
      }
      closeContactForm();
      await load();
    } catch (error: any) {
      notify(error?.message || 'Could not save that contact.');
    } finally {
      setBusy(null);
    }
  };

  const moveContact = async () => {
    if (!contactForm?.id) return;
    const company = (movingTo || '').trim();
    if (!company || company.toLowerCase() === contactForm.company.toLowerCase()) return;
    setBusy('move');
    try {
      const from = contactForm.company;
      const result = await api.moveContact(contactForm.id, { company });
      const linked = Number(result?.linked_steps || 0);
      const released = Number(result?.released_steps || 0);
      notify(
        `Moved ${contactForm.name || contactForm.email || 'contact'} to ${company}.` +
          (linked ? ` ${linked} scheduled step${linked === 1 ? '' : 's'} there will use it.` : '') +
          (released
            ? ` ${released} scheduled step${released === 1 ? '' : 's'} at ${from} now ${result?.fallback_email ? `use ${result.fallback_email}` : 'have no contact'}.`
            : '')
      );
      // The open draft may have been addressed to this person at the old company.
      if (
        draft?.contact_email &&
        (contactForm.email || '').toLowerCase() === draft.contact_email.toLowerCase() &&
        activeStep?.company?.toLowerCase() === from.toLowerCase()
      ) {
        setDraft({ ...draft, contact_email: null });
      }
      setContactForm({ ...contactForm, company });
      setMovingTo(null);
      await load();
    } catch (error: any) {
      notify(error?.message || 'Could not move that contact.');
    } finally {
      setBusy(null);
    }
  };

  const copyDraft = async () => {
    if (!draft) return;
    try {
      const text = draft.kind === 'referral_dm' ? draft.body : `Subject: ${draft.subject}\n\n${draft.body}`;
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (_) {
      notify('Copy failed. Select the text instead.');
    }
  };

  const contactsFor = (company: string) =>
    contacts.filter((person) => person.company?.toLowerCase() === (company || '').toLowerCase());

  return (
    <>
      <TopBar title="Outreach" />

      <main className="flex-1 p-8 max-w-[1304px] w-full mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-ink-primary">Follow-up Emails</h1>
            <p className="text-sm text-ink-secondary mt-1 max-w-2xl">
              Every application gets three scheduled follow-ups, drafted for you. Review, edit, send from your own
              inbox, then mark it sent. Nothing is ever sent automatically.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => openContactForm({ company: '', name: '', title: '', email: '', kind: 'recruiter' })}
              className="flex items-center gap-2 px-3.5 py-2 bg-brand-surface text-ink-primary border border-edge-default rounded-btn text-xs font-semibold hover:bg-brand-subtle shadow-subtle"
            >
              <UserPlus className="w-3.5 h-3.5 text-brand-blue" />
              Add contact
            </button>
            <button
              onClick={load}
              className="p-2 bg-brand-surface border border-edge-default rounded-btn text-ink-muted hover:text-ink-primary shadow-subtle"
              title="Refresh"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {toast && (
          <div className="p-3 text-xs font-medium bg-brand-light text-brand-deep border border-blue-200 rounded-btn">
            {toast}
          </div>
        )}

        {error && (
          <div className="p-3 text-xs font-medium bg-rose-50 text-status-error border border-rose-200 rounded-btn flex items-center justify-between">
            <span className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4" />
              {error}
            </span>
            <button onClick={load} className="font-semibold underline">
              Retry
            </button>
          </div>
        )}

        {/* Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: 'Due now', value: dueSteps.length, icon: Clock, tone: 'text-status-warning' },
            { label: 'Scheduled', value: upcomingSteps.length, icon: CalendarClock, tone: 'text-brand-blue' },
            { label: 'Sent', value: steps.filter((step) => step.status === 'sent').length, icon: Check, tone: 'text-status-success' },
            { label: 'Contacts', value: contacts.length, icon: Users, tone: 'text-ink-secondary' },
          ].map((stat) => {
            const Icon = stat.icon;
            return (
              <div key={stat.label} className="bg-brand-surface border border-edge-default rounded-card p-4 shadow-subtle">
                <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                  <Icon className={`w-3.5 h-3.5 ${stat.tone}`} />
                  {stat.label}
                </div>
                <div className="text-2xl font-bold text-ink-primary mt-1.5 tabular-nums">{stat.value}</div>
              </div>
            );
          })}
        </div>

        {/* Add contact */}
        {contactForm && (
          <div ref={contactFormRef} className="bg-brand-surface border border-edge-default rounded-card p-5 shadow-subtle">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-sm font-semibold text-ink-primary">
                  {contactForm.id ? 'Edit contact' : 'Add a contact'}
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  {contactForm.id
                    ? 'Fix a wrong or stale address, or delete a contact that no longer works here.'
                    : 'Recruiters and HR get status follow-ups. A referral contact unlocks the referral-ask step.'}
                </p>
              </div>
              <button onClick={closeContactForm} className="text-ink-muted hover:text-ink-primary p-1">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 mt-4">
              {contactForm.id ? (
                movingTo === null ? (
                  <div className="flex items-center gap-1">
                    <div className="flex-1 min-w-0 px-3 py-2 text-sm border border-edge-default rounded-btn bg-brand-subtle text-ink-muted truncate">
                      {contactForm.company}
                    </div>
                    <button
                      onClick={() => setMovingTo(contactForm.company)}
                      title="Move this contact to another company"
                      className="p-2 text-ink-muted hover:text-brand-blue border border-edge-default rounded-btn bg-white"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1">
                    <input
                      value={movingTo}
                      onChange={(event) => setMovingTo(event.target.value)}
                      placeholder="New company"
                      className="flex-1 min-w-0 px-2 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
                    />
                    <button
                      onClick={moveContact}
                      disabled={
                        busy === 'move' ||
                        !movingTo.trim() ||
                        movingTo.trim().toLowerCase() === contactForm.company.toLowerCase()
                      }
                      className="px-2 py-2 text-[11px] font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep disabled:opacity-50"
                    >
                      {busy === 'move' ? 'Moving…' : 'Move'}
                    </button>
                    <button onClick={() => setMovingTo(null)} title="Cancel move" className="p-2 text-ink-muted hover:text-ink-primary">
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )
              ) : (
                <input
                  value={contactForm.company}
                  onChange={(event) => setContactForm({ ...contactForm, company: event.target.value })}
                  placeholder="Company"
                  className="px-3 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
                />
              )}
              <input
                value={contactForm.name}
                onChange={(event) => setContactForm({ ...contactForm, name: event.target.value })}
                placeholder="Name"
                className="px-3 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
              />
              <input
                value={contactForm.email}
                onChange={(event) => setContactForm({ ...contactForm, email: event.target.value })}
                placeholder="Email"
                className="px-3 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
              />
              <input
                value={contactForm.title}
                onChange={(event) => setContactForm({ ...contactForm, title: event.target.value })}
                placeholder="Title (optional)"
                className="px-3 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
              />
              <select
                value={contactForm.kind}
                onChange={(event) => setContactForm({ ...contactForm, kind: event.target.value })}
                className="px-3 py-2 text-sm border border-edge-default rounded-btn bg-white focus:outline-none focus:border-brand-blue"
              >
                {CONTACT_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {kind}
                  </option>
                ))}
              </select>
            </div>
            {contactForm.id ? (
              <p className="mt-2 text-[11px] text-ink-muted">
                Company changes only through Move — scheduled steps at the old company fall back to another contact there, or to none.
              </p>
            ) : null}
            {contactForm.email.trim() && !EMAIL_RE.test(contactForm.email.trim()) ? (
              <p className="mt-2 text-[11px] text-status-error">Enter a valid email address, or leave it empty.</p>
            ) : null}
            <div className="flex items-center justify-between gap-2 mt-3">
              <div>
                {contactForm.id && (
                  <button
                    onClick={() => removeContact({ id: contactForm.id!, company: contactForm.company, name: contactForm.name, email: contactForm.email })}
                    disabled={busy === contactForm.id}
                    className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-status-error border border-rose-200 bg-rose-50 rounded-btn hover:bg-rose-100 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={closeContactForm}
                  className="px-3 py-2 text-xs font-semibold text-ink-secondary border border-edge-default rounded-btn bg-white hover:text-ink-primary"
                >
                  Cancel
                </button>
                <button
                  onClick={submitContact}
                  disabled={
                    busy === 'contact' ||
                    !contactForm.company.trim() ||
                    (!contactForm.email.trim() && !contactForm.name.trim()) ||
                    (!!contactForm.email.trim() && !EMAIL_RE.test(contactForm.email.trim()))
                  }
                  className="px-4 py-2 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep disabled:opacity-50"
                >
                  {busy === 'contact' ? 'Saving…' : contactForm.id ? 'Save changes' : 'Save contact'}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="grid lg:grid-cols-5 gap-5 items-start">
          {/* Queue */}
          <div className="lg:col-span-3 space-y-4">
            <div className="flex items-center gap-2 border-b border-edge-default pb-3">
              {[
                { id: 'due', label: `Due now (${dueSteps.length})` },
                { id: 'upcoming', label: `Upcoming (${upcomingSteps.length})` },
                { id: 'done', label: `Sent & skipped (${doneSteps.length})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setFilter(tab.id as any)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-btn transition-colors ${
                    filter === tab.id
                      ? 'bg-brand-blue text-white shadow-subtle'
                      : 'bg-white text-ink-secondary border border-edge-default hover:text-ink-primary'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {loading ? (
              <div className="p-10 text-center text-sm text-ink-muted">Loading your follow-up plan…</div>
            ) : visible.length === 0 ? (
              <div className="bg-brand-surface border border-edge-default rounded-card p-10 text-center space-y-3 shadow-subtle">
                <Sparkles className="w-8 h-8 text-brand-blue mx-auto" />
                <p className="text-sm font-semibold text-ink-primary">
                  {filter === 'due' ? 'Nothing is due right now.' : filter === 'upcoming' ? 'No scheduled follow-ups yet.' : 'No completed steps yet.'}
                </p>
                <p className="text-xs text-ink-muted max-w-sm mx-auto leading-relaxed">
                  Mark a job as applied from the Chrome extension and ApplyRecall schedules three follow-ups — with
                  any HR email it found on the page already attached.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {visible.map((step) => {
                  const people = contactsFor(step.company);
                  const contact = step.contact_name || step.contact_email;
                  const due = isDue(step);
                  return (
                    <div
                      key={step.id}
                      className={`bg-brand-surface border rounded-card p-5 shadow-subtle space-y-3 ${
                        activeStep?.id === step.id ? 'border-brand-blue ring-1 ring-brand-blue/20' : 'border-edge-default'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-ink-primary">{step.company}</span>
                            <span className="text-xs text-ink-secondary">{step.position}</span>
                            <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-light text-brand-deep border border-blue-200">
                              {KIND_LABELS[step.kind] || step.kind}
                            </span>
                            {step.status !== 'scheduled' && (
                              <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-brand-subtle text-ink-muted">
                                {step.status}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 text-xs text-ink-muted mt-1.5 flex-wrap">
                            <span className={`flex items-center gap-1 ${due ? 'text-status-warning font-semibold' : ''}`}>
                              <CalendarClock className="w-3.5 h-3.5" />
                              {due ? 'Due now' : `Due ${formatDate(step.due_at)}`}
                            </span>
                            <span>•</span>
                            <span className="flex items-center gap-1">
                              <Mail className="w-3.5 h-3.5" />
                              {contact ? contact : 'No contact email yet'}
                            </span>
                          </div>
                        </div>
                        <span className="text-[11px] text-ink-muted whitespace-nowrap">Applied {formatDate(step.applied_at)}</span>
                      </div>

                      {people.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {people.slice(0, 4).map((person) => (
                            <button
                              key={person.id}
                              onClick={() => editContact(person)}
                              title={`Edit ${person.email || person.name}`}
                              className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-brand-soft border border-edge-default text-ink-secondary hover:border-brand-blue hover:text-brand-blue"
                            >
                              {person.kind}: {person.name || person.email}
                            </button>
                          ))}
                          <button
                            onClick={() => openContactForm({ company: step.company, name: '', title: '', email: '', kind: 'recruiter' })}
                            className="text-[10px] font-semibold text-brand-blue hover:text-brand-deep px-1"
                          >
                            + add
                          </button>
                        </div>
                      )}

                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          onClick={() => openDraft(step)}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep shadow-subtle"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {step.subject ? 'Open draft' : 'Write draft'}
                        </button>
                        <button
                          onClick={() => referralAsk(step)}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-primary hover:bg-brand-subtle"
                        >
                          <Users className="w-3.5 h-3.5 text-ink-muted" />
                          Ask for referral
                        </button>
                        <button
                          onClick={() => referralDm(step)}
                          className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-brand-deep hover:bg-brand-light"
                        >
                          <Sparkles className="w-3.5 h-3.5 text-brand-blue" />
                          LinkedIn DM
                        </button>
                        {step.status === 'scheduled' && (
                          <>
                            <button
                              onClick={() => markSent(step)}
                              disabled={busy === step.id}
                              className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-secondary hover:text-status-success"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Mark sent
                            </button>
                            <button
                              onClick={() => snooze(step)}
                              disabled={busy === step.id}
                              className="px-3 py-1.5 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-secondary hover:text-ink-primary"
                            >
                              Snooze 3d
                            </button>
                            <button
                              onClick={() => skip(step)}
                              disabled={busy === step.id}
                              title="Skip this step"
                              className="p-1.5 text-ink-muted hover:text-status-error"
                            >
                              <SkipForward className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Composer */}
          <div className="lg:col-span-2 lg:sticky lg:top-6">
            <div className="bg-brand-surface border border-edge-default rounded-card shadow-subtle overflow-hidden">
              <div className="px-5 py-4 border-b border-edge-default flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-ink-primary">Draft</h2>
                  <p className="text-[11px] text-ink-muted">
                    {activeStep
                      ? `${activeStep.company} · ${KIND_LABELS[draft?.kind || activeStep.kind] || draft?.kind || activeStep.kind}`
                      : 'Pick a follow-up to draft it'}
                  </p>
                </div>
                {activeStep && (
                  <button onClick={() => { setActiveStep(null); setDraft(null); }} className="p-1 text-ink-muted hover:text-ink-primary">
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              {!activeStep ? (
                <div className="p-8 text-center space-y-2">
                  <Mail className="w-7 h-7 text-ink-disabled mx-auto" />
                  <p className="text-xs text-ink-muted leading-relaxed">
                    Choose a step and ApplyRecall writes a short, factual email or LinkedIn DM using the role, company,
                    your name and saved contacts. Edit it freely before sending.
                  </p>
                </div>
              ) : draftLoading ? (
                <div className="p-8 text-center text-xs text-ink-muted">Writing your draft…</div>
              ) : draft ? (
                <div className="p-5 space-y-3">
                  <div className="flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                    <span className={`px-2 py-0.5 rounded-full border ${draft.ai_generated ? 'bg-brand-light text-brand-deep border-blue-200' : 'bg-brand-subtle border-edge-default'}`}>
                      {draft.ai_generated ? `Gemini · ${draft.model || 'ai'}` : 'Template'}
                    </span>
                    {draft.kind === 'referral_dm' && (
                      <span
                        className={`px-2 py-0.5 rounded-full border ${
                          (draft.body?.trim() ? draft.body.trim().split(/\s+/).length : 0) <= 65
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {draft.body?.trim() ? draft.body.trim().split(/\s+/).length : 0}/65 words
                      </span>
                    )}
                  </div>

                  {draft.kind === 'referral_dm' ? (
                    <p className="text-[11px] text-ink-muted leading-relaxed">
                      Short LinkedIn connection note / DM — copy it directly and send to someone at {activeStep.company}.
                    </p>
                  ) : (
                    <>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <label htmlFor="outreach-recipient" className="text-[11px] font-semibold text-ink-secondary shrink-0">
                            To:
                          </label>
                          <input
                            id="outreach-recipient"
                            type="email"
                            value={draft.recipient || ''}
                            onChange={(event) => setDraft({ ...draft, recipient: event.target.value })}
                            placeholder="Add a recipient email"
                            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
                          />
                          {draft.contact_email &&
                          (draft.recipient || '').trim().toLowerCase() === draft.contact_email.toLowerCase() ? (
                            <span className="flex items-center gap-1 text-[10px] font-semibold text-status-success whitespace-nowrap">
                              <Check className="w-3 h-3" />
                              Saved
                            </span>
                          ) : (
                            <button
                              onClick={saveRecipientContact}
                              disabled={savingContact || !EMAIL_RE.test((draft.recipient || '').trim())}
                              title={`Save this address to ${activeStep.company}'s contacts`}
                              className="flex items-center gap-1 px-2 py-1.5 text-[10px] font-semibold text-brand-blue bg-white border border-edge-default rounded-btn hover:bg-brand-subtle disabled:opacity-50 whitespace-nowrap"
                            >
                              <UserPlus className="w-3 h-3" />
                              {savingContact ? 'Saving…' : 'Save to contacts'}
                            </button>
                          )}
                        </div>
                        <p className="text-[10px] text-ink-muted pl-6 leading-relaxed">
                          {draft.contact_email &&
                          (draft.recipient || '').trim().toLowerCase() === draft.contact_email.toLowerCase()
                            ? `Saved for ${activeStep.company} — later steps and other pages reuse this address.`
                            : `Only this draft uses it until you save it to ${activeStep.company}'s contacts.`}
                        </p>
                      </div>

                      <input
                        value={draft.subject}
                        onChange={(event) => setDraft({ ...draft, subject: event.target.value })}
                        className="w-full px-3 py-2 text-sm font-medium border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
                      />
                    </>
                  )}
                  <textarea
                    rows={draft.kind === 'referral_dm' ? 8 : 14}
                    value={draft.body}
                    onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                    className="w-full px-3 py-2 text-sm border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue resize-none leading-relaxed"
                  />

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      onClick={copyDraft}
                      className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-ink-secondary border border-edge-default rounded-btn bg-white hover:text-ink-primary"
                    >
                      {copied ? <Check className="w-3.5 h-3.5 text-status-success" /> : <Copy className="w-3.5 h-3.5" />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={regenerate}
                        disabled={draftLoading}
                        className="p-2 text-ink-muted hover:text-brand-blue border border-edge-default rounded-btn bg-white"
                        title="Regenerate the draft"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      {draft.kind === 'referral_dm' ? (
                        <a
                          href={`https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(activeStep.company || '')}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep shadow-subtle"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          Find on LinkedIn
                        </a>
                      ) : (
                        <>
                          <a
                            href={mailtoHref(draft)}
                            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border border-edge-default rounded-btn bg-white text-ink-primary hover:bg-brand-subtle"
                          >
                            <Mail className="w-3.5 h-3.5 text-ink-muted" />
                            Mail app
                          </a>
                          <a
                            href={gmailHref(draft)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep shadow-subtle"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            Gmail
                          </a>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1 border-t border-edge-default mt-1">
                    {draft.id ? (
                      <>
                        <button
                          onClick={saveDraft}
                          disabled={busy === 'save'}
                          className="flex-1 px-3 py-2 text-xs font-semibold border border-edge-default rounded-btn bg-white text-ink-primary hover:bg-brand-subtle"
                        >
                          {busy === 'save' ? 'Saving…' : 'Save edits'}
                        </button>
                        <button
                          onClick={() => activeStep && markSent(activeStep)}
                          className="flex-1 px-3 py-2 text-xs font-semibold bg-ink-primary text-white rounded-btn hover:bg-black"
                        >
                          I sent it
                        </button>
                      </>
                    ) : (
                      <p className="text-[11px] text-ink-muted leading-relaxed">
                        {draft.kind === 'referral_dm'
                          ? 'This LinkedIn DM preview is ready to copy — open Find on LinkedIn and paste it.'
                          : 'This referral draft is not tied to a scheduled step — copy it or open it in Gmail when you are ready.'}
                      </p>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center text-xs text-ink-muted">No draft yet.</div>
              )}
            </div>

            {activeStep && contactsFor(activeStep.company).length > 0 && (
              <div className="mt-3 bg-brand-soft border border-edge-default rounded-card p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted mb-2">
                  People at {activeStep.company}
                </p>
                <div className="space-y-1.5">
                  {contactsFor(activeStep.company).map((person) => (
                    <div key={person.id} className="text-xs text-ink-secondary flex items-center justify-between gap-2">
                      <span className="truncate min-w-0">
                        <span className="font-medium text-ink-primary">{person.name || person.email || 'Unnamed'}</span>
                        {person.title ? ` · ${person.title}` : ''}
                        {person.email ? <span className="block text-[10px] text-ink-muted truncate">{person.email}</span> : null}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white border border-edge-default text-ink-muted">
                          {person.kind}
                        </span>
                        <button
                          onClick={() => editContact(person)}
                          title="Edit this contact"
                          className="p-1 text-ink-muted hover:text-brand-blue"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          onClick={() => removeContact(person)}
                          disabled={busy === person.id}
                          title="Delete this contact"
                          className="p-1 text-ink-muted hover:text-status-error disabled:opacity-50"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </>
  );
}
