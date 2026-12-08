// RegionPicker.tsx — region section + "choose your state / province" dropdown.
// Homepage section (replaces the cards):
//   US homepage:     <RegionPicker country="US" />   -> one button to /us/federal (no dropdown here)
//   Canada homepage: <RegionPicker country="CA" detected={slug} />   -> province dropdown
// Top of the US federal page (/us/federal):
//   <RegionPicker country="US" variant="switcher" detected={slug} />   -> "Now pick your state", pre-selected
// Top of every state / province page (jump to another region):
//   <RegionPicker country="US" variant="switcher" current="texas" />
// detected = visitor's region from detectRegion() in regions.ts.
// No list of regions on the homepage: people only care about their own. The all-regions
// pages (RegionHub) exist for Google and are linked once from the footer.
// Uses the site's Tailwind tokens: text-navy, text-greend, text-slate, border-line, bg-card, font-serif.
"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { US_STATES, CA_PROVINCES, usHref, caHref, US_FEDERAL_HREF } from "./regions";

const COPY = {
  US: {
    eyebrow: "Layoff rules by state",
    title: "Federal law is the floor. Some states add more.",
    line: "Start with the rules every US worker gets, then pick your state to see what it adds. Every rule links to its official source.",
    label: "Choose your state",
  },
  CA: {
    eyebrow: "Severance rules by province",
    title: "The law is provincial. So is our read.",
    line: "Pick your province to see its notice table, what it does differently, and worked examples, with official sources. Work for a bank, airline, telecom or railway? Choose Federally regulated.",
    label: "Choose your province",
  },
};

export default function RegionPicker({
  country = "US",
  variant = "home",
  current,
  detected,
}: { country?: "US" | "CA"; variant?: "home" | "switcher"; current?: string; detected?: string }) {
  const c = COPY[country];
  const all = country === "US" ? US_STATES : CA_PROVINCES;
  const href = (r: (typeof all)[number]) => (country === "US" ? usHref(r) : caHref(r));
  const router = useRouter();
  const defaultSlug = detected && detected !== current ? detected : "";
  const syncKey = `${country}|${current ?? ""}|${detected ?? ""}`;
  const [slug, setSlug] = useState(defaultSlug);
  const [prevSyncKey, setPrevSyncKey] = useState(syncKey);
  if (syncKey !== prevSyncKey) {
    setPrevSyncKey(syncKey);
    setSlug(defaultSlug);
  }
  const here = all.find((r) => r.slug === current);

  const form = (
    <form className="flex flex-col sm:flex-row gap-3 max-w-[560px]"
      onSubmit={(e) => { e.preventDefault(); const r = all.find((x) => x.slug === slug); if (r) router.push(href(r)); }}>
      <label htmlFor={`fx-region-${variant}`} className="sr-only">{c.label}</label>
      <select id={`fx-region-${variant}`} value={slug} onChange={(e) => setSlug(e.target.value)}
        className="flex-1 h-12 rounded-xl border border-line bg-card dark:bg-[#0D2238] px-4 text-[15px] text-navy dark:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-greend/40">
        <option value="">{c.label}</option>
        {all.filter((r) => r.slug !== current).map((r) => <option key={r.slug} value={r.slug}>{r.name}</option>)}
      </select>
      <button type="submit" disabled={!slug}
        className="h-12 px-6 rounded-xl bg-greend text-white font-bold text-[15px] hover:bg-navy disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-greend/40 focus-visible:ring-offset-2">
        See the rules →
      </button>
    </form>
  );

  // Small switcher at the top of a guide page
  if (variant === "switcher") {
    return (
      <div className="py-5">
        <p className="text-xs font-extrabold uppercase tracking-[1.4px] text-greend mb-2">
          {here ? `Not in ${here.name}?` : country === "US" ? "Now pick your state" : c.label}
        </p>
        {form}
      </div>
    );
  }

  // Homepage section: dropdown only (pre-selected when we know where the visitor is).
  return (
    <section aria-labelledby="fx-regions-title" className="py-12 sm:py-16">
      <div className="max-w-[1040px] mx-auto px-4 sm:px-6">
        <span className="inline-flex items-center text-xs font-extrabold uppercase tracking-[1.4px] text-greend">{c.eyebrow}</span>
        <h2 id="fx-regions-title"
          className="font-serif text-2xl sm:text-[32px] text-navy dark:text-white font-semibold leading-[1.1] tracking-[-0.5px] mt-1.5">
          {c.title}
        </h2>
        <p className="text-[15px] sm:text-base leading-[1.6] text-slate mt-3 max-w-[640px]">{c.line}</p>
        {country === "US" ? (
          <Link href={US_FEDERAL_HREF}
            className="inline-flex items-center h-12 px-6 mt-6 rounded-xl bg-greend text-white font-bold text-[15px] hover:bg-navy focus:outline-none focus-visible:ring-2 focus-visible:ring-greend/40 focus-visible:ring-offset-2">
            See the rules that apply in every state →
          </Link>
        ) : (
          <div className="mt-6">{form}</div>
        )}
      </div>
    </section>
  );
}
