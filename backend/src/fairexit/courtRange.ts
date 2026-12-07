/**
 * Shared court-range rounding and presentation helpers (C3).
 *
 * Prevents collapsed duplicate endpoints such as:
 *   "2–2 months", "$14,167–$14,167", "$14k–$14k" (e.g. BC 2 years, age 34)
 * without altering the underlying statutory / common-law engine values.
 *
 * Rules:
 * - When low < high are distinct values and rounding to display units would
 *   collapse them, round outward (low down via Math.floor, high up via Math.ceil).
 * - When low and high are genuinely equal (e.g. lowMonths === highMonths or
 *   lowAmount === highAmount), present a clear single figure instead of X–X.
 */

export function formatSingleK(val: number): string {
  const num = Math.round(val)
  if (num >= 1000) {
    return `$${Math.round(num / 1000)}k`
  }
  return `$${num.toLocaleString('en-CA')}`
}

/**
 * Format a dollar range rounded to $k for cards, bars, and legends.
 * Distinct values round outward (low floor, high ceil) so `$14,100–$14,400`
 * becomes `$14k–$15k` rather than `$14k–$14k`.
 * Equal endpoints return a single figure (e.g. `about $14k` or `$14k`), never `$14k–$14k`.
 */
export function formatCourtDollarRangeK(
  low: number | null | undefined,
  high: number | null | undefined,
  opts?: { prefixAboutSingle?: boolean; fallback?: string },
): string {
  const prefixAbout = opts?.prefixAboutSingle ?? false
  const lo = typeof low === 'number' && Number.isFinite(low) ? low : null
  const hi = typeof high === 'number' && Number.isFinite(high) ? high : null
  if (lo === null && hi === null) return opts?.fallback ?? '—'
  if (lo === null) return prefixAbout ? `about ${formatSingleK(hi!)}` : formatSingleK(hi!)
  if (hi === null) return prefixAbout ? `about ${formatSingleK(lo)}` : formatSingleK(lo)

  // Genuinely equal endpoints (e.g. BC 2y age 34: $14,167 === $14,167, or clause-capped min === min)
  if (Math.abs(hi - lo) < 1) {
    const single = formatSingleK(lo)
    return prefixAbout ? `about ${single}` : single
  }

  const fmtBound = (v: number, dir: 'down' | 'up'): { kVal: number; str: string } => {
    if (v >= 1000) {
      const k = dir === 'down' ? Math.floor(v / 1000) : Math.ceil(v / 1000)
      return { kVal: k * 1000, str: `$${k}k` }
    }
    const d = dir === 'down' ? Math.floor(v) : Math.ceil(v)
    return { kVal: d, str: `$${d.toLocaleString('en-CA')}` }
  }

  const loFmt = fmtBound(Math.min(lo, hi), 'down')
  const hiFmt = fmtBound(Math.max(lo, hi), 'up')

  if (loFmt.str === hiFmt.str || loFmt.kVal >= hiFmt.kVal) {
    return prefixAbout ? `about ${hiFmt.str}` : hiFmt.str
  }
  return `${loFmt.str}–${hiFmt.str}`
}

/**
 * Format an exact-dollar range (used in PDF reports and Free Check headline).
 * Distinct fractional bounds round outward; equal endpoints return a single figure.
 */
export function formatCourtDollarRangeExact(
  low: number | null | undefined,
  high: number | null | undefined,
  moneyFn: (n: number) => string,
  opts?: { upToIfNoLow?: boolean },
): string {
  const lo = typeof low === 'number' && Number.isFinite(low) ? low : null
  const hi = typeof high === 'number' && Number.isFinite(high) ? high : null
  if (lo === null && hi === null) return ''
  if (lo === null) return opts?.upToIfNoLow ? `up to ${moneyFn(Math.ceil(hi!))}` : moneyFn(Math.round(hi!))
  if (hi === null) return moneyFn(Math.round(lo))

  if (Math.abs(hi - lo) < 1) {
    return moneyFn(Math.round(lo))
  }

  const loRounded = Math.floor(Math.min(lo, hi))
  const hiRounded = Math.ceil(Math.max(lo, hi))
  if (loRounded >= hiRounded) {
    return moneyFn(hiRounded)
  }
  return `${moneyFn(loRounded)}–${moneyFn(hiRounded)}`
}

/**
 * Format court months cleanly without duplicate endpoints (`2–2 months` -> `2 months` / `2 mo`).
 * Distinct fractional month values round outward (Math.floor low, Math.ceil high).
 */
export function formatCourtMonthsRange(
  lowMonths: number | null | undefined,
  highMonths: number | null | undefined,
  style: 'long' | 'short' = 'long',
): string {
  const lo = typeof lowMonths === 'number' && Number.isFinite(lowMonths) ? lowMonths : null
  const hi = typeof highMonths === 'number' && Number.isFinite(highMonths) ? highMonths : null
  if (lo === null && hi === null) return ''
  if (lo === null || hi === null || Math.abs((hi ?? 0) - (lo ?? 0)) < 0.001) {
    const single = Math.max(1, Math.round((lo ?? hi)!))
    if (style === 'short') return `${single} mo`
    return `${single} ${single === 1 ? 'month' : 'months'}`
  }

  const loOut = Math.max(1, Math.floor(Math.min(lo, hi)))
  const hiOut = Math.max(loOut, Math.ceil(Math.max(lo, hi)))
  if (loOut === hiOut) {
    if (style === 'short') return `${loOut} mo`
    return `${loOut} ${loOut === 1 ? 'month' : 'months'}`
  }
  return style === 'short' ? `${loOut}–${hiOut} mo` : `${loOut}–${hiOut} months`
}

/**
 * Collapse duplicate endpoint ranges that may appear in free-form strings from Call B
 * (e.g. "2–2 months" -> "2 months", "$14,167–$14,167" -> "$14,167", "$14k–$14k" -> "$14k").
 */
export function normalizeDuplicateRangeText(text: unknown): string {
  const s = typeof text === 'string' ? text : String(text ?? '')
  if (!s) return ''
  return s
    .replace(/\b(\d+)\s*(?:to|–|-)\s*\1\s*(months?|mo)\b/gi, (_, n, unit) => {
      if (unit.toLowerCase() === 'mo') return `${n} mo`
      return `${n} ${Number(n) === 1 ? 'month' : 'months'}`
    })
    .replace(/(\$[0-9][0-9,]*(?:\.\d+)?k?)\s*(?:to|–|-)\s*\1\b/gi, '$1')
}
