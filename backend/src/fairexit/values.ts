/**
 * Turns Call A's written values ("a lump sum of $24,000", "8 weeks", "October 31, 2026",
 * "fourteen (14) days") into typed values the check page can confirm, and formats them back
 * for display. Never invents a number: if parsing fails the raw text is kept.
 */

export type ValueType = 'money' | 'date' | 'weeks' | 'days' | 'number' | 'choice' | 'text'

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

export function parseMoney(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v ?? '')
  const m = s.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|thousand)?/i) || s.match(/\b([0-9][0-9,]{2,}(?:\.[0-9]+)?)\s*(k)?\b/i)
  if (!m) return null
  const n = parseFloat(m[1].replace(/,/g, '')) * (m[2] ? 1000 : 1)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

const NUMBER_WORD_VALUES: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  fourteen: 14, fifteen: 15, twenty: 20, 'twenty-one': 21, 'twenty one': 21, thirty: 30,
  'forty-five': 45, 'forty five': 45, sixty: 60, ninety: 90,
}

function firstNumber(s: string): number | null {
  const paren = s.match(/\((\d+(?:\.\d+)?)\)/) // "fourteen (14) days"
  if (paren) return parseFloat(paren[1])
  const m = s.match(/(\d+(?:\.\d+)?)/)
  if (m) return parseFloat(m[1])
  const lower = s.toLowerCase()
  const wm = lower.match(/\b(forty[- ]five|twenty[- ]one|fourteen|fifteen|twenty|thirty|sixty|ninety|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:calendar\s+|business\s+|working\s+)?(?:days?|weeks?|months?)\b/i)
  if (wm) {
    const key = wm[1].toLowerCase()
    if (key in NUMBER_WORD_VALUES) return NUMBER_WORD_VALUES[key]
  }
  return null
}

export function parseWeeks(v: unknown): number | null {
  if (typeof v === 'number') return v
  const s = String(v ?? '').toLowerCase()
  if (!s.trim()) return null
  if (/^(none|no|zero|0)\b/.test(s.trim())) return 0
  const n = firstNumber(s)
  if (n == null) return null
  if (/month/.test(s) && !/week/.test(s)) return Math.round(n * 4.33 * 10) / 10
  if (/day/.test(s) && !/week/.test(s)) return Math.round((n / 7) * 10) / 10
  return n
}

export function parseDays(v: unknown): number | null {
  if (typeof v === 'number') return v
  const s = String(v ?? '').toLowerCase()
  if (!s.trim()) return null
  if (/^(none|same day|no notice|zero)\b/.test(s.trim())) return 0
  // Round 5 #9: a calendar date ("October 28, 2026", "October 28th", "2026-10-28", "10/28/2026", "10/28") is not a number of days.
  if (
    !/\bdays?\b/.test(s) &&
    (/\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?\b/.test(s) ||
      /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b/.test(s) ||
      /\b\d{4}-\d{2}-\d{2}\b/.test(s) ||
      /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/.test(s))
  ) {
    return null
  }
  const n = firstNumber(s)
  if (n == null) return null
  if (/week/.test(s) && !/day/.test(s)) return n * 7
  if (/month/.test(s) && !/day/.test(s)) return Math.round(n * 30)
  return n
}

/** ISO yyyy-mm-dd, or null. Accepts "October 31, 2026", "Oct 31 2026", "31 October 2026", "2026-10-31", "10/31/2026". */
export function parseDate(v: unknown): string | null {
  const s = String(v ?? '').trim()
  if (!s) return null
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/)
  if (m) return iso(+m[1], +m[2], +m[3])
  m = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/)
  if (m) {
    const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase())
    if (mi >= 0) return iso(+m[3], mi + 1, +m[2])
  }
  m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/)
  if (m) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase())
    if (mi >= 0) return iso(+m[3], mi + 1, +m[1])
  }
  m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/)
  if (m) return iso(+m[3], +m[1], +m[2])
  return null
}

function iso(y: number, mo: number, d: number): string | null {
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900 || y > 2200) return null
  const dt = new Date(Date.UTC(y, mo - 1, d))
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(isoDate + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export function yearsBetween(fromIso: string, toIso?: string | null): number {
  const a = new Date(fromIso + 'T12:00:00Z').getTime()
  const b = toIso ? new Date(toIso + 'T12:00:00Z').getTime() : Date.now()
  return (b - a) / (365.25 * 864e5)
}

/** Strict duration between two valid calendar dates (never falls back to Date.now()). */
export function yearsBetweenStrict(fromRaw: unknown, toRaw: unknown): number | null {
  const fromIso = parseDate(fromRaw)
  const toIso = parseDate(toRaw)
  if (!fromIso || !toIso) return null
  const a = new Date(fromIso + 'T12:00:00Z').getTime()
  const b = new Date(toIso + 'T12:00:00Z').getTime()
  if (!Number.isFinite(a) || !Number.isFinite(b) || b < a) return null
  return (b - a) / (365.25 * 864e5)
}

/**
 * Calculates whole completed chronological age on `refDateRaw` (never falls back to Date.now()).
 * Properly handles leap-year birthdays and whether the birthday has occurred by `refDateRaw`.
 */
export function calculateAgeOnDate(dobRaw: unknown, refDateRaw: unknown): number | null {
  const dobIso = parseDate(dobRaw)
  const refIso = parseDate(refDateRaw)
  if (!dobIso || !refIso) return null
  const [dobY, dobM, dobD] = dobIso.split('-').map(Number)
  const [refY, refM, refD] = refIso.split('-').map(Number)
  if (!Number.isFinite(dobY) || !Number.isFinite(dobM) || !Number.isFinite(dobD)) return null
  if (!Number.isFinite(refY) || !Number.isFinite(refM) || !Number.isFinite(refD)) return null
  let age = refY - dobY
  if (refM < dobM || (refM === dobM && refD < dobD)) {
    age -= 1
  }
  return age >= 16 && age <= 100 ? age : null
}

export function fmtMoney(n: unknown, country: 'CA' | 'US' = 'CA'): string {
  const v = typeof n === 'number' ? n : parseMoney(n)
  if (v == null) return String(n ?? '')
  return '$' + Math.round(v).toLocaleString(country === 'US' ? 'en-US' : 'en-CA')
}

export function resolveValidTimeZone(candidate: unknown): string | null {
  if (typeof candidate !== 'string') return null
  const tz = candidate.trim()
  if (!tz) return null
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return tz
  } catch {
    return null
  }
}

export function resolveCustomerTimeZone(...candidates: unknown[]): string {
  for (const c of candidates) {
    const valid = resolveValidTimeZone(c)
    if (valid) return valid
  }
  return 'UTC'
}

function formatIsoDateWithZone(rawInput: unknown, month: 'short' | 'long', timeZone?: string | null): string {
  const raw = String(rawInput ?? '').trim()
  if (!raw) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const d = new Date(raw + 'T12:00:00Z')
    return d.toLocaleDateString('en-US', { month, day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  }
  const parsed = new Date(raw)
  if (!Number.isNaN(parsed.getTime())) {
    const tz = resolveValidTimeZone(timeZone) || 'UTC'
    return parsed.toLocaleDateString('en-US', { month, day: 'numeric', year: 'numeric', timeZone: tz })
  }
  const datePart = raw.slice(0, 10)
  if (/^\d{4}-\d{2}-\d{2}$/.test(datePart)) {
    const d = new Date(datePart + 'T12:00:00Z')
    return d.toLocaleDateString('en-US', { month, day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  }
  return raw
}

export function fmtDate(isoDate: unknown, timeZone?: string | null): string {
  return formatIsoDateWithZone(isoDate, 'short', timeZone)
}

export function fmtLongDate(isoLike: unknown, timeZone?: string | null): string {
  return formatIsoDateWithZone(isoLike, 'long', timeZone)
}

export function isPlaceholderValue(v: unknown): boolean {
  if (v === null || v === undefined) return true
  if (typeof v !== 'string') return false
  const s = v.trim().toLowerCase()
  return (
    s === '' ||
    s === '—' ||
    s === '-' ||
    s === 'not answered' ||
    s === 'not in your documents yet' ||
    s === 'not in your documents' ||
    s === 'not in your agreement' ||
    s === 'not in your contract' ||
    s === 'not mentioned' ||
    s === 'not specified' ||
    s === 'not added' ||
    s === 'null' ||
    s === 'undefined'
  )
}

