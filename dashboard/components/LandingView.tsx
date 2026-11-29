'use client'

import { useState, useId, useEffect } from 'react'
import type { SVGProps, MouseEvent } from 'react'
import Link from 'next/link'
import {
  Zap,
  BookmarkCheck,
  Send,
  Clock,
  ShieldCheck,
  Layers,
  ChevronDown,
  ChevronUp,
  Check,
  Lock,
  Laptop,
  Sparkles,
  ArrowRight,
  Puzzle,
  CheckCircle2,
  HelpCircle
} from 'lucide-react'
import ColdEmailCrowdHero from '@/components/ui/cold-email-crowd-hero'
import { Features } from '@/components/ui/features-8'
import AuthModal from '@/components/AuthModal'

const FEATURES = [
  {
    icon: <Zap className="w-4 h-4" strokeWidth={2.2} />,
    tag: 'Extension',
    title: '1-Click Application Autofill',
    description: 'Instantly completes repetitive application forms across Greenhouse, Lever, and Workday'
  },
  {
    icon: <BookmarkCheck className="w-4 h-4" strokeWidth={2.2} />,
    tag: 'Memory',
    title: 'Curated Answer Library',
    description: 'Remembers past approved responses to complex essays and adapts them to new roles'
  },
  {
    icon: <Send className="w-4 h-4" strokeWidth={2.2} />,
    tag: 'Mobile Bot',
    title: 'Telegram Follow-Up Assistant',
    description: 'Chat with @APPLYRECALLBOT on Telegram for daily summaries, Gemini interview prep, and instant updates'
  },
  {
    icon: <Clock className="w-4 h-4" strokeWidth={2.2} />,
    tag: 'Radar',
    title: '7-Day Follow-Up Alerts',
    description: 'Pre-drafts polite check-in emails when recruiters have not responded in over a week'
  },
  {
    icon: <ShieldCheck className="w-4 h-4" strokeWidth={2.2} />,
    tag: 'Privacy',
    title: 'Encrypted Career Vault',
    description: 'Stored safely on your computer. Your application data remains confidential and private'
  },
  {
    icon: <Layers className="w-4 h-4" strokeWidth={2.2} />,
    tag: 'Pipeline',
    title: 'Live Application Tracker',
    description: 'Automatically organizes every applied role across Saved, Applied, Interview, and Offer'
  }
]

const STEPS = [
  {
    title: 'Curate your answers once',
    body: 'Write thoughtful responses to key essay prompts—like “Why this role?” or “Greatest technical accomplishment”. ApplyRecall encrypts and stores them in your career vault.'
  },
  {
    title: 'Autofill in under 1.5 seconds',
    body: 'Navigate to any application on Greenhouse, Lever, Workday, or Handshake. The Chrome extension detects all inputs and auto-completes the application with your approved answers.'
  },
  {
    title: 'Follow-up radar takes over',
    body: 'ApplyRecall logs every submitted job to your tracker. After 7 days of recruiter silence, it cues an automatic check-in notification with a pre-written polite follow-up email.'
  }
]

const ATS_PLATFORMS = [
  { name: 'Greenhouse ATS', desc: '1-click field autofill' },
  { name: 'Lever.co', desc: 'Custom essay recall' },
  { name: 'Workday Jobs', desc: 'Multi-step form support' },
  { name: 'AshbyHQ', desc: 'Instant profile population' },
  { name: 'Taleo Oracle', desc: 'Full profile sync' },
  { name: 'LinkedIn Easy Apply', desc: 'Smart answer prompts' },
  { name: 'Handshake Jobs', desc: 'Student resume match' },
  { name: 'Direct Portals', desc: 'Universal field detection' }
]

const SECURITY_POINTS = [
  {
    icon: <Lock className="w-5 h-5" />,
    title: '256-Bit Cryptography',
    body: 'Device pairing uses SHA-256 hashed keys and 256-bit cryptographically secure random tokens.'
  },
  {
    icon: <ShieldCheck className="w-5 h-5" />,
    title: 'Zero Keystroke Logging',
    body: 'The extension never monitors your keyboard or browsing. It only scans form elements when prompted.'
  },
  {
    icon: <Laptop className="w-5 h-5" />,
    title: 'Private Memory',
    body: 'Your essay answers are stored on-device and in your private authenticated database account.'
  },
  {
    icon: <CheckCircle2 className="w-5 h-5" />,
    title: 'No Third-Party Brokers',
    body: 'We never sell application lists, contact data, or writing samples to advertisers or recruiters.'
  }
]

const LANDING_FAQS = [
  {
    q: 'How does ApplyRecall autofill job applications?',
    a: 'ApplyRecall pairs with an official Chrome & Chromium extension. When you land on an application page on Greenhouse, Lever, Workday, or Handshake, ApplyRecall automatically scans the form fields and fills in your verified contact details, education, resume links, and custom essay responses in under 1.5 seconds.'
  },
  {
    q: 'What is the Curated Answer Library?',
    a: 'Whenever you write a thoughtful answer to a common essay prompt (like "Why do you want to work here?" or "Describe your leadership style"), ApplyRecall saves it to your private library. When you encounter similar questions in the future, ApplyRecall automatically suggests your past approved answers so you never have to re-type them from scratch.'
  },
  {
    q: 'How does the automated recruiter follow-up radar work?',
    a: 'After you submit an application, ApplyRecall schedules a courteous 7-day follow-up reminder. If you haven\'t heard back, it prepares a professionally pre-drafted check-in email ready to send with 1 click, keeping you top-of-mind with hiring teams.'
  },
  {
    q: 'Is my personal career data safe and private?',
    a: 'Yes, completely. ApplyRecall uses bank-grade AES-256 and SHA-256 encryption. We enforce zero keystroke logging, meaning the extension only inspects form fields when you open an application. We never sell your data or application history to recruiters, employers, or third-party brokers.'
  },
  {
    q: 'Is ApplyRecall free for students and job seekers?',
    a: 'Yes! ApplyRecall is 100% free to get started. You can track unlimited applications, store all your essay answers, and use the Chrome extension with no hidden paywalls.'
  }
]

function ApplyRecallLogoMark(props: SVGProps<SVGSVGElement>) {
  const gradient = useId()

  return (
    <svg viewBox="0 0 24 24" fill="none" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>
      <defs>
        <linearGradient id={gradient} x1="2" y1="22" x2="22" y2="2" gradientUnits="userSpaceOnUse">
          <stop stopColor="#79bdff" />
          <stop offset="1" stopColor="#e4f4ff" />
        </linearGradient>
      </defs>
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" fill={`url(#${gradient})`} stroke={`url(#${gradient})`} />
    </svg>
  )
}

export interface LandingViewProps {
  initialModalOpen?: boolean
  initialModalMode?: 'signin' | 'signup'
  initialRedirect?: string
}

export default function LandingView({
  initialModalOpen = false,
  initialModalMode = 'signup',
  initialRedirect
}: LandingViewProps) {
  const [authModalOpen, setAuthModalOpen] = useState(initialModalOpen)
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>(initialModalMode)
  const [redirectTo, setRedirectTo] = useState<string | undefined>(initialRedirect)
  const [modalSubtitleNote, setModalSubtitleNote] = useState<string | undefined>(undefined)
  const [openFaq, setOpenFaq] = useState<number | null>(0)

  // Listen to search params for direct redirects like /?auth=signin&redirect=/extension
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search)
      const auth = searchParams.get('auth')
      const redirect = searchParams.get('redirect')

      if (auth === 'signin' || redirect === '/extension') {
        setAuthMode('signin')
        setRedirectTo(redirect || '/extension')
        setModalSubtitleNote('Sign in to your account to download the ApplyRecall Chrome Extension.')
        setAuthModalOpen(true)
      } else if (auth === 'signup') {
        setAuthMode('signup')
        setRedirectTo(redirect || undefined)
        setAuthModalOpen(true)
      }
    }
  }, [])

  const openSignUp = (e?: MouseEvent<HTMLAnchorElement>) => {
    if (e) e.preventDefault()
    setAuthMode('signup')
    setRedirectTo(undefined)
    setModalSubtitleNote(undefined)
    setAuthModalOpen(true)
  }

  const openSignIn = (e?: MouseEvent<HTMLAnchorElement>) => {
    if (e) e.preventDefault()
    setAuthMode('signin')
    setRedirectTo(undefined)
    setModalSubtitleNote(undefined)
    setAuthModalOpen(true)
  }

  const openExtensionAuth = (e?: MouseEvent<HTMLAnchorElement>) => {
    if (e) e.preventDefault()
    setAuthMode('signin')
    setRedirectTo('/extension')
    setModalSubtitleNote('Sign in to your account to download the ApplyRecall Chrome Extension.')
    setAuthModalOpen(true)
  }

  const handleCloseModal = () => {
    setAuthModalOpen(false)
    if (typeof window !== 'undefined' && (window.location.pathname === '/login' || window.location.pathname === '/signup' || window.location.search.includes('auth='))) {
      window.history.pushState(null, '', '/')
    }
  }

  return (
    <div className="w-full min-h-screen bg-[#f8faff] text-[#111827]">
      {/* Hero */}
      <section id="overview" aria-label="ApplyRecall overview">
        <ColdEmailCrowdHero
          brand="ApplyRecall"
          onSignIn={() => openSignIn()}
          onSignUp={() => openSignUp()}
          onGetExtension={() => openExtensionAuth()}
        />
      </section>

      <div className="w-full border-t border-[#111827]/10 bg-[#f8faff]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-20 space-y-24">

          {/* Feature grid */}
          <section id="features" className="space-y-12">
            <div className="text-center space-y-4 max-w-2xl mx-auto">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#EEF2FF] text-[#182FA5] border border-[#2142E7]/20 uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5" />
                <span>What ApplyRecall does</span>
              </span>
              <h2 className="font-editorial text-3xl sm:text-4xl lg:text-5xl text-[#111827] tracking-tight">
                An application memory that works while you sleep
              </h2>
              <p className="text-sm sm:text-base text-[#4B5563] leading-relaxed">
                Stop filling out the same graduation date, phone number, and essay questions 50 times. ApplyRecall automates the boring work so you can focus on interviews.
              </p>
            </div>

            <Features />
          </section>

          {/* Answer library showcase */}
          <section id="answers" className="grid grid-cols-1 lg:grid-cols-[1fr_1.15fr] gap-10 lg:gap-14 items-center">
            <div className="space-y-5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#EEF2FF] text-[#182FA5] border border-[#2142E7]/20 uppercase tracking-wider">
                Answer library
              </span>
              <h2 className="font-editorial text-3xl sm:text-4xl lg:text-[42px] leading-[1.12] text-[#111827] tracking-tight">
                Your best answers, remembered for the next one
              </h2>
              <p className="text-sm sm:text-base text-[#4B5563] leading-relaxed max-w-xl">
                Save your thoughtful answers once in your private library. Whenever a similar essay prompt shows up on a new job application, ApplyRecall recalls it for you in one click.
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-xs font-medium text-[#4B5563]">
                {['Essay recall', 'Role-aware rewrites', 'Version history', 'One-click insert'].map((tag) => (
                  <span key={tag} className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white border border-[#E6EBF4] shadow-sm">
                    <Check className="w-3.5 h-3.5 text-[#2142E7]" />
                    {tag}
                  </span>
                ))}
              </div>
            </div>

            <div className="rounded-[28px] overflow-hidden border border-[#E6EBF4] bg-white shadow-[0_24px_60px_-20px_rgba(33,66,231,0.16)]">
              <img
                src="/answer-library.jpg"
                alt="ApplyRecall Answer Library recalling a saved essay response into a job application form"
                className="w-full h-auto block"
              />
            </div>
          </section>

          {/* Universal ATS compatibility */}
          <section aria-label="Supported job platforms" className="p-6 sm:p-8 rounded-[28px] bg-white border border-[#E6EBF4] shadow-[0_2px_10px_rgba(17,24,39,0.04)] space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div className="space-y-1">
                <span className="text-xs font-semibold text-[#64748B] uppercase tracking-widest">Works everywhere you apply</span>
                <h2 className="font-editorial text-2xl sm:text-3xl text-[#111827]">Supported job boards &amp; ATS portals</h2>
              </div>
              <p className="text-xs text-[#64748B]">Detects fields automatically across major hiring platforms.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              {ATS_PLATFORMS.map((ats) => (
                <div key={ats.name} className="p-3.5 rounded-2xl bg-[#F7F9FD] border border-[#E6EBF4] space-y-1">
                  <div className="flex items-center gap-2">
                    <Check className="w-3.5 h-3.5 text-[#2142E7]" />
                    <span className="font-semibold text-[#111827] text-xs">{ats.name}</span>
                  </div>
                  <p className="text-[11px] text-[#64748B] pl-5">{ats.desc}</p>
                </div>
              ))}
            </div>
          </section>

          {/* How it works */}
          <section id="follow-ups" className="space-y-10">
            <div className="text-center space-y-4 max-w-2xl mx-auto">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#EEF2FF] text-[#182FA5] border border-[#2142E7]/20 uppercase tracking-wider">
                <Clock className="w-3.5 h-3.5" />
                <span>Follow-up autopilot</span>
              </span>
              <h2 className="font-editorial text-3xl sm:text-4xl text-[#111827] tracking-tight">
                Three steps to effortless applications
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
              {STEPS.map((step, index) => (
                <article key={step.title} className="p-6 rounded-2xl bg-white border border-[#111827]/10 shadow-[0_2px_8px_rgba(17,24,39,0.04)] space-y-4">
                  <div className="w-9 h-9 rounded-xl bg-[#2142E7] text-white flex items-center justify-center font-bold text-sm shadow-[0_8px_18px_-8px_rgba(33,66,231,0.8)]">
                    {index + 1}
                  </div>
                  <h3 className="font-editorial text-xl text-[#111827]">{step.title}</h3>
                  <p className="text-sm text-[#4B5563] leading-relaxed">{step.body}</p>
                </article>
              ))}
            </div>
          </section>

          {/* Security */}
          <section id="security" className="space-y-10">
            <div className="text-center space-y-4 max-w-2xl mx-auto">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#EEF2FF] text-[#182FA5] border border-[#2142E7]/20 uppercase tracking-wider">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Zero compromises on security</span>
              </span>
              <h2 className="font-editorial text-3xl sm:text-4xl text-[#111827] tracking-tight">
                Your career vault, strictly encrypted
              </h2>
              <p className="text-sm text-[#4B5563]">
                We believe your application history, salary expectations, and written answers belong to you alone.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {SECURITY_POINTS.map((point) => (
                <div key={point.title} className="p-5 rounded-2xl bg-white border border-[#111827]/10 space-y-2">
                  <span className="text-[#2142E7]">{point.icon}</span>
                  <h3 className="font-editorial text-lg text-[#111827]">{point.title}</h3>
                  <p className="text-[#4B5563] leading-relaxed text-xs">{point.body}</p>
                </div>
              ))}
            </div>
          </section>

          {/* FAQ */}
          <section id="faq" className="space-y-8 max-w-3xl mx-auto">
            <div className="text-center space-y-4">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-[#EEF2FF] text-[#182FA5] border border-[#2142E7]/20 uppercase tracking-wider">
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Frequently asked questions</span>
              </span>
              <h2 className="font-editorial text-3xl sm:text-4xl text-[#111827] tracking-tight">
                Everything you need to know
              </h2>
            </div>

            <div className="space-y-3 pt-2">
              {LANDING_FAQS.map((faq, idx) => {
                const isOpen = openFaq === idx
                return (
                  <div key={faq.q} className="rounded-2xl border border-[#111827]/10 bg-white overflow-hidden transition-all">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full p-4 sm:p-5 text-left text-sm font-semibold text-[#111827] flex items-center justify-between gap-4 hover:bg-[#F8FAFF] transition-colors"
                    >
                      <span>{faq.q}</span>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-[#70747D] flex-shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#70747D] flex-shrink-0" />
                      )}
                    </button>

                    {isOpen && (
                      <div className="px-4 sm:px-5 pb-5 text-sm text-[#4B5563] leading-relaxed border-t border-[#111827]/5 pt-3">
                        {faq.a}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>

          {/* Bottom CTA */}
          <section className="p-8 sm:p-12 rounded-3xl bg-[#EEF2FF] border border-[#2142E7]/20 text-center space-y-6">
            <div className="space-y-3 max-w-xl mx-auto">
              <h2 className="font-editorial text-3xl sm:text-4xl text-[#111827] tracking-tight">
                Ready to supercharge your job search?
              </h2>
              <p className="text-sm text-[#4B5563]">
                Join thousands of students and job seekers saving hours every week with ApplyRecall.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
              <a
                href="#signup"
                onClick={openSignUp}
                className="w-full sm:w-auto px-7 py-3.5 rounded-xl bg-[#2142E7] hover:bg-[#182FA5] text-white font-semibold text-sm shadow-[0_12px_26px_-12px_rgba(33,66,231,0.9)] transition-all flex items-center justify-center gap-2"
              >
                <span>Get started free</span>
                <ArrowRight className="w-4 h-4" />
              </a>
              <a
                href="#extension"
                onClick={openExtensionAuth}
                className="w-full sm:w-auto px-6 py-3.5 rounded-xl bg-white hover:bg-[#F8FAFF] text-[#111827] font-semibold text-sm border border-[#111827]/10 transition-colors flex items-center justify-center gap-2"
              >
                <Puzzle className="w-4 h-4 text-[#2142E7]" />
                <span>Download Chrome extension</span>
              </a>
            </div>
          </section>

          {/* Footer */}
          <footer className="pt-8 border-t border-[#111827]/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#4B5563]">
            <div className="flex items-center gap-2.5">
              <div className="w-6 h-6 rounded-lg bg-[#2142E7] flex items-center justify-center text-white">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
                </svg>
              </div>
              <span className="font-bold text-[#111827]">ApplyRecall</span>
              <span>— Autonomous job application memory</span>
            </div>

            <div className="flex items-center gap-4 text-xs">
              <a href="#features" className="hover:text-[#111827] transition-colors">Features</a>
              <a href="#security" className="hover:text-[#111827] transition-colors">Security</a>
              <a href="#faq" className="hover:text-[#111827] transition-colors">FAQ</a>
              <Link href="/extension" className="hover:text-[#111827] transition-colors">Extension</Link>
              <a
                href="https://t.me/APPLYRECALLBOT"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[#2142E7] font-medium transition-colors"
              >
                Telegram Bot
              </a>
              <a href="#signin" onClick={openSignIn} className="hover:text-[#111827] transition-colors">Sign in</a>
            </div>

            <p className="text-[11px] text-[#70747D]">
              &copy; {new Date().getFullYear()} ApplyRecall. All rights reserved.
            </p>
          </footer>
        </div>
      </div>

      {/* In-place Auth Modal overlaid directly upon the landing page */}
      <AuthModal
        isOpen={authModalOpen}
        onClose={handleCloseModal}
        initialMode={authMode}
        redirectTo={redirectTo}
        subtitleNote={modalSubtitleNote}
      />
    </div>
  )
}
