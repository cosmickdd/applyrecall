import { Card, CardContent } from "@/components/ui/card";
import { Check, Lock, Mail, Send, Sparkles, Users } from "lucide-react";

export function Features() {
  return (
    <div className="mx-auto max-w-5xl">
      <div className="relative">
        <div className="relative z-10 grid grid-cols-6 gap-4">
          {/* Card 1: 1-Click Autofill */}
          <Card className="relative col-span-full flex overflow-hidden lg:col-span-2 bg-white border-[#E6EBF4]">
            <CardContent className="relative m-auto flex w-full flex-col items-center pt-7 pb-6">
              <div className="relative flex w-full max-w-[230px] flex-col gap-2 rounded-2xl border border-[#E6EBF4] bg-[#F7F9FD] p-3.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-[#64748B]">Application form</span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#2142E7] px-2 py-0.5 text-[10px] font-semibold text-white">
                    <Check className="h-2.5 w-2.5" strokeWidth={2.8} />
                    1.5s
                  </span>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-[11px] border border-[#E6EBF4]">
                    <span className="text-[#64748B]">Name</span>
                    <span className="font-semibold text-[#0F172A]">Alex Morgan</span>
                  </div>
                  <div className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-[11px] border border-[#E6EBF4]">
                    <span className="text-[#64748B]">Resume</span>
                    <span className="font-semibold text-[#2142E7]">resume.pdf ✓</span>
                  </div>
                </div>
              </div>
              <h3 className="mt-6 text-center text-lg font-semibold text-[#0F172A]">
                Fills forms in 1 click
              </h3>
              <p className="mt-1.5 text-center text-sm text-[#475569]">
                Skip typing your name, school, and resume links on every job site.
              </p>
            </CardContent>
          </Card>

          {/* Card 2: Private by default */}
          <Card className="relative col-span-full overflow-hidden sm:col-span-3 lg:col-span-2 bg-white border-[#E6EBF4]">
            <CardContent className="pt-7 pb-6">
              <div className="relative mx-auto flex aspect-square size-32 rounded-full border border-[#E6EBF4] before:absolute before:-inset-2 before:rounded-full before:border before:border-[#E6EBF4]/70">
                <div className="m-auto flex size-16 items-center justify-center rounded-full bg-[#EEF2FF] text-[#2142E7]">
                  <Lock className="size-7" strokeWidth={1.8} />
                </div>
              </div>
              <div className="relative z-10 mt-6 space-y-1.5 text-center">
                <h3 className="text-lg font-semibold text-[#0F172A]">Only you see your data</h3>
                <p className="text-sm text-[#475569]">
                  Your resume and saved answers stay private in your own account.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Card 3: Save answers once */}
          <Card className="relative col-span-full overflow-hidden sm:col-span-3 lg:col-span-2 bg-white border-[#E6EBF4]">
            <CardContent className="flex h-full flex-col justify-between pt-7 pb-6">
              <div className="mx-auto w-full max-w-[240px] space-y-2">
                <div className="rounded-xl border border-[#E6EBF4] bg-[#F7F9FD] p-3">
                  <p className="text-[11px] font-semibold text-[#64748B]">
                    &ldquo;Why do you want to work here?&rdquo;
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 border border-[#E6EBF4]">
                    <span className="truncate text-[11px] font-medium text-[#0F172A]">
                      Saved answer ready
                    </span>
                    <span className="inline-flex flex-none items-center gap-1 rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[10px] font-semibold text-[#2142E7]">
                      <Sparkles className="h-2.5 w-2.5" />
                      Paste
                    </span>
                  </div>
                </div>
                <div className="mx-3 rounded-xl border border-[#E6EBF4]/70 bg-white px-3 py-2 text-[11px] text-[#64748B] shadow-sm">
                  &ldquo;Tell us about a project you built&rdquo; ✓
                </div>
              </div>
              <div className="relative z-10 mt-6 space-y-1.5 text-center">
                <h3 className="text-lg font-semibold text-[#0F172A]">Save answers once</h3>
                <p className="text-sm text-[#475569]">
                  Write a great answer once and reuse it whenever the same question pops up.
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Card 4: Reminds you to follow up */}
          <Card className="relative col-span-full overflow-hidden lg:col-span-3 bg-white border-[#E6EBF4]">
            <CardContent className="grid pt-6 pb-6 sm:grid-cols-2 gap-4">
              <div className="relative z-10 flex flex-col justify-between space-y-8 lg:space-y-6">
                <div className="relative flex aspect-square size-12 rounded-full border border-[#E6EBF4] before:absolute before:-inset-2 before:rounded-full before:border before:border-[#E6EBF4]/70">
                  <Mail className="m-auto size-5 text-[#2142E7]" strokeWidth={1.7} />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-lg font-semibold text-[#0F172A]">Reminds you to follow up</h3>
                  <p className="text-sm text-[#475569]">
                    If a company hasn&apos;t replied in 7 days, we write a polite check-in email for you to send.
                  </p>
                </div>
              </div>
              <div className="relative -mb-6 -mr-6 mt-4 h-fit rounded-tl-[16px] border-l border-t border-[#E6EBF4] bg-[#F7F9FD] p-5 sm:ml-2">
                <div className="mb-3 flex gap-1.5">
                  <span className="block size-2 rounded-full bg-slate-300"></span>
                  <span className="block size-2 rounded-full bg-slate-300"></span>
                  <span className="block size-2 rounded-full bg-slate-300"></span>
                </div>
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between rounded-xl border border-[#E6EBF4] bg-white px-3 py-2 text-xs">
                    <span className="font-medium text-[#0F172A]">Day 1 · Applied</span>
                    <span className="text-[11px] font-semibold text-emerald-600">Saved ✓</span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-[#2142E7]/25 bg-[#EEF2FF]/70 px-3 py-2.5 text-xs">
                    <div>
                      <span className="block font-semibold text-[#0F172A]">Day 7 · Check-in</span>
                      <span className="text-[11px] text-[#475569]">Draft ready to send</span>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#2142E7] px-2.5 py-1 text-[10px] font-semibold text-white">
                      <Send className="h-2.5 w-2.5" />
                      Send
                    </span>
                  </div>
                  <div className="flex items-center justify-between rounded-xl border border-[#E6EBF4] bg-white/70 px-3 py-2 text-xs text-[#64748B]">
                    <span>Day 14 · Gentle nudge</span>
                    <span className="text-[11px]">Queued</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Card 5: Track every job & contact */}
          <Card className="relative col-span-full overflow-hidden lg:col-span-3 bg-white border-[#E6EBF4]">
            <CardContent className="grid h-full pt-6 pb-6 sm:grid-cols-2">
              <div className="relative z-10 flex flex-col justify-between space-y-8 lg:space-y-6">
                <div className="relative flex aspect-square size-12 rounded-full border border-[#E6EBF4] before:absolute before:-inset-2 before:rounded-full before:border before:border-[#E6EBF4]/70">
                  <Users className="m-auto size-5 text-[#2142E7]" strokeWidth={1.7} />
                </div>
                <div className="space-y-1.5">
                  <h3 className="text-lg font-semibold text-[#0F172A]">Track every job &amp; contact</h3>
                  <p className="text-sm text-[#475569]">
                    Keep all your applications and recruiter emails in one place, with daily Telegram updates.
                  </p>
                </div>
              </div>
              <div className="relative mt-6 before:absolute before:inset-0 before:mx-auto before:w-px before:bg-[#E6EBF4] sm:-my-6 sm:-mr-6">
                <div className="relative flex h-full flex-col justify-center space-y-6 py-6">
                  <div className="relative flex w-[calc(50%+0.875rem)] items-center justify-end gap-2">
                    <span className="block h-fit rounded-lg border border-[#E6EBF4] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] shadow-sm">
                      Stripe HR
                    </span>
                    <div className="flex size-7 items-center justify-center rounded-full bg-[#EEF2FF] text-[10px] font-bold text-[#2142E7] ring-4 ring-white">
                      SH
                    </div>
                  </div>
                  <div className="relative ml-[calc(50%-1rem)] flex items-center gap-2">
                    <div className="flex size-8 items-center justify-center rounded-full bg-[#2142E7] text-[11px] font-bold text-white ring-4 ring-white">
                      ML
                    </div>
                    <span className="block h-fit rounded-lg border border-[#E6EBF4] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] shadow-sm">
                      Recruiter
                    </span>
                  </div>
                  <div className="relative flex w-[calc(50%+0.875rem)] items-center justify-end gap-2">
                    <span className="block h-fit rounded-lg border border-[#E6EBF4] bg-white px-2.5 py-1 text-xs font-medium text-[#334155] shadow-sm">
                      Telegram
                    </span>
                    <div className="flex size-7 items-center justify-center rounded-full bg-emerald-100 text-[10px] font-bold text-emerald-700 ring-4 ring-white">
                      <Send className="h-3 w-3" />
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
