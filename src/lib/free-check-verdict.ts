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
export function shouldSkipUSGroupLayoffQuestions(groupLayoff: unknown): boolean {
  return normalizeUSGroupLayoffAnswer(groupLayoff) === "no";
}

export function resolveUSNextStep(currentStep: string, groupLayoff: unknown): string {
  const skip = shouldSkipUSGroupLayoffQuestions(groupLayoff);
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

export function resolveUSPrevStep(currentStep: string, groupLayoff: unknown): string {
  const skip = shouldSkipUSGroupLayoffQuestions(groupLayoff);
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
