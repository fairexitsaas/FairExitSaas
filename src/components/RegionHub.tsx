// RegionHub.tsx — the page that lists them all.
// US:     route /us/states          → <RegionHub country="US" />
// Canada: route /canada/provinces   → <RegionHub country="CA" />
// Uses the site's Tailwind tokens. No dropdown here: the list itself is how people pick.
import Link from "next/link";
import { US_STATES, CA_PROVINCES, US_TABLES, usHref, caHref } from "./regions";

export default function RegionHub({ country = "US" }: { country?: "US" | "CA" }) {
  const isUS = country === "US";
  return (
    <main className="bg-[#F6F5F1] dark:bg-[#071524]">
      {/* Header + picker */}
      <div className="max-w-[1040px] mx-auto px-4 sm:px-6 pt-10 sm:pt-14">
        <Link href="/" className="text-sm font-semibold text-slate hover:text-navy">← FairExit {isUS ? "US" : "Canada"}</Link>
        <h1 className="font-serif text-[30px] sm:text-[40px] text-navy dark:text-white font-semibold leading-[1.08] tracking-[-0.6px] mt-3">
          {isUS ? "Severance and layoff rules, state by state" : "Severance rules, province by province"}
        </h1>
        <p className="text-base leading-[1.6] text-slate mt-3 max-w-[680px]">
          {isUS
            ? "US law sets no minimum severance. Federal rules apply everywhere; some states add their own notice, final-pay, vacation and non-compete rules. Every guide links to its official source."
            : "Each province sets its own minimum notice and severance rules, and federally regulated jobs follow the Canada Labour Code. Every guide links to its official source."}
        </p>
      </div>

      {isUS ? (
        <>
          {/* All 50 states A–Z */}
          <section className="max-w-[1040px] mx-auto px-4 sm:px-6 pb-12" aria-labelledby="fx-all-states">
            <h2 id="fx-all-states" className="font-serif text-[24px] text-navy dark:text-white font-semibold">All 50 states</h2>
            <p className="text-sm text-slate mt-1">
              <span className="inline-block w-2 h-2 rounded-full bg-greend mr-1.5 align-middle" />Full guide · every state has its own page. Start with the <Link href="/us/federal" className="text-greend font-bold hover:underline">rules that apply in every state</Link>.
            </p>
            <ul className="mt-5 columns-2 sm:columns-3 lg:columns-5 gap-x-6 [&>li]:mb-2 [&>li]:break-inside-avoid">
              {US_STATES.map((s) => (
                <li key={s.slug}>
                  <Link href={usHref(s)}
                    className={`text-[15px] hover:underline underline-offset-4 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-greend/40 ${s.hasPage ? "font-bold text-navy dark:text-white" : "text-slate"}`}>
                    {s.hasPage && <span className="inline-block w-2 h-2 rounded-full bg-greend mr-1.5 align-middle" aria-hidden="true" />}
                    {s.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          {/* The 4 comparison tables */}
          <section className="max-w-[1040px] mx-auto px-4 sm:px-6 pb-16" aria-labelledby="fx-tables">
            <h2 id="fx-tables" className="font-serif text-[24px] text-navy dark:text-white font-semibold">Compare every state</h2>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {US_TABLES.map((t) => (
                <Link key={t.href} href={t.href}
                  className="block bg-card dark:bg-[#0D2238] border border-line rounded-xl p-5 hover:border-greend transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-greend/40">
                  <span className="block font-bold text-[17px] text-navy dark:text-white">{t.title}</span>
                  <span className="block text-sm text-slate mt-1.5">{t.blurb}</span>
                  <span className="block text-sm font-bold text-greend mt-3">Open the table →</span>
                </Link>
              ))}
            </div>
          </section>
        </>
      ) : (
        /* Canada: one card per guide (11 fits comfortably on its own page) */
        <section className="max-w-[1040px] mx-auto px-4 sm:px-6 pb-16" aria-labelledby="fx-all-prov">
          <h2 id="fx-all-prov" className="font-serif text-[24px] text-navy dark:text-white font-semibold">All guides</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CA_PROVINCES.map((p) => (
              <Link key={p.slug} href={caHref(p)}
                className="block bg-card dark:bg-[#0D2238] border border-line rounded-xl p-5 hover:border-greend transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-greend/40">
                <span className="block font-bold text-[17px] text-navy dark:text-white">{p.name}</span>
                <span className="block text-sm text-slate mt-1.5">{p.blurb}</span>
                <span className="block text-sm font-bold text-greend mt-3">Read the rules →</span>
              </Link>
            ))}
          </div>
          <p className="text-sm text-slate mt-6">FairExit does not cover Quebec or the territories.</p>
        </section>
      )}
    </main>
  );
}
