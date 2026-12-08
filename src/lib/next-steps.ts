/**
 * "Next steps" early-interest page (Round 4, Part 4).
 * Strings here must match backend/src/fairexit/nextSteps.ts: the server only accepts this exact consent text.
 */
import { FAIREXIT_API_URL } from "@/lib/api/fairexit";
import { US_STATES, CA_PROVINCES } from "@/components/regions";

export type NextStepsSource = "report" | "footer" | "free";

export const NEXT_STEPS_SERVICES = [
  { key: "career_coach", label: "Career coach", blurb: "Work out what's next and get your confidence back.", icon: "M4 20l6-6 4 4 6-8M15 10h5v5" },
  { key: "resume_linkedin", label: "Resume and LinkedIn", blurb: "Get your resume and profile ready, written by a pro.", icon: "M7 3h10a2 2 0 012 2v14a2 2 0 01-2 2H7a2 2 0 01-2-2V5a2 2 0 012-2zM9 8h6M9 12h6M9 16h4" },
  { key: "job_search", label: "Job search help", blurb: "Recruiters who place people in your field.", icon: "M11 17a6 6 0 100-12 6 6 0 000 12zM20 20l-4.5-4.5" },
  { key: "money_planning", label: "Money planning", blurb: "What to do with the lump sum, taxes, and retirement savings.", icon: "M12 3v18M16 7H10a3 3 0 000 6h4a3 3 0 010 6H7" },
  { key: "health_benefits", label: "Health and benefits cover", blurb: "Stay covered when your work benefits end.", icon: "M12 21s-7-4.5-7-10a4 4 0 017-2.6A4 4 0 0119 11c0 5.5-7 10-7 10z" },
] as const;

export const NEXT_STEPS_TIMINGS = [
  { key: "now", label: "Now" },
  { key: "1_3_months", label: "In 1–3 months" },
  { key: "just_curious", label: "Just curious" },
] as const;

export const NEXT_STEPS_CONSENT_TEXT = "Yes, FairExit can email me about these services. I can unsubscribe at any time.";

export function parseNextStepsSource(v: string | null | undefined): NextStepsSource {
  return v === "report" || v === "free" ? v : "footer";
}

/** Province/state choices for the form, with the full codes the API expects ("CA-ON", "US-TX"). */
export function nextStepsRegions() {
  const ca = CA_PROVINCES.map((p) => ({ code: `CA-${CA_CODE_BY_SLUG[p.slug]}`, name: p.name, group: "Canada" as const }));
  const us = [
    ...US_STATES.map((s) => ({ code: `US-${US_CODE_BY_SLUG[s.slug]}`, name: s.name, group: "United States" as const })),
    { code: "US-DC", name: "Washington, DC", group: "United States" as const },
  ].sort((a, b) => a.name.localeCompare(b.name));
  return [...ca, ...us].filter((r) => !r.code.endsWith("-undefined"));
}

const CA_CODE_BY_SLUG: Record<string, string> = {
  ontario: "ON", "british-columbia": "BC", alberta: "AB", saskatchewan: "SK", manitoba: "MB", "nova-scotia": "NS",
  "new-brunswick": "NB", "prince-edward-island": "PE", "newfoundland-and-labrador": "NL", federal: "FED",
};
const US_CODE_BY_SLUG: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT", delaware: "DE",
  florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY",
  louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO",
  montana: "MT", nebraska: "NE", nevada: "NV", "new-hampshire": "NH", "new-jersey": "NJ", "new-mexico": "NM", "new-york": "NY",
  "north-carolina": "NC", "north-dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode-island": "RI",
  "south-carolina": "SC", "south-dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA",
  washington: "WA", "west-virginia": "WV", wisconsin: "WI", wyoming: "WY",
};

// "Fill in if we know it": the report screen remembers the person's region for this tab only.
const REGION_KEY = "fx_next_steps_region";
/** Pass the full jurisdiction code, e.g. "CA-ON" or "US-TX". */
export function rememberNextStepsRegion(code: string | null | undefined) {
  if (!code || !/^(CA|US)-(?:[A-Za-z]{2}|FED)$/i.test(code)) return;
  try {
    sessionStorage.setItem(REGION_KEY, code.toUpperCase());
  } catch {
    /* private mode: no prefill */
  }
}
export function recalledNextStepsRegion(): string {
  try {
    return sessionStorage.getItem(REGION_KEY) || "";
  } catch {
    return "";
  }
}

/** Counts a click on a "Next steps" button or link. Fire and forget: it must never slow or block the click. */
export function trackNextStepsClick(source: NextStepsSource) {
  try {
    void fetch(`${FAIREXIT_API_URL}/next-steps/clicks`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source }),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* ignore */
  }
}

export interface NextStepsSignup {
  source: NextStepsSource;
  regionCode?: string;
  firstName?: string;
  email: string;
  services: string[];
  timing?: string;
}

export async function submitNextStepsSignup(input: NextStepsSignup): Promise<void> {
  const res = await fetch(`${FAIREXIT_API_URL}/next-steps/signups`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...input, consent: true, consentText: NEXT_STEPS_CONSENT_TEXT }),
  });
  if (!res.ok) {
    let message = "We couldn't save that. Please try again.";
    try {
      const body = await res.json();
      if (res.status === 429) message = "Too many tries. Please wait a minute and try again.";
      else if (body?.errors?.[0]?.field === "email") message = "That email doesn't look right. Please check it.";
    } catch {
      /* keep default */
    }
    throw new Error(message);
  }
}
