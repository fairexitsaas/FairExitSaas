/**
 * Step 8 "Check everything your report will use" (specs/check-page-spec-v2.md), server side.
 *
 * Builds the same page model for web, iOS and Android from:
 *   - the free-check answers ("About you · you told us")
 *   - the Call A output ("Your offer · from your letter", "Your contract", US "Your agreement")
 *   - the person's actions so far (case.check_state)
 * and exports `confirmed_facts` for Call B exactly as spec section 4 defines it.
 */
import type { Country } from './jurisdictions'
import { CA_PROVINCES, US_STATES, parseLocationFromText, normalizeCode } from './jurisdictions'
import type { CallAFact, CallAOutput, CheckRowState, CheckState, ContractStatus, RowSource, RowStatus } from './types'
import { ValueType, parseMoney, parseWeeks, parseDays, parseDate, addDays, yearsBetween, yearsBetweenStrict, calculateAgeOnDate, fmtMoney, fmtDate, fmtLongDate, isPlaceholderValue } from './values'
import { summarizePayments, overlayConfirmedPaymentRows } from './payments'
import { detectPeriod, periodNearAmount, samePayDifferentPeriod, stripPayFrequency, toYearly } from './payPeriod'
import {
  formatDuration,
  formatDurationForMeta,
  formatDurationValue,
  formatLegacyDecimalDuration,
  decimalToYearsAndMonths,
  hasExplicitYearsMonthsMeta,
  parseDurationInput,
  parseValidWholeInt,
  toDecimalYears,
} from './duration'

export const FINAL_AGREEMENT_TEXT =
  "I've checked each item against my documents and confirmed it's correct to the best of my knowledge. I understand my report is built on what I confirmed here."
export const CHANGE_ACK_TEXT =
  "I confirm my change is correct. I understand my report will use my value instead of what my document says, and FairExit isn't responsible for results based on information I changed."
export const PAGE_TITLE = 'Check everything your report will use'
export const PAGE_SUB = "Your report is built only on what you confirm here. Tap Yes if it's right, or Change it."

type Opt = [string, string]

export interface CheckCtx {
  country: Country
  answers: Record<string, any>
  callA: CallAOutput | null
  contractStatus: ContractStatus | null
  check: CheckState
}

interface RowDef {
  key: string
  group: string
  label: string
  type: ValueType
  source: RowSource
  options?: Opt[] | ((ctx: CheckCtx) => Opt[])
  /** Required to build. Default true. */
  required?: (ctx: CheckCtx) => boolean
  /** Row only shown when true. */
  only?: (ctx: CheckCtx) => boolean
  /** "We need one more number" question, asked when the document value is null. */
  ask?: string
  /** answers rows: read / write the free-check answer */
  fromAnswers?: (a: Record<string, any>) => unknown
  toAnswers?: (v: unknown, a: Record<string, any>) => void
  /** document rows: free-check answer to cross-check against (null = no answer to compare) */
  told?: (a: Record<string, any>) => { v: unknown; t: string } | null
  match?: (told: unknown, doc: unknown) => boolean
  normalize?: (raw: string, ctx: CheckCtx) => unknown
  display?: (v: unknown, ctx: CheckCtx) => string
  /** optional rows that only appear when Call A found them */
  onlyIfFound?: boolean
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[$,\s]/g, ''))
  return Number.isFinite(n) ? n : null
}

/** NY1: US confirmation money formatter rounding to 2 decimal places when fractional. */
function fmtUSConfirmationMoney(v: unknown): string {
  const n = typeof v === 'number' ? v : parseMoney(v)
  if (n == null) return String(v ?? '')
  const sign = n < 0 ? -1 : 1
  const roundedAbs = Math.round((Math.abs(n) + Number.EPSILON) * 100) / 100
  const hasCents = Math.round(roundedAbs * 100) % 100 !== 0
  return (
    (sign < 0 && roundedAbs > 0 ? '-$' : '$') +
    roundedAbs.toLocaleString('en-US', {
      minimumFractionDigits: hasCents ? 2 : 0,
      maximumFractionDigits: hasCents ? 2 : 0,
    })
  )
}

/** NY2: Check whether an extracted contractual severance formula is present and usable. */
export function isUsableContractSeveranceValue(v: unknown): boolean {
  if (v === null || v === undefined) return false
  if (isPlaceholderValue(v)) return false
  const s = String(v).trim().toLowerCase()
  if (!s) return false
  return !['none', 'n/a', 'na', 'not applicable', 'not found', 'no formula', 'no severance formula'].includes(s)
}

// ---------------------------------------------------------------------------
// option lists (labels exactly as the prototype shows them)
// ---------------------------------------------------------------------------
export interface RoleOption {
  key: string
  label: string
  factor: number
}

export const ROLE_OPTIONS: RoleOption[] = [
  { key: 'upper_management', label: 'Upper management (VP, C-suite, executive)', factor: 1.25 },
  { key: 'middle_management', label: 'Middle management / Senior / Director', factor: 1.15 },
  { key: 'lower_management', label: 'Lower management / Supervisor', factor: 1.1 },
  { key: 'professional', label: 'Professional (accountant, engineer, etc.)', factor: 1.12 },
  { key: 'technical', label: 'Technical / skilled trade', factor: 1.08 },
  { key: 'salesperson', label: 'Salesperson / Sales manager', factor: 1.08 },
  { key: 'clerical', label: 'Clerical / administrative', factor: 1 },
  { key: 'labourer', label: 'Labourer / general', factor: 1 },
]

export const ROLE_FACTOR_BY_KEY: Record<string, number> = Object.fromEntries(
  ROLE_OPTIONS.map((r) => [r.key, r.factor])
)

export function resolveRoleOption(a: Record<string, any> | null | undefined): RoleOption | undefined {
  if (!a) return undefined
  const rawKey = typeof a.roleKey === 'string' ? a.roleKey.trim() : ''
  if (rawKey) {
    const byKey = ROLE_OPTIONS.find((r) => r.key === rawKey)
    if (byKey) return byKey
  }
  const rawLabel =
    typeof a.roleLabel === 'string'
      ? a.roleLabel.trim()
      : typeof a.role === 'string'
        ? a.role.trim()
        : ''
  if (rawLabel) {
    const byLabel =
      ROLE_OPTIONS.find((r) => r.label === rawLabel) ||
      ROLE_OPTIONS.find((r) => r.key === rawLabel)
    if (byLabel) return byLabel
  }
  const f = num(a.roleFactor ?? a.roleF)
  if (f !== null) {
    return ROLE_OPTIONS.find((r) => Math.abs(r.factor - f) < 0.001)
  }
  return undefined
}
const CA_REASON: Record<string, string> = {
  layoff: 'Laid off, no cause', cause: 'For cause', constructive: 'Forced out', templayoff: '"Temporary layoff"', mass: 'Part of a big layoff (50+)',
}
const CHOICE_TXT: Record<string, string> = {
  paid: "Yes, it's paid", not_paid: 'No, not paid', not_mentioned: 'Not mentioned', full: 'Yes, a full release', yes: 'Yes', no: 'No',
}
const YN: Opt[] = [['yes', 'Yes'], ['no', 'No']]
const TB: Opt[] = [['yes', "Yes, it's there"], ['not_mentioned', 'Not mentioned']]
const LST: Opt[] = [['given', 'Given to you'], ['missing', 'Missing']]

function roleLabel(a: Record<string, any>): string {
  if (a.roleLabel) return String(a.roleLabel)
  const hit = resolveRoleOption(a)
  return hit ? hit.label : ''
}

// ---------------------------------------------------------------------------
// normalizers for Call A text
// ---------------------------------------------------------------------------
const low = (s: string) => s.toLowerCase().trim()
function normVacation(s: string) {
  const t = low(s)
  if (/not mentioned|silent|no mention|does not say|doesn't say/.test(t)) return 'not_mentioned'
  if (/not paid|no vacation|exclud|not includ|does not include|without/.test(t)) return 'not_paid'
  if (/paid|includ|yes/.test(t)) return 'paid'
  return s
}
function normReleaseCA(s: string) {
  const t = low(s)
  if (/^(no|none|not)\b|no release|not required/.test(t)) return 'no'
  if (/full|final|all claims/.test(t)) return 'full'
  if (/yes|release/.test(t)) return 'yes'
  return s
}
function normYesNo(s: string) {
  const t = low(s)
  if (/^(no|none|not|missing|absent)\b|not mentioned|not required/.test(t)) return 'no'
  if (/^yes\b|required|includ|must/.test(t)) return 'yes'
  return s
}
function normMinOnly(s: string) {
  const t = low(s)
  if (/^(no|none|not)\b|no such|no clause|not limit/.test(t)) return 'no'
  if (/^yes\b|minimum|only the|limit/.test(t)) return 'yes'
  return s
}
function normTakeBack(s: string) {
  const t = low(s)
  if (
    /\b(not mentioned|not included|not provided|missing|absent|none|irrevocable)\b/.test(t) ||
    /\bno\s+(?:right|period|window|option)\s+to\s+(?:revok|rescind|withdraw|change)/i.test(t) ||
    /\b(?:no|without|never|cannot|can't|does not|doesn't|do not|don't)\b[^.]{0,45}\b(?:revok|revocation|rescind|withdraw|change\s+(?:your|their)\s+mind)\b/i.test(t)
  ) {
    return 'not_mentioned'
  }
  if (/(\d+|seven)\s*(?:calendar\s+|business\s+)?days?|yes|revok(?:e|ation)|rescind|withdraw(?:\s+your)?\s+acceptance|change\s+(?:your|their)\s+mind/.test(t)) {
    return 'yes'
  }
  return s
}
function normAttorney(s: string) {
  const t = low(s)
  if (/not mentioned|^no\b|none|absent|missing/.test(t)) return 'no'
  if (/yes|attorney|lawyer|counsel|advis/.test(t)) return 'yes'
  return s
}
function normAgeList(s: string) {
  const t = low(s)
  if (/missing|absent|not (given|attached|included|provided)|^no\b|none/.test(t)) return 'missing'
  if (/given|attached|included|provided|yes|list/.test(t)) return 'given'
  return s
}
const NON_COMPETE_KEYWORD_RE = /\b(?:non-?compet(?:e|ing|ition)?|covenant\s+not\s+to\s+compete)\b/i
const NON_COMPETE_WAIVED_RE =
  /(?:\b(?:waiv|releas|terminat|supersed|extinguish|void|cancel|eliminat|nullif)(?:e|es|ed|ing)?\b[^.]{0,60}\b(?:non-?compet\w*|covenant\s+not\s+to\s+compete)\b|\b(?:non-?compet\w*|covenant\s+not\s+to\s+compete)\b[^.]{0,60}\b(?:waived|released|void|terminated|extinguished|superseded|cancelled|no\s+longer\s+(?:in\s+effect|apply|applies))\b)/i
const NON_COMPETE_AMBIGUOUS_RE = /\b(unclear|ambiguous|unknown|not\s+sure|unsure|cannot\s+tell|insufficient|maybe|uncertain|incomplete)\b/i
const NON_COMPETE_NEGATIVE_VAL_RE = /^(?:no|none|not|absent|missing)\b|not\s+mentioned|no\s+non-?compet|does\s+not\s+(?:contain|include|have)\b/i
const NON_COMPETE_POSITIVE_RE =
  /(?:^yes\b|\b\d+\s*(?:month|mo|year|yr|week)s?\b|\b(?:reaffirm\w*|surviv\w*|remain(?:s|ing)?\s+in\s+(?:full\s+force|effect)|continues?\s+to\s+apply|bound\s+by|shall\s+not\s+compete|prohibit\w*|restrictive\s+covenant)\b)/i

function normNonCompete(s: string) {
  const t = low(s)
  if (!t || NON_COMPETE_AMBIGUOUS_RE.test(t) || isPlaceholderValue(s)) return ''
  if (NON_COMPETE_WAIVED_RE.test(s) || NON_COMPETE_NEGATIVE_VAL_RE.test(t)) return 'no'
  if (/^yes\b/i.test(t) || NON_COMPETE_POSITIVE_RE.test(s) || (NON_COMPETE_KEYWORD_RE.test(s) && !/\b(?:no|not|none|without)\b/i.test(t))) {
    return 'yes'
  }
  return ''
}

function classifyNonCompeteFact(
  f: CallAFact,
  requireKeyword: boolean,
): 'yes' | 'no' | 'waived' | 'uncertain' | null {
  if (!f || f.value === null || f.value === undefined) return null
  const valStr = String(f.value).trim()
  if (!valStr) return null
  const quoteStr = String(f.quote || '').trim()
  const combined = quoteStr ? `${valStr} ${quoteStr}` : valStr

  if (requireKeyword && !NON_COMPETE_KEYWORD_RE.test(combined)) return null
  if (NON_COMPETE_WAIVED_RE.test(combined)) return 'waived'
  if (NON_COMPETE_AMBIGUOUS_RE.test(valStr.toLowerCase())) return 'uncertain'

  const lowerVal = low(valStr)
  if (NON_COMPETE_NEGATIVE_VAL_RE.test(lowerVal)) {
    // Only treat a "not mentioned / No" reading as positive if its own quote affirms a non-compete (not an unrelated agreement)
    if (quoteStr && NON_COMPETE_KEYWORD_RE.test(quoteStr) && NON_COMPETE_POSITIVE_RE.test(quoteStr) && !NON_COMPETE_NEGATIVE_VAL_RE.test(low(quoteStr)) && !NON_COMPETE_WAIVED_RE.test(quoteStr)) {
      return 'yes'
    }
    return 'no'
  }

  if (
    /^yes\b/i.test(lowerVal) ||
    /\b\d+\s*(?:month|mo|year|yr|week)s?\b/i.test(valStr) ||
    (!requireKeyword && /\b(reaffirm|remain\w*\s+in\s+(?:full\s+force|effect)|surviv|continues?\s+to\s+apply|prohibit)\b/i.test(valStr)) ||
    (NON_COMPETE_KEYWORD_RE.test(combined) && NON_COMPETE_POSITIVE_RE.test(combined))
  ) {
    return 'yes'
  }

  return 'uncertain'
}

export function extractedNonCompeteFact(ctx: CheckCtx): CallAFact | null {
  const facts = Array.isArray(ctx.callA?.facts) ? ctx.callA!.facts : []
  if (!facts.length) return null

  const primary = facts.filter((f) => f && f.key === 'non_compete' && f.value != null && String(f.value).trim() !== '')
  const secondary = facts.filter(
    (f) => f && (f.key === 'other' || f.key === 'contract_mentioned' || f.key === 'promotion_terms') && f.value != null && String(f.value).trim() !== '',
  )

  const docOrder = (doc?: string) => (doc === 'contract' ? 0 : doc === 'agreement' ? 1 : doc === 'letter' ? 2 : 3)
  const sortFacts = (list: CallAFact[]) =>
    [...list].sort((a, b) => docOrder(a.document) - docOrder(b.document) || (a.confidence === 'low' ? 1 : 0) - (b.confidence === 'low' ? 1 : 0))

  // Check if separation agreement explicitly waives / extinguishes any prior non-compete
  for (const f of sortFacts(primary)) {
    if (f.document === 'agreement' || f.document === 'letter') {
      if (classifyNonCompeteFact(f, false) === 'waived') {
        return { ...f, value: 'no' }
      }
    }
  }

  const positives: CallAFact[] = []
  const negatives: CallAFact[] = []

  for (const f of sortFacts(primary)) {
    const cls = classifyNonCompeteFact(f, false)
    if (cls === 'yes') positives.push(f)
    else if (cls === 'no') negatives.push(f)
  }
  for (const f of sortFacts(secondary)) {
    const cls = classifyNonCompeteFact(f, true)
    if (cls === 'yes') positives.push(f)
  }

  if (positives.length > 0) {
    const leadFact = positives[0]
    const bestQuoteFact = positives.find((p) => p.quote && String(p.quote).trim()) || leadFact
    const wheres = Array.from(new Set(positives.map((p) => (p.where || '').trim()).filter(Boolean)))
    return {
      key: 'non_compete',
      value: 'yes',
      document: leadFact.document,
      quote: bestQuoteFact.quote ?? null,
      where: wheres.join(' · ') || leadFact.where || null,
      confidence: leadFact.confidence || 'high',
    }
  }

  if (negatives.length > 0 && primary.every((f) => classifyNonCompeteFact(f, false) === 'no')) {
    const neg = negatives[0]
    return { ...neg, value: 'no' }
  }

  return null
}

function writeYearsToAnswers(v: unknown, a: Record<string, unknown>) {
  const n = num(v)
  a.years = v
  if (n === null || !Number.isFinite(n)) return

  if (hasExplicitYearsMonthsMeta(a)) {
    const yInt = parseValidWholeInt(a.yearsWhole)
    const mEmpty = a.months === '' || a.months === null || a.months === undefined
    const mInt = mEmpty ? (yInt !== null ? 0 : null) : parseValidWholeInt(a.months)
    if (yInt !== null || (mInt !== null && mInt >= 0 && mInt <= 11)) {
      const yFinal = yInt ?? 0
      const mFinal = mInt ?? 0
      if (Math.abs(toDecimalYears(yFinal, mFinal) - n) < 0.0005) {
        a.yearsWhole = yFinal
        a.months = mFinal
        a.yearsText = formatDuration(yFinal, mFinal)
        return
      }
    }
  }

  delete a.yearsWhole
  delete a.months
  a.yearsText = formatLegacyDecimalDuration(n, 'long')
}

function displayYearsValue(v: unknown, ctx: CheckCtx): string {
  const n = num(v)
  const isAns = n !== null && ctx.answers.years !== undefined && Math.abs(n - Number(ctx.answers.years)) < 0.0005
  if (isAns) {
    return formatDurationForMeta(v, ctx.answers, 'long') || `${v}${Number(v) === 1 ? ' year' : ' years'}`
  }
  return formatDurationValue(v, undefined, undefined, 'long') || `${v}${Number(v) === 1 ? ' year' : ' years'}`
}

// ---------------------------------------------------------------------------
// row definitions
// ---------------------------------------------------------------------------
function fmtWeeksDisplay(v: unknown): string {
  const n = Number(v)
  return Number.isFinite(n) ? String(Number(n.toFixed(2))) : String(v ?? '')
}

const CA_ROWS: RowDef[] = [
  {
    key: 'employee_name', group: 'you', label: 'Your name', type: 'text', source: 'letter',
    required: () => false,
    told: (a) => (a.name || a.full_name ? { v: a.name || a.full_name, t: String(a.name || a.full_name) } : null),
    fromAnswers: (a) => a.name || a.full_name || null,
    toAnswers: (v, a) => { a.name = v; a.full_name = v },
  },
  {
    key: 'employer_name', group: 'you', label: 'Employer name', type: 'text', source: 'letter',
    required: () => false,
    told: (a) => (a.employer || a.company ? { v: a.employer || a.company, t: String(a.employer || a.company) } : null),
    fromAnswers: (a) => a.employer || a.company || null,
    toAnswers: (v, a) => { a.employer = v; a.company = v },
  },
  {
    key: 'province', group: 'you', label: 'Province', type: 'choice', source: 'answers',
    options: [...Object.entries(CA_PROVINCES).map(([k, v]) => [k, v.name] as Opt), ['FED', 'Federal (Canada Labour Code)'] as Opt],
    fromAnswers: (a) => (a.federal === 'yes' ? 'FED' : a.province) || null,
    toAnswers: (v, a) => { a.province = v; a.federal = v === 'FED' ? 'yes' : 'no' },
    display: (v) => (v === 'FED' ? 'Federal (Canada Labour Code)' : (CA_PROVINCES[String(v)]?.name || String(v ?? ''))),
  },
  { key: 'age', group: 'you', label: 'Age', type: 'number', source: 'answers', fromAnswers: (a) => num(a.age), toAnswers: (v, a) => { a.age = v } },
  {
    key: 'years', group: 'you', label: 'Years on the job', type: 'number', source: 'answers',
    fromAnswers: (a) => num(a.years),
    toAnswers: writeYearsToAnswers,
    display: displayYearsValue,
  },
  { key: 'pay', group: 'you', label: 'Pay per year', type: 'money', source: 'answers', fromAnswers: (a) => num(a.salary ?? a.pay), toAnswers: (v, a) => { a.salary = v } },
  {
    key: 'role', group: 'you', label: 'Your role', type: 'choice', source: 'answers',
    options: ROLE_OPTIONS.map((r) => [r.label, r.label] as Opt),
    fromAnswers: (a) => roleLabel(a) || null,
    toAnswers: (v, a) => {
      const r = ROLE_OPTIONS.find((x) => x.label === v || x.key === v)
      if (r) {
        a.roleKey = r.key
        a.role = r.label
        a.roleLabel = r.label
        a.roleFactor = r.factor
      }
    },
  },
  {
    key: 'ended', group: 'you', label: 'How your job ended', type: 'choice', source: 'answers',
    options: Object.entries(CA_REASON) as Opt[], fromAnswers: (a) => a.reason || null, toAnswers: (v, a) => { a.reason = v },
    display: (v) => CA_REASON[String(v)] || String(v ?? ''),
  },
  {
    key: 'offer_amount', group: 'offer', label: 'Money offered', type: 'money', source: 'letter',
    told: (a) => (num(a.offer) ? { v: num(a.offer), t: fmtMoney(num(a.offer)) } : null),
    match: (t, d) => Math.abs(Number(t) - Number(d)) < 1, toAnswers: (v, a) => { a.offer = v },
  },
  {
    key: 'notice_weeks', group: 'offer', label: 'Notice or pay in place of notice', type: 'weeks', source: 'letter',
    display: (v) => `${fmtWeeksDisplay(v)} weeks of pay`,
  },
  {
    key: 'vacation_on_notice', group: 'offer', label: 'Vacation pay on that notice', type: 'choice', source: 'letter',
    options: [['paid', "Yes, it's paid"], ['not_paid', 'No, not paid'], ['not_mentioned', 'Not mentioned']], normalize: normVacation,
  },
  { key: 'last_day', group: 'offer', label: 'Last day of work', type: 'date', source: 'letter', toAnswers: (v, a) => { a.last_day = v } },
  {
    key: 'working_notice_weeks', group: 'offer', label: 'Notice you already worked', type: 'weeks', source: 'letter',
    ask: 'Did you keep working after they told you? How many weeks?', display: (v) => (Number(v) === 0 ? 'None' : `${fmtWeeksDisplay(v)} weeks`),
  },
  {
    key: 'sign_by', group: 'offer', label: 'Decide by', type: 'date', source: 'letter',
    toAnswers: (v, a) => { a.sign_by = v },
    normalize: (raw, ctx) => {
      const d = parseDate(raw)
      if (d) return d
      const days = raw.match(/(\d+)\s*(?:calendar\s+|business\s+)?days?/i)
      const lastDay = docValue(ctx, 'last_day')
      if (days && typeof lastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(lastDay) && /last day|end of (your )?employment|termination date/i.test(raw)) {
        return addDays(lastDay, +days[1])
      }
      return raw
    },
  },
  {
    key: 'release_required', group: 'offer', label: 'You must sign a release to get it', type: 'choice', source: 'letter',
    options: [['full', 'Yes, a full release'], ['yes', 'Yes, a release'], ['no', 'No release']], normalize: normReleaseCA,
  },
  { key: 'benefits_end', group: 'offer', label: 'Benefits end', type: 'date', source: 'letter' },
  { key: 'pay_rate', group: 'offer', label: 'Pay rate in documents', type: 'text', source: 'letter', required: () => false },
  { key: 'document_place', group: 'offer', label: 'Document location', type: 'text', source: 'letter', required: () => false },
  {
    key: 'min_only_clause', group: 'contract', label: 'Limits you to the legal minimum', type: 'choice', source: 'contract',
    options: YN, normalize: normMinOnly,
    told: (a) => (a.clause ? { v: a.clause, t: a.clause === 'yes' ? 'Yes, it limits me' : a.clause === 'no' ? "No, it doesn't" : "I'm still not sure" } : null),
    toAnswers: (v, a) => { if (v === 'yes' || v === 'no') a.clause = v },
  },
  { key: 'contract_start', group: 'contract', label: 'Start date', type: 'date', source: 'contract' },
  { key: 'job_title_contract', group: 'contract', label: 'Job title when hired', type: 'text', source: 'contract', required: () => false },
  {
    key: 'bonus_amount', group: 'contract', label: 'Bonus per year', type: 'money', source: 'contract',
    ask: 'About how much was your bonus each year?',
    only: (ctx) => {
      const a = ctx.answers as Record<string, any> | undefined
      if (!a) return false
      if (a.pay && typeof a.pay === 'object') {
        if (a.pay.bonus === true || a.pay.bonus === 'true' || a.pay.bonus === 1 || a.pay.bonus === '1') return true
        if (a.pay.bonus === false || a.pay.bonus === 'false' || a.pay.bonus === 0 || a.pay.bonus === '0') return false
      }
      const other = typeof a.otherPay === 'string' ? a.otherPay : typeof a.other_pay === 'string' ? a.other_pay : ''
      return /\bbonus\b/i.test(other) && !/\bno\s+bonus\b/i.test(other)
    },
    display: (v, ctx) => (Number(v) === 0 ? 'No bonus' : fmtMoney(v, ctx.country)),
  },
]

const US_ROWS: RowDef[] = [
  {
    key: 'employee_name', group: 'you', label: 'Your name', type: 'text', source: 'agreement',
    required: () => false,
    told: (a) => (a.name || a.full_name ? { v: a.name || a.full_name, t: String(a.name || a.full_name) } : null),
    fromAnswers: (a) => a.name || a.full_name || null,
    toAnswers: (v, a) => { a.name = v; a.full_name = v },
  },
  {
    key: 'employer_name', group: 'you', label: 'Employer name', type: 'text', source: 'agreement',
    required: () => false,
    told: (a) => (a.employer || a.company ? { v: a.employer || a.company, t: String(a.employer || a.company) } : null),
    fromAnswers: (a) => a.employer || a.company || null,
    toAnswers: (v, a) => { a.employer = v; a.company = v },
  },
  {
    key: 'state', group: 'you', label: 'State', type: 'choice', source: 'answers',
    options: Object.values(US_STATES).map((n) => [n, n] as Opt),
    fromAnswers: (a) => a.usState || a.state || null, toAnswers: (v, a) => { a.usState = v },
  },
  { key: 'age', group: 'you', label: 'Age', type: 'number', source: 'answers', fromAnswers: (a) => num(a.age), toAnswers: (v, a) => { a.age = v } },
  {
    key: 'years', group: 'you', label: 'Years on the job', type: 'number', source: 'answers',
    fromAnswers: (a) => num(a.years),
    toAnswers: writeYearsToAnswers,
    display: displayYearsValue,
  },
  { key: 'pay', group: 'you', label: 'Pay per year', type: 'money', source: 'answers', fromAnswers: (a) => num(a.salary ?? a.pay), toAnswers: (v, a) => { a.salary = v } },
  {
    key: 'offer_amount', group: 'agr', label: 'Money offered', type: 'money', source: 'agreement',
    told: (a) => (num(a.offer) ? { v: num(a.offer), t: fmtUSConfirmationMoney(num(a.offer)) } : null),
    match: (t, d) => Math.abs(Number(t) - Number(d)) < 1, toAnswers: (v, a) => { a.offer = v },
    display: (v, ctx) => {
      const pay = num(ctx.answers.salary)
      return fmtUSConfirmationMoney(v) + (pay && num(v) ? ` (about ${Math.round(Number(v) / (pay / 52))} weeks)` : '')
    },
  },
  {
    key: 'release_required', group: 'agr', label: 'You must sign a release', type: 'choice', source: 'agreement', options: YN, normalize: normYesNo,
    told: (a) => (a.release && a.release !== 'unsure' ? { v: a.release, t: a.release === 'yes' ? 'Yes' : 'No' } : null),
    toAnswers: (v, a) => { a.release = v },
  },
  {
    key: 'days_to_decide', group: 'agr', label: 'Days to decide', type: 'days', source: 'agreement',
    told: (a) => {
      const t = ({ short: 'under 21 days', mid: '21 to 44 days', full: '45 days or more' } as Record<string, string>)[a.deadline]
      return t ? { v: a.deadline, t } : null
    },
    match: (a, d) => { const n = Number(d); return a === 'short' ? n < 21 : a === 'mid' ? n >= 21 && n < 45 : n >= 45 },
    toAnswers: (v, a) => { const n = Number(v); a.deadline = n >= 45 ? 'full' : n >= 21 ? 'mid' : 'short' },
  },
  {
    key: 'take_back', group: 'agr', label: '7 days to change your mind after signing', type: 'choice', source: 'agreement', options: TB, normalize: normTakeBack,
    only: (ctx) => ageFortyOrOverOrUnknown(ctx),
    told: (a) => (a.revoke && a.revoke !== 'unsure' ? { v: a.revoke === 'yes' ? 'yes' : 'not_mentioned', t: a.revoke === 'yes' ? "it's there" : "it's not mentioned" } : null),
    toAnswers: (v, a) => { a.revoke = v === 'yes' ? 'yes' : 'no' },
  },
  {
    key: 'attorney_line', group: 'agr', label: 'Tells you to see an attorney', type: 'choice', source: 'agreement', options: YN, normalize: normAttorney,
    told: (a) => (a.advise && a.advise !== 'unsure' ? { v: a.advise, t: a.advise === 'yes' ? 'Yes' : 'No' } : null),
    toAnswers: (v, a) => { a.advise = v },
  },
  {
    key: 'age_list', group: 'agr', label: 'List of ages and job titles', type: 'choice', source: 'agreement', options: LST, normalize: normAgeList,
    required: (ctx) => isGroupLayoff(ctx.answers), only: (ctx) => isGroupLayoff(ctx.answers) && ageFortyOrOverOrUnknown(ctx),
    told: (a) => (a.list && a.list !== 'unsure' ? { v: a.list === 'yes' ? 'given' : 'missing', t: a.list === 'yes' ? 'you got the list' : "you didn't get the list" } : null),
    toAnswers: (v, a) => { a.list = v === 'given' ? 'yes' : 'no' },
  },
  {
    key: 'non_compete', group: 'agr', label: 'Non-compete', type: 'choice', source: 'agreement', options: YN, normalize: normNonCompete,
    told: (a) => (a.nc && a.nc !== 'unsure' ? { v: a.nc, t: a.nc === 'yes' ? 'Yes' : 'No' } : null),
    toAnswers: (v, a) => { a.nc = v },
  },
  { key: 'last_day', group: 'agr', label: 'Last day of work', type: 'date', source: 'agreement', ask: 'What was (or will be) your last day of work?', toAnswers: (v, a) => { a.last_day = v } },
  // Prompt v0.6 added these Call A keys; shown only when the documents state them (not required).
  { key: 'final_pay_date', group: 'agr', label: 'Final pay date', type: 'date', source: 'agreement', required: () => false, onlyIfFound: true },
  { key: 'unused_vacation_payout', group: 'agr', label: 'Unused vacation or PTO paid out', type: 'text', source: 'agreement', required: () => false, onlyIfFound: true },
  { key: 'pay_rate', group: 'agr', label: 'Pay rate in documents', type: 'text', source: 'agreement', required: () => false },
  { key: 'document_place', group: 'agr', label: 'Document location', type: 'text', source: 'agreement', required: () => false },
  { key: 'contract_start', group: 'agr', label: 'Start date', type: 'date', source: 'contract', required: () => false, onlyIfFound: true },
  { key: 'job_title_contract', group: 'agr', label: 'Job title when hired', type: 'text', source: 'contract', required: () => false, onlyIfFound: true },
  {
    key: 'severance_formula',
    group: 'agr',
    label: 'Severance your contract promises',
    type: 'text',
    source: 'contract',
    required: () => false,
    onlyIfFound: true,
    only: (ctx) => {
      const facts = (ctx.callA?.facts || []).filter(
        (f) => (f.key === 'severance_formula' || f.key === 'contract_severance_formula') && isUsableContractSeveranceValue(f.value),
      )
      return facts.length > 0
    },
  },
  {
    key: 'advance_notice', group: 'lay', label: 'Advance notice you got', type: 'days', source: 'agreement',
    told: (a) => {
      const t = ({ none: 'none, or the same day', wk: '1 to 2 weeks', mid: '3 to 8 weeks', full: '60 days or more' } as Record<string, string>)[a.notice]
      return t ? { v: a.notice, t } : null
    },
    match: (a, d) => { const n = Number(d); return a === 'none' ? n <= 1 : a === 'wk' ? n > 1 && n <= 14 : a === 'mid' ? n > 14 && n < 60 : n >= 60 },
    toAnswers: (v, a) => { const n = Number(v); a.notice = n <= 1 ? 'none' : n <= 14 ? 'wk' : n < 60 ? 'mid' : 'full' },
  },
]

/**
 * Round 7 #11: the 7-day take-back and the list of ages are age-discrimination (40+) protections.
 * They are shown when the person is 40 or over, or when the age is not known. Confirmed age first, then the answers.
 */
export function ageFortyOrOverOrUnknown(ctx: CheckCtx): boolean {
  const raw = confirmedValue(ctx, 'age') ?? ctx.answers?.age
  const n = Number(String(raw ?? '').replace(/[^0-9.]/g, ''))
  if (raw === null || raw === undefined || String(raw).trim() === '' || !Number.isFinite(n) || n <= 0) return true
  return n >= 40
}

export function isGroupLayoff(a: Record<string, any>): boolean {
  const g = String(a.groupLayoff ?? a.group_layoff ?? '').trim().toLowerCase()
  if (
    a.others === 'me' ||
    a.others_laid_off === 'me' ||
    g === 'no' ||
    /^no\b.*just\s*me/i.test(g) ||
    g === 'me' ||
    g === 'just me' ||
    a.layoffType === 'individual' ||
    a.layoff_type === 'individual'
  ) {
    return false
  }
  return a.others === '50' || a.ended === 'mass' || a.ended === 'closure' || a.groupLayoff === 'yes' || g === 'yes'
}

const GROUPS: Record<Country, Array<{ id: string; title: string; subtitle: string }>> = {
  CA: [
    { id: 'you', title: 'About you', subtitle: 'you told us' },
    { id: 'offer', title: 'Your offer', subtitle: 'from your letter' },
    { id: 'contract', title: 'Your contract', subtitle: 'from your contract' },
  ],
  US: [
    { id: 'you', title: 'About you', subtitle: 'you told us' },
    { id: 'agr', title: 'Your agreement', subtitle: 'from your documents' },
    { id: 'lay', title: 'The layoff', subtitle: 'from your documents' },
  ],
}

export function rowDefs(country: Country): RowDef[] {
  return country === 'US' ? US_ROWS : CA_ROWS
}

function paymentItemFacts(ctx: CheckCtx): CallAFact[] {
  return (ctx.callA?.facts || []).filter(
    (f) => f.key === 'payment_items' && f.value !== null && f.value !== undefined && String(f.value).trim() !== ''
  )
}

export function overlaidPaymentItemFacts(ctx: CheckCtx): CallAFact[] {
  return overlayConfirmedPaymentRows(paymentItemFacts(ctx), ctx.check?.rows)
}

function paymentRowDefs(ctx: CheckCtx): RowDef[] {
  const items = paymentItemFacts(ctx)
  const group = ctx.country === 'US' ? 'agr' : 'offer'
  const fallbackSource: RowSource = ctx.country === 'US' ? 'agreement' : 'letter'
  return items.map((f, idx) => ({
    key: `payment_items_${idx + 1}`,
    group,
    label: `Payment item ${idx + 1}`,
    type: 'text' as ValueType,
    source: (f.document as RowSource) || fallbackSource,
    required: () => false,
  }))
}

function rowDefsFor(ctx: CheckCtx): RowDef[] {
  const base = rowDefs(ctx.country)
  const extra = paymentRowDefs(ctx)
  if (!extra.length) return base
  const offerIdx = base.findIndex((r) => r.key === 'offer_amount')
  if (offerIdx === -1) return [...base, ...extra]
  return [...base.slice(0, offerIdx + 1), ...extra, ...base.slice(offerIdx + 1)]
}

function def(country: Country, key: string): RowDef | undefined {
  return rowDefs(country).find((r) => r.key === key)
}

function defFor(ctx: CheckCtx, key: string): RowDef | undefined {
  return rowDefsFor(ctx).find((r) => r.key === key)
}

// ---------------------------------------------------------------------------
// Call A facts -> document values
// ---------------------------------------------------------------------------
const OLD_KEYS: Record<string, string> = {
  contract_date: 'contract_start',
  job_title_in_contract: 'job_title_contract',
  contract_severance_formula: 'severance_formula',
} // rule 19

export function normalizeCallA(out: CallAOutput | null): CallAOutput | null {
  if (!out || !Array.isArray(out.facts)) return out
  return {
    ...out,
    facts: out.facts.map((f) => ({ ...f, key: OLD_KEYS[f.key] || f.key })),
    missing: (out.missing || []).map((k) => OLD_KEYS[k] || k),
  }
}

function factFor(ctx: CheckCtx, d: RowDef): CallAFact | null {
  if (d.key === 'non_compete') {
    return extractedNonCompeteFact(ctx)
  }
  const payIdx = d.key.match(/^payment_items_(\d+)$/)
  if (payIdx) {
    return paymentItemFacts(ctx)[Number(payIdx[1]) - 1] || null
  }
  const targetKeys = d.key === 'severance_formula' ? ['severance_formula', 'contract_severance_formula'] : [d.key]
  const facts = (ctx.callA?.facts || []).filter(
    (f) =>
      targetKeys.includes(f.key) &&
      f.value !== null &&
      f.value !== undefined &&
      String(f.value).trim() !== '' &&
      (d.key !== 'severance_formula' || isUsableContractSeveranceValue(f.value)),
  )
  if (!facts.length) return null
  const wantDocs: string[] = d.source === 'contract'
    ? ['contract', 'agreement', 'letter']
    : d.source === 'agreement'
    ? ['agreement', 'contract', 'letter']
    : ['letter', 'agreement', 'contract']
  facts.sort((a, b) => {
    const da = wantDocs.indexOf(a.document), db = wantDocs.indexOf(b.document)
    if (da !== db) return (da < 0 ? 99 : da) - (db < 0 ? 99 : db)
    return (a.confidence === 'low' ? 1 : 0) - (b.confidence === 'low' ? 1 : 0)
  })
  return facts[0]
}

function normalizeDoc(ctx: CheckCtx, d: RowDef, raw: string): unknown {
  if (d.normalize) return d.normalize(raw, ctx)
  switch (d.type) {
    case 'money': return parseMoney(raw) ?? raw
    case 'weeks': return parseWeeks(raw) ?? raw
    case 'days': return parseDays(raw) ?? raw
    case 'date': return parseDate(raw) ?? raw
    case 'number': return num(raw) ?? raw
    default: return raw
  }
}

function docValue(ctx: CheckCtx, key: string): unknown {
  const d = def(ctx.country, key)
  if (!d) return null
  const f = factFor(ctx, d)
  return f ? normalizeDoc(ctx, d, String(f.value)) : null
}

function docWord(ctx: CheckCtx, doc: string): string {
  if (doc === 'contract') return 'contract'
  if (doc === 'agreement') return 'agreement'
  return ctx.country === 'US' ? 'agreement' : 'letter'
}

function sourceLine(ctx: CheckCtx, doc: string, where: string | null | undefined): string {
  const w = docWord(ctx, doc)
  return where ? `Your ${w}, ${where}` : `Your ${w}`
}

// ---------------------------------------------------------------------------
// row state helpers
// ---------------------------------------------------------------------------
function contractIn(ctx: CheckCtx) {
  return ctx.contractStatus === 'added' || !!ctx.callA?.facts?.some((f) => f.document === 'contract' || f.key === 'contract_start')
}
function noContractRow(ctx: CheckCtx, d: RowDef) {
  return ctx.country === 'CA' && d.group === 'contract' && !contractIn(ctx)
}
function rowVisible(ctx: CheckCtx, d: RowDef): boolean {
  if (d.only && !d.only(ctx)) return false
  if (d.onlyIfFound && !factFor(ctx, d)) return false
  return true
}
function rowRequired(ctx: CheckCtx, d: RowDef): boolean {
  if (!rowVisible(ctx, d)) return false
  if (noContractRow(ctx, d)) return false
  return d.required ? d.required(ctx) : true
}

interface OfferPaymentFact {
  docValue: number
  paidEitherWay: number
  conditionalAdded: number
  ifSigned: number
  owedAnywayTotal: number
  hasOfferPayments: boolean
  hasConditionalSplit: boolean
  quote: string | null
  where: string | null
  source: RowSource
}

function offerFactFromPayments(ctx: CheckCtx): OfferPaymentFact | null {
  const payFacts = overlaidPaymentItemFacts(ctx)
  if (!payFacts.length) return null
  const summary = summarizePayments(null, payFacts)
  const offerFacts = (ctx.callA?.facts || []).filter((f) => f.key === 'offer_amount' && f.value != null)
  const fallbackWhere = payFacts.find((f) => f.where)?.where || offerFacts[0]?.where || null
  const fallbackSource = (payFacts.find((f) => f.document)?.document as RowSource) || (ctx.country === 'US' ? 'agreement' : 'letter')
  if (summary.hasOfferPayments) {
    const quoteParts = [...summary.eitherWay, ...summary.ifSignedItems]
      .filter((item) => item.amount !== null)
      .map((item) => `${item.label} ($${Math.round(item.amount!).toLocaleString()})`)
    return {
      docValue: summary.ifSigned,
      paidEitherWay: summary.paidEitherWay,
      conditionalAdded: summary.conditionalAdded,
      ifSigned: summary.ifSigned,
      owedAnywayTotal: summary.owedAnywayTotal,
      hasOfferPayments: true,
      hasConditionalSplit: summary.conditionalAdded > 0,
      quote: quoteParts.length > 0 ? quoteParts.join(' + ') : (offerFacts[0]?.quote ?? null),
      where: fallbackWhere,
      source: fallbackSource,
    }
  }
  if (summary.hasOwedAnyway) {
    const rawOffer = offerFacts[0] ? parseMoney(String(offerFacts[0].value)) : null
    if (rawOffer !== null && Math.abs(rawOffer - summary.owedAnywayTotal) <= 1) {
      return {
        docValue: 0,
        paidEitherWay: 0,
        conditionalAdded: 0,
        ifSigned: 0,
        owedAnywayTotal: summary.owedAnywayTotal,
        hasOfferPayments: false,
        hasConditionalSplit: false,
        quote: offerFacts[0]?.quote ?? null,
        where: fallbackWhere,
        source: fallbackSource,
      }
    }
  }
  return null
}

function formatOfferBreakdownDisplay(b: OfferPaymentBreakdown, country: Country, suffix?: string): string {
  const base = `${fmtMoney(b.paidEitherWay, country)} paid either way · ${fmtMoney(b.conditionalAdded, country)} conditional on signing · ${fmtMoney(b.ifSigned, country)} total if signed`
  return suffix ? `${base} ${suffix}` : base
}

/** Lazily creates the stored record for a row (mirrors rec() in the prototype). */
export function rec(ctx: CheckCtx, key: string): CheckRowState {
  const d = defFor(ctx, key)
  if (!d) throw new Error(`Unknown check row: ${key}`)
  if (!ctx.check.rows[key]) {
    if (key === 'offer_amount') {
      const payOffer = offerFactFromPayments(ctx)
      if (payOffer) {
        ctx.check.rows[key] = {
          value: null,
          source: payOffer.source,
          status: null,
          doc_value: payOffer.docValue,
          user_value: null,
          quote: payOffer.quote,
          where: sourceLine(ctx, payOffer.source, payOffer.where),
        }
        return ctx.check.rows[key]
      }
    }
    const f = d.source === 'answers' ? null : factFor(ctx, d)
    ctx.check.rows[key] = {
      value: null,
      source: d.source === 'answers' ? 'answers' : ((f?.document as RowSource) || d.source),
      status: null,
      doc_value: d.source === 'answers' ? null : f ? normalizeDoc(ctx, d, String(f.value)) : null,
      user_value: null,
      quote: f?.quote || null,
      where: d.source === 'answers' ? 'From your answers' : sourceLine(ctx, f?.document || d.source, f?.where),
    }
  } else if (key === 'offer_amount' && !ctx.check.rows[key].status) {
    const payOffer = offerFactFromPayments(ctx)
    if (payOffer && ctx.check.rows[key].doc_value !== payOffer.docValue) {
      ctx.check.rows[key].doc_value = payOffer.docValue
      ctx.check.rows[key].quote = payOffer.quote
    }
  } else if (key === 'non_compete' && !ctx.check.rows[key].status) {
    const ncFact = extractedNonCompeteFact(ctx)
    const nextDocVal = ncFact ? normNonCompete(String(ncFact.value)) : null
    if (nextDocVal) {
      ctx.check.rows[key].doc_value = nextDocVal
      ctx.check.rows[key].source = (ncFact?.document as RowSource) || ctx.check.rows[key].source
      ctx.check.rows[key].quote = ncFact?.quote || null
      ctx.check.rows[key].where = sourceLine(ctx, ncFact?.document || ctx.check.rows[key].source, ncFact?.where)
    } else {
      ctx.check.rows[key].doc_value = null
      ctx.check.rows[key].quote = null
    }
  }
  return ctx.check.rows[key]
}

function current(ctx: CheckCtx, d: RowDef): unknown {
  const o = rec(ctx, d.key)
  if (o.status) return o.value
  return d.source === 'answers' ? (d.fromAnswers ? d.fromAnswers(ctx.answers) : null) : o.doc_value
}

export function needsAck(o: CheckRowState) {
  return o.status === 'corrected' && !o.change_ack
}
function counted(o: CheckRowState) {
  return !!o.status && !needsAck(o)
}

function optionsOf(ctx: CheckCtx, d: RowDef): Opt[] | undefined {
  return typeof d.options === 'function' ? d.options(ctx) : d.options
}

export function display(ctx: CheckCtx, d: RowDef, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'Not answered'
  const typed = typeof v === 'number' || /^\d{4}-\d{2}-\d{2}$/.test(String(v)) || !!optionsOf(ctx, d)?.some((o) => o[0] === v)
  if (d.display && typed) return d.display(v, ctx)
  if (d.type === 'money' && typeof v === 'number') return fmtMoney(v, ctx.country)
  // Round 6 #6: dates read in full, e.g. "December 21, 2026".
  if (d.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(v))) return fmtLongDate(v)
  if (d.type === 'weeks' && typeof v === 'number') return `${fmtWeeksDisplay(v)} weeks`
  if (d.type === 'days' && typeof v === 'number') return `${v} days`
  if (d.type === 'choice') {
    const o = optionsOf(ctx, d)?.find((x) => x[0] === v)
    if (o) return o[1]
    return CHOICE_TXT[String(v)] || String(v)
  }
  return String(v)
}

/** Coerce a value sent by a client to the row's type. Throws on invalid input. */
export function coerce(ctx: CheckCtx, key: string, v: unknown): unknown {
  const d = defFor(ctx, key)
  if (!d) throw new Error(`Unknown check row: ${key}`)
  if (v === null || v === undefined || v === '') throw new Error('A value is required')
  if (key === 'years') {
    const parsed = parseDurationInput(v, { preserveLegacyDecimal: true })
    if (!parsed) throw new Error('Enter valid years (0–70) and months (0–11)')
    if (parsed.hasExplicitMonths) {
      ctx.answers.yearsWhole = parsed.years
      ctx.answers.months = parsed.months
      ctx.answers.yearsText = parsed.text
    } else if (parsed.isLegacyDecimal) {
      delete ctx.answers.yearsWhole
      delete ctx.answers.months
      ctx.answers.yearsText = formatLegacyDecimalDuration(parsed.decimalYears, 'long')
    }
    return parsed.decimalYears
  }
  switch (d.type) {
    case 'money': { const n = parseMoney(v) ?? num(v); if (n == null || n < 0) throw new Error('Enter an amount in dollars'); return n }
    case 'weeks': { const n = parseWeeks(v); if (n == null || n < 0 || n > 200) throw new Error('Enter a number of weeks'); return n }
    case 'days': { const n = parseDays(v); if (n == null || n < 0 || n > 3650) throw new Error('Enter a number of days'); return n }
    case 'number': { const n = num(v); if (n == null || n < 0 || n > 150) throw new Error('Enter a number'); return n }
    case 'date': { const s = parseDate(v); if (!s) throw new Error('Enter a date as YYYY-MM-DD'); return s }
    case 'choice': {
      const opts = optionsOf(ctx, d) || []
      const hit = opts.find((o) => o[0] === v || o[1] === v)
      if (!hit) throw new Error(`Choose one of: ${opts.map((o) => o[0]).join(', ')}`)
      return hit[0]
    }
    default: { const s = String(v).trim(); if (!s || s.length > 300) throw new Error('Enter some text (max 300 characters)'); return s }
  }
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' || typeof b === 'number') return num(a) !== null && num(a) === num(b)
  return String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
}

const NON_ANNUAL_RATE_RE = /\b(per\s*hour|\/\s*h(?:ou)?r|hourly|per\s*week|\/\s*wk|weekly|per\s*month|\/\s*mo|monthly|bi-?weekly|semi-?monthly|per\s*day|daily)\b/i
const ANNUAL_RATE_RE = /\b(per\s*year|per\s*annum|\/\s*y(?:ea)?r|a\s*year|annual(?:ly)?|base\s*salary|salary)\b/i

function parseAgeFactValue(raw: unknown): number | null {
  if (typeof raw === 'number') {
    const r = Math.round(raw)
    return Number.isFinite(r) && r >= 16 && r <= 100 ? r : null
  }
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null
  if (/^\d{2,3}$/.test(s)) {
    const n = parseInt(s, 10)
    return n >= 16 && n <= 100 ? n : null
  }
  const m = s.match(/\bage\s*(?:is|:|=)?\s*(\d{2})\b/i) || s.match(/\b(\d{2})\s*(?:years?\s*old|yrs?\s*old|y\.?o\.?)\b/i) || s.match(/^(\d{2})\b/)
  if (m) {
    const n = parseInt(m[1], 10)
    return n >= 16 && n <= 100 ? n : null
  }
  return null
}

function parseAnnualPayFactValue(raw: unknown, quote?: unknown): number | null {
  const q = typeof quote === 'string' ? quote.trim() : ''
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null
    // Round 6 #2: a bare number takes the period written next to it in the quote ("$900 per week").
    // Pay that already says yearly, or has no period, is never multiplied.
    const p = periodNearAmount(q, raw)
    return p && p !== 'year' ? toYearly(raw, p) : raw
  }
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null
  // Round 5 #9 / Round 6 #2: tag the pay with its period and convert to a yearly figure once.
  // The period comes from the unit next to the amount; "paid weekly" (pay frequency) is not a rate.
  const sRate = stripPayFrequency(s)
  if (!ANNUAL_RATE_RE.test(sRate)) {
    const dm = s.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|thousand)?/i)
    const amount = dm ? parseFloat(dm[1].replace(/,/g, '')) * (dm[2] ? 1000 : 1) : null
    const period = NON_ANNUAL_RATE_RE.test(sRate) ? detectPeriod(sRate) : periodNearAmount(q, amount)
    if (period && period !== 'year') {
      if (amount === null || !Number.isFinite(amount)) return null
      const annual = toYearly(amount, period)
      return Number.isFinite(annual) && annual > 0 ? annual : null
    }
    if (NON_ANNUAL_RATE_RE.test(sRate)) return null
  }
  const matches = Array.from(s.matchAll(/\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k|thousand)?/gi))
  // Round 7 #5: with two figures ("$182,000 per annum ($3,500 per week)") the one written as yearly is the pay.
  if (matches.length > 1) {
    for (const mm of matches) {
      const v = Math.round(parseFloat(mm[1].replace(/,/g, '')) * (mm[2] ? 1000 : 1) * 100) / 100
      if (Number.isFinite(v) && v > 0 && periodNearAmount(s, v) === 'year') return v
    }
  }
  if (matches.length > 0) {
    const last = matches[matches.length - 1]
    const val = Math.round(parseFloat(last[1].replace(/,/g, '')) * (last[2] ? 1000 : 1) * 100) / 100
    if (Number.isFinite(val) && val > 0) {
      if (!ANNUAL_RATE_RE.test(s) && val < 1000) return null
      return val
    }
  }
  const plain = s.match(/^\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*(k)?\s*$/i)
  if (plain) {
    const val = parseFloat(plain[1].replace(/,/g, '')) * (plain[2] ? 1000 : 1)
    return Number.isFinite(val) && val >= 1000 ? val : null
  }
  return null
}

function docFactPriority(doc: string): number {
  if (doc === 'letter' || doc === 'agreement') return 0
  if (doc === 'contract') return 1
  return 2
}

function resolvedLastDayIso(ctx: CheckCtx): string | null {
  const raw =
    confirmedValue(ctx, 'last_day') ??
    ctx.check.rows?.last_day?.doc_value ??
    docValue(ctx, 'last_day') ??
    ctx.answers?.last_day
  return parseDate(raw)
}

function parseExactAgeValue(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 16 && raw <= 100 ? raw : null
  }
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null
  if (/^\d{2,3}(?:\.\d+)?$/.test(s)) {
    const n = parseFloat(s)
    return Number.isFinite(n) && n >= 16 && n <= 100 ? n : null
  }
  return parseAgeFactValue(raw)
}

export function extractedAgeFact(ctx: CheckCtx): { value: number; document: string; quote: string | null; where: string | null } | null {
  const facts = ctx.callA?.facts || []
  const lastDayIso = resolvedLastDayIso(ctx)
  if (lastDayIso) {
    const dobFacts = facts
      .filter((f) => f.key === 'date_of_birth' && f.value !== null && f.value !== undefined && String(f.value).trim() !== '')
      .sort((a, b) => docFactPriority(a.document) - docFactPriority(b.document))
    for (const f of dobFacts) {
      const calculated = calculateAgeOnDate(f.value, lastDayIso)
      if (calculated !== null) {
        return { value: calculated, document: f.document, quote: f.quote || null, where: f.where || null }
      }
    }
  }
  const direct = facts
    .filter((f) => (f.key === 'age_stated' || f.key === 'age') && f.value !== null && f.value !== undefined && String(f.value).trim() !== '')
    .sort((a, b) => docFactPriority(a.document) - docFactPriority(b.document))
  for (const f of direct) {
    const n = parseAgeFactValue(f.value)
    if (n !== null) return { value: n, document: f.document, quote: f.quote || null, where: f.where || null }
  }
  for (const f of facts.filter((x) => x.key === 'other')) {
    const text = [f.value, f.quote].filter(Boolean).map(String).join(' ')
    const m = text.match(/\bage\s*(?:is|:|=)?\s*(\d{2})\b|\(\s*age\s+(\d{2})\s*\)/i)
    if (m) {
      const n = parseInt(m[1] || m[2], 10)
      if (n >= 16 && n <= 100) return { value: n, document: f.document, quote: f.quote || null, where: f.where || null }
    }
  }
  return null
}

export function extractedAnnualPayFact(ctx: CheckCtx): { value: number; document: string; quote: string | null; where: string | null } | null {
  const facts = ctx.callA?.facts || []
  const rank = (k: string) => (k === 'annual_pay' || k === 'base_salary' || k === 'salary' || k === 'pay' ? 0 : k === 'pay_rate' ? 1 : 9)
  const candidates = facts
    .filter((f) => rank(f.key) < 9 && f.value !== null && f.value !== undefined && String(f.value).trim() !== '')
    .sort((a, b) => rank(a.key) - rank(b.key) || docFactPriority(a.document) - docFactPriority(b.document))
  for (const f of candidates) {
    const n = parseAnnualPayFactValue(f.value, f.quote)
    if (n !== null) return { value: n, document: f.document, quote: f.quote || null, where: f.where || null }
  }
  for (const f of facts.filter((x) => x.key === 'other')) {
    const text = [f.value, f.quote].filter(Boolean).map(String).join(' ')
    const m = text.match(/(?:annual\s+(?:base\s+)?salary|base\s+salary)\s*(?:of|:)?\s*\$\s*([0-9][0-9,]*(?:\.[0-9]+)?)/i)
    if (m) {
      const n = parseFloat(m[1].replace(/,/g, ''))
      if (Number.isFinite(n) && n >= 1000) return { value: n, document: f.document, quote: f.quote || null, where: f.where || null }
    }
  }
  return null
}

// ---------------------------------------------------------------------------
// conflicts ("Check these first") and missing ("We need one more number")
// ---------------------------------------------------------------------------
export interface OfferPaymentBreakdown {
  paidEitherWay: number
  conditionalAdded: number
  ifSigned: number
  owedAnywayTotal: number
  hasOfferPayments: boolean
  hasConditionalSplit: boolean
  isUserOverride?: boolean
}

export interface ConflictCard {
  key: string
  title: string
  lead: string
  document: { value: unknown; display: string; quote: string | null; where: string | null; label: string; offerBreakdown?: OfferPaymentBreakdown | null }
  answers: { value: unknown; display: string; label: string }
}

export function conflicts(ctx: CheckCtx): ConflictCard[] {
  const out: ConflictCard[] = []
  const dismissed = new Set(ctx.check.dismissed || [])
  for (const d of rowDefs(ctx.country)) {
    if (!d.told || !rowVisible(ctx, d) || noContractRow(ctx, d)) continue
    const o = rec(ctx, d.key)
    if (o.status || dismissed.has(d.key) || o.doc_value === null || o.doc_value === undefined) continue
    const told = d.told(ctx.answers)
    if (!told) continue
    const payOffer = d.key === 'offer_amount' ? offerFactFromPayments(ctx) : null
    const baseOk = d.match ? d.match(told.v, o.doc_value) : told.v === o.doc_value
    const matchesGuaranteed = Boolean(payOffer?.hasOfferPayments && payOffer.paidEitherWay > 0 && Math.abs(Number(told.v) - payOffer.paidEitherWay) < 1)
    if (baseOk || matchesGuaranteed) continue
    const w = docWord(ctx, String(o.source))
    let lead = `Your ${w} and your answers don't match.`
    if (d.key === 'offer_amount') lead = `Your ${w} and your answers give different amounts.`
    if (d.key === 'min_only_clause') lead = told.v === 'no' ? "You told us your contract doesn't limit you. Your contract seems to." : "You weren't sure. Your contract seems to."
    const offerBreakdown: OfferPaymentBreakdown | null = payOffer
      ? {
          paidEitherWay: payOffer.paidEitherWay,
          conditionalAdded: payOffer.conditionalAdded,
          ifSigned: payOffer.ifSigned,
          owedAnywayTotal: payOffer.owedAnywayTotal,
          hasOfferPayments: payOffer.hasOfferPayments,
          hasConditionalSplit: payOffer.hasConditionalSplit,
          isUserOverride: false,
        }
      : null
    const docDisplayStr =
      offerBreakdown?.hasConditionalSplit
        ? formatOfferBreakdownDisplay(offerBreakdown, ctx.country)
        : display(ctx, d, o.doc_value)
    out.push({
      key: d.key, title: d.label, lead,
      document: {
        value: o.doc_value,
        display: docDisplayStr,
        quote: o.quote,
        where: o.where,
        label: `Your ${w} says`,
        ...(offerBreakdown ? { offerBreakdown } : {}),
      },
      answers: { value: told.v, display: told.t, label: 'You told us' },
    })
  }
    // Inter-document conflict detection (when letter and contract differ on the same fact)
  for (const d of rowDefs(ctx.country)) {
    if (d.key === 'non_compete' || d.source === 'answers' || !rowVisible(ctx, d) || noContractRow(ctx, d) || dismissed.has(d.key) || out.some((x) => x.key === d.key)) continue
    const docFacts = (ctx.callA?.facts || []).filter(
      (f) => f.key === d.key && f.value !== null && f.value !== undefined && String(f.value).trim() !== ''
    )
    if (docFacts.length > 1) {
      const fLetter = docFacts.find((f) => f.document === 'letter')
      const fContract = docFacts.find((f) => f.document === 'contract' || f.document === 'agreement')
      if (fLetter && fContract) {
        const vLetter = normalizeDoc(ctx, d, String(fLetter.value))
        const vContract = normalizeDoc(ctx, d, String(fContract.value))
        if (vLetter !== null && vContract !== null && !sameValue(vLetter, vContract)) {
          const o = rec(ctx, d.key)
          if (!o.status) {
            const cWord = docWord(ctx, fContract.document)
            out.push({
              key: d.key,
              title: d.label,
              lead: `Your letter and your ${cWord} give different values. Which is right?`,
              document: {
                value: vLetter,
                display: display(ctx, d, vLetter),
                quote: fLetter.quote || null,
                where: fLetter.where || null,
                label: 'Your letter says',
              },
              answers: {
                value: vContract,
                display: display(ctx, d, vContract),
                label: `Your ${cWord} says`,
              },
            })
          }
        }
      }
    }
  }

  // Age mismatch (typed answer vs document-extracted age / DOB on last working day)
  if (!dismissed.has('age')) {
    const ageRow = rec(ctx, 'age')
    const typedAge = parseExactAgeValue(ctx.answers.age)
    const docAge = extractedAgeFact(ctx)
    if (!ageRow.status && typedAge !== null && docAge !== null && Math.abs(typedAge - docAge.value) >= 1) {
      const w = docWord(ctx, docAge.document)
      out.push({
        key: 'age',
        title: 'Your age',
        lead: `What you told us and what your ${w} says are different. Which is right?`,
        document: {
          value: docAge.value,
          display: String(docAge.value),
          quote: docAge.quote,
          where: docAge.where ? sourceLine(ctx, docAge.document, docAge.where) : `Your ${w}`,
          label: `What your ${w} says`,
        },
        answers: {
          value: typedAge,
          display: String(typedAge),
          label: 'What you told us',
        },
      })
    }
  }

  // Annual pay mismatch (typed salary vs document-extracted annual pay, > 2% tolerance)
  if (!dismissed.has('pay')) {
    const payRow = rec(ctx, 'pay')
    const rawAnsPay = ctx.answers.salary ?? (typeof ctx.answers.pay === 'number' || typeof ctx.answers.pay === 'string' ? ctx.answers.pay : null)
    const typedPay = num(rawAnsPay)
    const docPay = extractedAnnualPayFact(ctx)
    if (
      !payRow.status &&
      typedPay !== null &&
      docPay !== null &&
      Math.abs(typedPay - docPay.value) > 0.02 * Math.max(Math.abs(typedPay), Math.abs(docPay.value)) &&
      // Round 6 #2: when the document figure is ~52x / 26x / 12x / 2080x smaller than the yearly pay the
      // person typed, it is the same pay in a shorter period (e.g. PEI $900 a week), not a mismatch.
      // If the person's figure is the smaller one, the card still shows so they can pick.
      !(typedPay > docPay.value && samePayDifferentPeriod(typedPay, docPay.value))
    ) {
      const w = docWord(ctx, docPay.document)
      out.push({
        key: 'pay',
        title: 'Your yearly pay',
        lead: `What you told us and what your ${w} says are different. Which is right?`,
        document: {
          value: docPay.value,
          // Round 6 #2: show the yearly figure and the weekly figure, e.g. "$182,000 a year ($3,500 a week)".
          display: `${fmtMoney(docPay.value, ctx.country)} a year (${fmtMoney(Math.round(docPay.value / 52), ctx.country)} a week)`,
          quote: docPay.quote,
          where: docPay.where ? sourceLine(ctx, docPay.document, docPay.where) : `Your ${w}`,
          label: `What your ${w} says`,
        },
        answers: {
          value: typedPay,
          display: fmtMoney(typedPay, ctx.country),
          label: 'What you told us',
        },
      })
    }
  }

  // Hire / contract start date vs years on the job (Canada and US)
  if (!dismissed.has('years')) {
    const start = rec(ctx, 'contract_start')
    const yrs = rec(ctx, 'years')
    const a = ctx.answers || {}
    let userYears: number | null = null
    if (hasExplicitYearsMonthsMeta(a)) {
      const yInt = parseValidWholeInt(a.yearsWhole)
      const mEmpty = a.months === '' || a.months === null || a.months === undefined
      const mInt = mEmpty ? (yInt !== null ? 0 : null) : parseValidWholeInt(a.months)
      if (yInt !== null || (mInt !== null && mInt >= 0 && mInt <= 11)) {
        userYears = toDecimalYears(yInt ?? 0, mInt ?? 0)
      }
    }
    if (userYears === null && a.years !== undefined && a.years !== null && a.years !== '') {
      userYears = parseDurationInput(a.years, { preserveLegacyDecimal: true })?.decimalYears ?? num(a.years)
    }

    const startDocVal = confirmedValue(ctx, 'contract_start') ?? (start.status ? start.value : start.doc_value)
    const hireConfirmed = confirmedValue(ctx, 'hire_date')
    const dateFacts = (ctx.callA?.facts || [])
      .filter((f) => (f.key === 'contract_start' || f.key === 'hire_date') && f.value != null && String(f.value).trim() !== '')
      .sort((f1, f2) => docFactPriority(f1.document) - docFactPriority(f2.document))
    const bestStartFact = dateFacts.find((f) => Boolean(parseDate(String(f.value)))) || null
    const startIso =
      (startDocVal != null ? parseDate(String(startDocVal)) : null) ||
      (hireConfirmed != null ? parseDate(String(hireConfirmed)) : null) ||
      (bestStartFact ? parseDate(String(bestStartFact.value)) : null)

    const lastRow = rec(ctx, 'last_day')
    const lastDayRaw =
      confirmedValue(ctx, 'last_day') ??
      (lastRow.status ? lastRow.value : lastRow.doc_value) ??
      docValue(ctx, 'last_day')
    const lastIso = lastDayRaw != null ? parseDate(String(lastDayRaw)) : null

    const dy = startIso && lastIso ? yearsBetweenStrict(startIso, lastIso) : null
    if (userYears !== null && dy !== null && !yrs.status && Math.abs(userYears - dy) >= 0.5) {
      const docYears = Math.round(dy * 10) / 10
      const docParts = decimalToYearsAndMonths(dy)
      const docDisplay = `About ${formatDuration(docParts.years, docParts.months)}`
      const isAns = a.years !== undefined && Math.abs(userYears - Number(a.years)) < 0.0005
      const ansDisplay = isAns
        ? (formatDurationForMeta(userYears, a, 'long') || `About ${userYears} years`)
        : (formatDurationValue(userYears, undefined, undefined, 'long') || `About ${userYears} years`)
      const startSourceDoc = bestStartFact?.document || start.source || 'contract'
      const srcWord = docWord(ctx, String(startSourceDoc))
      out.push({
        key: 'years',
        title: 'Years on the job',
        lead: `Your ${srcWord}'s start date doesn't match the years you gave us.`,
        document: {
          value: docYears,
          display: docDisplay,
          quote: start.quote || bestStartFact?.quote || null,
          where: start.where || bestStartFact?.where || null,
          label: `Your ${srcWord} says`,
        },
        answers: { value: userYears, display: ansDisplay, label: 'You told us' },
      })
    }
  }
  return out
}

export function missingCards(ctx: CheckCtx) {
  return rowDefs(ctx.country)
    .filter((d) => d.ask && rowVisible(ctx, d))
    .filter((d) => { const o = rec(ctx, d.key); return (o.doc_value === null || o.doc_value === undefined) && !o.status })
    .filter((d) => !(noContractRow(ctx, d) && d.key !== 'bonus_amount'))
    .map((d) => ({
      key: d.key, label: d.label, question: d.ask!, type: d.type, options: optionsOf(ctx, d) || null,
      extraChoices: d.key === 'working_notice_weeks' ? [['0', 'No']] : d.key === 'bonus_amount' ? [['0', 'No bonus']] : [],
    }))
}

// ---------------------------------------------------------------------------
// page model
// ---------------------------------------------------------------------------
/** Round 7 follow-up: what an empty document row reads on the check page. */
export const NOT_IN_DOCS_TEXT = 'Not in your documents'

function tagFor(o: CheckRowState): string | null {
  if (o.status === 'corrected') return 'You changed this'
  if (o.status === 'not_in_docs') return 'Not in documents'
  if (o.status === 'not_sure') return 'Not confirmed'
  return null
}

export function changesCount(ctx: CheckCtx): number {
  return Object.values(ctx.check.rows).filter((o) => o.status === 'corrected').length
}

export function buildModel(ctx: CheckCtx) {
  const defs = rowDefsFor(ctx).filter((d) => rowVisible(ctx, d))
  const payOffer = offerFactFromPayments(ctx)
  const usPaySalary = ctx.country === 'US' ? num(ctx.answers.salary) : null
  const rows = defs.map((d) => {
    const o = rec(ctx, d.key)
    const value = current(ctx, d)
    const f = d.source === 'answers' ? null : factFor(ctx, d)
    const notAdded = noContractRow(ctx, d)
    const isCorrected = o.status === 'corrected'
    const offerBreakdown: OfferPaymentBreakdown | null =
      d.key === 'offer_amount' && payOffer
        ? {
            paidEitherWay: payOffer.paidEitherWay,
            conditionalAdded: payOffer.conditionalAdded,
            ifSigned: payOffer.ifSigned,
            owedAnywayTotal: payOffer.owedAnywayTotal,
            hasOfferPayments: payOffer.hasOfferPayments,
            hasConditionalSplit: payOffer.hasConditionalSplit,
            isUserOverride: isCorrected,
          }
        : null
    const usWeeksSuffix =
      ctx.country === 'US' && offerBreakdown?.hasConditionalSplit && usPaySalary && offerBreakdown.ifSigned > 0
        ? `(about ${Math.round(offerBreakdown.ifSigned / (usPaySalary / 52))} weeks)`
        : undefined
    const rowDisplay = notAdded
      ? 'Not added'
      : d.source !== 'answers' && !d.ask && (value === null || value === undefined || value === '')
        ? NOT_IN_DOCS_TEXT
        : offerBreakdown?.hasConditionalSplit && !isCorrected
        ? formatOfferBreakdownDisplay(offerBreakdown, ctx.country, usWeeksSuffix)
        : display(ctx, d, value)
    const rowDocDisplay =
      o.doc_value === null || o.doc_value === undefined
        ? null
        : offerBreakdown?.hasConditionalSplit
          ? formatOfferBreakdownDisplay(offerBreakdown, ctx.country)
          : display(ctx, d, o.doc_value)
    return {
      key: d.key,
      group: d.group,
      label: d.label,
      type: d.type,
      options: optionsOf(ctx, d) || null,
      source: o.source,
      sourceLine: d.source === 'answers' ? 'From your answers' : o.where,
      isDocumentRow: d.source !== 'answers',
      value: notAdded ? null : value,
      display: rowDisplay,
      docValue: o.doc_value,
      docDisplay: rowDocDisplay,
      ...(offerBreakdown ? { offerBreakdown } : {}),
      userValue: o.user_value,
      quote: o.quote,
      where: o.where,
      confidence: f?.confidence || null,
      required: rowRequired(ctx, d),
      notAdded,
      status: o.status,
      counted: counted(o),
      tag: tagFor(o),
      ask: d.ask && (o.doc_value === null || o.doc_value === undefined) ? d.ask : null,
      needsChangeAck: needsAck(o),
      changeAckText: o.status === 'corrected' ? CHANGE_ACK_TEXT : null,
      changeLine: o.status === 'corrected' && o.doc_value !== null && o.doc_value !== undefined
        ? `Your ${docWord(ctx, String(o.source))}: ${rowDocDisplay || display(ctx, d, o.doc_value)} → Your value: ${display(ctx, d, o.value)}`
        : null,
      pendingSecondLook: o.pending
        ? {
            yourValue: o.pending.value,
            yourDisplay: display(ctx, d, o.pending.value),
            ...(o.pending.second_look || {}),
            documentDisplay: o.pending.second_look?.found_value != null ? display(ctx, d, normalizeDoc(ctx, d, String(o.pending.second_look.found_value))) : null,
          }
        : null,
    }
  })
  const required = rows.filter((r) => r.required)
  const confirmed = required.filter((r) => r.counted).length
  const left = required.length - confirmed
  const nChanges = changesCount(ctx)
  const firstUnconfirmed = required.find((r) => !r.counted)?.key || null
  return {
    title: PAGE_TITLE,
    subtitle: PAGE_SUB,
    country: ctx.country,
    contractStatus: ctx.contractStatus,
    noContractNote: ctx.country === 'CA' && !contractIn(ctx) ? "You didn't add a contract, so these are left out of your report." : null,
    counter: { confirmed, total: required.length, label: `${confirmed} of ${required.length} confirmed`, allSet: left === 0 },
    conflicts: conflicts(ctx),
    paymentsSummary: summarizePayments(null, overlaidPaymentItemFacts(ctx)),
    locationMismatch: detectLocationMismatch(ctx),
    missing: missingCards(ctx),
    groups: GROUPS[ctx.country]
      .map((g) => ({ ...g, rows: rows.filter((r) => r.group === g.id) }))
      .filter((g) => g.rows.length > 0),
    changes: nChanges,
    finalAgreement: {
      text: FINAL_AGREEMENT_TEXT + (nChanges ? ` This includes ${nChanges} change${nChanges === 1 ? '' : 's'} you made to what your documents say.` : ''),
      attested: !!ctx.check.attested,
      attestedAt: ctx.check.attested_at,
    },
    build: {
      enabled: left === 0 && !!ctx.check.attested,
      allRequiredConfirmed: left === 0,
      label: left === 0 ? 'Build my report (PDF) →' : `Confirm ${left} more to build your report`,
      firstUnconfirmedKey: firstUnconfirmed,
    },
  }
}

// ---------------------------------------------------------------------------
// actions
// ---------------------------------------------------------------------------
export function setRow(ctx: CheckCtx, key: string, value: unknown, status: RowStatus, opts: { user?: unknown; doc?: unknown } = {}) {
  const o = rec(ctx, key)
  o.value = value
  o.status = status
  if (opts.user !== undefined) o.user_value = opts.user
  if (opts.doc !== undefined) o.doc_value = opts.doc
  if (status === 'corrected') {
    o.change_ack = false
    o.change_ack_at = null
  } else {
    delete o.change_ack
    delete o.change_ack_at
  }
  o.pending = null
  // any change after the final agreement needs a fresh agreement
  ctx.check.attested = false
  ctx.check.attested_at = null
}

/** Round 6 #6: intake bucket codes for "days to decide" are not a number of days. */
function isDaysBucketToken(d: { type?: string }, v: unknown): boolean {
  return d.type === 'days' && typeof v === 'string' && /^(short|mid|full)$/i.test(v.trim())
}

/** Round 7 #3: mismatches the review screens show as red boxes (CanadaReviewPage / USReviewPage). */
const RED_BOX_CONFLICT_KEYS = new Set(['age', 'pay', 'offer_amount', 'years', 'contract_start', 'min_only_clause', 'advance_notice', 'non_compete'])

export function autoConfirmAll(ctx: CheckCtx, opts: { skipBlankAndFlagged?: boolean; skipPending?: boolean } = {}) {
  const defs = rowDefsFor(ctx).filter((d) => rowVisible(ctx, d))
  // Round 5 #9: the "Confirm all" button must not confirm blank rows or rows with an open mismatch.
  // Round 7 #3: only the mismatches the review screen shows as red boxes (the person must choose) are
  // skipped; other answer-vs-document differences have no box on screen and are confirmed as shown.
  const flagged = opts.skipBlankAndFlagged
    ? new Set(conflicts(ctx).map((x) => x.key).filter((k) => RED_BOX_CONFLICT_KEYS.has(k)))
    : new Set<string>()
  for (const d of defs) {
    if (noContractRow(ctx, d)) continue
    const o = rec(ctx, d.key)
    if (opts.skipPending && !o.status && o.pending) continue
    if (opts.skipBlankAndFlagged && !o.status) {
      if (flagged.has(d.key) || o.pending) continue
      let probe = current(ctx, d)
      if ((probe === null || probe === undefined || probe === '' || isPlaceholderValue(probe)) && d.told) {
        const told = d.told(ctx.answers)
        // Round 6 #6: an intake bucket code ("short" / "mid" / "full") is not a filled "days" value.
        if (told?.v !== undefined && told?.v !== null && !isDaysBucketToken(d, told.v)) probe = told.v
      }
      if (probe === null || probe === undefined || probe === '' || isPlaceholderValue(probe)) {
        // Round 7 follow-up: a document row with nothing found in the documents is saved as "Not in documents".
        // Answer rows and rows that ask the person a question still wait for the person.
        if (d.source !== 'answers' && !d.ask) setRow(ctx, d.key, null, 'not_in_docs')
        continue
      }
    }
    if (!o.status) {
      let v = current(ctx, d)
      if (v === null || v === undefined || v === '') {
        if (d.told) {
          const told = d.told(ctx.answers)
          if (told?.v !== undefined && told?.v !== null) v = told.v
        }
      }
      if (v === null || v === undefined || v === '') {
        if (d.ask) {
          v = d.key === 'working_notice_weeks' ? 0 : d.key === 'bonus_amount' ? 0 : '0'
        } else {
          v = d.type === 'money' ? 0 : d.type === 'choice' ? 'none' : 'Not mentioned'
        }
      }
      setRow(ctx, d.key, v, 'confirmed')
      if (d.source === 'answers') writeBackToAnswers(ctx, d.key, v)
    } else if (needsAck(o)) {
      o.change_ack = true
      o.change_ack_at = new Date().toISOString()
    }
  }
}

export function writeBackToAnswers(ctx: CheckCtx, key: string, value: unknown) {
  const d = defFor(ctx, key)
  if (d?.toAnswers && value !== null && value !== undefined) d.toAnswers(value, ctx.answers)
}

export function rowDef(ctx: CheckCtx, key: string) {
  const d = defFor(ctx, key)
  if (!d || !rowVisible(ctx, d)) return null
  return d
}

export function normalizeFoundValue(ctx: CheckCtx, key: string, raw: string | null): unknown {
  const d = defFor(ctx, key)
  if (!d || raw === null) return raw
  return normalizeDoc(ctx, d, raw)
}

const OPTIONAL_V08_FACT_KEYS = new Set([
  'age_stated',
  'base_salary',
  'hire_date',
  'severance_formula',
  'cobra_terms',
  'promotion_terms',
  'bonus_forfeited',
  'bonus_earned_when',
  'pto_promised',
  'confidentiality_clause',
  'repayment_clause',
  'non_disparagement',
  'arbitration',
  'effective_date',
  'group_or_individual',
  'adea_named',
  'bonus_history',
  'cause_definition',
  'commission_terms',
  'notice_date',
  'weekly_hours',
])

/** Document facts from Call A that the person confirms on the check page under another key. */
const CONFIRMED_LINK_ROW: Record<string, string> = {
  base_salary: 'pay',
  age_stated: 'age',
  hire_date: 'years',
}

/** Export for Call B: state.check -> confirmed_facts (spec section 4). */
export function exportConfirmedFacts(ctx: CheckCtx) {
  const rows: Record<string, unknown> = {}
  for (const d of rowDefsFor(ctx)) {
    if (!rowVisible(ctx, d) || noContractRow(ctx, d)) continue
    const o = ctx.check.rows[d.key]
    if (o && o.status) {
      let exportedVal = o.value
      let exportedDocVal = o.doc_value ?? null
      if (d.key === 'offer_amount' && o.status !== 'corrected') {
        const payOffer = offerFactFromPayments(ctx)
        if (payOffer) {
          exportedVal = payOffer.docValue
          exportedDocVal = payOffer.docValue
        }
      }
      rows[d.key] = {
        value: exportedVal,
        source: o.source,
        status: o.status,
        doc_value: exportedDocVal,
        user_value: o.user_value ?? null,
        quote: o.quote ?? null,
        where: o.where ?? null,
        change_ack: o.status === 'corrected' ? !!o.change_ack : undefined,
        change_ack_at: o.status === 'corrected' ? o.change_ack_at || null : undefined,
      }
    } else if (/^payment_items_\d+$/.test(d.key)) {
      const f = factFor(ctx, d)
      if (f && f.value !== null && f.value !== undefined && String(f.value).trim() !== '') {
        rows[d.key] = {
          value: f.value,
          source: f.document || d.source,
          status: 'confirmed',
          doc_value: f.value,
          user_value: null,
          quote: f.quote ?? null,
          where: f.where ?? null,
        }
      }
    }
  }
  // v0.8 Note 13: forward optional extracted facts from Call A that are not separate check-page
  // rows as confirmed rows sourced from the document, without overriding user-confirmed rows.
  for (const f of ctx.callA?.facts || []) {
    const normalizedKey = OLD_KEYS[f.key] || f.key
    if (!OPTIONAL_V08_FACT_KEYS.has(normalizedKey)) continue
    if (rows[normalizedKey] !== undefined) continue
    if (f.value === null || f.value === undefined || String(f.value).trim() === '') continue
    if (normalizedKey === 'severance_formula' && !isUsableContractSeveranceValue(f.value)) continue
    // Prompt D1 / site note 16a: the person confirmed pay, age and years on the check page (rows "pay",
    // "age", "years"). The document reading of the same item must not go out as a second "confirmed"
    // value: "value" is the CONFIRMED figure, the document's figure stays in "doc_value".
    const linkKey = CONFIRMED_LINK_ROW[normalizedKey]
    const link = linkKey ? (rows[linkKey] as Record<string, any> | undefined) : undefined
    if (link) {
      const acked = link.status === 'confirmed' || (link.status === 'corrected' && link.change_ack === true)
      if (normalizedKey === 'hire_date') {
        // A start date cannot hold the confirmed years. Forward it only when the confirmed years
        // agree with the document (under 1%); otherwise the "years" row carries both figures.
        const conf = Number(link.value)
        const doc = link.doc_value === null || link.doc_value === undefined ? NaN : Number(link.doc_value)
        const differs = Number.isFinite(conf) && Number.isFinite(doc) && Math.abs(conf - doc) >= 0.01 * Math.max(Math.abs(conf), Math.abs(doc))
        if (!acked || differs) continue
      } else {
        rows[normalizedKey] = {
          value: acked ? link.value : null,
          source: link.source,
          status: link.status,
          doc_value: f.value,
          user_value: link.user_value ?? null,
          quote: f.quote ?? null,
          where: f.where ?? null,
          change_ack: link.change_ack,
          change_ack_at: link.change_ack_at,
        }
        continue
      }
    }
    rows[normalizedKey] = {
      value: f.value,
      source: f.document || 'letter',
      status: 'confirmed',
      doc_value: f.value,
      user_value: null,
      quote: f.quote ?? null,
      where: f.where ?? null,
    }
  }
  const employee_name = confirmedValue(ctx, 'employee_name')
    || (ctx.check.rows['employee_name']?.value ? String(ctx.check.rows['employee_name'].value) : null)
    || (ctx.check.rows['employee_name']?.doc_value ? String(ctx.check.rows['employee_name'].doc_value) : null)
    || ctx.answers.name
    || ctx.answers.full_name
    || (ctx.callA?.facts?.find((f) => f.key === 'employee_name')?.value ? String(ctx.callA.facts.find((f) => f.key === 'employee_name')?.value) : null)

  const employer_name = confirmedValue(ctx, 'employer_name')
    || (ctx.check.rows['employer_name']?.value ? String(ctx.check.rows['employer_name'].value) : null)
    || (ctx.check.rows['employer_name']?.doc_value ? String(ctx.check.rows['employer_name'].doc_value) : null)
    || ctx.answers.employer
    || ctx.answers.company
    || (ctx.callA?.facts?.find((f) => f.key === 'employer_name')?.value ? String(ctx.callA.facts.find((f) => f.key === 'employer_name')?.value) : null)

  const pay_rate = confirmedValue(ctx, 'pay_rate')
    || (ctx.check.rows['pay_rate']?.value ? String(ctx.check.rows['pay_rate'].value) : null)
    || (ctx.check.rows['pay_rate']?.doc_value ? String(ctx.check.rows['pay_rate'].doc_value) : null)
    || (ctx.callA?.facts?.find((f) => f.key === 'pay_rate')?.value ? String(ctx.callA.facts.find((f) => f.key === 'pay_rate')?.value) : null)

  const document_place = confirmedValue(ctx, 'document_place')
    || (ctx.check.rows['document_place']?.value ? String(ctx.check.rows['document_place'].value) : null)
    || (ctx.check.rows['document_place']?.doc_value ? String(ctx.check.rows['document_place'].doc_value) : null)
    || (ctx.callA?.facts?.find((f) => f.key === 'document_place')?.value ? String(ctx.callA.facts.find((f) => f.key === 'document_place')?.value) : null)

  return { rows, employee_name, employer_name, pay_rate, document_place, attested: !!ctx.check.attested, attested_at: ctx.check.attested_at }
}

export interface LocationMismatch {
  detected: boolean
  documentPlace: string | null
  selectedPlace: string
  message: string | null
  documentCountry?: Country | null
  documentRegion?: string | null
}

export function detectLocationMismatch(ctx: CheckCtx): LocationMismatch {
  const docPlaceRaw = (
    confirmedValue(ctx, 'document_place')
    ?? ctx.check.rows['document_place']?.value
    ?? ctx.check.rows['document_place']?.doc_value
    ?? ctx.callA?.facts?.find((f) => f.key === 'document_place')?.value
    ?? null
  )

  const selectedPlaceName = (
    ctx.country === 'CA'
      ? (String(ctx.answers.province || '').toUpperCase() === 'FED'
          ? 'Federal (Canada Labour Code)'
          : (CA_PROVINCES[String(ctx.answers.province || '')]?.name || String(ctx.answers.province || 'Canada')))
      : String(ctx.answers.usState || ctx.answers.state || 'United States')
  )

  if (!docPlaceRaw || typeof docPlaceRaw !== 'string' || isPlaceholderValue(docPlaceRaw)) {
    return { detected: false, documentPlace: null, selectedPlace: selectedPlaceName, message: null }
  }

  const trimmed = docPlaceRaw.trim()
  const parsed = parseLocationFromText(trimmed)
  if (!parsed) {
    return { detected: false, documentPlace: trimmed, selectedPlace: selectedPlaceName, message: null }
  }

  // Country mismatch
  if (parsed.country && parsed.country !== ctx.country) {
    const placeMentioned = parsed.name || trimmed
    return {
      detected: true,
      documentPlace: placeMentioned,
      selectedPlace: selectedPlaceName,
      message: `Your documents mention ${placeMentioned}. Is ${selectedPlaceName} right?`,
      documentCountry: parsed.country,
      documentRegion: parsed.name || null,
    }
  }

  // Same country, check province or state mismatch
  if (parsed.name) {
    let matches = false
    if (ctx.country === 'CA') {
      const selectedProv = String(ctx.answers.province || '').toUpperCase()
      const selName = CA_PROVINCES[selectedProv]?.name?.toLowerCase() || ''
      matches = Boolean(
        parsed.name.toLowerCase() === selName ||
        (parsed.code && parsed.code === 'CA-' + selectedProv)
      )
    } else {
      const selectedState = String(ctx.answers.usState || ctx.answers.state || '').toLowerCase()
      const selCode = selectedState ? normalizeCode(selectedState, 'US') : null
      const selStateName = selCode ? US_STATES[selCode.slice(3)]?.toLowerCase() || selectedState : selectedState
      matches = Boolean(
        parsed.name.toLowerCase() === selStateName ||
        parsed.name.toLowerCase() === selectedState
      )
    }

    if (!matches) {
      return {
        detected: true,
        documentPlace: parsed.name,
        selectedPlace: selectedPlaceName,
        message: `Your documents mention ${parsed.name}. Is ${selectedPlaceName} right?`,
        documentCountry: parsed.country,
        documentRegion: parsed.name,
      }
    }
  }

  return { detected: false, documentPlace: trimmed, selectedPlace: selectedPlaceName, message: null }
}


/** Confirmed (or acknowledged-corrected) value of a row, for the rules engine. */
export function confirmedValue(ctx: CheckCtx, key: string): unknown {
  const o = ctx.check.rows[key]
  if (!o || !o.status) return null
  if (o.status === 'confirmed') return o.value
  if (o.status === 'corrected') return o.change_ack ? o.value : null
  return null
}
