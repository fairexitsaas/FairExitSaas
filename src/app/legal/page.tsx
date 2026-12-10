"use client";

import React, { useContext, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import FloatingActions from "@/components/landing/FloatingActions";
import { CountryContext, CountryCode } from "@/context/CountryContext";
import { TC_DOCUMENTS } from "@/components/dialogs/TermsConditionsModal";

function LegalContent() {
  const context = useContext(CountryContext);
  const searchParams = useSearchParams();
  const urlCountry = searchParams?.get("country")?.toUpperCase();

  const currentCountry: CountryCode =
    urlCountry === "US" || urlCountry === "CA"
      ? (urlCountry as CountryCode)
      : context?.Country || "CA";

  const isCanada = currentCountry === "CA";

  const handleCountrySwitch = (nextCountry: CountryCode) => {
    if (context) context.setCountry(nextCountry);
  };

  return (
    <div className="min-h-screen bg-[#F6F4EF] dark:bg-[#062C55] text-[#12202E] dark:text-[#EAF2F8] transition-colors font-sans antialiased">
      <main className="max-w-[760px] w-full mx-auto px-4 sm:px-6 pt-8 pb-16">
        {/* Top Header Bar */}
        <div className="flex items-center justify-between gap-4 mb-4">
          <Link
            href="/"
            className="text-[13px] font-bold text-[#0C8F72] dark:text-[#0EB28D] underline hover:opacity-80 transition-opacity"
          >
            ← FairExit {isCanada ? "Canada" : "US"}
          </Link>
          <span className="text-[12px] text-[#5A6B7D] dark:text-[#8EA5B8]">
            {TC_DOCUMENTS[0].effectiveDate}
          </span>
        </div>

        {/* Title & Subtitle */}
        <h1 className="font-serif font-semibold text-[32px] leading-[37px] text-[#062C55] dark:text-white mt-3.5 mb-1 tracking-tight">
          {isCanada ? "Terms & Disclaimer" : "Legal, Terms & Privacy"}
        </h1>
        <div className="text-[12px] text-[#5A6B7D] dark:text-[#9AB1C6] mb-5">
          Please read this before using FairExit{isCanada ? "" : " US"}.
        </div>

        {/* Same 3 documents as the terms pop-up (one source: TC_DOCUMENTS) */}
        <div className="space-y-7 text-[14px] text-[#12202E] dark:text-[#D3E2EF] leading-[1.6]">
          {TC_DOCUMENTS.map((doc, dIdx) => (
            <section
              key={doc.id}
              id={doc.id}
              className="bg-white dark:bg-[#0D2238] border border-[#DFE3E8] dark:border-[#1E3B5C] rounded-[12px] p-4 sm:p-6 shadow-xs"
            >
              <h2 className="font-serif font-semibold text-[21px] text-[#062C55] dark:text-white mb-1">
                {dIdx + 1}. {doc.title}
              </h2>
              <div className="text-[12px] text-[#5A6B7D] dark:text-[#8EA5B8] mb-4">
                {doc.effectiveDate}
              </div>
              <div className="space-y-4">
                {doc.sections.map((sec, sIdx) => (
                  <div key={sIdx}>
                    {sec.heading && (
                      <h3 className="font-bold text-[15px] text-[#062C55] dark:text-white mb-1.5">
                        {sec.heading}
                      </h3>
                    )}
                    {sec.paragraphs.map((p, pIdx) =>
                      typeof p === "string" ? (
                        <p key={pIdx} className="mb-2">
                          {p}
                        </p>
                      ) : (
                        <div key={pIdx} className="flex items-start gap-2 mb-1.5 pl-2">
                          <span className="text-[#0EB28D] font-bold">•</span>
                          <span>{p.bullet}</span>
                        </div>
                      )
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* Bottom Legal Footer */}
        <footer className="border-t border-[#DFE3E8] dark:border-[#1E3B5C] pt-4 mt-10 text-[12px] text-[#5A6B7D] dark:text-[#8EA5B8] leading-relaxed flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>
            FairExit {isCanada ? "Canada" : "US"} · Educational and organizational information only,
            not legal advice. Not a law firm; {isCanada ? "no lawyer-client relationship." : "no attorney-client relationship."} ·
          </span>
          <Link
            href="/"
            className="text-[#0C8F72] dark:text-[#0EB28D] underline hover:opacity-80 transition-opacity"
          >
            Home
          </Link>
          <span>·</span>
          {isCanada ? (
            <button
              type="button"
              onClick={() => handleCountrySwitch("US")}
              className="text-[#0C8F72] dark:text-[#0EB28D] underline hover:opacity-80 transition-opacity inline-flex items-center gap-1 cursor-pointer"
            >
              🇺🇸 United States
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleCountrySwitch("CA")}
              className="text-[#0C8F72] dark:text-[#0EB28D] underline hover:opacity-80 transition-opacity inline-flex items-center gap-1 cursor-pointer"
            >
              🇨🇦 Canada
            </button>
          )}
        </footer>
      </main>

      <FloatingActions />
    </div>
  );
}

export default function LegalPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F6F4EF] dark:bg-[#062C55] flex items-center justify-center">
          <div className="w-8 h-8 border-4 border-[#0C8F72] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <LegalContent />
    </Suspense>
  );
}
