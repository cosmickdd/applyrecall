'use client';

import { useEffect, useState } from 'react';
import {
  X,
  Sparkles,
  Check,
  Copy,
  Smartphone,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { api } from '@/lib/api';

type TierKey = 'micro_49' | 'season_149' | 'quarter_349';

const PASS_TIERS: {
  key: TierKey;
  title: string;
  price: number;
  cadence: string;
  badge?: string;
  perks: string[];
}[] = [
  {
    key: 'micro_49',
    title: 'Urgency Micro-Pack',
    price: 49,
    cadence: 'One-time UPI',
    perks: ['+15 AI answer tailors & prep briefs', 'No recurring subscription'],
  },
  {
    key: 'season_149',
    title: 'Placement Season Pass',
    price: 149,
    cadence: '1 Month · UPI',
    badge: 'Most Popular',
    perks: [
      'Unlimited AI answer tailoring & Fit Checks',
      'Unlimited LinkedIn referral DMs & Prep Briefs',
      'Unlimited AI Resume-to-Vault imports',
    ],
  },
  {
    key: 'quarter_349',
    title: 'Full Season Quarter',
    price: 349,
    cadence: '3 Months · UPI',
    perks: [
      'Covers an entire internship/placement drive',
      'Priority WhatsApp & Telegram support',
    ],
  },
];

interface PlacementPassModalProps {
  isOpen: boolean;
  reason?: string | null;
  onClose: () => void;
}

export default function PlacementPassModal({
  isOpen,
  reason,
  onClose,
}: PlacementPassModalProps) {
  const [selectedTier, setSelectedTier] = useState<TierKey>('season_149');
  const [billing, setBilling] = useState<any>(null);
  const [utr, setUtr] = useState('');
  const [contact, setContact] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittedMsg, setSubmittedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setSubmittedMsg(null);
    setError(null);
    api.getBillingStatus().then(setBilling).catch(() => {});

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const activeTier = PASS_TIERS.find((t) => t.key === selectedTier) || PASS_TIERS[1];
  const configuredUpiId = billing?.upi_id || process.env.NEXT_PUBLIC_UPI_ID || '';
  const merchantName = billing?.upi_merchant_name || 'ApplyRecall';
  const whatsappNumber = billing?.support_whatsapp || process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP || '';
  const upiDeepLink = configuredUpiId
    ? `upi://pay?pa=${encodeURIComponent(configuredUpiId)}&pn=${encodeURIComponent(merchantName)}&am=${activeTier.price}&cu=INR&tn=${encodeURIComponent(`ApplyRecall ${activeTier.title}`)}`
    : null;
  const whatsappHref = whatsappNumber
    ? `https://wa.me/${whatsappNumber.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(
        `Hi! I want to activate ApplyRecall ${activeTier.title} (₹${activeTier.price})${utr ? ` — UPI Ref: ${utr}` : ''}.`
      )}`
    : null;

  const handleCopyUpi = () => {
    if (!configuredUpiId) return;
    navigator.clipboard.writeText(configuredUpiId);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2000);
  };

  const handleRequestPass = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.requestPlacementPass({
        tier: selectedTier,
        utr: utr.trim() || undefined,
        contact: contact.trim() || undefined,
      });
      setSubmittedMsg(res.message);
      setUtr('');
    } catch (err: any) {
      setError(err?.message || 'Could not log activation request right now.');
    } finally {
      setSubmitting(false);
    }
  };

  const creditsRemaining = billing?.ai_credits_remaining;
  const creditsLimit = billing?.ai_credits_limit;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-[#0F172A]/30 backdrop-blur-md"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="placement-pass-title"
        className="relative w-full max-w-[540px] max-h-[90vh] overflow-y-auto rounded-[28px] bg-white/95 backdrop-blur-2xl border border-white/80 shadow-[0_24px_60px_-15px_rgba(15,23,42,0.28)] p-6 space-y-5 text-[#0F172A]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-brand-light text-brand-blue text-[11px] font-semibold">
              <Sparkles className="w-3 h-3" />
              <span>
                {billing?.is_pro
                  ? 'Placement Pass Active'
                  : typeof creditsRemaining === 'number'
                  ? `${creditsRemaining}/${creditsLimit} free AI credits left`
                  : 'India-First UPI Pass · No Card Needed'}
              </span>
            </div>
            <h2 id="placement-pass-title" className="text-xl font-bold tracking-tight text-ink-primary mt-2">
              Unlock ApplyRecall Placement Pass
            </h2>
            <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
              {reason ||
                'Keep basic form autofill, application tracking, and exact saved answers free forever. Unlock unlimited Gemini tailoring, fit checks & interview prep with a one-time UPI pass.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade modal"
            className="grid h-8 w-8 flex-none place-items-center rounded-full bg-brand-soft text-ink-muted hover:text-ink-primary hover:bg-brand-subtle transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tier Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          {PASS_TIERS.map((tier) => {
            const active = selectedTier === tier.key;
            return (
              <button
                key={tier.key}
                type="button"
                onClick={() => setSelectedTier(tier.key)}
                className={`text-left rounded-[18px] p-3.5 border transition-all flex flex-col justify-between ${
                  active
                    ? 'bg-brand-light/70 border-brand-blue ring-2 ring-brand-blue/20 shadow-subtle'
                    : 'bg-brand-soft/60 border-edge-default hover:border-brand-blue/40'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-ink-secondary">{tier.cadence}</span>
                    {tier.badge && (
                      <span className="px-1.5 py-0.5 text-[9.5px] font-bold rounded-full bg-brand-blue text-white">
                        {tier.badge}
                      </span>
                    )}
                  </div>
                  <div className="text-xl font-bold text-ink-primary mt-1">₹{tier.price}</div>
                  <div className="text-xs font-semibold text-ink-primary mt-0.5">{tier.title}</div>
                </div>
                <ul className="mt-2.5 space-y-1 text-[10.5px] text-ink-secondary">
                  {tier.perks.map((perk) => (
                    <li key={perk} className="flex items-start gap-1">
                      <Check className="w-3 h-3 text-brand-blue shrink-0 mt-0.5" />
                      <span>{perk}</span>
                    </li>
                  ))}
                </ul>
              </button>
            );
          })}
        </div>

        {/* UPI & Manual Validation Flow */}
        <form onSubmit={handleRequestPass} className="rounded-[20px] bg-brand-soft border border-edge-default p-4 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-semibold text-ink-primary">
              <Smartphone className="w-4 h-4 text-brand-blue" />
              <span>Pay ₹{activeTier.price} via any UPI app (GPay, PhonePe, Paytm)</span>
            </div>
            {configuredUpiId && (
              <button
                type="button"
                onClick={handleCopyUpi}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold bg-white border border-edge-default rounded-full hover:bg-brand-subtle"
              >
                {copiedUpi ? <Check className="w-3 h-3 text-status-success" /> : <Copy className="w-3 h-3 text-ink-muted" />}
                <span>{copiedUpi ? 'Copied UPI ID' : configuredUpiId}</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {upiDeepLink && (
              <a
                href={upiDeepLink}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep shadow-subtle"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Open UPI App (₹{activeTier.price})</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {whatsappHref && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-btn hover:bg-emerald-700 shadow-subtle"
              >
                <span>Activate via WhatsApp</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <input
              type="text"
              value={utr}
              onChange={(e) => setUtr(e.target.value)}
              placeholder="UPI Transaction ID / UTR (optional)"
              className="px-3 py-2 text-xs bg-white border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
            />
            <input
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="WhatsApp / Telegram handle (optional)"
              className="px-3 py-2 text-xs bg-white border border-edge-default rounded-btn focus:outline-none focus:border-brand-blue"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 p-2.5 text-xs text-status-error bg-rose-50 border border-rose-200 rounded-btn">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {submittedMsg && (
            <div className="flex items-center gap-2 p-2.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-btn">
              <CheckCircle2 className="w-4 h-4 text-status-success shrink-0" />
              <span>{submittedMsg}</span>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 pt-1">
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
              <ShieldCheck className="w-3.5 h-3.5 text-brand-blue" />
              <span>Manual activation during campus beta &mdash; zero auto-debit</span>
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-semibold bg-ink-primary text-white rounded-btn hover:bg-black disabled:opacity-60 shrink-0"
            >
              {submitting ? 'Submitting…' : 'Request Activation'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
