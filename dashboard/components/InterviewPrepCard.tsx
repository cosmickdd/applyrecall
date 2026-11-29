'use client';

import { useEffect, useRef, useState } from 'react';
import { Sparkles, Send, Copy, Check, RefreshCw, AlertCircle } from 'lucide-react';
import { api } from '@/lib/api';

interface InterviewPrepData {
  application_id: string;
  company: string;
  position: string;
  summary: string;
  likely_questions: string[];
  project_talking_points: string[];
  questions_to_ask: string[];
  ai_generated: boolean;
  model: string;
  telegram_sent: boolean;
}

interface InterviewPrepCardProps {
  applicationId: string;
  company: string;
  position?: string;
  status?: string;
}

export default function InterviewPrepCard({
  applicationId,
  company,
  position,
  status,
}: InterviewPrepCardProps) {
  const [prep, setPrep] = useState<InterviewPrepData | null>(null);
  const [loading, setLoading] = useState(false);
  const [sendingTelegram, setSendingTelegram] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const prevAppIdRef = useRef<string>(applicationId);
  const prevStatusRef = useRef<string | undefined>(status);

  useEffect(() => {
    if (prevAppIdRef.current !== applicationId) {
      prevAppIdRef.current = applicationId;
      prevStatusRef.current = status;
      setPrep(null);
      setError(null);
      setNotice(null);
      return;
    }

    // Automatically generate a brief when the user promotes an open application to Interview.
    if (prevStatusRef.current && prevStatusRef.current !== 'Interview' && status === 'Interview') {
      prevStatusRef.current = status;
      void fetchPrep(false);
      return;
    }

    prevStatusRef.current = status;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId, status]);

  const fetchPrep = async (sendTelegram: boolean) => {
    if (sendTelegram) {
      setSendingTelegram(true);
    } else {
      setLoading(true);
    }
    setError(null);
    setNotice(null);

    try {
      const data = await api.getInterviewPrep(applicationId, sendTelegram);
      setPrep(data);
      if (sendTelegram) {
        setNotice(
          data.telegram_sent
            ? 'Sent interview prep brief to your linked Telegram chat.'
            : 'Brief generated. Link Telegram on the Settings page to push briefs to your phone.'
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Could not generate interview prep brief.');
    } finally {
      setLoading(false);
      setSendingTelegram(false);
    }
  };

  const handleCopy = async () => {
    if (!prep) return;
    const sections = [
      `Interview Prep: ${prep.position} @ ${prep.company}`,
      '',
      prep.summary,
      '',
      'Project Talking Points:',
      ...prep.project_talking_points.map((item) => `- ${item}`),
      '',
      'Likely Questions:',
      ...prep.likely_questions.map((item, idx) => `${idx + 1}. ${item}`),
      '',
      'Questions to Ask:',
      ...prep.questions_to_ask.map((item) => `- ${item}`),
    ];
    try {
      await navigator.clipboard.writeText(sections.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (_) {
      setNotice('Copy failed — select and copy text manually.');
    }
  };

  const isInterviewStage = status === 'Interview';

  return (
    <div
      className={`pt-4 border-t border-edge-default ${
        isInterviewStage ? '' : ''
      }`}
    >
      <div
        className={`rounded-card border p-4 space-y-3 ${
          isInterviewStage
            ? 'bg-amber-50/40 border-amber-200'
            : 'bg-brand-soft border-edge-default'
        }`}
      >
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-ink-primary uppercase tracking-wider">
                Interview Prep Brief
              </span>
              {prep && (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                    prep.ai_generated
                      ? 'bg-brand-light text-brand-deep border-blue-200'
                      : 'bg-white text-ink-secondary border-edge-default'
                  }`}
                >
                  {prep.ai_generated ? <Sparkles className="w-2.5 h-2.5" /> : null}
                  {prep.ai_generated ? `Gemini · ${prep.model}` : 'Structured brief'}
                </span>
              )}
            </div>
            <p className="text-[11px] text-ink-muted mt-0.5">
              Grounded in your saved projects &amp; answers for {position || 'this role'} at {company}.
            </p>
          </div>

          <div className="flex items-center gap-1.5">
            {prep && (
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-edge-default rounded-btn text-ink-secondary hover:text-ink-primary"
                title="Copy prep brief"
              >
                {copied ? <Check className="w-3 h-3 text-status-success" /> : <Copy className="w-3 h-3" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => fetchPrep(false)}
              disabled={loading || sendingTelegram}
              className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep disabled:opacity-60 shadow-subtle"
            >
              {loading ? (
                <RefreshCw className="w-3 h-3 animate-spin" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              <span>{loading ? 'Preparing…' : prep ? 'Refresh' : 'Generate Brief'}</span>
            </button>
            <button
              type="button"
              onClick={() => fetchPrep(true)}
              disabled={loading || sendingTelegram}
              className="flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold bg-white border border-edge-default rounded-btn text-ink-primary hover:bg-brand-subtle disabled:opacity-60"
              title="Send brief to Telegram"
            >
              <Send className="w-3 h-3 text-brand-blue" />
              <span>{sendingTelegram ? 'Sending…' : 'Telegram'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 p-2.5 text-xs text-status-error bg-rose-50 border border-rose-200 rounded-btn">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="p-2.5 text-[11px] font-medium bg-brand-light text-brand-deep border border-blue-200 rounded-btn">
            {notice}
          </div>
        )}

        {prep && (
          <div className="space-y-3 text-xs">
            <p className="text-ink-secondary leading-relaxed bg-white p-3 rounded-btn border border-edge-default">
              {prep.summary}
            </p>

            {prep.project_talking_points.length > 0 && (
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted block mb-1.5">
                  Project Talking Points
                </span>
                <ul className="space-y-1.5 text-ink-primary">
                  {prep.project_talking_points.map((point, idx) => (
                    <li key={idx} className="flex items-start gap-2 bg-white px-3 py-2 rounded-btn border border-edge-default">
                      <span className="w-1.5 h-1.5 rounded-full bg-brand-blue mt-1.5 shrink-0" />
                      <span className="leading-relaxed">{point}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {prep.likely_questions.length > 0 && (
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted block mb-1.5">
                  Likely Interview Questions
                </span>
                <ol className="space-y-1.5 text-ink-primary">
                  {prep.likely_questions.map((question, idx) => (
                    <li key={idx} className="flex items-start gap-2 bg-white px-3 py-2 rounded-btn border border-edge-default">
                      <span className="font-mono text-[10px] font-bold text-brand-blue mt-0.5 shrink-0">
                        {idx + 1}.
                      </span>
                      <span className="leading-relaxed">{question}</span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {prep.questions_to_ask.length > 0 && (
              <div>
                <span className="text-[11px] font-bold uppercase tracking-wider text-ink-muted block mb-1.5">
                  Questions to Ask Them
                </span>
                <ul className="space-y-1.5 text-ink-secondary">
                  {prep.questions_to_ask.map((question, idx) => (
                    <li key={idx} className="flex items-start gap-2 bg-white px-3 py-2 rounded-btn border border-edge-default">
                      <span className="text-brand-blue font-bold shrink-0">?</span>
                      <span className="leading-relaxed">{question}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
