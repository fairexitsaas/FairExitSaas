/**
 * Frontend mirror of C3 court-range rounding and presentation helpers.
 * Ensures Free Check results, Sales/Pay page, Sidebars, and PDF agree without
 * producing collapsed duplicate endpoints like "2–2 months", "$14,167–$14,167", or "$14k–$14k".
 */

export function formatSingleK(val: number): string {
  const num = Math.round(val);
  if (num >= 1000) {
    return `$${Math.round(num / 1000)}k`;
  }
  return `$${num.toLocaleString()}`;
}

export function formatCourtDollarRangeK(
  low: number | null | undefined,
  high: number | null | undefined,
  opts?: { prefixAboutSingle?: boolean; fallback?: string },
): string {
  const prefixAbout = opts?.prefixAboutSingle ?? false;
  const lo = typeof low === "number" && Number.isFinite(low) ? low : null;
  const hi = typeof high === "number" && Number.isFinite(high) ? high : null;
  if (lo === null && hi === null) return opts?.fallback ?? "—";
  if (lo === null) return prefixAbout ? `about ${formatSingleK(hi!)}` : formatSingleK(hi!);
  if (hi === null) return prefixAbout ? `about ${formatSingleK(lo)}` : formatSingleK(lo);

  if (Math.abs(hi - lo) < 1) {
    const single = formatSingleK(lo);
    return prefixAbout ? `about ${single}` : single;
  }

  const fmtBound = (v: number, dir: "down" | "up"): { kVal: number; str: string } => {
    if (v >= 1000) {
      const k = dir === "down" ? Math.floor(v / 1000) : Math.ceil(v / 1000);
      return { kVal: k * 1000, str: `$${k}k` };
    }
    const d = dir === "down" ? Math.floor(v) : Math.ceil(v);
    return { kVal: d, str: `$${d.toLocaleString()}` };
  };

  const loFmt = fmtBound(Math.min(lo, hi), "down");
  const hiFmt = fmtBound(Math.max(lo, hi), "up");

  if (loFmt.str === hiFmt.str || loFmt.kVal >= hiFmt.kVal) {
    return prefixAbout ? `about ${hiFmt.str}` : hiFmt.str;
  }
  return `${loFmt.str}–${hiFmt.str}`;
}

export function formatCourtDollarRangeExact(
  low: number | null | undefined,
  high: number | null | undefined,
  moneyFn: (n: number) => string,
  opts?: { upToIfNoLow?: boolean },
): string {
  const lo = typeof low === "number" && Number.isFinite(low) ? low : null;
  const hi = typeof high === "number" && Number.isFinite(high) ? high : null;
  if (lo === null && hi === null) return "";
  if (lo === null) return opts?.upToIfNoLow ? `up to ${moneyFn(Math.ceil(hi!))}` : moneyFn(Math.round(hi!));
  if (hi === null) return moneyFn(Math.round(lo));

  if (Math.abs(hi - lo) < 1) {
    return moneyFn(Math.round(lo));
  }

  const loRounded = Math.floor(Math.min(lo, hi));
  const hiRounded = Math.ceil(Math.max(lo, hi));
  if (loRounded >= hiRounded) {
    return moneyFn(hiRounded);
  }
  return `${moneyFn(loRounded)}–${moneyFn(hiRounded)}`;
}

export function formatCourtMonthsRange(
  lowMonths: number | null | undefined,
  highMonths: number | null | undefined,
  style: "long" | "short" = "long",
): string {
  const lo = typeof lowMonths === "number" && Number.isFinite(lowMonths) ? lowMonths : null;
  const hi = typeof highMonths === "number" && Number.isFinite(highMonths) ? highMonths : null;
  if (lo === null && hi === null) return "";
  if (lo === null || hi === null || Math.abs((hi ?? 0) - (lo ?? 0)) < 0.001) {
    const single = Math.max(1, Math.round((lo ?? hi)!));
    if (style === "short") return `${single} mo`;
    return `${single} ${single === 1 ? "month" : "months"}`;
  }

  const loOut = Math.max(1, Math.floor(Math.min(lo, hi)));
  const hiOut = Math.max(loOut, Math.ceil(Math.max(lo, hi)));
  if (loOut === hiOut) {
    if (style === "short") return `${loOut} mo`;
    return `${loOut} ${loOut === 1 ? "month" : "months"}`;
  }
  return style === "short" ? `${loOut}–${hiOut} mo` : `${loOut}–${hiOut} months`;
}

export function normalizeDuplicateRangeText(text: unknown): string {
  const s = typeof text === "string" ? text : String(text ?? "");
  if (!s) return "";
  return s
    .replace(/\b(\d+)\s*(?:to|–|-)\s*\1\s*(months?|mo)\b/gi, (_, n, unit) => {
      if (unit.toLowerCase() === "mo") return `${n} mo`;
      return `${n} ${Number(n) === 1 ? "month" : "months"}`;
    })
    .replace(/(\$[0-9][0-9,]*(?:\.\d+)?k?)\s*(?:to|–|-)\s*\1\b/gi, "$1");
}
