'use client';

import { RefreshCw, Puzzle } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface TopBarProps {
  title?: string;
  onSearch?: (term: string) => void;
  /** Use 2 when the page body renders its own <h1> so the document keeps a single top-level heading. */
  headingLevel?: 1 | 2;
}

export default function TopBar({ title, headingLevel = 1 }: TopBarProps) {
  const Heading = headingLevel === 2 ? 'h2' : 'h1';
  const [checking, setChecking] = useState(false);
  const [notification, setNotification] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<'success' | 'error'>('success');
  const [syncState, setSyncState] = useState<'checking' | 'ok' | 'error'>('checking');

  const checkConnection = useCallback(async () => {
    try {
      await api.getSummary();
      setSyncState('ok');
    } catch {
      setSyncState('error');
    }
  }, []);

  useEffect(() => {
    checkConnection();
  }, [checkConnection]);

  const handleCheckReminders = async () => {
    try {
      setChecking(true);
      const res = await api.checkRemindersNow();
      setNoticeTone('success');
      if (res && res.processed > 0) {
        setNotification(`${res.processed} follow-up${res.processed > 1 ? 's' : ''} ready to review`);
      } else {
        setNotification('All follow-up reminders are up to date.');
      }
      setTimeout(() => setNotification(null), 3500);
    } catch {
      setNoticeTone('error');
      setNotification('Could not check reminders right now. Please try again.');
      setTimeout(() => setNotification(null), 3500);
    } finally {
      setChecking(false);
    }
  };

  return (
    <header className="bg-brand-surface/95 backdrop-blur-md border border-edge-default/70 shadow-subtle rounded-[20px] mx-4 sm:mx-6 mt-3.5 px-5 py-3 flex items-center justify-between gap-3 sticky top-3.5 z-20">
      <div className="flex items-center gap-3 min-w-0">
        <Heading className="text-[16px] sm:text-[17px] font-semibold text-ink-primary tracking-tight truncate">
          {title || 'Overview'}
        </Heading>
      </div>

      <div className="flex items-center gap-2.5 sm:gap-3">
        {notification && (
          <div
            className={`hidden md:block text-xs font-medium px-3.5 py-1.5 rounded-full border ${
              noticeTone === 'error'
                ? 'bg-rose-50 text-status-error border-rose-200'
                : 'bg-emerald-50 text-status-success border-emerald-200'
            }`}
          >
            {notification}
          </div>
        )}

        <Link
          href="/extension"
          className="flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full bg-brand-light text-brand-blue hover:bg-brand-blue hover:text-white transition-all"
          title="Download browser extension & view setup guide"
        >
          <Puzzle className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Get Extension</span>
        </Link>

        <button
          onClick={handleCheckReminders}
          disabled={checking}
          className="flex items-center gap-1.5 text-xs font-semibold px-3.5 py-2 rounded-full border border-edge-default bg-brand-surface hover:bg-brand-soft text-ink-primary transition-colors disabled:opacity-50"
          title="Check for due follow-ups"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin text-brand-blue' : 'text-ink-secondary'}`} />
          <span className="hidden sm:inline">{checking ? 'Checking…' : 'Check Follow-ups'}</span>
        </button>

        <button
          onClick={checkConnection}
          className="flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-full bg-brand-soft text-ink-secondary hover:text-ink-primary transition-colors"
          title={
            syncState === 'ok'
              ? 'Connected to ApplyRecall'
              : syncState === 'error'
                ? 'Connection issue — click to retry'
                : 'Connecting…'
          }
        >
          <span
            className={`w-2 h-2 rounded-full ${
              syncState === 'ok'
                ? 'bg-emerald-500'
                : syncState === 'error'
                  ? 'bg-amber-500'
                  : 'bg-ink-disabled animate-pulse'
            }`}
          />
          <span className="font-medium">
            {syncState === 'ok' ? 'Connected' : syncState === 'error' ? 'Reconnecting' : 'Connecting…'}
          </span>
        </button>
      </div>
    </header>
  );
}
