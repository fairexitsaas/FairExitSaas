export type VerdictLevel = "strong" | "medium" | "low";

export interface FreeResultVerdictCopy {
  tag: string;
  h: string;
  p: string;
}

/**
 * L6 Requirement B: Never show "We didn't spot the things we check for." when warning flags exist.
 * Uses the existing verdict flags (`warn` and `reasons` entries with negative direction `-1`).
 */
export function hasFreeResultWarningFlags(verdict: {
  reasons?: Array<[string, number]>;
  warn?: boolean;
}): boolean {
  if (verdict.warn) return true;
  if (!Array.isArray(verdict.reasons)) return false;
  return verdict.reasons.some(([, dir]) => dir < 0);
}

/**
 * Resolves the heading/tag/paragraph for the "low" tier (or delegates to the existing tier copy),
 * ensuring "We didn't spot the things we check for." appears only when zero warning flags exist.
 */
export function resolveLowVerdictCopy(opts: {
  country: "CA" | "US";
  reasons?: Array<[string, number]>;
  warn?: boolean;
}): FreeResultVerdictCopy {
  const flagged = hasFreeResultWarningFlags(opts);
  if (opts.country === "CA") {
    if (flagged) {
      return {
        tag: "Worth a closer look",
        h: "A few things worth a closer look.",
        p: "Some of what you told us is worth understanding before you decide. A quick lawyer conversation is a good way to do that — you choose whether to go further.",
      };
    }
    return {
      tag: "Nothing flagged here",
      h: "We didn't spot the things we check for.",
      p: "Based on what you told us, we didn't flag the things we look at — but that isn't the same as saying the offer is fair or that you have no claim. If anything felt off (how it ended, unpaid amounts), a lawyer can tell you.",
    };
  }

  if (flagged) {
    return {
      tag: "Worth a closer look",
      h: "A few things worth a closer look.",
      p: "Some of your answers point to items worth confirming before you sign. A quick, free attorney call can help clarify what applies to you.",
    };
  }
  return {
    tag: "Nothing flagged here",
    h: "We didn't spot the things we check for.",
    p: "Based on what you told us, we didn't flag the federal items we look at — but that isn't the same as saying it was handled correctly or that you have no claim. If anything felt unfair or you're unsure, an attorney can tell you.",
  };
}

/**
 * NY3: Determine US free-results heading and copy from actual warning flags
 * (`hasFreeResultWarningFlags`), reusing `resolveLowVerdictCopy` when zero flags exist
 * and never showing "Most of what you told us looks routine" when flags are present.
 */
export function resolveUSFreeResultCopy(verdict: {
  level: VerdictLevel;
  reasons?: Array<[string, number]>;
  warn?: boolean;
}): FreeResultVerdictCopy {
  const flagged = hasFreeResultWarningFlags(verdict);
  if (!flagged) {
    return resolveLowVerdictCopy({
      country: "US",
      reasons: verdict.reasons,
      warn: verdict.warn,
    });
  }

  if (verdict.level === "strong") {
    return {
      tag: "Worth an attorney's look",
      h: "A few things here are worth an attorney's look.",
      p: "Some of your answers point to federal rules worth confirming — in the US the question usually isn't a legal minimum (there isn't one), it's the process and the notice. A free attorney call can tell you what applies to you. This isn't an opinion on your case.",
    };
  }

  return {
    tag: "A few things to understand",
    h: "A few things are worth understanding before you sign.",
    p: "Some of your answers point to items worth confirming before you sign. A quick, free attorney call can help clarify what applies to you.",
  };
}

/**
 * L9: Restrict the Canada free-results severance-pay breakdown box to Ontario non-federal
 * cases and federally regulated cases.
 */
export function shouldShowSeverancePayBox(
  province?: string | null,
  federal?: string | null,
): boolean {
  const isFederal = String(federal || "").trim().toLowerCase() === "yes";
  if (isFederal) return true;
  const prov = String(province || "").trim().toUpperCase();
  return prov === "ON" || prov === "ONTARIO";
}

/**
 * L12 Requirement A: Grammatical singular/plural label for US free-check sidebar.
 */
export function formatThingsToCheckLabel(count: number): string {
  return `${count} ${count === 1 ? "thing" : "things"} to check`;
}

export type USGroupLayoffAnswer = "yes" | "no" | "unsure" | "";

/**
 * NY4 / NY5: Normalize the authoritative US group-layoff answer.
 */
export function normalizeUSGroupLayoffAnswer(raw: unknown): USGroupLayoffAnswer {
  if (typeof raw !== "string") return "";
  const s = raw.trim().toLowerCase();
  if (!s) return "";
  if (s === "no" || /^no\b.*just\s*me/i.test(s) || s === "just me" || s === "me") {
    return "no";
  }
  if (s === "yes" || /^yes\b/i.test(s)) {
    return "yes";
  }
  if (s === "unsure" || s === "not sure" || /^not\s+sure/i.test(s)) {
    return "unsure";
  }
  return "";
}

/**
 * NY4: Skip site-size (`layoff-q4`) and ages/titles list (`clause-q3`) questions
 * only when the customer explicitly answered "No — just me".
 */
export function shouldSkipUSGroupLayoffQuestions(groupLayoff: unknown, others?: unknown): boolean {
  // "Just me" at the site (others === "me") is also an individual layoff in every state.
  return normalizeUSGroupLayoffAnswer(groupLayoff) === "no" || others === "me";
}

export function resolveUSNextStep(currentStep: string, groupLayoff: unknown, others?: unknown): string {
  const skip = shouldSkipUSGroupLayoffQuestions(groupLayoff, others);
  switch (currentStep) {
    case "layoff-q3":
      return skip ? "layoff-q5" : "layoff-q4";
    case "layoff-q4":
      return "layoff-q5";
    case "clause-q2":
      return skip ? "clause-q4" : "clause-q3";
    case "clause-q3":
      return "clause-q4";
    default:
      return currentStep;
  }
}

export function resolveUSPrevStep(currentStep: string, groupLayoff: unknown, others?: unknown): string {
  const skip = shouldSkipUSGroupLayoffQuestions(groupLayoff, others);
  switch (currentStep) {
    case "layoff-q5":
      return skip ? "layoff-q3" : "layoff-q4";
    case "layoff-q4":
      return "layoff-q3";
    case "clause-q4":
      return skip ? "clause-q2" : "clause-q3";
    case "clause-q3":
      return "clause-q2";
    default:
      return currentStep;
  }
}

/**
 * NY5: Show the New York WARN Act 90-day notice warning in the US sidebar only
 * for relevant group/uncertain layoffs ("Yes" or "Not sure") and hide it for
 * individual layoffs ("No — just me").
 */
export function shouldShowNewYorkWarnNotice(opts: {
  groupLayoff?: unknown;
  others?: string | null;
  ended?: string | null;
}): boolean {
  const norm = normalizeUSGroupLayoffAnswer(opts.groupLayoff);
  if (norm === "no") return false;
  if (norm === "yes" || norm === "unsure") return true;
  if (opts.others === "me") return false;
  return (
    opts.others === "50" ||
    opts.others === "few" ||
    opts.others === "unsure" ||
    opts.ended === "mass" ||
    opts.ended === "closure"
  );
}

/**
 * Pure US Free Check verdict calculator (Issue 5 / NY5: gates NY WARN note via
 * shouldShowNewYorkWarnNotice across both the results verdict and the sidebar).
 */
export function getUsVerdict(s: {
  state?: string;
  age?: number;
  ended?: string;
  others?: string;
  groupLayoff?: unknown;
  release?: string;
  deadline?: string;
  advise?: string;
  list?: string;
  revoke?: string;
  empsize?: string;
  notice?: string;
  promise?: string;
  redflag?: string;
  union?: string;
  comp?: Record<string, boolean>;
  nc?: string;
  signed?: string;
}): {
  score: number;
  level: "strong" | "medium" | "low";
  reasons: [string, number][];
  warn: boolean;
  warnAmt: number;
  owbpa: boolean;
} {
  const reasons: [string, number][] = [];
  let score = 100;
  let warn = false;
  const warnAmt = 0;
  let unmet = 0;

  const age40 = (s.age ?? 0) >= 40;
  const justMe = s.others === "me" || normalizeUSGroupLayoffAnswer(s.groupLayoff) === "no";
  const group = !justMe && (s.ended === "closure" || s.ended === "mass" || s.others === "50");
  const owbpa = age40 && s.release === "yes";

  if (owbpa) {
    if (s.deadline === "short" || (group && s.deadline === "mid")) {
      score -= 18;
      unmet++;
      reasons.push([
        `Time to consider looks short — for an age-40+ ${
          group
            ? "group program the law sets a 45-day minimum to offer"
            : "individual release the law sets a 21-day minimum to offer"
        } (you may still sign earlier)`,
        -1,
      ]);
    }
    if (s.advise === "no") {
      score -= 12;
      unmet++;
      reasons.push([
        "An age-40+ release must advise you in writing to consult an attorney — yours may not. Worth confirming",
        -1,
      ]);
    }
    if (group && s.list === "no") {
      score -= 12;
      unmet++;
      reasons.push([
        "You say you didn't get the ages-and-titles disclosure — for an age-40+ group program the law requires it",
        -1,
      ]);
    }
    if (s.revoke === "no") {
      score -= 18;
      unmet++;
      reasons.push([
        "A 7-day period to change your mind is a common requirement for age-40+ releases — worth confirming yours has one",
        -1,
      ]);
    }
    if (s.deadline === "unsure" || s.revoke === "unsure") {
      reasons.push([
        "Some release terms need a closer read (an attorney can check)",
        -1,
      ]);
    }
    if (group && s.list !== "no") {
      score -= 6;
      reasons.push([
        "For an age-40+ group program, the law requires a disclosure of the ages & job titles selected — keep your copy for the attorney",
        -1,
      ]);
    }
  }

  const big = s.empsize === "big";
  const mass = s.others === "50";
  const days = { none: 0, wk: 10, mid: 35, full: 60 }[s.notice || "none"] ?? 0;

  if (big && mass && days < 60) {
    warn = true;
    score -= 25;
    reasons.push([
      "50+ people lost their job at your site (for a layoff, also at least a third of the site) and the employer has 100+ staff — that's the fact pattern where WARN's advance-notice rules can apply. Confirm the notice you got with an attorney",
      -1,
    ]);
  } else if (
    !justMe &&
    big &&
    (s.ended === "mass" || s.ended === "closure") &&
    s.others !== "50" &&
    s.others !== "me"
  ) {
    reasons.push([
      "WARN only applies above specific single-site thresholds (generally 50+ at one location). Whether yours met them is worth confirming with an attorney",
      -1,
    ]);
  }

  if (s.promise === "yes") {
    score -= 8;
    reasons.push([
      "Your offer letter, contract or handbook may promise severance — no law requires it, but a written promise can. Worth an attorney's read against what you were offered",
      -1,
    ]);
  }
  if (s.redflag === "discrim") {
    score -= 12;
    reasons.push([
      "Possible discrimination / retaliation — a serious, separate claim",
      -1,
    ]);
  }
  if (s.redflag === "unpaid") {
    reasons.push(["Unpaid wages / bonus / PTO may be owed", 1]);
  }
  if (s.union === "yes") {
    reasons.push([
      "You're under a union contract — severance and grievances usually run through the CBA and your union rep, not a private agreement. Talk to your rep before signing anything",
      -1,
    ]);
  }

  const cxk = Object.keys(s.comp || {}).filter((k) => s.comp?.[k]);
  if (cxk.length) {
    reasons.push([
      "Bonus, equity or PTO on top of base — check the release doesn't waive what's already earned, and ask what happens to unvested equity",
      -1,
    ]);
  }
  if (s.nc === "yes") {
    reasons.push([
      "There's a non-compete — whether it's enforceable depends heavily on your state (in some states these are void). Worth asking an attorney",
      1,
    ]);
  }

  const STATE_NOTES: Record<string, string> = {
    California:
      "California has its own Cal-WARN Act (often broader than federal) and generally voids non-competes — a state-specific attorney should check both.",
    "New York":
      "New York's WARN Act is broader than federal (it covers 50+ employees and generally requires 90 days' notice) — worth confirming with a New York attorney.",
    "New Jersey":
      "New Jersey requires statutory severance for covered mass layoffs (roughly one week's pay per year of service) plus 90 days' notice — a New Jersey attorney can confirm whether it applies to you.",
    Illinois:
      "Illinois has its own WARN Act with a lower threshold (75+ employees) than the federal Act — worth confirming with an Illinois attorney.",
  };

  const STATE_PAGES = [
    "California",
    "New Jersey",
    "New York",
    "Illinois",
    "Texas",
    "Florida",
    "Pennsylvania",
    "Ohio",
    "North Carolina",
    "Michigan",
    "Washington",
    "Massachusetts",
    "Arizona",
    "Tennessee",
    "Maryland",
    "Wisconsin",
    "Minnesota",
    "Maine",
    "Iowa",
    "Vermont",
    "New Hampshire",
    "Delaware",
  ];

  if (s.state && !STATE_PAGES.includes(s.state)) {
    reasons.unshift([
      `We've checked the federal rules. ${s.state}'s own rules aren't in FairExit yet, so ask an attorney about state-specific items.`,
      -1,
    ]);
  }

  // "Just me": the state layoff-law lines (Cal-WARN, NY WARN, NJ severance, IL WARN) do not apply to an
  // individual layoff. California keeps only its non-compete note.
  const stateNote: string | undefined = !s.state
    ? undefined
    : justMe
      ? s.state === "California"
        ? "California generally voids non-competes — a California attorney can check yours."
        : undefined
      : s.state === "New York"
        ? shouldShowNewYorkWarnNotice({ groupLayoff: s.groupLayoff, others: s.others, ended: s.ended })
          ? STATE_NOTES[s.state]
          : undefined
        : STATE_NOTES[s.state];
  const stateExtra = Boolean(stateNote);
  if (stateNote) {
    reasons.push([stateNote, -1]);
  }

  if (score < 0) score = 0;
  if (owbpa && unmet === 0 && !warn && s.redflag === "none") {
    reasons.push(["The release appears to check the main required boxes", 1]);
  }

  let level: "strong" | "medium" | "low" =
    score < 55 || warn || s.redflag === "discrim"
      ? "strong"
      : score < 82
        ? "medium"
        : "low";

  if (level === "low" && stateExtra) level = "medium";

  return { score, level, reasons, warn, warnAmt, owbpa };
}
