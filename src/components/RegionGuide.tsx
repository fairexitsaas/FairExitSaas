// RegionGuide.tsx: ONE template for all 65 pages (50 US states, US federal, 4 US tables, 10 Canada).
// Each page's content is one JSON file in /content/regions/<us|canada>/<slug>.json (same shape for every page).
// Put guide-content.css in your global styles (or import it here). It only styles things inside .fx-guide.
import fs from "fs";
import path from "path";
import RegionPicker from "./RegionPicker";
import "./guide-content.css";

export type Section = { id: string; heading: string; html: string };
export type RegionData = {
  country: "US" | "CA"; slug: string; path: string;
  kind: "guide" | "snapshot" | "federal" | "table";
  title: string; description: string; canonical: string; robots: string;
  lastChecked: string; kicker: string; h1: string; answerHtml: string; infoline: string;
  sections: Section[];
};

const DIR = path.join(process.cwd(), "content", "regions");
const folder = (c: "us" | "canada") => path.join(DIR, c);

export function allSlugs(c: "us" | "canada"): string[] {
  return fs.readdirSync(folder(c)).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, ""));
}
export function loadRegion(c: "us" | "canada", slug: string): RegionData | null {
  const f = path.join(folder(c), `${slug}.json`);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null;
}
export function regionMetadata(d: RegionData) {
  return {
    title: d.title,
    description: d.description,
    alternates: { canonical: d.canonical },
    robots: d.robots.includes("noindex") ? { index: false, follow: true } : { index: true, follow: true },
  };
}

const nice = (iso: string) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

export default function RegionGuide({ data: d, detected }: { data: RegionData; detected?: string }) {
  return (
    <main className={`${d.kind === "table" ? "max-w-[1040px]" : "max-w-[820px]"} mx-auto px-4 sm:px-6 pb-16`}>
      {/* 1. Region switcher. On /us/federal it says "Now pick your state", pre-selected from location. */}
      {d.kind === "federal" && <RegionPicker key={`US-federal-${detected || ""}`} country="US" variant="switcher" detected={detected} />}
      {(d.kind === "guide" || d.kind === "snapshot") && <RegionPicker key={`${d.country}-${d.slug}`} country={d.country} variant="switcher" current={d.slug} />}
      {/* Tables have no dropdown. */}

      {/* 2. Page top */}
      <p className="text-xs font-extrabold uppercase tracking-[1.2px] text-greend mt-2">{d.kicker}</p>
      <h1 className="font-serif text-[32px] sm:text-[42px] leading-[1.1] text-navy dark:text-white font-semibold mt-2">{d.h1}</h1>

      <div className="fx-guide">
        {/* 3. Short answer box */}
        <div className="answer" dangerouslySetInnerHTML={{ __html: d.answerHtml }} />
        {/* 4. Last checked date */}
        <p className="stamp">Last checked {nice(d.lastChecked)}</p>
        <p className="infoline">{d.infoline}</p>

        {/* 5. Every section, in order: heading + content (tables, examples, FAQ, sources...) */}
        {d.sections.map((s) => (
          <section key={s.id} aria-labelledby={s.id}>
            <h2 id={s.id}>{s.heading}</h2>
            <div dangerouslySetInnerHTML={{ __html: s.html }} />
          </section>
        ))}
      </div>
    </main>
  );
}
