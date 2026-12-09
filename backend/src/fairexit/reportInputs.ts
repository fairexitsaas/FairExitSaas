/**
 * Builds the Call B input exactly as prompt v0.6 lists it:
 *   jurisdiction, answers, contract, call_a, confirmed_facts, minimum, range, region_rules, sources
 *
 * minimum and range come from the rules engine (never from the model). Rule 15 (notice already
 * worked) and rule 16 (regular bonus counts for the range only) are applied here so the numbers
 * the model receives are already right.
 */
import { buildJurisdiction, codeFromAnswers, normalizeCode, Jurisdiction } from './jurisdictions'
import { estimate, marketAdjust, getRule, RULES_VERSION, TableRow } from './severanceRules'
import { regionRulesFor, sourcesFor, latestCheckedDate } from './regionData'
import { CheckCtx, confirmedValue, exportConfirmedFacts, isGroupLayoff, ROLE_OPTIONS, resolveRoleOption } from './checkPage'
import { engineInputs } from './freeCheck'
import type { CaseRow } from './types'
import { fmtMoney, parseDate, parseWeeks, resolveValidTimeZone, yearsBetween } from './values'
import { resolveOfferAndPayments, overlayConfirmedPaymentRows } from './payments'
import { formatDurationForMeta, formatDurationValue } from './duration'

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[$,\s]/g, ''))
  return Number.isFinite(n) ? n : null
}

const SIMILAR_JOBS: Record<string, string> = { easy: 'many similar jobs nearby', mid: 'some similar jobs nearby', hard: 'few similar jobs nearby' }
const ENDED: Record<string, string> = {
  layoff: 'laid off, no cause', cause: 'for cause', constructive: 'forced out', templayoff: 'temporary layoff', mass: 'part of a big layoff (50+)', closure: 'whole site closed',
}

function tableText(table: TableRow[] | undefined): string {
  if (!table || !table.length) return ''
  return table.map((r) => `${r.minYears}+ years: ${r.weeks} week${r.weeks === 1 ? '' : 's'}`).join('; ')
}

/** Jurisdiction after the check page (the person may have corrected their province or state). */
export function finalJurisdiction(c: CaseRow, ctx: CheckCtx): Jurisdiction | null {
  const a = { ...c.answers }
  if (c.country === 'CA') {
    const p = confirmedValue(ctx, 'province')
    if (p) a.province = p
  } else {
    const s = confirmedValue(ctx, 'state')
    if (s) a.usState = s
  }
  const code = codeFromAnswers(c.country, a) || normalizeCode(c.jurisdiction_code || '')
  return code ? buildJurisdiction(code) : null
}

function confirmedDocYears(ctx: CheckCtx): number | null {
  const startRaw =
    confirmedValue(ctx, 'contract_start') ??
    confirmedValue(ctx, 'hire_date')
  const startIso = startRaw ? parseDate(startRaw) : null
  if (!startIso) return null
  const lastRaw = confirmedValue(ctx, 'last_day')
  const lastIso = lastRaw ? parseDate(lastRaw) : null
  if (!lastIso && ctx.check?.rows?.['last_day']?.status !== 'not_in_docs') return null
  const dy = yearsBetween(startIso, lastIso)
  if (!Number.isFinite(dy) || dy <= 0) return null
  return Math.round(dy * 10) / 10
}

function normalizeSignedYet(a: Record<string, any>): 'yes' | 'no' | null {
  const candidates = [a.signed_yet, a.signedYet, a.signed, a.already_signed]
  const raw = candidates.find((v) => v !== undefined && v !== null && String(v).trim() !== '')
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw === 'boolean') return raw ? 'yes' : 'no'
  const s = String(raw).trim().toLowerCase()
  if (!s) return null
  if (s === 'yes' || s === 'true' || s === 'yes, already signed') return 'yes'
  if (s === 'no' || s === 'false' || s === 'not yet' || s === 'no, not yet') return 'no'
  return null
}

/** The answers object the prompt describes, in plain keys, plus the raw free-check state. */
export function answersForPrompt(c: CaseRow, j: Jurisdiction, ctx?: CheckCtx) {
  const a = c.answers || {}
  const confirmedAge = ctx ? num(confirmedValue(ctx, 'age')) : null
  const confirmedPay = ctx ? num(confirmedValue(ctx, 'pay')) : null
  const confirmedYears = ctx ? (num(confirmedValue(ctx, 'years')) ?? confirmedDocYears(ctx)) : null
  const confirmedRoleRaw = ctx ? confirmedValue(ctx, 'role') : null
  const resolvedRole = confirmedRoleRaw
    ? resolveRoleOption({ roleLabel: confirmedRoleRaw, role: confirmedRoleRaw }) || resolveRoleOption(a)
    : resolveRoleOption(a)
  const role = resolvedRole?.label || a.roleLabel || null
  const roleKey = resolvedRole?.key || a.roleKey || null
  const roleFactor = resolvedRole?.factor ?? num(a.roleFactor ?? a.roleF) ?? null
  const extras = Object.entries((c.country === 'US' ? a.comp : a.pay) || {}).filter(([, v]) => !!v).map(([k]) => k)
  const confirmedRows = ctx ? exportConfirmedFacts(ctx).rows : {}
  const allFacts = (ctx?.callA?.facts?.length ? ctx.callA.facts : c.call_a?.facts) || []
  const resolvedOffer = resolveOfferAndPayments({
    confirmedOfferRow: (confirmedRows as Record<string, any>).offer_amount,
    callAFacts: overlayConfirmedPaymentRows(allFacts, confirmedRows as Record<string, any>),
    fallbackAnswerOffer: a.offer,
  })
  const yearsVal = confirmedYears ?? num(a.years)
  const matchesAnswersYears = yearsVal != null && a.years != null && Math.abs(yearsVal - Number(a.years)) < 0.0005
  const yearsText = yearsVal != null
    ? (matchesAnswersYears ? formatDurationForMeta(yearsVal, a, 'long') : formatDurationValue(yearsVal, undefined, undefined, 'long'))
    : null
  const confStr = (k: string) => {
    if (!ctx) return null
    const v = confirmedValue(ctx, k)
    return v != null && String(v).trim() !== '' ? String(v).trim() : null
  }
  const confEnded = confStr('ended') || a.reason || a.ended
  const confSignBy = confStr('sign_by') || a.sign_by || null
  const confLastDay = confStr('last_day') || a.last_day || null
  const usGroupOk = isGroupLayoff(a)
  return {
    [j.words.region]: j.name,
    age: confirmedAge ?? num(a.age),
    years: yearsVal,
    ...(yearsText ? { years_text: yearsText } : {}),
    pay: confirmedPay ?? num(a.salary ?? a.pay),
    offer: resolvedOffer.offerAmount ?? num(a.offer),
    ...(resolvedOffer.payments.hasAnyPayments
      ? {
          paid_either_way: resolvedOffer.paidEitherWay,
          if_signed: resolvedOffer.ifSigned,
          owed_anyway_total: resolvedOffer.owedAnywayTotal,
        }
      : {}),
    pay_extras: extras,
    role,
    ...(roleKey ? { role_key: roleKey } : {}),
    ...(roleFactor != null ? { role_factor: roleFactor } : {}),
    union: a.union || null,
    employer_size: c.country === 'US' ? a.empsize || null : a.payroll ? `payroll over $2.5M: ${a.payroll}` : null,
    how_it_ended: ENDED[String(confEnded)] || confEnded || null,
    signed_yet: normalizeSignedYet(a),
    similar_jobs: SIMILAR_JOBS[String(a.market)] || a.market || null,
    federal: c.country === 'CA' ? a.federal || 'no' : undefined,
    ...(confSignBy ? { sign_by: confSignBy } : {}),
    ...(confLastDay ? { last_day: confLastDay } : {}),
    ...(c.country === 'US'
      ? {
          others_laid_off: usGroupOk ? (a.others || null) : (a.others === 'me' ? 'me' : null),
          advance_notice: confStr('advance_notice') ?? a.notice ?? null,
          release: confStr('release_required') ?? a.release ?? null,
          days_to_decide: confStr('days_to_decide') ?? a.deadline ?? null,
          told_to_see_attorney: confStr('attorney_line') ?? a.advise ?? null,
          age_list: usGroupOk ? (confStr('age_list') ?? a.list ?? null) : null,
          take_back: confStr('take_back') ?? a.revoke ?? null,
          non_compete: confStr('non_compete') ?? a.nc ?? null,
          promised_in_writing: a.promise || null,
        }
      : {
          contract_clause: confStr('min_only_clause') ?? a.clause ?? null,
          contract_history: a.contract || null,
          reemployed: a.reemployed || null,
          red_flag: a.redflag || null,
          ...(confStr('working_notice_weeks') ? { working_notice_weeks: num(confStr('working_notice_weeks')) } : {}),
          ...(confStr('notice_weeks') ? { notice_weeks: num(confStr('notice_weeks')) } : {}),
        }),
    raw: a,
  }
}

export function buildMinimumAndRange(c: CaseRow, ctx: CheckCtx, j: Jurisdiction) {
  const base = engineInputs(c.answers)
  const years = num(confirmedValue(ctx, 'years')) ?? confirmedDocYears(ctx) ?? base.years
  const age = num(confirmedValue(ctx, 'age')) ?? base.age
  const salary = num(confirmedValue(ctx, 'pay')) ?? base.salary
  const confirmedRoleRaw = confirmedValue(ctx, 'role')
  const confirmedRoleOpt = confirmedRoleRaw ? resolveRoleOption({ roleLabel: confirmedRoleRaw, role: confirmedRoleRaw }) : undefined
  const roleFactor = confirmedRoleOpt?.factor ?? base.roleFactor
  const allFacts = [...(c.call_a?.facts || []), ...(ctx.callA?.facts || [])]
  const letterPaysEsaSeverance = allFacts.some((f) => {
    if (f.key !== 'severance_weeks' || f.value == null) return false
    if (String(f.document || '').toLowerCase() !== 'letter') return false
    const raw = String(f.value).trim()
    if (!raw || /^(no|none|not mentioned|missing|n\/a)$/i.test(raw)) return false
    const parsed = parseWeeks(raw)
    return parsed !== null && parsed > 0
  })
  const payrollGlobal = letterPaysEsaSeverance ? Math.max(base.payrollGlobal || 0, 2500000) : base.payrollGlobal
  const payrollUnknown = !letterPaysEsaSeverance && base.payrollUnknown
  const inp = { ...base, years, age, salary, roleFactor, payrollGlobal, payrollUnknown }
  const rule = getRule(j.code)
  const est = estimate(j.code, inp)
  const calcInputs = { years, pay: salary, age }

  if (j.country === 'US') {
    const st = est.statutory
    const warn = est.warn
    if (!st || st.none || !st.weeks) {
      return {
        minimum: {
          none: true,
          inputs: calcInputs,
          ...(warn ? { warn } : {}),
        },
        range: undefined,
        engine: { input: inp, rules_version: RULES_VERSION },
      }
    }
    // New Jersey only: +4 weeks when the employer gave less than 90 days' notice (NJ WARN).
    // Includes confirmed advance_notice days as well as working_notice_weeks when notice is worked.
    let njShortNoticeWeeks = 0
    let noticeDays: number | null = null
    if (j.code === 'US-NJ') {
      const confirmedNotice = num(confirmedValue(ctx, 'advance_notice'))
      const rawWorkedNJ = num(confirmedValue(ctx, 'working_notice_weeks')) ?? num(c.answers?.working_notice_weeks)
      const workedDaysNJ = rawWorkedNJ !== null && rawWorkedNJ >= 0 ? Math.round(rawWorkedNJ * 7) : null
      noticeDays =
        confirmedNotice ??
        workedDaysNJ ??
        ({ none: 0, wk: 10, mid: 35, full: 60 } as Record<string, number>)[String(c.answers?.notice)] ??
        null
      if (noticeDays !== null && noticeDays < 90) njShortNoticeWeeks = 4
    }
    const totalWeeks = st.weeks + njShortNoticeWeeks
    const weeklyUS = salary / 52
    const totalAmount = njShortNoticeWeeks ? Math.round(weeklyUS * totalWeeks) : st.amount
    const njArithmetic = njShortNoticeWeeks
      ? `Weekly pay: ${fmtMoney(salary, 'US')} ÷ 52 = ${fmtMoney(weeklyUS, 'US')}. Severance required by state law: ${Math.floor(years)} full years × 1 week = ${st.weeks} weeks = ${fmtMoney(st.amount, 'US')}. Notice was short of 90 days, so 4 more weeks: 4 × ${fmtMoney(weeklyUS, 'US')} = ${fmtMoney(weeklyUS * 4, 'US')}. Minimum owed under NJ WARN: ${fmtMoney(totalAmount, 'US')}, and the employer cannot make it conditional on signing a release.`
      : undefined
    return {
      minimum: {
        weeks: totalWeeks, severanceWeeks: st.severanceWeeks, amount: totalAmount,
        ...(njShortNoticeWeeks ? { shortNoticeWeeks: njShortNoticeWeeks, noticeDays } : {}),
        table: `${rule.perYearWeeks || 1} week of pay per full year of service`, note: rule.note,
        arithmetic: njArithmetic || `${Math.floor(years)} full years × ${rule.perYearWeeks || 1} week × ${fmtMoney(salary / 52, 'US')} a week = ${fmtMoney(st.amount, 'US')}`,
        inputs: calcInputs,
        ...(warn ? { warn } : {}),
      },
      range: undefined,
      engine: { input: inp, rules_version: RULES_VERSION },
    }
  }

  // ---- Canada
  const st = est.statutory!
  const weekly = salary / 52
  const rawWorked = num(confirmedValue(ctx, 'working_notice_weeks'))
  const worked = rawWorked !== null && rawWorked >= 0 ? rawWorked : null
  let terminationWeeks = st.terminationWeeks
  let arithmetic: string | undefined
  if (worked && worked > 0) {
    const sub = Math.min(worked, st.terminationWeeks) // never subtract more than the notice period
    terminationWeeks = st.terminationWeeks - sub
    const fmtW = (n: number) => String(Number(n.toFixed(2)))
    arithmetic = `${j.statute_short} notice ${fmtW(st.terminationWeeks)} weeks − ${fmtW(sub)} weeks you worked = ${fmtW(terminationWeeks)} weeks still due as pay.`
  }
  const stillDueWeeks = terminationWeeks + st.severanceWeeks
  const isNovaScotia = j.code === 'CA-NS'
  // Round 5 #8: Nova Scotia ONLY — working notice counts toward meeting the statutory minimum,
  // so the statutory minimum never becomes $0; keep still-due amount separate. Preserve all other
  // Canadian jurisdictions' existing calculation unchanged.
  const weeks = isNovaScotia ? (st.terminationWeeks + st.severanceWeeks) : stillDueWeeks
  if (isNovaScotia && worked && worked > 0) {
    const sub = Math.min(worked, st.terminationWeeks)
    const fmtW = (n: number) => String(Number(n.toFixed(2)))
    arithmetic = `${j.statute_short} statutory minimum: ${fmtW(weeks)} weeks (${fmtMoney(Math.round(weekly * weeks), 'CA')}). You worked ${fmtW(sub)} weeks' notice; ${fmtW(stillDueWeeks)} weeks (${fmtMoney(Math.round(weekly * stillDueWeeks), 'CA')}) still due as pay.`
  }
  const minimum = {
    weeks,
    terminationWeeks,
    severanceWeeks: st.severanceWeeks,
    amount: Math.round(weekly * weeks),
    ...(isNovaScotia ? { still_due_weeks: stillDueWeeks, still_due_amount: Math.round(weekly * stillDueWeeks) } : {}),
    statute_short: j.statute_short,
    table: tableText(rule.terminationTable) + (rule.severance ? `; severance pay: ${rule.severance.perYearWeeks} week per year, max ${rule.severance.maxWeeks} weeks, if ${rule.severance.minYears}+ years and payroll of $2.5 million or more` : '') + (rule.strategy === 'federalCA' ? '; severance pay: greater of 2 days per completed year or 5 days, after 12 months' : ''),
    notice_before_worked_weeks: worked && worked > 0 ? st.terminationWeeks : undefined,
    working_notice_weeks: worked === 0 ? 0 : (worked && worked > 0 ? Math.min(worked, st.terminationWeeks) : undefined),
    arithmetic,
    weekly_pay: Math.round(weekly * 100) / 100,
    basis: 'regular wages (base pay)',
    inputs: calcInputs,
    ...(st.potentialSeveranceWeeks ? {
      potentialSeveranceWeeks: st.potentialSeveranceWeeks,
      potentialSeveranceAmount: st.potentialSeveranceAmount,
      potentialSeveranceMessage: st.potentialSeveranceMessage,
      severanceMaybe: {
        weeks: st.potentialSeveranceWeeks,
        amount: st.potentialSeveranceAmount,
        message: st.potentialSeveranceMessage,
      },
    } : {}),
  }

  // Rule 16: a regular bonus counts in total pay for the common-law range only.
  const bonus = num(confirmedValue(ctx, 'bonus_amount'))
  const bonusFact = (c.call_a?.facts || []).find((f) => f.key === 'bonus_amount')
  const regular = !!bonus && bonus > 0 && (c.answers.bonus_regular === true || /regular|annual|each year|every year|yearly|most years/i.test(`${bonusFact?.value || ''} ${bonusFact?.quote || ''}`))
  const rangeEst = marketAdjust(estimate(j.code, { ...inp, salary: salary + (regular ? bonus! : 0) }), c.answers.market)
  const cl = rangeEst.commonLaw
  const range = cl
    ? { low: cl.lowAmount, high: cl.highAmount, lowMonths: cl.lowMonths, highMonths: cl.highMonths, basis: regular ? 'base pay plus regular bonus' : 'base pay', estimate: true, inputs: calcInputs }
    : undefined
  return { minimum, range, engine: { input: inp, bonus_regular: regular, rules_version: RULES_VERSION } }
}

export function detectUploadedDocs(c: CaseRow, ctx?: CheckCtx): { hasLetter: boolean; hasContract: boolean } {
  let hasLetter = false
  let hasContract = false

  const callA = c.call_a || ctx?.callA
  if (callA?.facts) {
    const list = Array.isArray(callA.facts) ? callA.facts : Object.values(callA.facts)
    for (const f of list as any[]) {
      const doc = String(f?.document || '').toLowerCase()
      if (doc === 'letter' || doc === 'agreement') hasLetter = true
      if (doc === 'contract') hasContract = true
    }
  }

  const docs = (c as any).documents
  if (Array.isArray(docs)) {
    for (const d of docs) {
      const k = String(d?.kind || d?.type || '').toLowerCase()
      if (k === 'letter' || k === 'agreement') hasLetter = true
      if (k === 'contract') hasContract = true
    }
  }

  if (ctx?.check?.rows) {
    for (const r of Object.values<any>(ctx.check.rows)) {
      const src = String(r?.doc_source || r?.source || '').toLowerCase()
      if (src === 'letter' || src === 'agreement') hasLetter = true
      if (src === 'contract') hasContract = true
    }
  }

  return { hasLetter, hasContract }
}

export function buildCallBInput(c: CaseRow, ctx: CheckCtx) {
  const j = finalJurisdiction(c, ctx)
  if (!j) throw new Error('jurisdiction_not_covered')
  const statutorySources = sourcesFor(j)
  const { hasLetter, hasContract } = detectUploadedDocs(c, ctx)
  const documentSources: Array<{ id: string; name: string; citation: string; status: string }> = []
  if (hasLetter || hasContract) {
    documentSources.push({
      id: 'from_documents',
      name: 'Uploaded employment documents',
      citation: 'Severance letter and/or employment contract provided by employee',
      status: 'confirmed',
    })
  }
  if (hasLetter) {
    documentSources.push({
      id: 'DOC-LETTER',
      name: 'Severance / Separation Letter',
      citation: 'Uploaded severance letter / separation agreement',
      status: 'confirmed',
    })
  }
  if (hasContract) {
    documentSources.push({
      id: 'DOC-CONTRACT',
      name: 'Employment Contract / Offer Letter',
      citation: 'Uploaded employment contract / original offer letter',
      status: 'confirmed',
    })
  }
  const sources = [...statutorySources, ...documentSources]
  const { minimum, range, engine } = buildMinimumAndRange(c, ctx, j)
  const confirmedFacts = exportConfirmedFacts(ctx)
  const allFacts = (ctx.callA?.facts?.length ? ctx.callA.facts : c.call_a?.facts) || []
  const overlaidCallAFacts = overlayConfirmedPaymentRows(allFacts, confirmedFacts.rows as Record<string, any>)
  const resolvedOffer = resolveOfferAndPayments({
    confirmedOfferRow: (confirmedFacts.rows as Record<string, any>).offer_amount,
    callAFacts: overlaidCallAFacts,
    fallbackAnswerOffer: c.answers?.offer,
  })
  if (!resolvedOffer.isUserOverride && resolvedOffer.offerAmount !== null && resolvedOffer.payments.hasOfferPayments) {
    const existingOfferRow = (confirmedFacts.rows as Record<string, any>).offer_amount
    if (existingOfferRow && existingOfferRow.status !== 'corrected') {
      existingOfferRow.value = resolvedOffer.offerAmount
      existingOfferRow.doc_value = resolvedOffer.offerAmount
    } else if (!existingOfferRow) {
      ;(confirmedFacts.rows as Record<string, any>).offer_amount = {
        value: resolvedOffer.offerAmount,
        source: 'letter',
        status: 'confirmed',
        doc_value: resolvedOffer.offerAmount,
        user_value: null,
        quote: null,
        where: null,
      }
    }
  }
  const customerTimezone =
    resolveValidTimeZone(c.answers?.timezone) ||
    resolveValidTimeZone((c.consent as any)?.timezone) ||
    resolveValidTimeZone((c.report_inputs as any)?.timezone)
  const input: Record<string, unknown> = {
    jurisdiction: j,
    answers: answersForPrompt(c, j, ctx),
    ...(customerTimezone ? { timezone: customerTimezone } : {}),
    contract: c.contract_status || 'missing',
    call_a: c.call_a ? { ...c.call_a, facts: overlaidCallAFacts } : { facts: overlaidCallAFacts, missing: [] },
    confirmed_facts: confirmedFacts,
    minimum,
    ...(j.country === 'CA' && range ? { range } : {}),
    ...(resolvedOffer.payments.hasAnyPayments
      ? {
          payments_summary: {
            paid_either_way: resolvedOffer.paidEitherWay,
            conditional_added: resolvedOffer.conditionalAdded,
            if_signed: resolvedOffer.ifSigned,
            owed_anyway_total: resolvedOffer.owedAnywayTotal,
            is_user_override: resolvedOffer.isUserOverride,
          },
        }
      : {}),
    region_rules: regionRulesFor(j),
    sources,
  }
  return { input, jurisdiction: j, engine, rulesAsOf: latestCheckedDate(statutorySources) }
}
