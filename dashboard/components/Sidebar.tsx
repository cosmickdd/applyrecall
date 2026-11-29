'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  Briefcase,
  BookOpen,
  User,
  Bell,
  Settings,
  Send,
  Puzzle,
  LogOut,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, COUNTS_CHANGED_EVENT, USAGE_CHANGED_EVENT, openUpgradeModal } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

const mainNavItems = [
  { name: 'Overview', href: '/overview', icon: LayoutDashboard },
  { name: 'Applications', href: '/applications', icon: Briefcase },
  { name: 'Answer Library', href: '/answers', icon: BookOpen },
  { name: 'Outreach', href: '/outreach', icon: Sparkles },
  { name: 'Reminders', href: '/reminders', icon: Bell },
];

const accountNavItems = [
  { name: 'Chrome Extension', href: '/extension', icon: Puzzle },
  { name: 'My Profile', href: '/profile', icon: User },
  { name: 'Settings', href: '/settings', icon: Settings },
];

export default function Sidebar() {
  const pathname = usePathname();
  const [summary, setSummary] = useState<any>(null);
  const { user, profile, signOut } = useAuth();

  useEffect(() => {
    const refresh = () => api.getSummary().then(setSummary).catch(() => {});
    refresh();
    window.addEventListener(COUNTS_CHANGED_EVENT, refresh);
    window.addEventListener(USAGE_CHANGED_EVENT, refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.removeEventListener(COUNTS_CHANGED_EVENT, refresh);
      window.removeEventListener(USAGE_CHANGED_EVENT, refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [pathname]);

  const displayName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    (user?.email ? user.email.split('@')[0] : 'Your Account');
  const displayEmail = profile?.email || user?.email || '';
  const initials =
    displayName
      .split(' ')
      .map((n: string) => n[0])
      .join('')
      .substring(0, 2)
      .toUpperCase() || 'AR';

  const renderGroup = (label: string, items: typeof mainNavItems) => (
    <div className="space-y-1">
      <p className="px-4 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
        {label}
      </p>
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = pathname === item.href;
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`relative flex items-center justify-between px-4 py-2.5 rounded-full text-[13.5px] transition-all ${
              isActive
                ? 'bg-brand-light text-brand-blue font-semibold'
                : 'text-ink-secondary font-medium hover:bg-brand-soft hover:text-ink-primary'
            }`}
          >
            {isActive && (
              <span
                aria-hidden="true"
                className="absolute left-0 top-1/2 -translate-y-1/2 h-5 w-1 rounded-r-full bg-brand-blue"
              />
            )}
            <div className="flex items-center gap-3">
              <Icon
                className={`w-[18px] h-[18px] ${
                  isActive ? 'text-brand-blue' : 'text-ink-muted'
                }`}
                strokeWidth={1.9}
              />
              <span>{item.name}</span>
            </div>
            {item.name === 'Outreach' && summary?.follow_ups_due > 0 && (
              <span className="bg-brand-blue text-white text-[10.5px] font-bold px-2 py-0.5 rounded-full">
                {summary.follow_ups_due}
              </span>
            )}
          </Link>
        );
      })}
    </div>
  );

  return (
    <aside className="hidden lg:flex w-[248px] flex-shrink-0 flex-col justify-between bg-brand-surface rounded-[24px] shadow-subtle border border-edge-default/70 m-3.5 mr-0 h-[calc(100vh-28px)] sticky top-3.5 select-none z-30 overflow-hidden">
      <div className="overflow-y-auto pt-5 px-3 space-y-6">
        {/* Brand Header */}
        <Link href="/overview" className="px-3 flex items-center gap-3 group">
          <div className="w-9 h-9 rounded-xl bg-brand-blue flex items-center justify-center text-white shadow-subtle group-hover:bg-brand-deep transition-colors">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" fill="currentColor" />
            </svg>
          </div>
          <div>
            <span className="font-bold text-[16px] tracking-tight text-ink-primary block leading-none">
              ApplyRecall
            </span>
            <span className="text-[11px] text-ink-muted font-medium mt-1 block">
              Job Search Workspace
            </span>
          </div>
        </Link>

        {/* Navigation */}
        <nav className="space-y-5">
          {renderGroup('Job Search', mainNavItems)}
          {renderGroup('Tools & Account', accountNavItems)}
        </nav>
      </div>

      {/* Bottom Tool Connections & User Info */}
      <div className="p-3.5 border-t border-edge-default/80 space-y-3 bg-brand-surface">
        <Link
          href="/settings"
          className="block bg-brand-soft hover:bg-brand-subtle border border-edge-default/80 rounded-[16px] p-3 space-y-2 transition-colors cursor-pointer group"
          title="Manage Extension and Telegram connections"
        >
          <div className="flex items-center justify-between text-[11.5px]">
            <div className="flex items-center gap-2 text-ink-secondary group-hover:text-ink-primary font-medium">
              <Puzzle className="w-3.5 h-3.5 text-ink-muted group-hover:text-brand-blue" strokeWidth={2} />
              <span>Browser Extension</span>
            </div>
            <span
              className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${
                summary?.extension_connected
                  ? 'bg-emerald-100 text-status-success'
                  : 'bg-white text-ink-muted border border-edge-default'
              }`}
            >
              {summary?.extension_connected ? 'Connected' : 'Not linked'}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11.5px]">
            <div className="flex items-center gap-2 text-ink-secondary group-hover:text-ink-primary font-medium">
              <Send className="w-3.5 h-3.5 text-ink-muted group-hover:text-brand-blue" strokeWidth={2} />
              <span>Telegram Bot</span>
            </div>
            <span
              className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${
                summary?.telegram_connected
                  ? 'bg-emerald-100 text-status-success'
                  : 'bg-white text-ink-muted border border-edge-default'
              }`}
            >
              {summary?.telegram_connected ? 'Connected' : 'Not linked'}
            </span>
          </div>

          {summary && (
            <div className="flex items-center justify-between text-[11.5px] pt-1 border-t border-edge-default/60">
              <div className="flex items-center gap-2 text-ink-secondary group-hover:text-ink-primary font-medium">
                <Sparkles className="w-3.5 h-3.5 text-brand-blue" strokeWidth={2} />
                <span>AI Credits</span>
              </div>
              <span
                className={`text-[10.5px] font-semibold px-2 py-0.5 rounded-full ${
                  summary.plan === 'pro'
                    ? 'bg-brand-light text-brand-blue'
                    : (summary.ai_credits_remaining ?? 10) <= 2
                    ? 'bg-amber-100 text-amber-800'
                    : 'bg-white text-ink-secondary border border-edge-default'
                }`}
              >
                {summary.plan === 'pro'
                  ? 'Pro'
                  : `${summary.ai_credits_remaining ?? 10}/${summary.ai_credits_limit ?? 10}`}
              </span>
            </div>
          )}
        </Link>

        {summary && summary.plan !== 'pro' && (
          <button
            type="button"
            onClick={() => openUpgradeModal()}
            className="w-full flex items-center justify-between px-3 py-2 rounded-[14px] bg-brand-light hover:bg-brand-blue hover:text-white border border-blue-200/80 text-[11.5px] font-semibold text-brand-blue transition-colors"
          >
            <span className="flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Unlock Placement Pass</span>
            </span>
            <span className="text-[10.5px] opacity-85">₹149 UPI</span>
          </button>
        )}

        <a
          href="https://t.me/APPLYRECALLBOT"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center justify-between px-3 py-2 rounded-[14px] bg-sky-50/80 hover:bg-sky-100/80 border border-sky-200/80 text-[11.5px] font-semibold text-sky-700 transition-colors"
          title="Open ApplyRecall bot in Telegram"
        >
          <span className="flex items-center gap-1.5">
            <Send className="w-3 h-3" />
            <span>Open @APPLYRECALLBOT</span>
          </span>
          <ExternalLink className="w-3 h-3 opacity-80" />
        </a>

        {/* User Card */}
        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-full hover:bg-brand-soft transition-colors">
          <Link href="/profile" className="flex items-center gap-2.5 overflow-hidden flex-1 cursor-pointer">
            <div className="w-9 h-9 rounded-full bg-brand-light text-brand-blue font-bold text-xs flex items-center justify-center flex-shrink-0">
              {initials}
            </div>
            <div className="overflow-hidden flex-1">
              <span className="text-[13px] font-semibold text-ink-primary block truncate leading-tight">
                {displayName}
              </span>
              {displayEmail ? (
                <span className="text-[11px] text-ink-muted block truncate">{displayEmail}</span>
              ) : null}
            </div>
          </Link>
          <button
            onClick={() => signOut()}
            title="Sign out"
            className="p-2 text-ink-muted hover:text-rose-600 hover:bg-rose-50 rounded-full transition-colors flex-shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}
