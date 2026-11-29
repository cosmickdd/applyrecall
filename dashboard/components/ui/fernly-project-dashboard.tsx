"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  AnimatePresence,
  MotionConfig,
  animate,
  motion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type Variants,
} from "motion/react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Briefcase,
  CheckCircle2,
  FileText,
  Plus,
  Puzzle,
  Send,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";

/* ------------------------------------------------------------------ types */

type Theme = "light" | "dark";
type DialogKind = "application";
type Pico = "api" | "flow" | "dash" | "speed" | "qa" | "new";

interface Project {
  id: string;
  name: string;
  role?: string;
  status?: string;
  due: number;
  pico: Pico;
}

export interface FernlyDashboardProps {
  /** Primary accent color. Defaults to ApplyRecall Blue (#2142E7). */
  accent?: string;
  workspaceName?: string;
  userName?: string;
  userEmail?: string;
  theme?: Theme;
  className?: string;
  embedded?: boolean;
  liveSummary?: any;
  liveApplications?: any[];
  liveOutreachSteps?: any[];
  liveActivity?: any[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onOpenFollowUp?: (payload: { application: any; stepId?: string | null }) => void;
  onSnoozeStep?: (step: any) => void;
  onCreateApplication?: (data: {
    company: string;
    position: string;
    status: string;
    job_url?: string;
  }) => Promise<void>;
  onNavigate?: (path: string) => void;
}

/* ------------------------------------------------------------------- data */

const SEED_PROJECTS: Project[] = [
  { id: "p1", name: "Stripe · Software Engineer", role: "Greenhouse", status: "Applied", due: 1, pico: "api" },
  { id: "p2", name: "Linear · Product Engineer", role: "Ashby", status: "Interview", due: 2, pico: "flow" },
  { id: "p3", name: "Vercel · Frontend Engineer", role: "Greenhouse", status: "Applied", due: 3, pico: "dash" },
  { id: "p4", name: "Figma · New Grad SWE", role: "Lever", status: "Saved", due: 4, pico: "speed" },
];

const DEFAULT_BARS: { d: string; full: string; v: number; count: number; kind: "plan" | "mid" | "light" | "dark" }[] = [
  { d: "S", full: "Sunday", v: 22, count: 0, kind: "plan" },
  { d: "M", full: "Monday", v: 68, count: 3, kind: "mid" },
  { d: "T", full: "Tuesday", v: 52, count: 2, kind: "light" },
  { d: "W", full: "Wednesday", v: 90, count: 4, kind: "dark" },
  { d: "T", full: "Thursday", v: 74, count: 3, kind: "mid" },
  { d: "F", full: "Friday", v: 22, count: 0, kind: "plan" },
  { d: "S", full: "Saturday", v: 22, count: 0, kind: "plan" },
];

/* ----------------------------------------------------------------- helpers */

const E_OUT: [number, number, number, number] = [0.22, 1, 0.36, 1];
const E_P4: [number, number, number, number] = [0.16, 1, 0.3, 1];
const E_IN: [number, number, number, number] = [0.4, 0, 1, 1];
const E_INOUT: [number, number, number, number] = [0.65, 0, 0.35, 1];

const noon = () => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d;
};
const dayOffset = (base: Date, n: number) => {
  const d = new Date(base);
  d.setDate(d.getDate() + n);
  return d;
};
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const fmtDow = new Intl.DateTimeFormat("en-US", { weekday: "long" });
const fmtDowShort = new Intl.DateTimeFormat("en-US", { weekday: "short" });

/* ------------------------------------------------------------------ styles */

const STYLE = `
.fy-root{
  --fy-950:color-mix(in srgb,var(--fy-a) 52%,#040c27);--fy-800:color-mix(in srgb,var(--fy-a) 82%,#071029);
  --fy-700:var(--fy-a);--fy-600:color-mix(in oklab,var(--fy-a) 86%,#fff);
  --fy-400:color-mix(in oklab,var(--fy-a) 56%,#fff);--fy-100:color-mix(in oklab,var(--fy-a) 12%,#fff);
  --background:#f3f5fa;--muted:#f7f9fd;--card:#ffffff;--card-foreground:#0f172a;--foreground:#0f172a;
  --muted-foreground:#64748b;--border:#e6ebf4;--ring:var(--fy-600);
  --fy-faint:#64748b;--fy-hatch:#94a3b8;--fy-text:var(--fy-800);--fy-mark:var(--fy-700);--fy-strong:var(--fy-950);
  --fy-line:color-mix(in srgb,var(--fy-a) 28%,#cbd5e1);--fy-soft:var(--fy-100);
  --fy-shadow:0 1px 2px rgb(15 23 42/.04),0 8px 24px -12px rgb(15 23 42/.08);
  font-family:"Inter",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  font-size:15px;line-height:1.45;color:var(--foreground);background:transparent;
  font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;
}
.fy-root *,.fy-root *::before,.fy-root *::after{box-sizing:border-box}
.fy-focus:focus-visible{outline:none;box-shadow:0 0 0 3px var(--card),0 0 0 5px var(--fy-600)}
.fy-primary{color:#f5f8ff;background:linear-gradient(180deg,var(--fy-600),var(--fy-700))}
.fy-primary:hover{background:linear-gradient(180deg,var(--fy-700),var(--fy-800))}
.fy-ghost{color:var(--foreground);background:var(--card);box-shadow:inset 0 0 0 1.5px var(--fy-line)}
.fy-ghost:hover{background:var(--fy-soft)}
.fy-chip{box-shadow:inset 0 0 0 1.5px var(--fy-line)}.fy-chip:hover{background:var(--fy-soft)}
.fy-hero{color:#f5f8ff;background:linear-gradient(135deg,var(--fy-700) 0%,var(--fy-950) 100%);box-shadow:0 14px 30px -16px color-mix(in srgb,var(--fy-950) 70%,transparent)}
.fy-hero::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;background:radial-gradient(90% 80% at 100% 100%,color-mix(in srgb,var(--fy-400) 32%,transparent),transparent 60%)}
.fy-hatch{background:repeating-linear-gradient(-45deg,var(--fy-hatch) 0 2.4px,transparent 2.4px 8px);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fy-hatch) 35%,transparent)}
.fy-sw-hatch{background:repeating-linear-gradient(-45deg,var(--fy-hatch) 0 2px,transparent 2px 5px);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--fy-hatch) 40%,transparent)}
.fy-stem::after{content:"";position:absolute;left:50%;top:100%;width:1px;height:10px;transform:translateX(-50%);background:var(--fy-hatch)}
.fy-liquid-glass{
  background:linear-gradient(155deg,rgba(255,255,255,0.92) 0%,rgba(244,248,255,0.85) 100%);
  -webkit-backdrop-filter:blur(32px) saturate(190%);
  backdrop-filter:blur(32px) saturate(190%);
  border:1px solid rgba(255,255,255,0.9);
  box-shadow:
    inset 0 1.5px 0 rgba(255,255,255,1),
    inset 0 -1px 0 rgba(33,66,231,0.08),
    0 28px 64px -16px rgba(15,23,42,0.28),
    0 4px 16px -4px rgba(33,66,231,0.1);
}
.fy-liquid-input{
  background:rgba(255,255,255,0.88);
  border:1.5px solid rgba(203,213,225,0.85);
  box-shadow:inset 0 1px 2px rgba(15,23,42,0.04);
}
.fy-liquid-input:focus-visible{
  background:#ffffff;
  border-color:#2142E7;
  box-shadow:0 0 0 3px rgba(33,66,231,0.14);
}
.fy-bento{display:grid;gap:14px;grid-template-columns:repeat(2,minmax(0,1fr));
  grid-template-areas:"s1 s2" "s3 s4" "an an" "re re" "pg pg" "pr pr" "qa qa"}
@media (min-width:768px){
  .fy-bento{gap:16px;grid-template-areas:"s1 s2" "s3 s4" "an an" "re pg" "pr pr" "qa qa"}
}
@media (min-width:1200px){
  .fy-bento{grid-template-columns:repeat(12,minmax(0,1fr));grid-template-areas:
    "s1 s1 s1 s2 s2 s2 s3 s3 s3 s4 s4 s4"
    "an an an an an re re re re pg pg pg"
    "pr pr pr pr pr pr pr qa qa qa qa qa"}
}
.fy-pico{position:relative;flex:none;width:28px;height:28px;border-radius:8px}
.fy-pico-api{border-radius:4px;background:repeating-linear-gradient(-60deg,transparent 0 4px,#2142E7 4px 7px,transparent 7px 9px)}
.fy-pico-flow{border-radius:50%;background:conic-gradient(#2142E7 0 33%,#0ea5e9 0 66%,#6366f1 0)}
.fy-pico-dash{background:linear-gradient(#f08c3c,#f08c3c) 50% 0/6px 11px no-repeat,linear-gradient(#2142E7,#2142E7) 50% 100%/6px 11px no-repeat,linear-gradient(#0ea5e9,#0ea5e9) 0 50%/11px 6px no-repeat,linear-gradient(#10b981,#10b981) 100% 50%/11px 6px no-repeat}
.fy-pico-speed{border-radius:50%;background:conic-gradient(from 200deg,#2142E7 0 50%,#60a5fa 0 75%,transparent 0)}
.fy-pico-qa{background:radial-gradient(circle at 50% 30%,#2142E7 0 6px,transparent 6.5px),radial-gradient(circle at 28% 70%,#0ea5e9 0 6px,transparent 6.5px),radial-gradient(circle at 72% 70%,#6366f1 0 6px,transparent 6.5px)}
.fy-pico-new{border-radius:50%;background:radial-gradient(circle,var(--fy-400) 0 5px,transparent 5.5px),var(--fy-soft)}
@media (prefers-reduced-motion:reduce){.fy-root *,.fy-root *::before,.fy-root *::after{transition-duration:.01ms!important;animation:none!important}}
`;

/* ---------------------------------------------------------------- variants */

const viewV: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.05, delayChildren: 0.05 } },
};
const cardV: Variants = {
  hidden: { opacity: 0, y: 20, scale: 0.99 },
  show: { opacity: 1, y: 0, scale: 1, transition: { duration: 0.55, ease: E_OUT } },
};
const fileV: Variants = {
  hidden: { opacity: 0, y: 8 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: E_OUT } },
};
const rowV: Variants = {
  hidden: { opacity: 0, x: 12 },
  show: (i: number) => ({ opacity: 1, x: 0, transition: { duration: 0.4, ease: E_OUT, delay: 0.25 + i * 0.035 } }),
};

/* ------------------------------------------------------------------ atoms */

function Magnetic({ children, className = "", onClick, label }: { children: ReactNode; className?: string; onClick: () => void; label?: string }) {
  const reduce = useReducedMotion();
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const x = useSpring(mx, { stiffness: 260, damping: 26, mass: 0.6 });
  const y = useSpring(my, { stiffness: 260, damping: 26, mass: 0.6 });
  return (
    <motion.button
      type="button"
      aria-label={label}
      onClick={onClick}
      style={{ x, y }}
      onPointerMove={(e) => {
        if (reduce || e.pointerType !== "mouse") return;
        const r = e.currentTarget.getBoundingClientRect();
        mx.set((e.clientX - r.left - r.width / 2) * 0.2);
        my.set((e.clientY - r.top - r.height / 2) * 0.25);
      }}
      onPointerLeave={() => {
        mx.set(0);
        my.set(0);
      }}
      className={`fy-focus inline-flex h-11 items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 text-[14px] font-semibold transition-[background-color,box-shadow,color] duration-200 ${className}`}
    >
      {children}
    </motion.button>
  );
}

function RiseTitle({ text, id }: { text: string; id: string }) {
  const words = text.split(" ");
  let n = 0;
  return (
    <h2 id={id} aria-label={text} className="text-[26px] font-bold leading-[1.12] tracking-[-0.03em] sm:text-[30px]">
      {words.map((w, wi) => (
        <span key={wi}>
          {wi > 0 ? " " : null}
          <span aria-hidden="true" className="-mb-[0.08em] inline-block overflow-hidden pb-[0.08em] align-top">
            {w.split("").map((c, ci) => {
              const i = n++;
              return (
                <motion.span key={ci} className="inline-block" initial={{ y: "115%" }} animate={{ y: "0%" }} transition={{ duration: 0.65, ease: E_P4, delay: 0.02 + i * 0.015 }}>
                  {c}
                </motion.span>
              );
            })}
          </span>
        </span>
      ))}
    </h2>
  );
}

function useCountUp(to: number, { duration = 0.9, delay = 0.15 }: { duration?: number; delay?: number } = {}) {
  const reduce = useReducedMotion();
  const [v, setV] = useState(reduce ? to : 0);
  const cur = useRef(reduce ? to : 0);
  const first = useRef(true);
  useEffect(() => {
    if (reduce) {
      cur.current = to;
      setV(to);
      return;
    }
    const c = animate(cur.current, to, {
      duration,
      delay: first.current ? delay : 0,
      ease: E_OUT,
      onUpdate: (x) => {
        cur.current = x;
        setV(x);
      },
    });
    first.current = false;
    return () => c.stop();
  }, [to, reduce, duration, delay]);
  return v;
}

function CountUp({ value }: { value: number }) {
  const v = useCountUp(value);
  return <>{Math.round(v)}</>;
}

function Card({ children, className = "", area, label, lift, as = "section" }: { children: ReactNode; className?: string; area?: string; label?: string; lift?: boolean; as?: "section" | "article" }) {
  const Comp = as === "article" ? motion.article : motion.section;
  return (
    <Comp
      variants={cardV}
      aria-label={label}
      whileHover={lift ? { y: -3, transition: { duration: 0.35, ease: E_OUT } } : undefined}
      style={area ? { gridArea: area } : undefined}
      className={`relative min-w-0 rounded-[20px] bg-card p-5 shadow-[var(--fy-shadow)] border border-border/70 ${className}`}
    >
      {children}
    </Comp>
  );
}

/* ----------------------------------------------------------- bento widgets */

interface Stats {
  total: number;
  ended: number;
  running: number;
  pending: number;
  scheduledCount: number;
}

function StatCard({
  title,
  value,
  note,
  hero,
  area,
  onOpen,
}: {
  title: string;
  value: number;
  note: string;
  hero?: boolean;
  area: string;
  onOpen: () => void;
}) {
  return (
    <Card as="article" area={area} lift className={`flex min-h-[140px] flex-col ${hero ? "fy-hero !border-transparent" : ""}`}>
      <div className="flex items-start justify-between gap-2.5">
        <h3 className="text-[14px] font-semibold tracking-[-0.01em]">{title}</h3>
        <button
          type="button"
          onClick={onOpen}
          aria-label={`View ${title}`}
          className={`fy-focus grid h-8 w-8 flex-none place-items-center rounded-full transition-[transform,background-color,color] duration-300 [transition-timing-function:cubic-bezier(.22,1,.36,1)] hover:rotate-45 ${
            hero ? "bg-[#f5f8ff] text-[var(--fy-950)] hover:bg-[var(--fy-400)]" : "border border-border text-ink-secondary hover:bg-foreground hover:text-card"
          }`}
        >
          <ArrowUpRight className="h-4 w-4" />
        </button>
      </div>
      <p className="mb-1.5 mt-auto pt-3 text-[36px] font-bold leading-none tracking-[-0.04em] sm:text-[42px]">
        <CountUp value={value} />
      </p>
      <p className={`text-[12px] ${hero ? "text-[#dbe6ff]" : "text-muted-foreground"}`}>{note}</p>
    </Card>
  );
}

function BarsCard({ bars }: { bars: { d: string; full: string; v: number; count: number; kind: "plan" | "mid" | "light" | "dark" }[] }) {
  const cardRef = useRef<HTMLElement | null>(null);
  const barRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const [sel, setSel] = useState(6);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [ready, setReady] = useState(false);
  const id = useId();

  useLayoutEffect(() => {
    const place = () => {
      const c = cardRef.current;
      const b = barRefs.current[sel];
      const t = tipRef.current;
      if (!c || !b || !t) return;
      const cr = c.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      setPos({ x: br.left + br.width / 2 - cr.left - t.offsetWidth / 2, y: br.top - cr.top - t.offsetHeight - 10 });
    };
    place();
    const c = cardRef.current;
    if (!c) return;
    const ro = new ResizeObserver(place);
    ro.observe(c);
    return () => ro.disconnect();
  }, [sel, ready, bars]);

  useEffect(() => {
    const t = window.setTimeout(() => setReady(true), 600);
    return () => window.clearTimeout(t);
  }, []);

  const b = bars[sel] || bars[0];
  return (
    <motion.section
      ref={(el: HTMLElement | null) => {
        cardRef.current = el;
      }}
      variants={cardV}
      style={{ gridArea: "an" }}
      aria-labelledby={`${id}-h`}
      className="relative flex min-w-0 flex-col rounded-[20px] bg-card p-5 shadow-[var(--fy-shadow)] border border-border/70"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 id={`${id}-h`} className="text-[16px] font-semibold tracking-[-0.02em]">
          This Week&apos;s Activity
        </h3>
        <span className="text-xs font-medium text-muted-foreground">Jobs added</span>
      </div>
      <ol className="mt-5 grid min-h-[156px] flex-1 grid-cols-7 gap-2 sm:gap-3">
        {bars.map((bar, i) => (
          <li key={`${bar.full}-${i}`} className="grid min-w-0 grid-rows-[1fr_auto] gap-2">
            <button
              ref={(el) => {
                barRefs.current[i] = el;
              }}
              type="button"
              aria-label={`${bar.full}: ${bar.count} jobs`}
              aria-pressed={sel === i}
              onPointerEnter={() => setSel(i)}
              onFocus={() => setSel(i)}
              onClick={() => setSel(i)}
              style={{ height: `${Math.max(18, bar.v)}%` }}
              className="fy-focus relative min-h-9 w-full self-end overflow-hidden rounded-full"
            >
              <motion.span
                initial={{ y: "101%" }}
                animate={{ y: "0%" }}
                transition={{ duration: 0.8, ease: E_P4, delay: 0.25 + i * 0.05 }}
                className={`absolute inset-0 rounded-[inherit] transition-[filter] hover:brightness-110 ${
                  bar.kind === "plan" ? "fy-hatch" : bar.kind === "mid" ? "bg-[var(--fy-700)]" : bar.kind === "light" ? "bg-[var(--fy-400)]" : "bg-[var(--fy-strong)]"
                }`}
              />
            </button>
            <span aria-hidden="true" className={`text-center text-xs ${sel === i ? "font-semibold text-foreground" : "text-muted-foreground"}`}>
              {bar.d}
            </span>
          </li>
        ))}
      </ol>
      <motion.div
        ref={tipRef}
        aria-hidden="true"
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ x: pos.x, y: pos.y, opacity: ready ? 1 : 0, scale: ready ? 1 : 0.8 }}
        transition={{ x: { duration: 0.35, ease: E_OUT }, y: { duration: 0.35, ease: E_OUT }, opacity: { duration: 0.2 } }}
        className="fy-stem pointer-events-none absolute left-0 top-0 z-[2] whitespace-nowrap rounded-lg bg-card px-2.5 py-1 text-[11px] font-semibold shadow-[0_0_0_1px_var(--border),0_6px_16px_-8px_rgb(15_23_42/0.35)]"
      >
        {b.count === 0 ? `${b.full.slice(0, 3)}: 0` : `${b.count} ${b.count === 1 ? "job" : "jobs"}`}
      </motion.div>
    </motion.section>
  );
}

function Gauge({ stats }: { stats: Stats }) {
  const raw = useId();
  const pid = `fy-hatch-${raw.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const share = (k: "ended" | "running" | "pending") => (stats.total ? (stats[k] / stats.total) * 100 : 0);
  const activePct = stats.total ? Math.round(((stats.ended + stats.running) / stats.total) * 100) : 0;
  const pct = useCountUp(activePct, { duration: 1, delay: 0.25 });
  let at = 0;
  const segs = (["ended", "running", "pending"] as const).map((k) => {
    const len = share(k);
    const s = { k, len, off: -at };
    at += len;
    return s;
  });
  const stroke = { ended: "var(--fy-700)", running: "var(--fy-strong)", pending: `url(#${pid})` };
  const D = "M32 120a98 98 0 0 1 196 0";
  return (
    <div className="relative mx-auto mt-3 grid w-full max-w-[230px] flex-1 place-items-end">
      <svg viewBox="0 0 260 142" className="h-auto w-full overflow-visible" aria-hidden="true">
        <defs>
          <pattern id={pid} patternUnits="userSpaceOnUse" width="8" height="8">
            <rect width="8" height="8" style={{ fill: "var(--card)" }} />
            <path d="M-2 2l4-4M0 8l8-8M6 10l4-4" style={{ stroke: "var(--fy-hatch)", strokeWidth: 2 }} />
          </pattern>
        </defs>
        <path d={D} pathLength={100} fill="none" strokeWidth={40} strokeLinecap="round" style={{ stroke: "var(--muted)" }} />
        {[...segs].reverse().map((s, i) => (
          <motion.path
            key={s.k}
            d={D}
            pathLength={100}
            fill="none"
            strokeWidth={40}
            strokeLinecap="round"
            style={{ stroke: stroke[s.k] }}
            initial={{ strokeDasharray: "0 100", strokeDashoffset: 0, opacity: 0 }}
            animate={{ strokeDasharray: `${s.len} 100`, strokeDashoffset: s.off, opacity: s.len < 0.5 ? 0 : 1 }}
            transition={{ duration: 1, ease: E_INOUT, delay: 0.25 + (2 - i) * 0.08 }}
          />
        ))}
      </svg>
      <p className="absolute inset-x-0 bottom-0 grid justify-items-center">
        <span className="text-[36px] font-bold leading-none tracking-[-0.04em]">{Math.round(pct)}%</span>
        <span className="mt-1 text-[12px] text-muted-foreground">In Progress</span>
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ dialog */

function AddAppDialog({
  onClose,
  onSubmit,
}: {
  onClose: () => void;
  onSubmit: (v: { company: string; position: string; status: string }) => void;
}) {
  const [company, setCompany] = useState("");
  const [position, setPosition] = useState("");
  const [status, setStatus] = useState("Applied");
  const boxRef = useRef<HTMLFormElement | null>(null);
  const id = useId();

  useEffect(() => {
    boxRef.current?.querySelector<HTMLInputElement>("input")?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [onClose]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!company.trim()) return;
    onSubmit({ company: company.trim(), position: position.trim() || "Software Engineer", status });
  };

  const inputCls =
    "fy-liquid-input h-11 w-full rounded-2xl px-4 text-[14.5px] font-medium text-[#0F172A] placeholder:text-[#94A3B8] outline-none transition-all";

  return (
    <motion.div className="fixed inset-0 z-[60] grid place-items-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <button type="button" tabIndex={-1} aria-label="Close dialog" className="absolute inset-0 cursor-default bg-slate-900/35 backdrop-blur-md" onClick={onClose} />
      <motion.form
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        onSubmit={send}
        initial={{ opacity: 0, y: 16, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.97, transition: { duration: 0.16 } }}
        transition={{ type: "spring", stiffness: 360, damping: 28 }}
        className="fy-liquid-glass relative grid w-full max-w-[430px] gap-4 rounded-[28px] p-6 text-[#0F172A]"
      >
        <div className="flex items-center justify-between">
          <div>
            <h2 id={`${id}-t`} className="text-[20px] font-bold tracking-[-0.025em] text-[#0F172A]">
              Add a job application
            </h2>
            <p className="mt-0.5 text-[12.5px] text-[#64748B]">
              Save it to your tracker and schedule follow-ups.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="fy-focus grid h-8 w-8 flex-none place-items-center rounded-full bg-white/80 text-[#475569] shadow-sm transition-colors hover:bg-white hover:text-[#0F172A]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="grid gap-1.5 text-[13px] font-semibold text-[#334155]">
          Company
          <input required placeholder="e.g. Stripe" value={company} onChange={(e) => setCompany(e.target.value)} className={inputCls} />
        </label>

        <label className="grid gap-1.5 text-[13px] font-semibold text-[#334155]">
          Job title
          <input placeholder="e.g. Software Engineer" value={position} onChange={(e) => setPosition(e.target.value)} className={inputCls} />
        </label>

        <label className="grid gap-1.5 text-[13px] font-semibold text-[#334155]">
          Current stage
          <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}>
            <option value="Saved">Saved for later</option>
            <option value="Applied">Applied</option>
            <option value="Assessment">Assessment</option>
            <option value="Interview">Interview</option>
          </select>
        </label>

        <div className="mt-2 flex justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="fy-focus h-11 rounded-full bg-white/85 px-5 text-[14px] font-semibold text-[#334155] shadow-sm ring-1 ring-slate-200/80 transition-colors hover:bg-white"
          >
            Cancel
          </button>
          <button type="submit" className="fy-primary fy-focus h-11 rounded-full px-6 text-[14px] font-semibold shadow-md">
            Save job
          </button>
        </div>
      </motion.form>
    </motion.div>
  );
}

/* --------------------------------------------------------------- component */

export default function FernlyDashboard({
  accent = "#2142E7",
  userName = "there",
  className = "",
  liveSummary,
  liveApplications,
  liveOutreachSteps,
  error,
  onRetry,
  onOpenFollowUp,
  onSnoozeStep,
  onCreateApplication,
  onNavigate,
}: FernlyDashboardProps) {
  const [today] = useState(noon);
  const [localProjects, setLocalProjects] = useState<Project[]>(SEED_PROJECTS);
  const [dialog, setDialog] = useState<DialogKind | null>(null);
  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);

  const firstName = userName.split(" ")[0] || "there";

  const stats: Stats = useMemo(() => {
    if (liveSummary) {
      return {
        total: liveSummary.total_applications ?? 0,
        ended: liveSummary.interviews ?? 0,
        running: liveSummary.awaiting_response ?? 0,
        pending: liveSummary.follow_ups_due ?? 0,
        scheduledCount: liveSummary.outreach_scheduled ?? 0,
      };
    }
    return { total: 0, ended: 0, running: 0, pending: 0, scheduledCount: 0 };
  }, [liveSummary]);

  const recentApps: Project[] = useMemo(() => {
    if (liveApplications) {
      const picos: Pico[] = ["api", "flow", "dash", "speed", "qa"];
      return liveApplications.slice(0, 5).map((app, i) => ({
        id: String(app.id),
        name: app.company || "Company",
        role: app.position || "Role",
        status: app.status || "Saved",
        due: i + 1,
        pico: picos[i % picos.length],
      }));
    }
    return localProjects;
  }, [liveApplications, localProjects]);

  const bars = useMemo(() => {
    if (!liveApplications) return DEFAULT_BARS;
    const days = Array.from({ length: 7 }, (_, idx) => {
      const d = dayOffset(today, idx - 6);
      const key = iso(d);
      const count = liveApplications.filter((a) => String(a.created_at || a.applied_at || "").startsWith(key)).length;
      return {
        d: fmtDowShort.format(d).slice(0, 1),
        full: fmtDow.format(d),
        count,
      };
    });
    const maxCount = Math.max(1, ...days.map((d) => d.count));
    return days.map((d, idx) => ({
      ...d,
      v: d.count === 0 ? 22 : Math.round(28 + (d.count / maxCount) * 70),
      kind: d.count === 0 ? ("plan" as const) : idx === 6 ? ("dark" as const) : d.count >= maxCount ? ("mid" as const) : ("light" as const),
    }));
  }, [liveApplications, today]);

  const dueStep = useMemo(() => {
    if (!liveOutreachSteps) return null;
    return (
      liveOutreachSteps.find(
        (step) => step.status === "scheduled" && step.due_at && new Date(step.due_at).getTime() <= Date.now(),
      ) || null
    );
  }, [liveOutreachSteps]);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(t);
  }, [toast]);

  const say = (msg: string) => setToast({ id: Date.now(), msg });

  const handleSaveApp = async (v: { company: string; position: string; status: string }) => {
    setDialog(null);
    if (onCreateApplication) {
      try {
        await onCreateApplication(v);
        say(`Saved ${v.company} · ${v.position}`);
      } catch (err: any) {
        say(err?.message || "Could not save that job right now.");
      }
    } else {
      setLocalProjects((p) => [{ id: `p${Date.now()}`, name: v.company, role: v.position, status: v.status, due: 0, pico: "new" }, ...p]);
      say(`Saved ${v.company}`);
    }
  };

  const shortcuts: { title: string; sub: string; href: string; icon: LucideIcon }[] = [
    { title: "Answer Library", sub: "Reuse your best essay answers", href: "/answers", icon: BookOpen },
    { title: "Resume Autofill", sub: "Update your profile & links", href: "/profile", icon: FileText },
    { title: "Follow-up Emails", sub: "Review & send drafts", href: "/outreach", icon: Send },
    { title: "Browser Extension", sub: "Autofill forms in 1 click", href: "/extension", icon: Puzzle },
  ];

  const rootStyle = { "--fy-a": accent } as CSSProperties;

  return (
    <MotionConfig reducedMotion="user">
      <div className={`fy-root w-full ${className}`} style={rootStyle}>
        <style>{STYLE}</style>

        <div className="mx-auto w-full max-w-[1304px] px-4 sm:px-6 py-6">
          {error ? (
            <div className="mb-5 flex items-center justify-between rounded-[16px] border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
              <span>{error}</span>
              {onRetry ? (
                <button type="button" onClick={onRetry} className="font-semibold underline">
                  Try again
                </button>
              ) : null}
            </div>
          ) : null}

          <motion.div variants={viewV} initial="hidden" animate="show">
            {/* Clean Hero Header */}
            <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
              <div>
                <RiseTitle text={`Welcome back, ${firstName}`} id="fy-overview-title" />
                <motion.p variants={fileV} className="mt-1 text-sm text-muted-foreground sm:text-[15px]">
                  Here&apos;s where your job search stands today.
                </motion.p>
              </div>
              <motion.div variants={fileV} className="flex flex-wrap gap-2.5">
                <Magnetic className="fy-primary" onClick={() => setDialog("application")}>
                  <Plus className="h-4 w-4" />
                  Add Application
                </Magnetic>
                <Magnetic className="fy-ghost" onClick={() => onNavigate?.("/outreach")}>
                  <Sparkles className="h-4 w-4 text-[var(--fy-700)]" />
                  Review Follow-ups
                </Magnetic>
              </motion.div>
            </div>

            {/* Clean Bento Grid */}
            <div className="fy-bento">
              <StatCard
                area="s1"
                hero
                title="Total Applications"
                value={stats.total}
                note="Jobs saved or applied to"
                onOpen={() => onNavigate?.("/applications")}
              />
              <StatCard
                area="s2"
                title="Waiting for Reply"
                value={stats.running}
                note="Submitted, no update yet"
                onOpen={() => onNavigate?.("/applications")}
              />
              <StatCard
                area="s3"
                title="Interviews"
                value={stats.ended}
                note="Active interview rounds"
                onOpen={() => onNavigate?.("/applications")}
              />
              <StatCard
                area="s4"
                title="Follow-ups Due"
                value={stats.pending}
                note={stats.pending > 0 ? "Ready to review & send" : `${stats.scheduledCount} scheduled`}
                onOpen={() => onNavigate?.("/outreach")}
              />

              <BarsCard bars={bars} />

              {/* Follow-up Radar */}
              <Card area="re" className="flex flex-col" label="Follow-ups ready to send">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-[16px] font-semibold tracking-[-0.02em]">Follow-ups Ready</h3>
                  <span className="rounded-full bg-[var(--fy-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--fy-text)]">
                    7-day check-in
                  </span>
                </div>

                {dueStep ? (
                  <>
                    <p className="mt-4 text-[19px] font-bold leading-snug tracking-[-0.02em] text-[var(--fy-text)]">
                      {dueStep.company}
                    </p>
                    <p className="mt-0.5 text-[13.5px] font-medium text-foreground">{dueStep.position}</p>
                    <p className="mb-5 mt-1 truncate text-[12.5px] text-muted-foreground">
                      {dueStep.contact_email || dueStep.hr_email || "Draft prepared — review before sending"}
                    </p>
                    <div className="mt-auto flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenFollowUp?.({
                            application: { id: dueStep.application_id, company: dueStep.company, position: dueStep.position },
                            stepId: dueStep.id,
                          })
                        }
                        className="fy-primary fy-focus inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-full text-[13.5px] font-semibold text-[#f5f8ff]"
                      >
                        <Sparkles className="h-4 w-4" />
                        Open Draft
                      </button>
                      {onSnoozeStep ? (
                        <button
                          type="button"
                          onClick={() => onSnoozeStep(dueStep)}
                          className="fy-ghost fy-focus inline-flex h-10 items-center justify-center rounded-full px-4 text-[13px] font-semibold"
                        >
                          Snooze 3d
                        </button>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <div className="mt-4 flex flex-1 flex-col justify-between">
                    <div className="flex items-start gap-3 rounded-2xl bg-muted p-3.5">
                      <CheckCircle2 className="mt-0.5 h-5 w-5 flex-none text-emerald-600" />
                      <div>
                        <p className="text-[14px] font-semibold text-foreground">You&apos;re all caught up</p>
                        <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                          {stats.scheduledCount > 0
                            ? `${stats.scheduledCount} follow-up${stats.scheduledCount === 1 ? "" : "s"} queued. They'll appear here when due.`
                            : "Apply to any job and we'll remind you to check in after 7 days."}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigate?.("/outreach")}
                      className="fy-ghost fy-focus mt-4 inline-flex h-10 w-full items-center justify-center gap-2 rounded-full text-[13.5px] font-semibold"
                    >
                      View follow-up schedule
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </Card>

              {/* Pipeline Progress Gauge */}
              <Card area="pg" className="flex flex-col" label="Where things stand">
                <h3 className="text-[16px] font-semibold tracking-[-0.02em]">Where Things Stand</h3>
                <Gauge stats={stats} />
                <ul className="mt-4 flex flex-wrap justify-center gap-x-3 gap-y-1.5 text-[12px] text-muted-foreground">
                  <li className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-3 w-3 rounded-full bg-[var(--fy-700)]" />
                    Interviews
                  </li>
                  <li className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-3 w-3 rounded-full bg-[var(--fy-strong)]" />
                    Waiting
                  </li>
                  <li className="inline-flex items-center gap-1.5">
                    <span aria-hidden="true" className="fy-sw-hatch h-3 w-3 rounded-full" />
                    Follow-ups
                  </li>
                </ul>
              </Card>

              {/* Recent Applications */}
              <Card area="pr" className="flex flex-col" label="Recent Applications">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-[16px] font-semibold tracking-[-0.02em]">Recent Applications</h3>
                  <button
                    type="button"
                    onClick={() => onNavigate?.("/applications")}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--fy-700)] hover:underline"
                  >
                    View all <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>

                {recentApps.length === 0 ? (
                  <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-2xl bg-muted py-8 text-center">
                    <Briefcase className="mb-2 h-6 w-6 text-muted-foreground" />
                    <p className="text-sm font-medium text-foreground">No applications saved yet</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Add one manually or open any job board with the Chrome extension.
                    </p>
                  </div>
                ) : (
                  <ul className="mt-4 grid gap-3">
                    {recentApps.map((p, i) => (
                      <motion.li
                        key={p.id}
                        custom={i}
                        variants={rowV}
                        onClick={() => onNavigate?.("/applications")}
                        className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl p-2 -mx-2 transition-colors hover:bg-muted"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <span aria-hidden="true" className={`fy-pico fy-pico-${p.pico}`} />
                          <span className="min-w-0">
                            <span className="block truncate text-[14px] font-semibold">{p.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">{p.role}</span>
                          </span>
                        </div>
                        {p.status ? (
                          <span className="flex-none rounded-full bg-[var(--fy-soft)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--fy-text)]">
                            {p.status}
                          </span>
                        ) : null}
                      </motion.li>
                    ))}
                  </ul>
                )}
              </Card>

              {/* Quick Shortcuts */}
              <Card area="qa" className="flex flex-col" label="Quick Shortcuts">
                <h3 className="text-[16px] font-semibold tracking-[-0.02em]">Quick Actions</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">Jump straight to the tools you use most.</p>
                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
                  {shortcuts.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.href}
                        type="button"
                        onClick={() => onNavigate?.(item.href)}
                        className="fy-focus flex items-start gap-3 rounded-[16px] bg-muted p-3.5 text-left transition-colors hover:bg-[var(--fy-soft)]"
                      >
                        <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-card text-[var(--fy-700)] shadow-sm">
                          <Icon className="h-4 w-4" strokeWidth={2} />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-[13.5px] font-semibold text-foreground">{item.title}</span>
                          <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{item.sub}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Card>
            </div>
          </motion.div>
        </div>

        <AnimatePresence>
          {dialog === "application" ? <AddAppDialog onClose={() => setDialog(null)} onSubmit={handleSaveApp} /> : null}
        </AnimatePresence>

        <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[84px] z-[70] flex justify-center px-4 lg:bottom-6">
          <AnimatePresence>
            {toast ? (
              <motion.p
                key={toast.id}
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, transition: { duration: 0.25, ease: E_IN } }}
                transition={{ type: "spring", bounce: 0, duration: 0.4 }}
                className="max-w-full rounded-full bg-[var(--fy-950)] px-5 py-2.5 text-sm font-medium text-[#f5f8ff] shadow-[0_16px_40px_-14px_rgb(15_23_42/0.5)]"
              >
                {toast.msg}
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>
      </div>
    </MotionConfig>
  );
}
