// Frontend mirror of backend/src/fairexit/payPeriod.ts (keep the two in sync).
// Round 6 #2: weekly vs yearly pay, adapted from the client's reference (code/payPeriod.ts).
// Every pay amount carries its period. Convert once. Never multiply pay that already says yearly.
// Changes from the reference: bi-weekly / semi-monthly are tested before weekly / monthly (otherwise
// "bi-weekly" reads as weekly), and pay-frequency phrases ("paid weekly") are ignored because they say
// how often pay is issued, not what period the amount covers (Nova Scotia: "$182,000 a year, paid weekly").

export type Period = 'hour' | 'day' | 'week' | 'biweek' | 'semimonth' | 'month' | 'year'

export const PER_YEAR: Record<Period, number> = {
  hour: 2080,
  day: 260,
  week: 52,
  biweek: 26,
  semimonth: 24,
  month: 12,
  year: 1,
}

export function toYearly(amount: number, period: Period): number {
  return Math.round(amount * PER_YEAR[period] * 100) / 100
}

/** "paid weekly", "payable bi-weekly", "paid every two weeks": how often pay is issued, not a rate. */
const PAY_FREQUENCY_RE = /\b(?:paid|payable|issued|processed|pay\s*days?\s*(?:are|is)?)\s+(?:on\s+a\s+)?(?:bi-?weekly|semi-?monthly|weekly|monthly|daily|every\s+(?:two|2)\s+weeks)(?:\s+basis)?\b/gi

export function stripPayFrequency(text: string): string {
  return String(text || '').replace(PAY_FREQUENCY_RE, ' ')
}

/** Read the period from the words next to the number. Returns null when no period is written. */
export function detectPeriod(context: string): Period | null {
  const c = stripPayFrequency(context).toLowerCase()
  if (/\b(?:per|an?|each)\s+hour\b|\bhourly\b|\/\s*h(?:ou)?r\b/.test(c)) return 'hour'
  if (/\b(?:per|a|each)\s+day\b|\bdaily\b/.test(c)) return 'day'
  if (/\bbi-?weekly\b|\bevery\s+(?:two|2)\s+weeks\b/.test(c)) return 'biweek'
  if (/\bsemi-?monthly\b/.test(c)) return 'semimonth'
  if (/\b(?:per|a|each)\s+week\b|\bweekly\b|\/\s*(?:wk|week)\b/.test(c)) return 'week'
  if (/\b(?:per|a|each)\s+month\b|\bmonthly\b|\/\s*(?:mo|month)\b/.test(c)) return 'month'
  if (/\b(?:per|a|each)\s+year\b|\bper\s+annum\b|\bannual(?:ly)?\b|\byearly\b|\/\s*(?:yr|year)\b|\bsalary\s+of\b/.test(c)) return 'year'
  return null
}

function amountPattern(amount: number): RegExp {
  const whole = Math.round(amount)
  const withCommas = whole.toLocaleString('en-US')
  const variants = Array.from(new Set([withCommas, String(whole)]))
  return new RegExp(`\\$\\s*(?:${variants.join('|')})(?:\\.\\d+)?(?!\\d|,\\d)`, 'i')
}

/**
 * The period written next to a specific amount in a quote. Looks at the words right after the
 * figure first ("$900 per week"), then right before it ("annual salary of $182,000").
 * Falls back to the whole quote only when the amount is not found in it.
 */
export function periodNearAmount(text: unknown, amount?: number | null): Period | null {
  const t = stripPayFrequency(String(text ?? ''))
  if (!t.trim()) return null
  if (amount != null && Number.isFinite(amount) && amount > 0) {
    const m = t.match(amountPattern(amount))
    if (m && m.index != null) {
      const after = t.slice(m.index + m[0].length, m.index + m[0].length + 40)
      // Round 7 #5: a second figure in brackets has its own period ("$182,000 per annum ($3,500 per week)").
      const afterClause = after.split(/[.;)]|\(\s*\$|,\s+(?=[a-z])/i)[0]
      const pAfter = detectPeriod(afterClause)
      if (pAfter) return pAfter
      const before = t.slice(Math.max(0, m.index - 40), m.index)
      const beforeClause = before.split(/[.;(]/).pop() || ''
      const pBefore = detectPeriod(beforeClause)
      if (pBefore) return pBefore
      return null
    }
  }
  return detectPeriod(t)
}

/** Round 7 #7: the period written right at this amount ("$1,600.00 per week"), or null when the amount is not in the text. */
export function periodAtAmount(text: unknown, amount: number | null | undefined): Period | null {
  if (amount == null || !Number.isFinite(amount) || amount <= 0) return null
  const t = stripPayFrequency(String(text ?? ''))
  if (!amountPattern(amount).test(t)) return null
  return periodNearAmount(t, amount)
}

// Sanity check before showing a mismatch on the review screen.
// If one value is ~52x / 26x / 12x / 2080x the other, it is the same pay in two periods, not a mismatch.
export function samePayDifferentPeriod(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) return false
  const r = Math.max(a, b) / Math.min(a, b)
  return [52, 26, 24, 12, 2080].some((k) => Math.abs(r - k) / k < 0.03)
}
