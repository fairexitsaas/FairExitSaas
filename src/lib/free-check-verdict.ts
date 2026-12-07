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
