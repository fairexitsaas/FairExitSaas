/**
 * Shared employment duration helpers (C2).
 *
 * Replaces decimal-year user entry with separate Years + Months (0–11) inputs while
 * keeping internal calculation compatible via:
 *   decimalYears = years + months / 12
 * and preserving legacy shared links such as `?y=2.1` (without stripping the dot).
 */

export interface DurationParts {
  years: number
  months: number
  decimalYears: number
  text: string
  shortText: string
}

/** Clamp or validate a whole number of months to 0–11. */
export function parseValidWholeInt(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) && raw >= 0 ? raw : null
  }
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!/^\d+$/.test(trimmed)) return null
  const n = parseInt(trimmed, 10)
  return Number.isFinite(n) && n >= 0 ? n : null
}

/** True only when months is an integer in 0..11 (or empty string representing 0 when optional). */
export function isValidMonthsInput(raw: unknown, allowEmptyAsZero = false): boolean {
  if (raw === '' || raw === null || raw === undefined) return allowEmptyAsZero
  const n = parseValidWholeInt(raw)
  return n !== null && n >= 0 && n <= 11
}

/** True when years is a whole integer 0..70 (never decimal, never negative). */
export function isValidYearsInput(raw: unknown): boolean {
  const n = parseValidWholeInt(raw)
  return n !== null && n >= 0 && n <= 70
}

/** Exact unrounded conversion: years + (months / 12). */
export function toDecimalYears(years: number, months: number): number {
  const y = Number.isFinite(years) ? Math.max(0, Math.floor(years)) : 0
  const m = Number.isFinite(months) ? Math.max(0, Math.min(11, Math.floor(months))) : 0
  return y + m / 12
}

/** Convert decimal years (e.g. 4.833333 or 2.1) into whole years & 0–11 months. */
export function decimalToYearsAndMonths(decimalYears: number): { years: number; months: number } {
  if (!Number.isFinite(decimalYears) || decimalYears <= 0) return { years: 0, months: 0 }
  let years = Math.floor(decimalYears)
  let months = Math.round((decimalYears - years) * 12)
  if (months >= 12) {
    years += 1
    months = 0
  }
  return { years, months }
}

/**
 * Format explicit Years + Months cleanly:
 *   (4, 10) -> "4 years, 10 months" (short: "4 yrs 10 mos")
 *   (14, 7) -> "14 years, 7 months"
 *   (5, 0)  -> "5 years"
 *   (1, 0)  -> "1 year"
 *   (0, 6)  -> "6 months"
 */
export function formatDuration(years: number, months: number, style: 'long' | 'short' = 'long'): string {
  const y = Number.isFinite(years) ? Math.max(0, Math.floor(years)) : 0
  const m = Number.isFinite(months) ? Math.max(0, Math.min(11, Math.floor(months))) : 0
  if (style === 'short') {
    if (y === 0 && m > 0) return `${m} ${m === 1 ? 'mo' : 'mos'}`
    const yStr = `${y} ${y === 1 ? 'yr' : 'yrs'}`
    return m > 0 ? `${yStr} ${m} ${m === 1 ? 'mo' : 'mos'}` : yStr
  }
  if (y === 0 && m > 0) return `${m} ${m === 1 ? 'month' : 'months'}`
  const yStr = `${y} ${y === 1 ? 'year' : 'years'}`
  return m > 0 ? `${yStr}, ${m} ${m === 1 ? 'month' : 'months'}` : yStr
}

/**
 * Format a legacy decimal-year value verbatim (e.g. 2.1 -> "2.1 years", 4.5 -> "4.5 years", 2 -> "2 years")
 * without interpreting the fractional part as months.
 */
export function formatLegacyDecimalDuration(
  decimalYears: unknown,
  style: 'long' | 'short' = 'long',
): string {
  const num = typeof decimalYears === 'number' ? decimalYears : parseFloat(String(decimalYears ?? ''))
  if (!Number.isFinite(num) || num < 0) return ''
  if (style === 'short') {
    return num === 1 ? '1 yr' : `${num} yrs`
  }
  return num === 1 ? '1 year' : `${num} years`
}

/**
 * Format duration from either explicit (yearsWhole, months) or internal decimalYears.
 * Cleanly converts twelfths (e.g. 4.833333... -> "4 years, 10 months") while preserving
 * arbitrary legacy decimals like "14.6" when no explicit months were given.
 */
export function formatDurationValue(
  decimalYears: unknown,
  explicitYears?: unknown,
  explicitMonths?: unknown,
  style: 'long' | 'short' = 'long',
  opts?: { preserveLegacyDecimal?: boolean },
): string {
  const yInt = parseValidWholeInt(explicitYears)
  const mInt = explicitMonths === '' || explicitMonths === null || explicitMonths === undefined
    ? (yInt !== null ? 0 : null)
    : parseValidWholeInt(explicitMonths)
  if (yInt !== null && mInt !== null && mInt >= 0 && mInt <= 11) {
    return formatDuration(yInt, mInt, style)
  }

  if (opts?.preserveLegacyDecimal) {
    return formatLegacyDecimalDuration(decimalYears, style)
  }

  const num = typeof decimalYears === 'number' ? decimalYears : parseFloat(String(decimalYears ?? ''))
  if (!Number.isFinite(num) || num < 0) return ''

  const whole = Math.floor(num)
  const frac = num - whole
  if (frac < 0.0005) {
    return formatDuration(whole, 0, style)
  }
  // Check if fractional part is a clean /12 multiple (within floating-point tolerance)
  const nearestTwelfth = Math.round(frac * 12)
  if (Math.abs(frac - nearestTwelfth / 12) < 0.0015) {
    const carry = nearestTwelfth >= 12 ? 1 : 0
    return formatDuration(whole + carry, carry ? 0 : nearestTwelfth, style)
  }
  // Legacy decimal (e.g. 14.6 from contract dates or pre-C2 inputs)
  const clean = Math.round(num * 10) / 10
  return style === 'short' ? `${clean} yrs` : `${clean} years`
}

/**
 * Parse shared URL query parameters (`?y=4&m=10` OR legacy `?y=2.1` without `m`).
 * Never strips decimal points with `.replace(/\D/g, "")` so `?y=2.1` stays `2.1`, never `21`.
 */
export function parseDurationQueryParams(
  yParam?: string | null,
  mParam?: string | null,
): { yearsWhole: string; months: string; decimalYears: number | null; isLegacyDecimal: boolean; text: string } {
  const yRaw = yParam != null ? String(yParam).trim() : ''
  const mRaw = mParam != null ? String(mParam).trim() : ''

  if (!yRaw && !mRaw) {
    return { yearsWhole: '', months: '', decimalYears: null, isLegacyDecimal: false, text: '' }
  }

  if (mRaw !== '') {
    // New format: separate years & months params
    const parsedY = yRaw ? parseInt(yRaw.replace(/[^0-9]/g, ''), 10) : 0
    const parsedM = parseInt(mRaw.replace(/[^0-9]/g, ''), 10)
    const y = Number.isFinite(parsedY) && parsedY >= 0 ? parsedY : 0
    const m = Number.isFinite(parsedM) ? Math.max(0, Math.min(11, parsedM)) : 0
    const dec = toDecimalYears(y, m)
    return {
      yearsWhole: String(y),
      months: String(m),
      decimalYears: dec,
      isLegacyDecimal: false,
      text: formatDuration(y, m),
    }
  }

  // Legacy URL without `m` param: preserve decimal points as pure decimal years (e.g. `?y=2.1` -> 2.1, `?y=4.5` -> 4.5)
  if (/^-/.test(yRaw)) {
    return { yearsWhole: '', months: '', decimalYears: null, isLegacyDecimal: false, text: '' }
  }
  const cleanedDecimal = yRaw.replace(/[^0-9.]/g, '')
  const parsed = parseFloat(cleanedDecimal)
  if (!Number.isFinite(parsed) || parsed < 0) {
    return { yearsWhole: '', months: '', decimalYears: null, isLegacyDecimal: false, text: '' }
  }
  return {
    yearsWhole: '',
    months: '',
    decimalYears: parsed,
    isLegacyDecimal: true,
    text: formatLegacyDecimalDuration(parsed, 'long'),
  }
}

/**
 * Parse a structured `{ years, months }`, formatted duration string ("4 years, 10 months",
 * "6 months", "4 yrs 10 mos"), or numeric years value into canonical parts.
 * Rejects invalid months (> 11 or negative). Never concatenates digits across years and months.
 */
export function parseDurationInput(
  raw: unknown,
  opts?: { preserveLegacyDecimal?: boolean },
): ParsedDurationInput | null {
  if (raw === null || raw === undefined || raw === '') return null

  if (typeof raw === 'object') {
    const rec = raw as { years?: unknown; yearsWhole?: unknown; months?: unknown }
    const ySrc = rec.yearsWhole !== undefined ? rec.yearsWhole : rec.years
    const yInt = ySrc === '' || ySrc === undefined || ySrc === null ? 0 : parseValidWholeInt(ySrc)
    const mValid = isValidMonthsInput(rec.months, true)
    if (yInt === null || yInt > 70 || !mValid) return null
    const mInt =
      rec.months === '' || rec.months === undefined || rec.months === null
        ? 0
        : (parseValidWholeInt(rec.months) ?? 0)
    const dec = toDecimalYears(yInt, mInt)
    return {
      years: yInt,
      months: mInt,
      decimalYears: dec,
      text: formatDuration(yInt, mInt),
      isLegacyDecimal: false,
      hasExplicitMonths: true,
    }
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0 || raw > 70) return null
    const parts = decimalToYearsAndMonths(raw)
    return {
      years: parts.years,
      months: parts.months,
      decimalYears: raw,
      text: opts?.preserveLegacyDecimal
        ? formatLegacyDecimalDuration(raw, 'long')
        : formatDurationValue(raw, undefined, undefined, 'long'),
      isLegacyDecimal: true,
      hasExplicitMonths: false,
    }
  }

  const str = String(raw).trim()
  if (!str) return null

  if (/[a-z]/i.test(str)) {
    const hasUnit = /\b(?:years?|yrs?|months?|mos?)\b/i.test(str)
    if (!hasUnit) return null
    // Check explicit negative numbers
    if (/-\s*\d/.test(str)) return null
    const hasMonthWord = /\b(?:months?|mos?)\b/i.test(str)
    if (!hasMonthWord) {
      // Handle standalone year forms like "2.1 years", "4.5 years", or "2 years" BEFORE matching integer substrings
      const decUnit = str.match(/^(\d+(?:\.\d+)?)\s*(?:years?|yrs?)\.?$/i)
      if (!decUnit) return null
      const numVal = parseFloat(decUnit[1])
      if (!Number.isFinite(numVal) || numVal < 0 || numVal > 70) return null
      const parts = decimalToYearsAndMonths(numVal)
      const hasDot = decUnit[1].includes('.')
      return {
        years: parts.years,
        months: parts.months,
        decimalYears: numVal,
        text:
          hasDot || opts?.preserveLegacyDecimal
            ? formatLegacyDecimalDuration(numVal, 'long')
            : formatDurationValue(numVal, undefined, undefined, 'long'),
        isLegacyDecimal: true,
        hasExplicitMonths: false,
      }
    }
    if (/\d+\.\d+/.test(str)) return null
    const ym = str.match(/(\d+)\s*(?:years?|yrs?)\b/i)
    const mm = str.match(/(\d+)\s*(?:months?|mos?)\b/i)
    if (!ym && !mm) return null
    const y = ym ? parseInt(ym[1], 10) : 0
    const m = mm ? parseInt(mm[1], 10) : 0
    if (!Number.isFinite(y) || y < 0 || y > 70 || !Number.isFinite(m) || m < 0 || m > 11) {
      return null
    }
    const dec = toDecimalYears(y, m)
    return {
      years: y,
      months: m,
      decimalYears: dec,
      text: formatDuration(y, m),
      isLegacyDecimal: false,
      hasExplicitMonths: true,
    }
  }

  const cleaned = str.replace(/[,\s]/g, '')
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null
  const numeric = parseFloat(cleaned)
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 70) return null
  const parts = decimalToYearsAndMonths(numeric)
  return {
    years: parts.years,
    months: parts.months,
    decimalYears: numeric,
    text: opts?.preserveLegacyDecimal
      ? formatLegacyDecimalDuration(numeric, 'long')
      : formatDurationValue(numeric, undefined, undefined, 'long'),
    isLegacyDecimal: true,
    hasExplicitMonths: false,
  }
}

export interface DurationMetaLike {
  years?: unknown
  yearsWhole?: unknown
  months?: unknown
  yearsText?: unknown
  years_text?: unknown
  raw?: DurationMetaLike | null
}

export interface ParsedDurationInput {
  years: number
  months: number
  decimalYears: number
  text: string
  isLegacyDecimal: boolean
  hasExplicitMonths: boolean
}

function normalizeDurationMeta(meta?: DurationMetaLike | null): DurationMetaLike | null {
  if (!meta) return null
  const raw = meta.raw && typeof meta.raw === 'object' ? meta.raw : null
  if (!raw) {
    return {
      ...meta,
      yearsText: meta.yearsText ?? meta.years_text,
    }
  }
  return {
    years: meta.years ?? raw.years,
    yearsWhole: meta.yearsWhole ?? raw.yearsWhole,
    months: meta.months ?? raw.months,
    yearsText: meta.yearsText ?? meta.years_text ?? raw.yearsText ?? raw.years_text,
  }
}

export function hasExplicitYearsMonthsMeta(meta?: DurationMetaLike | null): boolean {
  const m = normalizeDurationMeta(meta)
  if (!m) return false
  const yInt = parseValidWholeInt(m.yearsWhole)
  const mRaw = m.months
  const mEmpty = mRaw === '' || mRaw === null || mRaw === undefined
  const mInt = mEmpty ? null : parseValidWholeInt(mRaw)
  const mValid = mEmpty || (mInt !== null && mInt >= 0 && mInt <= 11)

  if (yInt !== null && yInt <= 70 && mValid) return true
  if (m.yearsWhole === '' || m.yearsWhole === null || m.yearsWhole === undefined) {
    if (mInt !== null && mInt >= 0 && mInt <= 11) return true
  }
  if (typeof m.yearsText === 'string' && /\b(?:months?|mos?)\b/i.test(m.yearsText)) {
    return true
  }
  return false
}

export function isLegacyDecimalDurationMeta(meta?: DurationMetaLike | null): boolean {
  const m = normalizeDurationMeta(meta)
  if (!m) return false
  if (hasExplicitYearsMonthsMeta(m)) return false
  if (m.years !== undefined && m.years !== null && m.years !== '') {
    const n = typeof m.years === 'number' ? m.years : parseFloat(String(m.years))
    if (Number.isFinite(n) && n >= 0) return true
  }
  if (typeof m.yearsText === 'string' && m.yearsText.trim() !== '') {
    return true
  }
  return false
}

export function formatDurationForMeta(
  decimalYears: unknown,
  meta?: DurationMetaLike | null,
  style: 'long' | 'short' = 'long',
): string {
  const num = typeof decimalYears === 'number' ? decimalYears : parseFloat(String(decimalYears ?? ''))
  if (!Number.isFinite(num) || num < 0) return ''
  const m = normalizeDurationMeta(meta)

  if (m?.years !== undefined && m.years !== null && m.years !== '') {
    const metaNum = typeof m.years === 'number' ? m.years : parseFloat(String(m.years))
    if (Number.isFinite(metaNum) && Math.abs(metaNum - num) >= 0.0005) {
      return formatDurationValue(num, undefined, undefined, style)
    }
  }

  if (hasExplicitYearsMonthsMeta(m)) {
    const yExplicit = parseValidWholeInt(m?.yearsWhole)
    const mRaw = m?.months
    const mExplicit =
      mRaw === '' || mRaw === null || mRaw === undefined
        ? (yExplicit !== null ? 0 : null)
        : parseValidWholeInt(mRaw)
    if (yExplicit !== null || (mExplicit !== null && mExplicit >= 0 && mExplicit <= 11)) {
      const yFinal = yExplicit ?? 0
      const mFinal = mExplicit ?? 0
      if (Math.abs(toDecimalYears(yFinal, mFinal) - num) < 0.0005) {
        return formatDuration(yFinal, mFinal, style)
      }
    }
    return formatDurationValue(num, undefined, undefined, style)
  }

  if (m && isLegacyDecimalDurationMeta({ ...m, years: m.years ?? num })) {
    return formatLegacyDecimalDuration(num, style)
  }

  return formatDurationValue(num, undefined, undefined, style)
}
