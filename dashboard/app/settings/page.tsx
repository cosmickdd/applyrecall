'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import TopBar from '@/components/TopBar';
import { 
  Settings as SettingsIcon, 
  Send, 
  Puzzle, 
  Key, 
  Copy, 
  Check, 
  Download, 
  Trash2, 
  RefreshCw,
  ExternalLink,
  Sparkles
} from 'lucide-react';
import { api, USAGE_CHANGED_EVENT, openUpgradeModal } from '@/lib/api';

const TELEGRAM_BOT_USERNAME = 'APPLYRECALLBOT';
const TELEGRAM_BOT_URL = `https://t.me/${TELEGRAM_BOT_USERNAME}`;

export default function SettingsPage() {
  const [extCode, setExtCode] = useState<string | null>(null);
  const [extLoading, setExtLoading] = useState(false);
  const [extError, setExtError] = useState<string | null>(null);
  const [tgCode, setTgCode] = useState<string | null>(null);
  const [tgLoading, setTgLoading] = useState(false);
  const [tgError, setTgError] = useState<string | null>(null);
  const [tgConnected, setTgConnected] = useState<boolean | null>(null);
  const [tgBotInfo, setTgBotInfo] = useState<{ bot_username?: string; webhook_ok?: boolean } | null>(null);
  const [billing, setBilling] = useState<any>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [exportError, setExportError] = useState<string | null>(null);

  const refreshTelegramState = async () => {
    try {
      const [summary, botStatus, billingStatus] = await Promise.all([
        api.getSummary().catch(() => null),
        api.getTelegramStatus().catch(() => null),
        api.getBillingStatus().catch(() => null),
      ]);
      if (summary) setTgConnected(Boolean(summary.telegram_connected));
      if (botStatus) setTgBotInfo(botStatus);
      if (billingStatus) setBilling(billingStatus);
    } catch {
      // ignore initial status fetch errors
    }
  };

  useEffect(() => {
    refreshTelegramState();
    window.addEventListener(USAGE_CHANGED_EVENT, refreshTelegramState);
    return () => window.removeEventListener(USAGE_CHANGED_EVENT, refreshTelegramState);
  }, []);

  const generateExtensionCode = async () => {
    try {
      setExtLoading(true);
      setExtError(null);
      const res = await api.generatePairingCode('extension');
      setExtCode(res.code);
    } catch (e: any) {
      console.error(e);
      setExtError(e.message || 'Failed to generate extension pairing code');
    } finally {
      setExtLoading(false);
    }
  };

  const generateTelegramCode = async () => {
    try {
      setTgLoading(true);
      setTgError(null);
      const res = await api.generatePairingCode('telegram');
      setTgCode(res.code);
    } catch (e: any) {
      console.error(e);
      setTgError(e.message || 'Failed to generate Telegram pairing code');
    } finally {
      setTgLoading(false);
    }
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleExport = async () => {
    try {
      setExportError(null);
      const data = await api.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `applyrecall-export-${new Date().toISOString().substring(0, 10)}.json`;
      a.click();
    } catch (e: any) {
      setExportError(e?.message || 'Export failed. Check your connection and try again.');
    }
  };

  return (
    <>
      <TopBar title="Settings &amp; Connections" />

      <main className="flex-1 p-8 max-w-[1304px] w-full mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-primary">Settings &amp; Surface Connections</h1>
          <p className="text-sm text-ink-secondary mt-1">
            Pair your Chrome extension and Telegram assistant using secure one-time pairing codes.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Chrome Extension Pairing */}
          <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle space-y-4">
            <div className="flex items-center gap-2.5 pb-3 border-b border-edge-default">
              <Puzzle className="w-5 h-5 text-brand-blue" />
              <div>
                <h2 className="text-sm font-bold text-ink-primary uppercase tracking-wide">Chrome Extension Pairing</h2>
                <span className="text-xs text-ink-muted">Connect your browser extension to this account</span>
              </div>
            </div>

            <p className="text-xs text-ink-secondary leading-relaxed">
              Generate a temporary 6-character code and enter it into the ApplyRecall extension popup. Valid for 15 minutes.
            </p>

            {extError && (
              <div className="p-2.5 rounded-btn bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {extError}
              </div>
            )}

            {extCode && (
              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-btn text-xs text-status-success font-medium flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 flex-shrink-0" />
                <span>Active code generated! Enter <strong>{extCode}</strong> in your extension popup.</span>
              </div>
            )}

            <div className="p-4 bg-brand-soft rounded-btn border border-edge-default flex items-center justify-between">
              <div>
                <span className="text-[11px] font-semibold text-ink-muted block uppercase tracking-wider">Extension Pairing Code</span>
                <span className="text-xl font-mono font-bold text-brand-blue tracking-widest mt-0.5 block">
                  {extCode || '••••••'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {extCode && (
                  <button
                    onClick={() => copyToClipboard(extCode, 'ext')}
                    className="p-2 bg-white border border-edge-default rounded-btn text-ink-secondary hover:text-ink-primary"
                    title="Copy code"
                  >
                    {copiedKey === 'ext' ? <Check className="w-4 h-4 text-status-success" /> : <Copy className="w-4 h-4" />}
                  </button>
                )}
                <button
                  onClick={generateExtensionCode}
                  disabled={extLoading}
                  className="px-4 py-2 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep disabled:opacity-50 shadow-subtle"
                >
                  {extLoading ? 'Generating...' : extCode ? 'Regenerate Code' : 'Generate Code'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-edge-default">
              <Link
                href="/extension"
                className="flex-1 py-2 px-3 text-xs font-semibold bg-brand-light text-brand-blue border border-brand-blue/20 rounded-btn hover:bg-brand-blue hover:text-white transition-all flex items-center justify-center gap-1.5"
              >
                <Puzzle className="w-3.5 h-3.5" />
                <span>View Load Unpacked Setup Guide</span>
              </Link>
              <a
                href="/applyrecall-extension.zip"
                download="applyrecall-extension.zip"
                className="py-2 px-3 text-xs font-semibold bg-white border border-edge-default rounded-btn text-ink-primary hover:bg-brand-subtle transition-all flex items-center gap-1.5 shadow-subtle"
                title="Download Extension ZIP"
              >
                <Download className="w-3.5 h-3.5 text-brand-blue" />
                <span>Download .ZIP</span>
              </a>
            </div>
          </section>

          {/* Telegram Pairing */}
          <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-edge-default">
              <div className="flex items-center gap-2.5">
                <Send className="w-5 h-5 text-sky-600" />
                <div>
                  <h2 className="text-sm font-bold text-ink-primary uppercase tracking-wide">Telegram Assistant Linking</h2>
                  <span className="text-xs text-ink-muted">
                    Chat with{' '}
                    <a
                      href={TELEGRAM_BOT_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-sky-600 hover:underline"
                    >
                      @{tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME}
                    </a>{' '}
                    powered by Gemini
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-full ${
                    tgConnected
                      ? 'bg-emerald-100 text-status-success'
                      : 'bg-brand-soft text-ink-muted border border-edge-default'
                  }`}
                >
                  {tgConnected ? 'Connected' : 'Not linked'}
                </span>
                <button
                  type="button"
                  onClick={refreshTelegramState}
                  className="p-1.5 rounded-btn border border-edge-default bg-white text-ink-muted hover:text-ink-primary"
                  title="Refresh connection status"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <p className="text-xs text-ink-secondary leading-relaxed">
              Generate a one-time code, then tap <strong>Open @{tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME}</strong>{' '}
              for 1-click Telegram linking (or send <code className="bg-slate-100 px-1.5 py-0.5 rounded text-brand-blue font-mono font-bold">/link YOUR_CODE</code>).
            </p>

            {tgError && (
              <div className="p-2.5 rounded-btn bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                {tgError}
              </div>
            )}

            {tgCode && (
              <div className="p-3 bg-sky-50 border border-sky-200 rounded-btn text-xs text-sky-800 space-y-2">
                <div className="font-medium flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 flex-shrink-0 text-sky-600" />
                  <span>
                    Code ready! Tap <strong>Open @{tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME}</strong> below and press <strong>Start</strong>, or send{' '}
                    <code className="bg-white px-1.5 py-0.5 rounded border border-sky-200 font-mono font-bold">/link {tgCode}</code>.
                  </span>
                </div>
              </div>
            )}

            <div className="p-4 bg-brand-soft rounded-btn border border-edge-default flex items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-semibold text-ink-muted block uppercase tracking-wider">Telegram Pairing Code</span>
                <span className="text-xl font-mono font-bold text-sky-600 tracking-widest mt-0.5 block">
                  {tgCode || '••••••'}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {tgCode && (
                  <button
                    onClick={() => copyToClipboard(`/link ${tgCode}`, 'tg')}
                    className="p-2 bg-white border border-edge-default rounded-btn text-ink-secondary hover:text-ink-primary"
                    title="Copy /link command"
                  >
                    {copiedKey === 'tg' ? <Check className="w-4 h-4 text-status-success" /> : <Copy className="w-4 h-4" />}
                  </button>
                )}
                <button
                  onClick={generateTelegramCode}
                  disabled={tgLoading}
                  className="px-4 py-2 text-xs font-semibold bg-sky-600 text-white rounded-btn hover:bg-sky-700 disabled:opacity-50 shadow-subtle"
                >
                  {tgLoading ? 'Generating...' : tgCode ? 'Regenerate Code' : 'Generate Code'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-edge-default">
              <a
                href={
                  tgCode
                    ? `https://t.me/${tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME}?start=${encodeURIComponent(tgCode)}`
                    : `https://t.me/${tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-2.5 px-3 text-xs font-semibold bg-sky-600 text-white rounded-btn hover:bg-sky-700 transition-colors flex items-center justify-center gap-1.5 shadow-subtle"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {tgCode
                    ? `Open @${tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME} & Link`
                    : `Open @${tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME} on Telegram`}
                </span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>

            <div className="p-3 rounded-btn bg-brand-soft/70 border border-edge-default text-[11.5px] text-ink-secondary space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-ink-primary">
                <Sparkles className="w-3.5 h-3.5 text-brand-blue" />
                <span>Log &amp; track straight from your phone via @{tgBotInfo?.bot_username || TELEGRAM_BOT_USERNAME}</span>
              </div>
              <p className="text-ink-muted leading-relaxed">
                Send <code>/apply Company | Role</code>, say &ldquo;Just applied to Zepto as Product Intern on LinkedIn&rdquo;, share a job link, or forward a screenshot/voice note &mdash; plus ask for interview prep or follow-up drafts anytime.
              </p>
            </div>
          </section>
        </div>

        {/* Plan & AI Credits */}
        {billing && (
          <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-edge-default">
              <div className="flex items-center gap-2.5">
                <Sparkles className="w-5 h-5 text-brand-blue" />
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-ink-primary">Plan &amp; AI Credits</h2>
                    <span
                      className={`px-2.5 py-0.5 text-[11px] font-bold rounded-full ${
                        billing.is_pro
                          ? 'bg-emerald-50 text-status-success border border-emerald-200'
                          : 'bg-brand-light text-brand-blue border border-blue-200'
                      }`}
                    >
                      {billing.is_pro ? 'Placement Pass (Pro)' : 'Free Forever + Trial AI'}
                    </span>
                  </div>
                  <p className="text-xs text-ink-muted">
                    Exact saved answer recall &amp; basic form autofill are always unlimited. Credits meter Gemini-generated tailoring, outreach &amp; prep.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openUpgradeModal()}
                className="px-4 py-2 text-xs font-semibold bg-brand-blue text-white rounded-btn hover:bg-brand-deep shadow-subtle shrink-0"
              >
                {billing.is_pro ? 'View Pass Details' : 'Unlock Placement Pass (₹149 UPI)'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-4 rounded-btn bg-brand-soft border border-edge-default space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-ink-secondary">Gemini AI Credits</span>
                  <span className="text-ink-primary tabular-nums">
                    {billing.is_pro
                      ? 'Unlimited'
                      : `${billing.ai_credits_remaining ?? 0} of ${billing.ai_credits_limit ?? 10} remaining`}
                  </span>
                </div>
                {!billing.is_pro && (
                  <div className="h-2 rounded-full bg-white border border-edge-default overflow-hidden">
                    <div
                      className="h-full bg-brand-blue transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((billing.ai_credits_used || 0) / Math.max(1, billing.ai_credits_limit || 10)) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>

              <div className="p-4 rounded-btn bg-brand-soft border border-edge-default space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-ink-secondary">AI Resume-to-Vault Imports</span>
                  <span className="text-ink-primary tabular-nums">
                    {billing.is_pro
                      ? 'Unlimited'
                      : `${billing.resume_imports_remaining ?? 0} of ${billing.resume_imports_limit ?? 1} remaining`}
                  </span>
                </div>
                {!billing.is_pro && (
                  <div className="h-2 rounded-full bg-white border border-edge-default overflow-hidden">
                    <div
                      className="h-full bg-brand-blue transition-all"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round(
                            ((billing.resume_imports_used || 0) / Math.max(1, billing.resume_imports_limit || 1)) * 100
                          )
                        )}%`,
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Data Privacy & Export */}
        <section className="bg-brand-surface p-6 rounded-card border border-edge-default shadow-subtle space-y-4">
          <h2 className="text-sm font-bold text-ink-primary uppercase tracking-wide pb-3 border-b border-edge-default">
            Privacy &amp; Data Control
          </h2>
          <div className="flex items-center justify-between">
            <div>
              <span className="text-sm font-semibold text-ink-primary block">Export Complete Application Archive</span>
              <span className="text-xs text-ink-muted">Download a complete JSON backup of your profile, answer library, applications, and history.</span>
            </div>
            <button
              onClick={handleExport}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white border border-edge-default rounded-btn hover:bg-brand-subtle text-ink-primary"
            >
              <Download className="w-4 h-4 text-ink-muted" />
              <span>Export JSON</span>
            </button>
          </div>
          {exportError && <p className="text-xs font-medium text-status-error">{exportError}</p>}
        </section>
      </main>
    </>
  );
}
