// OurStory.tsx — short "Our story" teaser for both homepages (Canada + US).
// Simple on purpose: headline, one line, two small photos, link to the About page.
// The full story and bios stay on /about.
// Uses the site's existing Tailwind tokens: text-navy, text-greend, text-slate, border-line, bg-card, font-serif.

import Image from "next/image";
import Link from "next/link";

type Country = "US" | "CA";

const LINE: Record<Country, string> = {
  US: "Two people who've sat on both sides of that table, building the tool we wish we'd had. We can't give you legal advice, but we can help you understand your offer and connect you to an attorney if you want.",
  CA: "Two people who've sat on both sides of that table, building the tool we wish we'd had. We can't give you legal advice, but we can help you understand your offer and connect you to a lawyer if you want.",
};

export default function OurStory({ country = "US" }: { country?: Country }) {
  return (
    <section
      id="about"
      aria-labelledby="fx-story-title"
      className="py-12 sm:py-16 bg-card dark:bg-[#071524] border-t border-b border-line transition-colors"
    >
      <div className="max-w-[720px] mx-auto px-4 sm:px-6 text-center">
        <span className="inline-flex items-center text-xs font-extrabold uppercase tracking-[1.4px] text-greend">
          Our story
        </span>
        <h2
          id="fx-story-title"
          className="font-serif text-2xl sm:text-[32px] text-navy dark:text-white font-semibold leading-[1.1] tracking-[-0.5px] mt-1.5"
        >
          We built this because we&apos;ve <em className="italic text-greend font-semibold">been there.</em>
        </h2>
        <p className="text-[15px] sm:text-base leading-[1.6] text-slate mt-4 max-w-[600px] mx-auto">
          {LINE[country]}
        </p>

        <div className="mt-6 flex items-center justify-center gap-3">
          <div className="flex -space-x-3">
            <Image src="/team/founder-sundeep.jpg" alt="Sundeep Parmar" width={48} height={48}
              className="w-12 h-12 rounded-full object-cover ring-2 ring-white dark:ring-[#071524]" />
            <Image src="/team/founder-riaz.jpg" alt="Riaz Ladha" width={48} height={48}
              className="w-12 h-12 rounded-full object-cover ring-2 ring-white dark:ring-[#071524]" />
          </div>
          <div className="text-left leading-tight">
            <p className="text-sm font-bold text-navy dark:text-white">Sundeep &amp; Riaz</p>
            <p className="text-xs text-slate">Co-founders</p>
          </div>
        </div>

        <Link
          href="/about"
          className="inline-flex items-center gap-1.5 mt-5 text-[15px] font-bold text-greend hover:text-navy dark:hover:text-white underline-offset-4 hover:underline rounded-md px-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-greend/30 focus-visible:ring-offset-2"
        >
          Meet the founders <span aria-hidden="true">→</span>
        </Link>
      </div>
    </section>
  );
}
