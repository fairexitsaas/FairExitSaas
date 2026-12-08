// regions.ts — one list for the homepage picker, the hub pages and the sitemap.
// Every US state and every Canadian province has its own page.
// hasPage = a full guide (22 US states); the other 28 states have a shorter "snapshot" page at the same kind of address.
// The US federal page (/us/federal) covers the rules that apply in every state.

export type Region = { name: string; slug: string; hasPage: boolean; blurb?: string };

export const US_STATES: Region[] = [
  ["Alabama", "alabama"], ["Alaska", "alaska"], ["Arizona", "arizona", 1], ["Arkansas", "arkansas"],
  ["California", "california", 1], ["Colorado", "colorado"], ["Connecticut", "connecticut"],
  ["Delaware", "delaware", 1], ["Florida", "florida", 1], ["Georgia", "georgia"], ["Hawaii", "hawaii"],
  ["Idaho", "idaho"], ["Illinois", "illinois", 1], ["Indiana", "indiana"], ["Iowa", "iowa", 1],
  ["Kansas", "kansas"], ["Kentucky", "kentucky"], ["Louisiana", "louisiana"], ["Maine", "maine", 1],
  ["Maryland", "maryland", 1], ["Massachusetts", "massachusetts", 1], ["Michigan", "michigan", 1],
  ["Minnesota", "minnesota", 1], ["Mississippi", "mississippi"], ["Missouri", "missouri"],
  ["Montana", "montana"], ["Nebraska", "nebraska"], ["Nevada", "nevada"],
  ["New Hampshire", "new-hampshire", 1], ["New Jersey", "new-jersey", 1], ["New Mexico", "new-mexico"],
  ["New York", "new-york", 1], ["North Carolina", "north-carolina", 1], ["North Dakota", "north-dakota"],
  ["Ohio", "ohio", 1], ["Oklahoma", "oklahoma"], ["Oregon", "oregon"], ["Pennsylvania", "pennsylvania", 1],
  ["Rhode Island", "rhode-island"], ["South Carolina", "south-carolina"], ["South Dakota", "south-dakota"],
  ["Tennessee", "tennessee", 1], ["Texas", "texas", 1], ["Utah", "utah"], ["Vermont", "vermont", 1],
  ["Virginia", "virginia"], ["Washington", "washington", 1], ["West Virginia", "west-virginia"],
  ["Wisconsin", "wisconsin", 1], ["Wyoming", "wyoming"],
].map(([name, slug, p]) => ({ name: name as string, slug: slug as string, hasPage: !!p }));

export const CA_PROVINCES: Region[] = [
  { name: "Ontario", slug: "ontario", hasPage: true, blurb: "Termination pay plus severance pay at larger employers" },
  { name: "British Columbia", slug: "british-columbia", hasPage: true, blurb: "Notice up to 8 weeks · temporary layoff rules" },
  { name: "Alberta", slug: "alberta", hasPage: true, blurb: "Notice steps at 2 to 10 years · 90-day layoff rule" },
  { name: "Federally regulated", slug: "federal", hasPage: true, blurb: "Banks, telecom, air, rail · unjust-dismissal complaints" },
  { name: "Saskatchewan", slug: "saskatchewan", hasPage: true, blurb: "Notice up to 8 weeks · group layoff rules" },
  { name: "Manitoba", slug: "manitoba", hasPage: true, blurb: "Notice up to 8 weeks · group notice up to 18 weeks" },
  { name: "Nova Scotia", slug: "nova-scotia", hasPage: true, blurb: "Notice up to 8 weeks · extra protection after 10 years" },
  { name: "New Brunswick", slug: "new-brunswick", hasPage: true, blurb: "Two notice steps: 2 or 4 weeks" },
  { name: "Prince Edward Island", slug: "prince-edward-island", hasPage: true, blurb: "New law since June 30, 2026" },
  { name: "Newfoundland and Labrador", slug: "newfoundland-and-labrador", hasPage: true, blurb: "Notice up to 6 weeks" },
];

export const US_TABLES = [
  { title: "Severance rules, all 50 states", href: "/us/severance-rules-by-state", blurb: "Final pay, unused vacation, unemployment and layoff notice, one row per state" },
  { title: "States with layoff-notice laws", href: "/us/layoff-notice-laws", blurb: "The states that add their own notice rules on top of federal WARN" },
  { title: "Unused vacation payout", href: "/us/vacation-payout", blurb: "Where unused vacation must be paid out, and where the policy decides" },
  { title: "Severance and unemployment", href: "/us/severance-and-unemployment", blurb: "Where severance delays or reduces unemployment benefits" },
];

// Where a region link goes
export const usHref = (s: Region) => `/us/${s.slug}`;   // every state has its own page
export const US_FEDERAL_HREF = "/us/federal";
export const caHref = (p: Region) => `/canada/${p.slug}`;

// Location pre-select: Vercel adds the visitor's region code to every request
// (header "x-vercel-ip-country-region", e.g. "TX" or "ON"; country in "x-vercel-ip-country").
const US_CODES: Record<string, string> = {AL:"alabama",AK:"alaska",AZ:"arizona",AR:"arkansas",CA:"california",CO:"colorado",CT:"connecticut",DE:"delaware",FL:"florida",GA:"georgia",HI:"hawaii",ID:"idaho",IL:"illinois",IN:"indiana",IA:"iowa",KS:"kansas",KY:"kentucky",LA:"louisiana",ME:"maine",MD:"maryland",MA:"massachusetts",MI:"michigan",MN:"minnesota",MS:"mississippi",MO:"missouri",MT:"montana",NE:"nebraska",NV:"nevada",NH:"new-hampshire",NJ:"new-jersey",NM:"new-mexico",NY:"new-york",NC:"north-carolina",ND:"north-dakota",OH:"ohio",OK:"oklahoma",OR:"oregon",PA:"pennsylvania",RI:"rhode-island",SC:"south-carolina",SD:"south-dakota",TN:"tennessee",TX:"texas",UT:"utah",VT:"vermont",VA:"virginia",WA:"washington",WV:"west-virginia",WI:"wisconsin",WY:"wyoming"};
const CA_CODES: Record<string, string> = {ON:"ontario",BC:"british-columbia",AB:"alberta",SK:"saskatchewan",MB:"manitoba",NS:"nova-scotia",NB:"new-brunswick",PE:"prince-edward-island",NL:"newfoundland-and-labrador"};

// In the homepage (server component):
//   import { headers } from "next/headers";
//   const h = headers();
//   const detected = detectRegion(h.get("x-vercel-ip-country"), h.get("x-vercel-ip-country-region"), "US");
//   <RegionPicker country="US" detected={detected} />
export function detectRegion(countryCode: string | null, regionCode: string | null, site: "US" | "CA"): string | undefined {
  if (!countryCode || !regionCode) return undefined;
  if (site === "US" && countryCode === "US") return US_CODES[regionCode];
  if (site === "CA" && countryCode === "CA") return CA_CODES[regionCode]; // Quebec and territories: no guide, stays blank
  return undefined;
}
