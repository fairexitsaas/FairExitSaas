"use client";

import React, { Suspense, useContext, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CountryContext, CountryCode } from "@/context/CountryContext";
import Footer from "@/components/layout/Footer";
import {
  NEXT_STEPS_CONSENT_TEXT,
  NEXT_STEPS_SERVICES,
  NEXT_STEPS_TIMINGS,
  nextStepsRegions,
  parseNextStepsSource,
  recalledNextStepsRegion,
  submitNextStepsSignup,
} from "@/lib/next-steps";

type Step = "pick" | "form" | "done";

const focusRing = "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[#0EB28D] focus-visible:ring-offset-2";
const btnBase = `inline-flex items-center justify-center rounded-md bg-[#08735C] px-7 py-3.5 text-[17px] font-bold text-white transition hover:bg-[#0EB28D] hover:text-[#062C55] active:translate-y-px disabled:cursor-not-allowed disabled:bg-[#C4CCD3] disabled:text-[#36424C] disabled:hover:bg-[#C4CCD3] disabled:hover:text-[#36424C] dark:disabled:bg-[#2A3F57] dark:disabled:text-[#9AB1C6] ${focusRing}`;

function NextStepsContent() {
  const router = useRouter();
  const params = useSearchParams();
  const source = parseNextStepsSource(params?.get("src"));
  const ctx = useContext(CountryContext);
  const [step, setStep] = useState<Step>("pick");
  const [picked, setPicked] = useState<string[]>([]);
  const [regionChoice, setRegionChoice] = useState<string | null>(null); // null = the person has not touched it
  const [firstName, setFirstName] = useState("");
  const [email, setEmail] = useState("");
  const [timing, setTiming] = useState("");
  const [consent, setConsent] = useState(false); // never pre-ticked
  const [sending, setSending] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState("");

  const regions = useMemo(() => nextStepsRegions(), []);

  // Region: filled in when we know it (the report screen remembers it for this tab). Read without an effect,
  // so the server render and first client render both start blank and there is no hydration mismatch.
  const recalled = useSyncExternalStore(
    () => () => undefined,
    recalledNextStepsRegion,
    () => "",
  );
  const regionCode = regionChoice ?? (regions.some((r) => r.code === recalled) ? recalled : "");
  const inferredCountry: CountryCode | null = regionCode.startsWith("US-")
    ? "US"
    : regionCode.startsWith("CA-")
      ? "CA"
      : null;
  const country: CountryCode = regionChoice
    ? (inferredCountry ?? (ctx?.Country === "US" ? "US" : "CA"))
    : (ctx?.Country === "US" || inferredCountry === "US" ? "US" : "CA");
  const lawyerWord = country === "US" ? "attorney" : "lawyer";

  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p, key]));
  const pickedLabels = NEXT_STEPS_SERVICES.filter((s) => picked.includes(s.key)).map((s) => s.label);

  const go = (s: Step) => {
    setStep(s);
    if (typeof window !== "undefined") window.scrollTo({ top: 0 });
  };

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!consent || sending || submittingRef.current) return;
    submittingRef.current = true;
    setSending(true);
    setError("");
    try {
      await submitNextStepsSignup({
        source,
        regionCode: regionCode || undefined,
        firstName: firstName.trim() || undefined,
        email: email.trim(),
        services: picked,
        timing: timing || undefined,
      });
      go("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn't save that. Please try again.");
    } finally {
      submittingRef.current = false;
      setSending(false);
    }
  }

  const field = `w-full rounded-md border-[1.5px] border-[#B9C3CC] bg-white p-3 text-[16px] text-[#17242F] dark:border-[#3A5573] dark:bg-[#0D2238] dark:text-white ${focusRing}`;
  const labelCls = "mb-1.5 block font-bold text-[#062C55] dark:text-white";

  return (
    <div className="flex min-h-screen flex-col bg-[#F6F4EF] font-sans text-[#17242F] antialiased dark:bg-[#071524] dark:text-[#E6EEF5]">
      <header className="flex h-[56px] w-full items-center justify-between border-b border-[#E7E4DD] bg-white px-4 dark:border-[#1E3B5C] dark:bg-[#062C55] lg:px-8">
        <Link href="/" className="inline-flex items-center">
          <Image src="/fairexitlogo.png" alt="FairExit" width={103} height={26} className="h-[26px] w-auto object-contain dark:hidden" priority />
          <Image src="/fairexitlogo-dark.png" alt="FairExit" width={103} height={26} className="hidden h-[26px] w-auto object-contain dark:block" priority />
        </Link>
        <Link href="/" className="text-[13px] font-semibold text-[#5A6B78] underline hover:text-[#062C55] dark:text-[#9AB1C6] dark:hover:text-white">
          Back to FairExit
        </Link>
      </header>

      <main id="main-content" className="mx-auto w-full max-w-[880px] flex-1 px-4 pb-16 pt-10 text-center sm:px-6">
        {step === "pick" && (
          <section aria-labelledby="ns-title">
            <p className="mb-2 text-[13px] font-bold uppercase tracking-[0.06em] text-[#08735C] dark:text-[#0EB28D]">Next steps</p>
            <h1 id="ns-title" className="mb-3 font-serif text-[clamp(30px,5vw,44px)] font-semibold leading-[1.15] text-[#062C55] dark:text-white">
              Your next steps, with people who can help
            </h1>
            <p className="mx-auto mb-2 max-w-[640px] text-[18px] text-[#5A6B78] dark:text-[#9AB1C6]">Pick anything that would help you right now. Pick as many as you like.</p>
            <p className="mx-auto mb-6 max-w-[640px] text-[14px] text-[#5A6B78] dark:text-[#9AB1C6]">
              We&apos;re adding these over the coming months. Nothing is booked or shared until you say so.
            </p>

            <fieldset>
              <legend className="sr-only">Which kinds of help would be useful?</legend>
              <div className="mt-2 flex flex-wrap justify-center gap-3.5 text-left">
                {NEXT_STEPS_SERVICES.map((s) => {
                  const on = picked.includes(s.key);
                  return (
                    <label
                      key={s.key}
                      className={`relative block flex-[0_1_268px] cursor-pointer rounded-[10px] border-2 p-[18px] transition has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-[#0EB28D] has-[:focus-visible]:ring-offset-2 ${
                        on
                          ? "border-[#08735C] bg-[#EEF8F3] dark:border-[#0EB28D] dark:bg-[#0F3A33]"
                          : "border-[#E7E4DD] bg-white hover:border-[#9BD3BF] dark:border-[#1E3B5C] dark:bg-[#0D2238] dark:hover:border-[#2F6F63]"
                      }`}
                    >
                      <input type="checkbox" className="absolute h-px w-px opacity-0" checked={on} onChange={() => toggle(s.key)} value={s.key} />
                      <span
                        aria-hidden="true"
                        className={`absolute right-3.5 top-3.5 h-6 w-6 rounded-md border-2 ${on ? "border-[#08735C] bg-[#08735C]" : "border-[#B9C3CC] bg-white dark:border-[#3A5573] dark:bg-[#0D2238]"}`}
                      >
                        {on && (
                          <svg viewBox="0 0 24 24" className="h-full w-full" fill="none" stroke="#fff" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M6 12.5l4 4 8-9" />
                          </svg>
                        )}
                      </span>
                      <span aria-hidden="true" className={`mb-2.5 grid h-12 w-12 place-items-center rounded-full ${on ? "bg-white dark:bg-[#0D2238]" : "bg-[#EEF8F3] dark:bg-[#0F3A33]"}`}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#08735C" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="dark:stroke-[#0EB28D]">
                          <path d={s.icon} />
                        </svg>
                      </span>
                      <span className="block font-serif text-[20px] font-semibold leading-tight text-[#062C55] dark:text-white">{s.label}</span>
                      <span className="mt-1 block text-[15px] text-[#5A6B78] dark:text-[#9AB1C6]">{s.blurb}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="mt-7 flex flex-col items-center gap-2">
              <button type="button" className={btnBase} disabled={picked.length === 0} onClick={() => go("form")}>
                Continue →
              </button>
              <span className="text-[14px] text-[#5A6B78] dark:text-[#9AB1C6]" aria-live="polite">
                {picked.length ? `${picked.length} picked` : "Nothing picked yet"}
              </span>
            </div>

            <p className="mt-6 inline-block border border-[#E7E4DD] bg-white px-4 py-3.5 text-left text-[15px] dark:border-[#1E3B5C] dark:bg-[#0D2238]">
              Need {country === "US" ? "an" : "a"} {lawyerWord} now? That&apos;s already free.{" "}
              <Link href={`/lawyer-request?country=${country}`} className="font-bold text-[#08735C] underline dark:text-[#0EB28D]">
                Talk to an employment {lawyerWord} →
              </Link>
            </p>
          </section>
        )}

        {step === "form" && (
          <section aria-labelledby="ns-form-title">
            <p className="mb-2 text-[13px] font-bold uppercase tracking-[0.06em] text-[#08735C] dark:text-[#0EB28D]">Step 2 of 2</p>
            <h1 id="ns-form-title" className="mb-2 font-serif text-[clamp(28px,4.5vw,36px)] font-semibold leading-[1.15] text-[#062C55] dark:text-white">
              Where should we reach you?
            </h1>
            <p className="mb-4 text-[14px] text-[#5A6B78] dark:text-[#9AB1C6]">You picked: {pickedLabels.join(", ")}</p>

            <form onSubmit={onSubmit} noValidate className="mx-auto max-w-[560px] rounded-[10px] border border-[#E7E4DD] bg-white p-6 text-left dark:border-[#1E3B5C] dark:bg-[#0D2238]">
              <button type="button" onClick={() => go("pick")} className={`mb-4 block text-[15px] font-bold text-[#08735C] hover:underline dark:text-[#0EB28D] ${focusRing}`}>
                ← Change what I picked
              </button>

              <div className="mb-[18px]">
                <label htmlFor="ns-region" className={labelCls}>Where do you live?</label>
                <select id="ns-region" value={regionCode} onChange={(e) => setRegionChoice(e.target.value)} className={`${field} pr-10 cursor-pointer`}>
                  <option value="">Choose your province or state </option>
                  <optgroup label="Canada">
                    {regions.filter((r) => r.group === "Canada").map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
                  </optgroup>
                  <optgroup label="United States">
                    {regions.filter((r) => r.group === "United States").map((r) => <option key={r.code} value={r.code}>{r.name}</option>)}
                  </optgroup>
                </select>
              </div>

              <div className="mb-[18px]">
                <label htmlFor="ns-name" className={labelCls}>First name</label>
                <input id="ns-name" type="text" autoComplete="given-name" maxLength={60} value={firstName} onChange={(e) => setFirstName(e.target.value)} className={field} />
              </div>

              <div className="mb-[18px]">
                <label htmlFor="ns-email" className={labelCls}>Email</label>
                <input id="ns-email" type="email" required autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
              </div>

              <fieldset className="mb-[18px]">
                <legend className={labelCls}>When would you want help?</legend>
                <div className="flex flex-wrap gap-2">
                  {NEXT_STEPS_TIMINGS.map((t) => (
                    <label
                      key={t.key}
                      className={`cursor-pointer rounded-full border-[1.5px] px-3.5 py-2 text-[15px] has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-[#0EB28D] has-[:focus-visible]:ring-offset-2 ${
                        timing === t.key ? "border-[#062C55] bg-[#062C55] text-white dark:border-[#0EB28D] dark:bg-[#0EB28D] dark:text-[#062C55]" : "border-[#B9C3CC] dark:border-[#3A5573]"
                      }`}
                    >
                      <input type="radio" name="ns-timing" className="absolute h-px w-px opacity-0" checked={timing === t.key} onChange={() => setTiming(t.key)} />
                      {t.label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="mb-[18px]">
                <label className="flex cursor-pointer items-start gap-2.5 rounded-md bg-[#F6F4EF] p-3 text-[14px] dark:bg-[#071524]">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className={`mt-0.5 h-5 w-5 flex-none accent-[#08735C] ${focusRing}`} />
                  <span>{NEXT_STEPS_CONSENT_TEXT}</span>
                </label>
              </div>

              {error && (
                <p role="alert" className="mb-3 text-[14px] font-semibold text-[#A3231F] dark:text-[#FF9C97]">{error}</p>
              )}

              <button type="submit" className={`${btnBase} w-full`} disabled={!consent || sending}>
                {sending ? "Sending…" : "Let me know"}
              </button>
              <p className="mt-3 text-[13px] text-[#5A6B78] dark:text-[#9AB1C6]">
                We won&apos;t share your details with any provider unless you ask us to.{" "}
                <Link href="/legal" className="text-[#08735C] underline dark:text-[#0EB28D]">Privacy policy</Link>
              </p>
            </form>
          </section>
        )}

        {step === "done" && (
          <section aria-labelledby="ns-done-title" className="mx-auto max-w-[540px] rounded-[10px] border border-[#E7E4DD] bg-white px-7 py-10 dark:border-[#1E3B5C] dark:bg-[#0D2238]">
            <div aria-hidden="true" className="mx-auto mb-[18px] grid h-16 w-16 place-items-center rounded-full bg-[#08735C]">
              <svg width="34" height="34" viewBox="0 0 34 34" fill="none" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M8 18l6 6 12-13" /></svg>
            </div>
            <h1 id="ns-done-title" className="mb-2 font-serif text-[clamp(26px,4vw,32px)] font-semibold text-[#062C55] dark:text-white">Thanks, you&apos;re on the list</h1>
            <p className="mb-2">We&apos;ll be in touch when these services are ready in your area.</p>
            <p className="mb-5 text-[13px] text-[#5A6B78] dark:text-[#9AB1C6]">Nothing is shared with anyone until you say yes.</p>
            {source === "report" ? (
              <button
                type="button"
                onClick={() => {
                  // This page opens in a new tab, so closing it returns to the report tab.
                  if (typeof window === "undefined") return;
                  window.close();
                  setTimeout(() => router.push("/"), 150);
                }}
                className={`${btnBase} !text-[16px] !px-5 !py-3`}
              >
                Close and return to my report
              </button>
            ) : (
              <Link href="/" className={`${btnBase} !text-[16px] !px-5 !py-3`}>Back to FairExit</Link>
            )}
          </section>
        )}
      </main>

      <Footer country={country} />
    </div>
  );
}

export default function NextStepsPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F6F4EF] dark:bg-[#071524]" />}>
      <NextStepsContent />
    </Suspense>
  );
}
