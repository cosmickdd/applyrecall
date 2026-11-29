'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, Briefcase, Sparkles, BookOpen, User } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import Sidebar from '@/components/Sidebar';

const mobileNav = [
  { name: 'Overview', href: '/overview', icon: LayoutDashboard },
  { name: 'Jobs', href: '/applications', icon: Briefcase },
  { name: 'Outreach', href: '/outreach', icon: Sparkles },
  { name: 'Answers', href: '/answers', icon: BookOpen },
  { name: 'Profile', href: '/profile', icon: User },
];

export default function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { token, loading, isConfigured } = useAuth();

  const isAuthOrLanding =
    pathname === '/' ||
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/landing' ||
    pathname?.startsWith('/auth/');
  // /extension is a public install page, so signed-out visitors and crawlers can read it
  const isPublicPage = isAuthOrLanding || pathname === '/extension';

  useEffect(() => {
    if (!loading && isConfigured && !token && !isPublicPage) {
      router.push('/');
    }
  }, [loading, isConfigured, token, isPublicPage, pathname, router]);

  if (isAuthOrLanding) {
    return <main className="min-h-screen">{children}</main>;
  }

  if (loading && !isPublicPage) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-screen bg-brand-soft">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-brand-blue border-t-transparent animate-spin" />
          <span className="text-xs text-ink-muted font-medium">Loading ApplyRecall...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen w-full bg-brand-soft">
      <Sidebar />
      <div className="flex-1 flex flex-col min-w-0 min-h-screen overflow-x-hidden bg-brand-soft pb-20 lg:pb-6">
        {children}
      </div>

      {/* Mobile bottom pill navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed inset-x-0 bottom-3 z-40 flex justify-center px-4"
      >
        <div className="grid w-full max-w-[380px] grid-cols-5 gap-1 rounded-full bg-white/95 backdrop-blur-md p-1.5 shadow-hover border border-edge-default">
          {mobileNav.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-0.5 rounded-full py-2 text-[10.5px] font-semibold transition-colors ${
                  active
                    ? 'bg-brand-blue text-white'
                    : 'text-ink-muted hover:text-ink-primary'
                }`}
              >
                <Icon className="w-4 h-4" strokeWidth={2} />
                <span>{item.name}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
