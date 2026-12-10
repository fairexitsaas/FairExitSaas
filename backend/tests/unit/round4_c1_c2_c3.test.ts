import fs from 'fs'
import path from 'path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { InlineOfferConflictBanner } from '../../../src/components/report/InlineOfferConflictBanner'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { sourcesFor } from '../../src/fairexit/regionData'
import { computeFreeResult } from '../../src/fairexit/freeCheck'
import { summarizePayments, resolveOfferAndPayments } from '../../src/fairexit/payments'
import {
  toDecimalYears,
  formatDuration,
  formatDurationForMeta,
  formatDurationValue,
  hasExplicitYearsMonthsMeta,
  isLegacyDecimalDurationMeta,
  isValidMonthsInput,
  isValidYearsInput,
  parseDurationQueryParams,
  parseDurationInput,
} from '../../src/fairexit/duration'
import {
  formatCourtDollarRangeK,
  formatCourtDollarRangeExact,
  formatCourtMonthsRange,
  normalizeDuplicateRangeText,
} from '../../src/fairexit/courtRange'
import {
  buildModel,
  setRow,
  autoConfirmAll,
  writeBackToAnswers,
  coerce,
  conflicts,
  type CheckCtx,
} from '../../src/fairexit/checkPage'
import { buildCallBInput, answersForPrompt } from '../../src/fairexit/reportInputs'
import {
  reportNumbers,
  renderReportHtml,
  type ReportJson,
} from '../../src/fairexit/reportOutput'
import type { CallAOutput, CaseRow } from '../../src/fairexit/types'
import {
  summarizePayments as feSummarizePayments,
  resolveDocumentOfferFromFacts as feResolveDocOffer,
} from '../../../src/lib/payments'
import {
  toDecimalYears as feToDecimalYears,
  formatDuration as feFormatDuration,
  formatDurationForMeta as feFormatDurationForMeta,
  formatDurationValue as feFormatDurationValue,
  hasExplicitYearsMonthsMeta as feHasExplicitYearsMonthsMeta,
  isLegacyDecimalDurationMeta as feIsLegacyDecimalDurationMeta,
  isValidMonthsInput as feIsValidMonthsInput,
  parseDurationQueryParams as feParseDurationQueryParams,
  parseDurationInput as feParseDurationInput,
  validateYearsMonthsStrings as feValidateYearsMonthsStrings,
} from '../../../src/lib/duration'
import {
  formatCourtDollarRangeK as feFormatK,
  formatCourtDollarRangeExact as feFormatExact,
  formatCourtMonthsRange as feFormatMonths,
  normalizeDuplicateRangeText as feNormalizeDup,
} from '../../../src/lib/court-range'

function makeBaseCase(overrides: Partial<CaseRow> = {}): CaseRow {
  const j = overrides.jurisdiction ?? buildJurisdiction(overrides.jurisdiction_code || 'CA-ON')
  return {
    id: '00000000-0000-4000-8000-000000000001',
    public_id: 'FX-R4-TEST',
    user_id: null,
    token_hashes: [],
    platform: 'web',
    country: 'CA',
    jurisdiction_code: j?.code || 'CA-ON',
    jurisdiction: j,
    covered: true,
    industry: null,
    answers: { province: 'ON', age: 45, years: 8, salary: 100000 },
    free_result: null,
    status: 'checking',
    status_detail: null,
    job_started_at: null,
    email: null,
    consent: null,
    remind: false,
    paid_at: '2026-12-01T12:00:00Z',
    payment_provider: 'stripe',
    amount_cents: 4900,
    currency: 'CAD',
    contract_status: 'never',
    call_a: { facts: [], missing: [] },
    call_a_at: '2026-12-01T12:00:00Z',
    check_state: { rows: {}, attested: false, attested_at: null, dismissed: [] },
    attested_at: null,
    report_id: 'FX-R4-001',
    report: null,
    report_inputs: null,
    report_ready_at: null,
    report_pdf_path: null,
    docs_delete_after: null,
    docs_deleted_at: null,
    report_delete_after: null,
    rules_version: '0.11',
    prompt_version: '0.9',
    prompt_sha256: null,
    created_at: '2026-12-01T12:00:00Z',
    updated_at: '2026-12-01T12:00:00Z',
    ...overrides,
  }
}

function makeReportPayload(overrides: Partial<ReportJson> = {}): ReportJson {
  return {
    cover: { role_line: 'Manager · 8 years', place_line: 'Ontario, Canada', name_line: 'Alex Taylor' },
    glance: 'Employer offered $5,000.',
    confirmed_line: 'Confirmed on December 1, 2026 · Age 45 · 8 years · $100,000 / year',
    checks: [
      { topic: 'Their offer', letter_says: '$5,000', status: 'bad', why: 'Low relative to court range', source_id: 'DOC-LETTER' },
      { topic: 'Legal minimum', rule_says: 'Minimum required by law', status: 'info', why: 'ESA baseline', source_id: 'ON-ESA-1' },
    ],
    questions: ['Ask about total package'],
    next_steps: ['Review with counsel'],
    citations_used: ['ON-ESA-1'],
    ...overrides,
  }
}

describe('Round 4 Critical Fixes (C1, C2, C3)', () => {
  // ═════════════════════════════════════════════════════════════════════════
  // C1 — OFFER / PAYMENT TOTALS + OWED TO YOU ANYWAY
  // ═════════════════════════════════════════════════════════════════════════
  describe('C1 — Offer & payment totals + Owed to you anyway', () => {
    it('Ontario example: $17,308 termination + $31,370 severance (either way) + $5,000 goodwill (if signed) -> $48,678 / $53,678 across all 7 locations (never $5,000 alone)', () => {
      const callA: CallAOutput = {
        facts: [
          { key: 'offer_amount', value: '$5,000', document: 'letter', quote: 'goodwill payment of $5,000', where: 'p.1' },
          { key: 'payment_items', value: 'Termination pay | $17,308 | Paid either way', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Severance pay | $31,370 | Paid either way', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Goodwill payment | $5,000 | Only if you sign', document: 'letter', where: 'p.2' },
        ],
        missing: [],
      }
      const answers = { province: 'ON', age: 52, years: 14, salary: 120000, payroll: 'yes', offer: 50000 }
      const ctx: CheckCtx = {
        country: 'CA',
        answers,
        callA,
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }

      // Confirmation screen ("Money offered") derives all three figures without presenting $53,678 as guaranteed
      const confList = conflicts(ctx)
      const offerConf = confList.find((c) => c.key === 'offer_amount')
      expect(offerConf?.document.value).toBe(53678)
      expect(offerConf?.document.display).toContain('$48,678 paid either way')
      expect(offerConf?.document.display).toContain('$5,000 conditional on signing')
      expect(offerConf?.document.display).toContain('$53,678 total if signed')
      expect(offerConf?.document.offerBreakdown?.paidEitherWay).toBe(48678)
      expect(offerConf?.document.offerBreakdown?.conditionalAdded).toBe(5000)
      expect(offerConf?.document.offerBreakdown?.ifSigned).toBe(53678)

      // Confirm all and build Call B input + report
      const model = buildModel(ctx)
      expect(model.paymentsSummary.paidEitherWay).toBe(48678)
      expect(model.paymentsSummary.ifSigned).toBe(53678)
      const offerRow = model.groups.flatMap((g) => g.rows).find((r) => r.key === 'offer_amount') as any
      expect(offerRow?.display).toContain('$48,678 paid either way')
      expect(offerRow?.display).toContain('$5,000 conditional on signing')
      expect(offerRow?.display).toContain('$53,678 total if signed')

      setRow(ctx, 'offer_amount', 53678, 'confirmed')
      autoConfirmAll(ctx)
      ctx.check.attested = true
      ctx.check.attested_at = '2026-12-01T12:05:00Z'

      const jON = buildJurisdiction('CA-ON')!
      const c = makeBaseCase({ jurisdiction_code: 'CA-ON', jurisdiction: jON, answers, call_a: callA, check_state: ctx.check })
      const callBIn = buildCallBInput(c, ctx)
      const nums = reportNumbers(callBIn.input)!
      expect(nums.offer).toBe(53678)
      expect(nums.guaranteedOffer).toBe(48678)
      expect(nums.gauge?.offer).toBe(48678)
      expect(nums.gauge?.label).toBe('Your offer — below the legal minimum')
      expect(nums.payments?.paidEitherWay).toBe(48678)
      expect(nums.payments?.conditionalAdded).toBe(5000)
      expect(nums.payments?.ifSigned).toBe(53678)

      const report = makeReportPayload({
        glance: 'They offered $5,000 goodwill on top.',
        payments: {
          unconditional: [
            { label: 'Termination pay', amount: 17308 },
            { label: 'Severance pay', amount: 31370 },
          ],
          conditional: [{ label: 'Goodwill payment', amount: 5000 }],
          total_unconditional: 48678,
          total_if_signed: 5000, // Even if AI mis-summed total_if_signed, C1 recomputes $53,678!
        },
        checks: [
          { topic: 'Their offer', letter_says: '$5,000', status: 'bad', why: 'Compare offer to range', source_id: 'DOC-LETTER' },
        ],
      })

      const html = renderReportHtml(report, {
        reportId: 'FX-ON-C1',
        jurisdiction: jON,
        sources: sourcesFor('CA-ON'),
        rulesAsOf: '2026-12-01',
        attestedAt: '2026-12-01',
        generatedAt: '2026-12-01',
        numbers: nums,
        answers: callBIn.input.answers as Record<string, unknown>,
        input: callBIn.input,
      })

      // Check all HTML locations use guaranteed $48,678 for gauge/minimum/shortfall while labelling $5,000 & $53,678 separately
      const minShortfall = Math.round(nums.minimum.amount! - 48678)
      const minShortfallStr = `$${minShortfall.toLocaleString()}`
      expect(html).toContain('$48,678 paid either way · $53,678 if you sign')
      expect(html).toContain('<span class="gl-lead">Your offer —</span> below the legal minimum')
      expect(html).toContain(`Your guaranteed offer (<b>$48,678</b> paid either way) is <b>${minShortfallStr} below the minimum</b> ($53,678 total if you sign, including $5,000 conditional on signing).`)
      expect(html).toContain('Offer $48,678')
      expect(html).not.toContain('Offer $53,678')
      expect(html).toContain('You get $53,678 if you sign ($48,678 paid either way + $5,000 conditional on signing).')
      expect(html).toContain('$48,678 paid either way · $53,678 if signed')
      expect(html).toContain('$48,678 guaranteed (paid either way) + $5,000 conditional on signing = $53,678 total if signed')
      expect(html).toContain('Total paid either way</span><b>$48,678</b>')
      expect(html).toContain('Total if you sign</span><b>$53,678</b>')
      expect(html).not.toContain('Offer $5,000')
      expect(html).not.toContain('Your offer is <b>$5,000</b>')
      expect(html).not.toContain('Total if you sign</span><b>$5,000</b>')

      // Frontend mirror agreement
      const feOffer = feResolveDocOffer(callA.facts)
      expect(feOffer.amount).toBe(53678)
      expect(feOffer.paidEitherWay).toBe(48678)
      expect(feOffer.conditionalAdded).toBe(5000)
      expect(feOffer.ifSigned).toBe(53678)
      expect(feOffer.hasConditionalSplit).toBe(true)
      expect(feOffer.summary.paidEitherWay).toBe(48678)
      expect(feOffer.summary.ifSigned).toBe(53678)
    })

    it('British Columbia example: $3,269 pay in lieu + $3,269 signing -> $6,538 total if signed (never $3,269 alone)', () => {
      const payments = {
        unconditional: [{ label: 'Pay in lieu of notice', amount: 3269 }],
        conditional: [{ label: 'Signing payment', amount: 3269 }],
      }
      const sum = summarizePayments(payments)
      expect(sum.paidEitherWay).toBe(3269)
      expect(sum.ifSigned).toBe(6538)

      const jBC = buildJurisdiction('CA-BC')!
      const c = makeBaseCase({
        jurisdiction_code: 'CA-BC',
        jurisdiction: jBC,
        answers: { province: 'BC', age: 34, years: 2, salary: 85000, offer: 6538 },
        call_a: {
          facts: [
            { key: 'offer_amount', value: '$3,269', document: 'letter' },
            { key: 'payment_items', value: 'Pay in lieu | $3,269 | Either way', document: 'letter' },
            { key: 'payment_items', value: 'Signing payment | $3,269 | If signed', document: 'letter' },
          ],
          missing: [],
        },
      })
      const ctx: CheckCtx = { country: 'CA', answers: c.answers, callA: c.call_a, contractStatus: 'never', check: c.check_state }
      autoConfirmAll(ctx)
      ctx.check.attested = true
      const callBIn = buildCallBInput(c, ctx)
      const nums = reportNumbers(callBIn.input)!
      expect(nums.offer).toBe(6538)
      expect(nums.guaranteedOffer).toBe(3269)
      expect(nums.gauge?.offer).toBe(3269)

      const html = renderReportHtml(
        makeReportPayload({
          payments,
          checks: [{ topic: 'Their offer', letter_says: '$3,269', status: 'bad', source_id: 'DOC-LETTER' }],
        }),
        {
          reportId: 'FX-BC-C1',
          jurisdiction: jBC,
          sources: sourcesFor('CA-BC'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: nums,
          answers: callBIn.input.answers as Record<string, unknown>,
          input: callBIn.input,
        },
      )
      expect(html).toContain('$3,269 paid either way · $6,538 if you sign')
      expect(html).toContain('Offer $3,269')
      expect(html).toContain('You get $6,538 if you sign ($3,269 paid either way + $3,269 conditional on signing).')
      expect(html).not.toContain('Your offer is $3,269.')
    })

    it('New Brunswick example: $5,231 either way + $15,692 if signed -> $20,923 total (never $15,692 alone)', () => {
      const callA: CallAOutput = {
        facts: [
          { key: 'offer_amount', value: '$15,692', document: 'letter' },
          { key: 'payment_items', value: 'Statutory notice pay | $5,231 | Paid either way', document: 'letter' },
          { key: 'payment_items', value: 'Additional payment if signed | $15,692 | Only if you sign', document: 'letter' },
        ],
        missing: [],
      }
      const feOffer = feResolveDocOffer(callA.facts)
      expect(feOffer.amount).toBe(20923)
      expect(feOffer.summary.paidEitherWay).toBe(5231)
      expect(feOffer.summary.ifSigned).toBe(20923)

      const jNB = buildJurisdiction('CA-NB')!
      const c = makeBaseCase({
        jurisdiction_code: 'CA-NB',
        jurisdiction: jNB,
        answers: { province: 'NB', age: 48, years: 7, salary: 100000 },
        call_a: callA,
      })
      const ctx: CheckCtx = { country: 'CA', answers: c.answers, callA, contractStatus: 'never', check: c.check_state }
      autoConfirmAll(ctx)
      ctx.check.attested = true
      const callBIn = buildCallBInput(c, ctx)
      const nums = reportNumbers(callBIn.input)!
      expect(nums.offer).toBe(20923)
      expect(nums.guaranteedOffer).toBe(5231)
      expect(nums.gauge?.offer).toBe(5231)

      const html = renderReportHtml(
        makeReportPayload({
          payments: {
            unconditional: [{ label: 'Statutory notice pay', amount: 5231 }],
            conditional: [{ label: 'Additional payment if signed', amount: 15692 }],
            total_unconditional: 5231,
            total_if_signed: 15692, // Verify C1 ignores wrong AI total_if_signed
          },
          checks: [{ topic: 'Their offer', letter_says: '$15,692', status: 'bad', source_id: 'DOC-LETTER' }],
        }),
        {
          reportId: 'FX-NB-C1',
          jurisdiction: jNB,
          sources: sourcesFor('CA-NB'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: nums,
          answers: callBIn.input.answers as Record<string, unknown>,
          input: callBIn.input,
        },
      )
      expect(html).toContain('$5,231 paid either way · $20,923 if you sign')
      expect(html).toContain('Offer $5,231')
      expect(html).toContain('You get $20,923 if you sign ($5,231 paid either way + $15,692 conditional on signing).')
      expect(html).not.toContain('Total if you sign</span><b>$15,692')
      expect(html).not.toContain('Your offer is $15,692.')
    })

    it('New Brunswick "Keep $23,800" scenario: preserves user override $23,800 across flow and never falls back to $15,692', () => {
      const callA: CallAOutput = {
        facts: [
          { key: 'offer_amount', value: '$15,692', document: 'letter' },
          { key: 'payment_items', value: 'Statutory notice pay | $5,231 | Paid either way', document: 'letter' },
          { key: 'payment_items', value: 'Additional lump sum | $15,692 | Only if you sign', document: 'letter' },
        ],
        missing: [],
      }
      const answers: Record<string, unknown> = { province: 'NB', age: 48, years: 7, salary: 100000, offer: 23800 }
      const ctx: CheckCtx = {
        country: 'CA',
        answers,
        callA,
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }

      // User resolves conflict choosing "Keep $23,800" ('answers')
      const openConf = conflicts(ctx).find((x) => x.key === 'offer_amount')
      expect(openConf).toBeDefined()
      ctx.check.dismissed = ['offer_amount']
      setRow(ctx, 'offer_amount', openConf!.answers.value, 'corrected', {
        user: openConf!.answers.value,
        doc: openConf!.document.value,
      })
      writeBackToAnswers(ctx, 'offer_amount', openConf!.answers.value)
      ctx.check.rows.offer_amount.change_ack = true
      autoConfirmAll(ctx)
      ctx.check.attested = true

      expect(ctx.answers.offer).toBe(23800)

      const jNB = buildJurisdiction('CA-NB')!
      const c = makeBaseCase({ jurisdiction_code: 'CA-NB', jurisdiction: jNB, answers: ctx.answers, call_a: callA, check_state: ctx.check })
      const callBIn = buildCallBInput(c, ctx)
      const promptAnswers = answersForPrompt(c, jNB, ctx)
      expect(promptAnswers.offer).toBe(23800)
      expect(promptAnswers.paid_either_way).toBe(5231)
      expect(promptAnswers.if_signed).toBe(20923)

      const nums = reportNumbers(callBIn.input)!
      expect(nums.offer).toBe(23800)
      expect(nums.guaranteedOffer).toBe(23800)
      expect(nums.gauge?.offer).toBe(23800)
      expect(nums.payments?.paidEitherWay).toBe(5231)
      expect(nums.payments?.conditionalAdded).toBe(15692)
      expect(nums.payments?.ifSigned).toBe(20923)
      expect(nums.payments?.isUserOverride).toBe(true)

      const overrideModel = buildModel(ctx)
      const overrideRow = overrideModel.groups.flatMap((g) => g.rows).find((r) => r.key === 'offer_amount') as any
      expect(overrideRow?.display).toBe('$23,800')
      expect(overrideRow?.docDisplay).toContain('$5,231 paid either way')
      expect(overrideRow?.docDisplay).toContain('$15,692 conditional on signing')
      expect(overrideRow?.docDisplay).toContain('$20,923 total if signed')
      expect(overrideRow?.offerBreakdown?.isUserOverride).toBe(true)

      const html = renderReportHtml(
        makeReportPayload({
          glance: 'They offered $15,692.',
          payments: {
            unconditional: [{ label: 'Statutory notice pay', amount: 5231 }],
            conditional: [{ label: 'Additional lump sum', amount: 15692 }],
            total_unconditional: 5231,
            total_if_signed: 15692,
          },
          checks: [{ topic: 'Their offer', letter_says: '$15,692', status: 'bad', source_id: 'DOC-LETTER' }],
        }),
        {
          reportId: 'FX-NB-23800',
          jurisdiction: jNB,
          sources: sourcesFor('CA-NB'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: nums,
          answers: callBIn.input.answers as Record<string, unknown>,
          input: callBIn.input,
        },
      )

      expect(html).toContain('$23,800')
      expect(html).toContain('<span class="glance-col-val bold">$23,800</span>')
      expect(html).toContain('Offer $23,800')
      expect(html).toContain('Your offer is <b>$23,800</b>.')
      // Round 6 #1 (supersedes the Round 4 expectation of $20,923 here): the page-5 box uses the same
      // confirmed total as the text and the gauge, so "Total if you sign" is the confirmed $23,800.
      expect(html).toContain('Total if you sign</span><b>$23,800</b>')
      expect(html).not.toContain('Total if you sign</span><b>$20,923</b>')
      expect(html).not.toContain('Offer $15,692')
      expect(html).not.toContain('Your offer is <b>$15,692</b>')
    })

    it('Calgary / Alberta owed-anyway example: keeps $6,900 earned bonus + $2,123 vacation/wages ($9,023) separate under "Owed to you anyway"', () => {
      const payments = {
        unconditional: [{ label: 'Statutory termination pay', amount: 11538 }],
        conditional: [{ label: 'Additional severance if you sign', amount: 8462 }],
        owed_anyway: [
          { label: 'Earned 2025 bonus', amount: 6900 },
          { label: 'Accrued vacation pay owed through last day', amount: 2123 },
        ],
      }
      const beSum = summarizePayments(payments)
      const feSum = feSummarizePayments(payments)

      expect(beSum.paidEitherWay).toBe(11538)
      expect(beSum.ifSigned).toBe(20000) // NEVER 29,023!
      expect(beSum.owedAnywayTotal).toBe(9023)
      expect(feSum).toEqual(beSum)

      // Also verify classification when AI mixes earned bonus / vacation pay into unconditional or payment_items facts
      const mixedFacts = [
        { key: 'payment_items', value: 'Termination pay | $11,538 | Paid either way', document: 'letter' },
        { key: 'payment_items', value: 'Release payment | $8,462 | Only if you sign', document: 'letter' },
        { key: 'payment_items', value: 'Earned bonus owed | $6,900 | Paid either way', document: 'letter' },
        { key: 'payment_items', value: 'Unused vacation pay | $2,123 | Paid either way', document: 'letter' },
      ]
      const resFromFacts = resolveOfferAndPayments({ callAFacts: mixedFacts })
      expect(resFromFacts.paidEitherWay).toBe(11538)
      expect(resFromFacts.ifSigned).toBe(20000)
      expect(resFromFacts.owedAnywayTotal).toBe(9023)

      const jAB = buildJurisdiction('CA-AB')!
      const html = renderReportHtml(
        makeReportPayload({
          cover: { role_line: 'Specialist', place_line: 'Calgary, Alberta', name_line: 'Jordan Lee' },
          payments: {
            unconditional: [
              { label: 'Statutory termination pay', amount: 11538 },
              { label: 'Earned bonus owed', amount: 6900 }, // Intentionally misplaced in AI unconditional
            ],
            conditional: [{ label: 'Additional severance if you sign', amount: 8462 }],
            owed_anyway: [{ label: 'Accrued vacation pay', amount: 2123 }],
          },
          checks: [{ topic: 'Their offer', letter_says: '$20,000', status: 'bad', source_id: 'DOC-LETTER' }],
        }),
        {
          reportId: 'FX-AB-C1',
          jurisdiction: jAB,
          sources: sourcesFor('CA-AB'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: {
            country: 'CA',
            minimum: { amount: 11538, weeks: 6, none: false },
            range: { low: 11538, high: 40000, lowMonths: 4, highMonths: 6, basis: 'Bardal' },
            offer: 20000,
            payments: { paidEitherWay: 11538, ifSigned: 20000, conditionalAdded: 8462, owedAnywayTotal: 9023, isUserOverride: false },
            gauge: { low: 11538, high: 40000, offer: 20000, position: 0.3, label: 'Your offer — on the low end' },
            factorValues: { service: '6 years', age: '42' },
          },
          answers: { age: 42, years: 6, salary: 100000, offer: 20000 },
          input: {},
        },
      )

      expect(html).toContain('Owed to you anyway')
      expect(html).toContain('$9,023')
      expect(html).toContain('Offer $11,538')
      expect(html).toContain('Total paid either way</span><b>$11,538')
      expect(html).toContain('Total if you sign</span><b>$20,000')
      expect(html).not.toContain('$29,023')
    })

    it('Test 2 (No conditional payment): both totals are equal and display without spurious conditional split', () => {
      const callA: CallAOutput = {
        facts: [
          { key: 'payment_items', value: 'Termination pay | $17,308 | Paid either way', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Severance pay | $31,370 | Paid either way', document: 'letter', where: 'p.1' },
        ],
        missing: [],
      }
      const answers = { province: 'ON', age: 52, years: 14, salary: 120000, payroll: 'yes', offer: 48678 }
      const ctx: CheckCtx = {
        country: 'CA',
        answers,
        callA,
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }
      expect(conflicts(ctx).find((x) => x.key === 'offer_amount')).toBeUndefined()
      const model = buildModel(ctx)
      const offerRow = model.groups.flatMap((g) => g.rows).find((r) => r.key === 'offer_amount') as any
      expect(offerRow?.display).toBe('$48,678')
      expect(offerRow?.offerBreakdown?.hasConditionalSplit).toBe(false)

      autoConfirmAll(ctx)
      ctx.check.attested = true
      const jON = buildJurisdiction('CA-ON')!
      const c = makeBaseCase({ jurisdiction_code: 'CA-ON', jurisdiction: jON, answers, call_a: callA, check_state: ctx.check })
      const callBIn = buildCallBInput(c, ctx)
      const nums = reportNumbers(callBIn.input)!
      expect(nums.offer).toBe(48678)
      expect(nums.guaranteedOffer).toBe(48678)
      expect(nums.gauge?.offer).toBe(48678)
      expect(nums.payments?.paidEitherWay).toBe(48678)
      expect(nums.payments?.conditionalAdded).toBe(0)
      expect(nums.payments?.ifSigned).toBe(48678)

      const html = renderReportHtml(
        makeReportPayload({
          payments: {
            unconditional: [
              { label: 'Termination pay', amount: 17308 },
              { label: 'Severance pay', amount: 31370 },
            ],
            conditional: [],
            total_unconditional: 48678,
            total_if_signed: 48678,
          },
          checks: [{ topic: 'Their offer', letter_says: '$48,678', status: 'ok', source_id: 'DOC-LETTER' }],
        }),
        {
          reportId: 'FX-NO-COND',
          jurisdiction: jON,
          sources: sourcesFor('CA-ON'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: nums,
          answers: callBIn.input.answers as Record<string, unknown>,
          input: callBIn.input,
        },
      )
      expect(html).toContain('<span class="glance-col-val bold">$48,678</span>')
      expect(html).toContain('Offer $48,678')
      expect(html).toContain('You get $48,678. It gives up the contract question.')
      expect(html).not.toContain('conditional on signing')
    })

    it('Test 3 (Legal minimum boundary): never marks legal minimum met when only conditional payment pushes ifSigned above minimum', () => {
      // Ontario profile where legal minimum ($48,894) sits ABOVE paidEitherWay ($48,678) and BELOW ifSigned ($53,678)
      const callA: CallAOutput = {
        facts: [
          { key: 'payment_items', value: 'Termination pay | $17,308 | Paid either way', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Severance pay | $31,370 | Paid either way', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Goodwill payment | $5,000 | Only if you sign', document: 'letter', where: 'p.2' },
        ],
        missing: [],
      }
      const answers = { province: 'ON', age: 54, years: 14.5, salary: 113000, payroll: 'yes', offer: 48678 }
      const ctx: CheckCtx = {
        country: 'CA',
        answers,
        callA,
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }
      autoConfirmAll(ctx)
      ctx.check.attested = true
      const jON = buildJurisdiction('CA-ON')!
      const c = makeBaseCase({ jurisdiction_code: 'CA-ON', jurisdiction: jON, answers, call_a: callA, check_state: ctx.check })
      const callBIn = buildCallBInput(c, ctx)
      const nums = reportNumbers(callBIn.input)!

      expect(nums.minimum.amount!).toBeGreaterThan(48678)
      expect(nums.minimum.amount!).toBeLessThan(53678)
      expect(nums.gauge?.offer).toBe(48678)
      expect(nums.gauge?.position).toBe(0)
      expect(nums.gauge?.label).toBe('Your offer — below the legal minimum')

      const html = renderReportHtml(
        makeReportPayload({
          payments: {
            unconditional: [
              { label: 'Termination pay', amount: 17308 },
              { label: 'Severance pay', amount: 31370 },
            ],
            conditional: [{ label: 'Goodwill payment', amount: 5000 }],
          },
        }),
        {
          reportId: 'FX-ON-MIN-BOUNDARY',
          jurisdiction: jON,
          sources: sourcesFor('CA-ON'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: nums,
          answers: callBIn.input.answers as Record<string, unknown>,
          input: callBIn.input,
        },
      )
      const gap = Math.round(nums.minimum.amount! - 48678)
      const gapStr = `$${gap.toLocaleString()}`
      expect(html).toContain('<span class="gl-lead">Your offer —</span> below the legal minimum')
      expect(html).not.toContain('on the low end')
      expect(html).toContain(`Your guaranteed offer (<b>$48,678</b> paid either way) is <b>${gapStr} below the minimum</b> ($53,678 total if you sign, including $5,000 conditional on signing).`)
      expect(html).toContain('Offer $48,678')
      expect(html).not.toContain('Offer $53,678')
    })

    it('Test 4 (Confirmation screen & UI): renders paid either way, conditional on signing, and total if signed separately across CA and US', () => {
      const caCallA: CallAOutput = {
        facts: [
          { key: 'offer_amount', value: '$5,000', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Termination pay | $17,308 | Paid either way', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Severance pay | $31,370 | Paid either way', document: 'letter', where: 'p.1' },
          { key: 'payment_items', value: 'Goodwill payment | $5,000 | Only if you sign', document: 'letter', where: 'p.2' },
        ],
        missing: [],
      }

      // Entering guaranteed amount ($48,678) or if-signed ($53,678) does not falsely conflict; other values do
      const ctxGuaranteedMatch: CheckCtx = {
        country: 'CA',
        answers: { province: 'ON', age: 52, years: 14, salary: 120000, offer: 48678 },
        callA: caCallA,
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }
      expect(conflicts(ctxGuaranteedMatch).find((x) => x.key === 'offer_amount')).toBeUndefined()

      // Different user answer ($50,000) shows red conflict banner with all 3 figures distinguished
      const ctxMismatch: CheckCtx = {
        country: 'CA',
        answers: { province: 'ON', age: 52, years: 14, salary: 120000, offer: 50000 },
        callA: caCallA,
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }
      const mismatchModel = buildModel(ctxMismatch)
      const offerConf = mismatchModel.conflicts.find((x) => x.key === 'offer_amount')
      expect(offerConf?.document.offerBreakdown).toMatchObject({
        paidEitherWay: 48678,
        conditionalAdded: 5000,
        ifSigned: 53678,
        hasConditionalSplit: true,
      })

      const bannerMarkup = renderToStaticMarkup(
        React.createElement(InlineOfferConflictBanner, {
          docSourceText: 'Your letter says:',
          docDisplay: '$53,678',
          docBreakdown: offerConf!.document.offerBreakdown!,
          docQuote: offerConf?.document.quote || undefined,
          keepDisplay: '$50,000',
          onUseDocument: () => {},
          onKeepCurrent: () => {},
          onAddClearerCopy: () => {},
        }),
      )
      expect(bannerMarkup).toContain('Paid either way:')
      expect(bannerMarkup).toContain('$48,678')
      expect(bannerMarkup).toContain('Conditional on signing:')
      expect(bannerMarkup).toContain('+$5,000')
      expect(bannerMarkup).toContain('Total if signed:')
      expect(bannerMarkup).toContain('$53,678')
      expect(bannerMarkup).toContain('Use document ($48,678 either way · $53,678 if signed)')

      // US agreement with $0 guaranteed + $20,192 conditional on signing
      const usCallA: CallAOutput = {
        facts: [
          { key: 'offer_amount', value: '$20,192', document: 'agreement', where: 'Sec. 2' },
          { key: 'payment_items', value: 'Severance lump sum | $20,192 | Only if you sign', document: 'agreement', where: 'Sec. 2' },
        ],
        missing: [],
      }
      const usCtx: CheckCtx = {
        country: 'US',
        answers: { usState: 'New York', age: 45, years: 6, salary: 175000, offer: 20192 },
        callA: usCallA,
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }
      expect(conflicts(usCtx).find((x) => x.key === 'offer_amount')).toBeUndefined()
      const usModel = buildModel(usCtx)
      const usRow = usModel.groups.flatMap((g) => g.rows).find((r) => r.key === 'offer_amount') as any
      expect(usRow?.display).toContain('$0 paid either way')
      expect(usRow?.display).toContain('$20,192 conditional on signing')
      expect(usRow?.display).toContain('$20,192 total if signed')
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // C2 — YEARS AND MONTHS INPUTS
  // ═════════════════════════════════════════════════════════════════════════
  describe('C2 — Separate Years & Months (0–11) inputs & internal compatibility', () => {
    it('converts Years + Months to unrounded years + months / 12 and formats consistently', () => {
      expect(toDecimalYears(4, 10)).toBeCloseTo(4 + 10 / 12, 12)
      expect(toDecimalYears(14, 7)).toBeCloseTo(14 + 7 / 12, 12)
      expect(toDecimalYears(5, 0)).toBe(5)

      expect(feToDecimalYears(4, 10)).toBeCloseTo(4 + 10 / 12, 12)

      expect(formatDuration(4, 10)).toBe('4 years, 10 months')
      expect(formatDuration(14, 7)).toBe('14 years, 7 months')
      expect(formatDuration(5, 0)).toBe('5 years')
      expect(feFormatDuration(4, 10, 'short')).toBe('4 yrs 10 mos')

      expect(formatDurationValue(toDecimalYears(4, 10))).toBe('4 years, 10 months')
      expect(formatDurationValue(toDecimalYears(14, 7))).toBe('14 years, 7 months')
      expect(formatDurationValue(5)).toBe('5 years')
      // Legacy decimal preserved when not a twelfth
      expect(formatDurationValue(14.6)).toBe('14.6 years')
    })

    it('rejects invalid months (12, 15, negatives, decimals) and preserves valid 0..11 across backend & frontend', () => {
      for (const bad of [12, 15, -1, -5, '12', '15', '-1', '1.5', 'abc']) {
        expect(isValidMonthsInput(bad, true)).toBe(false)
        expect(feIsValidMonthsInput(bad, true)).toBe(false)
      }
      for (let m = 0; m <= 11; m++) {
        expect(isValidMonthsInput(m, false)).toBe(true)
        expect(feIsValidMonthsInput(String(m), false)).toBe(true)
      }
      expect(isValidYearsInput(-1)).toBe(false)
      expect(isValidYearsInput(75)).toBe(false)
      expect(isValidYearsInput('2.1')).toBe(false)
      expect(isValidYearsInput('4')).toBe(true)

      expect(feValidateYearsMonthsStrings('4', '12').ok).toBe(false)
      expect(feValidateYearsMonthsStrings('4', '15').ok).toBe(false)
      expect(feValidateYearsMonthsStrings('4', '-1').ok).toBe(false)
      const ok = feValidateYearsMonthsStrings('4', '10')
      expect(ok.ok).toBe(true)
      if (ok.ok) {
        expect(ok.text).toBe('4 years, 10 months')
        expect(ok.decimalYears).toBeCloseTo(4 + 10 / 12, 12)
      }
    })

    it('parses new (?y=4&m=10, ?y=2&m=0, ?y=0&m=6) and legacy (?y=2.1, ?y=4.5, ?y=2) URL params without converting decimals into months', () => {
      // Legacy decimal-only URLs (m absent)
      const legacy21 = parseDurationQueryParams('2.1', null)
      const feLegacy21 = feParseDurationQueryParams('2.1', null)
      for (const res of [legacy21, feLegacy21]) {
        expect(res.decimalYears).toBe(2.1)
        expect(res.yearsWhole).toBe('')
        expect(res.months).toBe('')
        expect(res.isLegacyDecimal).toBe(true)
        expect(res.text).toBe('2.1 years')
      }
      expect(
        feFormatDurationValue(feLegacy21.decimalYears, feLegacy21.yearsWhole, feLegacy21.months, 'short', {
          preserveLegacyDecimal: feLegacy21.isLegacyDecimal,
        }),
      ).toBe('2.1 yrs')

      const legacy45 = parseDurationQueryParams('4.5', null)
      const feLegacy45 = feParseDurationQueryParams('4.5', null)
      for (const res of [legacy45, feLegacy45]) {
        expect(res.decimalYears).toBe(4.5)
        expect(res.yearsWhole).toBe('')
        expect(res.months).toBe('')
        expect(res.isLegacyDecimal).toBe(true)
        expect(res.text).toBe('4.5 years')
        expect(res.text).not.toContain('month')
      }
      expect(
        feFormatDurationValue(feLegacy45.decimalYears, feLegacy45.yearsWhole, feLegacy45.months, 'short', {
          preserveLegacyDecimal: feLegacy45.isLegacyDecimal,
        }),
      ).toBe('4.5 yrs')

      const legacy2 = parseDurationQueryParams('2', null)
      const feLegacy2 = feParseDurationQueryParams('2', null)
      for (const res of [legacy2, feLegacy2]) {
        expect(res.decimalYears).toBe(2)
        expect(res.yearsWhole).toBe('')
        expect(res.months).toBe('')
        expect(res.isLegacyDecimal).toBe(true)
        expect(res.text).toBe('2 years')
      }

      // New separate Years & Months URLs (m present)
      const modern410 = parseDurationQueryParams('4', '10')
      const feModern410 = feParseDurationQueryParams('4', '10')
      for (const res of [modern410, feModern410]) {
        expect(res.yearsWhole).toBe('4')
        expect(res.months).toBe('10')
        expect(res.decimalYears).toBeCloseTo(4 + 10 / 12, 12)
        expect(res.isLegacyDecimal).toBe(false)
        expect(res.text).toBe('4 years, 10 months')
      }
      expect(
        feFormatDurationValue(feModern410.decimalYears, feModern410.yearsWhole, feModern410.months, 'short', {
          preserveLegacyDecimal: feModern410.isLegacyDecimal,
        }),
      ).toBe('4 yrs 10 mos')

      const modern20 = parseDurationQueryParams('2', '0')
      const feModern20 = feParseDurationQueryParams('2', '0')
      for (const res of [modern20, feModern20]) {
        expect(res.yearsWhole).toBe('2')
        expect(res.months).toBe('0')
        expect(res.decimalYears).toBe(2)
        expect(res.isLegacyDecimal).toBe(false)
        expect(res.text).toBe('2 years')
      }

      const modern06 = parseDurationQueryParams('0', '6')
      const feModern06 = feParseDurationQueryParams('0', '6')
      for (const res of [modern06, feModern06]) {
        expect(res.yearsWhole).toBe('0')
        expect(res.months).toBe('6')
        expect(res.decimalYears).toBe(0.5)
        expect(res.isLegacyDecimal).toBe(false)
        expect(res.text).toBe('6 months')
      }
      expect(
        feFormatDurationValue(feModern06.decimalYears, feModern06.yearsWhole, feModern06.months, 'short', {
          preserveLegacyDecimal: feModern06.isLegacyDecimal,
        }),
      ).toBe('6 mos')

      // Refresh / repeated parsing stability
      expect(feParseDurationQueryParams('2.1', null)).toEqual(feLegacy21)
      expect(feParseDurationQueryParams('4', '10')).toEqual(feModern410)

      // Calculation engine receives exact decimals for both formats (5-year Ontario ESA cutoff intact)
      const calcLegacy21 = computeFreeResult('CA', {
        province: 'ON',
        age: 50,
        years: feLegacy21.decimalYears,
        salary: 104000,
        payroll: 'yes',
      }) as { covered: true; minimum: { weeks: number; severanceWeeks: number } }
      expect(calcLegacy21.minimum.severanceWeeks).toBe(0)
      expect(calcLegacy21.minimum.weeks).toBe(2)

      const calcModern410 = computeFreeResult('CA', {
        province: 'ON',
        age: 50,
        years: feModern410.decimalYears,
        salary: 104000,
        payroll: 'yes',
      }) as { covered: true; minimum: { weeks: number; severanceWeeks: number } }
      expect(calcModern410.minimum.severanceWeeks).toBe(0)
      expect(calcModern410.minimum.weeks).toBe(4)

      // Text round-trip never concatenates "4 years, 10 months" into 410
      const parsedStr = parseDurationInput('4 years, 10 months')
      expect(parsedStr?.years).toBe(4)
      expect(parsedStr?.months).toBe(10)
      expect(parsedStr?.decimalYears).toBeCloseTo(4 + 10 / 12, 12)
      expect(feParseDurationInput('4 years, 10 months')?.decimalYears).toBeCloseTo(4 + 10 / 12, 12)
      expect(parseDurationInput('4 years, 12 months')).toBeNull()
    })

    it('Ontario 5-year ESA cutoff accuracy: 4 years 11 months does NOT trigger ESA severance; 5 years 0 months DOES', () => {
      const below5 = computeFreeResult('CA', {
        province: 'ON',
        age: 50,
        years: toDecimalYears(4, 11),
        salary: 104000,
        payroll: 'yes',
      }) as { covered: true; minimum: { severanceWeeks: number } }
      expect(below5.minimum.severanceWeeks).toBe(0)

      const at5 = computeFreeResult('CA', {
        province: 'ON',
        age: 50,
        years: toDecimalYears(5, 0),
        salary: 104000,
        payroll: 'yes',
      }) as { covered: true; minimum: { severanceWeeks: number } }
      expect(at5.minimum.severanceWeeks).toBe(5)
    })

    it('checkPage coerces and displays "4 years, 10 months" without rounding decimalYears', () => {
      const dec = toDecimalYears(4, 10)
      const ctx: CheckCtx = {
        country: 'CA',
        answers: { province: 'ON', age: 40, years: dec, yearsWhole: 4, months: 10, salary: 100000 },
        callA: { facts: [], missing: [] },
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }
      expect(coerce(ctx, 'years', '4 years, 10 months')).toBeCloseTo(dec, 12)
      expect(coerce(ctx, 'years', { years: 14, months: 7 })).toBeCloseTo(14 + 7 / 12, 12)
      expect(() => coerce(ctx, 'years', { years: 4, months: 12 })).toThrow()

      const model = buildModel(ctx)
      const yearsRow = model.groups.flatMap((g) => g.rows).find((r) => r.key === 'years')
      expect(yearsRow?.display).toBe('4 years, 10 months')
    })

    it('verifies frontend quick-start and question flows preserve legacy decimal URLs without stripping dots or auto-converting to months', () => {
      const caFlow = fs.readFileSync(path.resolve(__dirname, '../../../src/app/questions/CanadaFlow.tsx'), 'utf8')
      const usFlow = fs.readFileSync(path.resolve(__dirname, '../../../src/app/questions/USFlow.tsx'), 'utf8')
      const quickForm = fs.readFileSync(path.resolve(__dirname, '../../../src/components/landing/QuickCheckForm.tsx'), 'utf8')

      expect(caFlow).not.toContain('y.replace(/\\D/g')
      expect(usFlow).not.toContain('y.replace(/\\D/g')
      expect(caFlow).toContain('parseDurationQueryParams')
      expect(usFlow).toContain('parseDurationQueryParams')
      expect(caFlow).toContain('preserveLegacyDecimal')
      expect(usFlow).toContain('preserveLegacyDecimal')
      expect(caFlow).not.toContain('decimalToYearsAndMonths(parseFloat(state.years))')
      expect(usFlow).not.toContain('decimalToYearsAndMonths(parseFloat(state.years))')
      expect(quickForm).toContain('qsMonths')
      expect(quickForm).toContain('How long did you work there?')
    })

    it('parseDurationInput & formatDurationForMeta preserve legacy decimals ("2.1 years", "4.5 years", "2 years") without decomposing to months', () => {
      for (const [fn, fmtMeta, hasExp, isLeg] of [
        [parseDurationInput, formatDurationForMeta, hasExplicitYearsMonthsMeta, isLegacyDecimalDurationMeta],
        [feParseDurationInput, feFormatDurationForMeta, feHasExplicitYearsMonthsMeta, feIsLegacyDecimalDurationMeta],
      ] as const) {
        const p21 = fn('2.1 years')
        expect(p21?.decimalYears).toBe(2.1)
        expect(p21?.text).toBe('2.1 years')
        expect(p21?.isLegacyDecimal).toBe(true)
        expect(p21?.hasExplicitMonths).toBe(false)

        const p45 = fn('4.5 years')
        expect(p45?.decimalYears).toBe(4.5)
        expect(p45?.text).toBe('4.5 years')
        expect(p45?.isLegacyDecimal).toBe(true)
        expect(p45?.hasExplicitMonths).toBe(false)

        const p2 = fn('2 years')
        expect(p2?.decimalYears).toBe(2)
        expect(p2?.text).toBe('2 years')
        expect(p2?.isLegacyDecimal).toBe(true)
        expect(p2?.hasExplicitMonths).toBe(false)

        const exp46 = fn('4 years, 6 months')
        expect(exp46?.years).toBe(4)
        expect(exp46?.months).toBe(6)
        expect(exp46?.decimalYears).toBe(4.5)
        expect(exp46?.text).toBe('4 years, 6 months')
        expect(exp46?.isLegacyDecimal).toBe(false)
        expect(exp46?.hasExplicitMonths).toBe(true)

        const exp20 = fn('2 years, 0 months')
        expect(exp20?.years).toBe(2)
        expect(exp20?.months).toBe(0)
        expect(exp20?.decimalYears).toBe(2)
        expect(exp20?.text).toBe('2 years')
        expect(exp20?.isLegacyDecimal).toBe(false)
        expect(exp20?.hasExplicitMonths).toBe(true)

        const exp06 = fn('0 years, 6 months')
        expect(exp06?.years).toBe(0)
        expect(exp06?.months).toBe(6)
        expect(exp06?.decimalYears).toBe(0.5)
        expect(exp06?.text).toBe('6 months')
        expect(exp06?.isLegacyDecimal).toBe(false)
        expect(exp06?.hasExplicitMonths).toBe(true)

        expect(fn('4.5 years, 6 months')).toBeNull()

        expect(hasExp({ years: 4.5 })).toBe(false)
        expect(hasExp({ years: 4.5, yearsWhole: '', months: '', yearsText: '4.5 years' })).toBe(false)
        expect(isLeg({ years: 4.5 })).toBe(true)
        expect(isLeg({ years: 2.1, yearsWhole: '', months: '', yearsText: '2.1 years' })).toBe(true)
        expect(hasExp({ years: 4.5, yearsWhole: 4, months: 6 })).toBe(true)
        expect(isLeg({ years: 4.5, yearsWhole: 4, months: 6 })).toBe(false)

        expect(fmtMeta(2.1, { years: 2.1 }, 'long')).toBe('2.1 years')
        expect(fmtMeta(2.1, { years: 2.1 }, 'short')).toBe('2.1 yrs')
        expect(fmtMeta(4.5, { years: 4.5 }, 'long')).toBe('4.5 years')
        expect(fmtMeta(4.5, { years: 4.5 }, 'short')).toBe('4.5 yrs')
        expect(fmtMeta(2, { years: 2 }, 'long')).toBe('2 years')
        expect(fmtMeta(4.5, { years: 4.5, yearsWhole: 4, months: 6 }, 'long')).toBe('4 years, 6 months')
        expect(fmtMeta(4.5, { years: 4.5, yearsWhole: 4, months: 6 }, 'short')).toBe('4 yrs 6 mos')
        expect(fmtMeta(0.5, { years: 0.5, yearsWhole: 0, months: 6 }, 'long')).toBe('6 months')
      }
    })

    it('preserves legacy decimals (2.1 and 4.5) end-to-end through checkPage, conflicts, autoConfirmAll, Call B inputs, and report HTML (CA & US)', () => {
      for (const country of ['CA', 'US'] as const) {
        for (const legacyNum of [2.1, 4.5] as const) {
          const jCode = country === 'CA' ? 'CA-ON' : 'US-CA'
          const j = buildJurisdiction(jCode)!
          const answers: Record<string, any> =
            country === 'CA'
              ? { province: 'ON', age: 45, years: legacyNum, salary: 100000, offer: 20000 }
              : { usState: 'California', state: 'California', age: 45, years: legacyNum, salary: 100000, offer: 20000 }

          const callA: CallAOutput = {
            facts: [
              { key: 'contract_start', value: '2016-01-01', document: country === 'CA' ? 'contract' : 'agreement', where: 'p.1' },
              { key: 'last_day', value: '2026-12-01', document: country === 'CA' ? 'letter' : 'agreement', where: 'p.1' },
              { key: 'offer_amount', value: '$20,000', document: country === 'CA' ? 'letter' : 'agreement', where: 'p.1' },
            ],
            missing: [],
          }

          const ctx: CheckCtx = {
            country,
            answers,
            callA,
            contractStatus: 'added',
            check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
          }

          // Conflict card preserves legacy display ("2.1 years" or "4.5 years")
          const conf = conflicts(ctx).find((c) => c.key === 'years')
          expect(conf).toBeTruthy()
          expect(conf?.answers.value).toBe(legacyNum)
          expect(conf?.answers.display).toBe(`${legacyNum} years`)
          expect(conf?.answers.display).not.toContain('month')

          // Resolving conflict by keeping answers preserves legacy metadata cleanly
          ctx.check.dismissed.push('years')
          setRow(ctx, 'years', legacyNum, 'confirmed', { user: legacyNum, doc: conf!.document.value })
          writeBackToAnswers(ctx, 'years', legacyNum)
          autoConfirmAll(ctx)
          ctx.check.attested = true
          ctx.check.attested_at = '2026-12-01T12:05:00Z'

          expect(ctx.answers.years).toBe(legacyNum)
          expect(ctx.answers.yearsWhole).toBeUndefined()
          expect(ctx.answers.months).toBeUndefined()
          expect(ctx.answers.yearsText).toBe(`${legacyNum} years`)

          const model = buildModel(ctx)
          const yearsRow = model.groups.flatMap((g) => g.rows).find((r) => r.key === 'years')
          expect(yearsRow?.display).toBe(`${legacyNum} years`)

          const caseRow = makeBaseCase({
            country,
            jurisdiction_code: jCode,
            jurisdiction: j,
            answers: ctx.answers,
            contract_status: 'added',
            call_a: callA,
            check_state: ctx.check,
          })
          const callBIn = buildCallBInput(caseRow, ctx)
          const promptAns = answersForPrompt(caseRow, j, ctx)
          const nums = reportNumbers(callBIn.input)!

          const promptAnsIn = (callBIn.input.answers as any) || {}
          expect(promptAnsIn.years).toBe(legacyNum)
          expect(promptAnsIn.years_text).toBe(`${legacyNum} years`)
          expect(promptAnsIn.raw?.yearsWhole).toBeUndefined()
          expect(promptAnsIn.raw?.months).toBeUndefined()
          expect(promptAns.years).toBe(legacyNum)
          expect(promptAns.years_text).toBe(`${legacyNum} years`)
          expect(nums.factorValues?.service).toBe(`${legacyNum} years`)

          const html = renderReportHtml(
            makeReportPayload({
              cover: { role_line: `Manager · ${legacyNum} years`, place_line: j.name, name_line: 'Jordan Lee' },
              checks: [{ topic: 'Their offer', letter_says: '$20,000', status: 'bad', source_id: 'DOC-LETTER' }],
            }),
            {
              reportId: `FX-${country}-${legacyNum}`,
              jurisdiction: j,
              sources: sourcesFor(jCode),
              rulesAsOf: '2026-12-01',
              attestedAt: '2026-12-01',
              generatedAt: '2026-12-01',
              numbers: nums,
              answers: ctx.answers,
              input: callBIn.input,
            },
          )
          expect(html).toContain(`${legacyNum} years`)
          expect(html).not.toContain('4 years, 6 months')
          expect(html).not.toContain('2 years, 1 month')
        }
      }
    })

    it('transitions a legacy 4.5 decimal to explicit "4 years, 6 months" only after explicit user edit and handles 2y 0m & 0y 6m cleanly', () => {
      const ctx: CheckCtx = {
        country: 'CA',
        answers: { province: 'ON', age: 45, years: 4.5, salary: 100000, offer: 20000 },
        callA: { facts: [{ key: 'offer_amount', value: '$20,000', document: 'letter' }], missing: [] },
        contractStatus: 'never',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }

      // Unchanged legacy coerce keeps legacy metadata
      expect(coerce(ctx, 'years', 4.5)).toBe(4.5)
      setRow(ctx, 'years', 4.5, 'confirmed', { user: 4.5 })
      writeBackToAnswers(ctx, 'years', 4.5)
      expect(ctx.answers.yearsWhole).toBeUndefined()
      expect(ctx.answers.months).toBeUndefined()
      expect(buildModel(ctx).groups.flatMap((g) => g.rows).find((r) => r.key === 'years')?.display).toBe('4.5 years')

      // Explicit edit ("4 years, 6 months") transitions legacy decimal into Years + Months
      const explicitVal = coerce(ctx, 'years', '4 years, 6 months')
      expect(explicitVal).toBe(4.5)
      setRow(ctx, 'years', explicitVal, 'confirmed', { user: explicitVal })
      writeBackToAnswers(ctx, 'years', explicitVal)
      expect(ctx.answers.yearsWhole).toBe(4)
      expect(ctx.answers.months).toBe(6)
      expect(ctx.answers.yearsText).toBe('4 years, 6 months')
      expect(buildModel(ctx).groups.flatMap((g) => g.rows).find((r) => r.key === 'years')?.display).toBe('4 years, 6 months')

      const jON = buildJurisdiction('CA-ON')!
      const c = makeBaseCase({ jurisdiction_code: 'CA-ON', jurisdiction: jON, answers: ctx.answers, call_a: ctx.callA, check_state: ctx.check })
      const callBIn = buildCallBInput(c, ctx)
      const nums = reportNumbers(callBIn.input)!
      expect(nums.factorValues?.service).toBe('4 years, 6 months')
      const html = renderReportHtml(makeReportPayload({}), {
        reportId: 'FX-ON-46',
        jurisdiction: jON,
        sources: sourcesFor('CA-ON'),
        rulesAsOf: '2026-12-01',
        attestedAt: '2026-12-01',
        generatedAt: '2026-12-01',
        numbers: nums,
        answers: ctx.answers,
        input: callBIn.input,
      })
      expect(html).toContain('4 years, 6 months')

      // 0 years, 6 months & 2 years, 0 months round-trip
      const half = coerce(ctx, 'years', '0 years, 6 months')
      expect(half).toBe(0.5)
      setRow(ctx, 'years', half, 'confirmed', { user: half })
      writeBackToAnswers(ctx, 'years', half)
      expect(ctx.answers.yearsWhole).toBe(0)
      expect(ctx.answers.months).toBe(6)
      expect(buildModel(ctx).groups.flatMap((g) => g.rows).find((r) => r.key === 'years')?.display).toBe('6 months')

      const two = coerce(ctx, 'years', '2 years, 0 months')
      expect(two).toBe(2)
      setRow(ctx, 'years', two, 'confirmed', { user: two })
      writeBackToAnswers(ctx, 'years', two)
      expect(ctx.answers.yearsWhole).toBe(2)
      expect(ctx.answers.months).toBe(0)
      expect(buildModel(ctx).groups.flatMap((g) => g.rows).find((r) => r.key === 'years')?.display).toBe('2 years')
    })

    it('verifies ReportFlow, CA/US review pages, and Ready/Sales/Upload pages wire Option A legacy duration preservation cleanly', () => {
      const reportFlow = fs.readFileSync(path.resolve(__dirname, '../../../src/app/report/ReportFlow.tsx'), 'utf8')
      const caReview = fs.readFileSync(path.resolve(__dirname, '../../../src/components/report/ca/CanadaReviewPage.tsx'), 'utf8')
      const usReview = fs.readFileSync(path.resolve(__dirname, '../../../src/components/report/us/USReviewPage.tsx'), 'utf8')
      const readyPage = fs.readFileSync(path.resolve(__dirname, '../../../src/components/report/PaidReportReadyPage.tsx'), 'utf8')
      const salesPage = fs.readFileSync(path.resolve(__dirname, '../../../src/components/report/ReportSalesPage.tsx'), 'utf8')
      const uploadPage = fs.readFileSync(path.resolve(__dirname, '../../../src/components/report/ReportUploadPage.tsx'), 'utf8')

      for (const src of [reportFlow, caReview, usReview, readyPage, salesPage, uploadPage]) {
        expect(src).toContain('formatDurationForMeta')
      }
      for (const editorSrc of [reportFlow, caReview, usReview]) {
        expect(editorSrc).toContain('isLegacyDecimalInitial')
        expect(editorSrc).toContain('${check.yearsInt} years, ${check.monthsInt} months')
      }
      for (const reviewSrc of [caReview, usReview]) {
        expect(reviewSrc).toContain('else if (id === "years")')
      }
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // C3 — COURT-RANGE ROUNDING & PRESENTATION
  // ═════════════════════════════════════════════════════════════════════════
  describe('C3 — Court-range rounding & single-figure presentation', () => {
    it('rounds distinct bounds outward (floor low, ceil high) and collapses equal bounds into single figures', () => {
      // Equal bounds: never "2–2 months", "$14,167–$14,167", or "$14k–$14k"
      expect(formatCourtMonthsRange(2, 2, 'long')).toBe('2 months')
      expect(formatCourtMonthsRange(2, 2, 'short')).toBe('2 mo')
      expect(formatCourtDollarRangeExact(14167, 14167, (v) => `$${Math.round(v).toLocaleString('en-CA')}`)).toBe('$14,167')
      expect(formatCourtDollarRangeK(14167, 14167, { prefixAboutSingle: true })).toBe('about $14k')
      expect(formatCourtDollarRangeK(14167, 14167)).toBe('$14k')

      // Distinct bounds whose rounded k-values would collide -> outward rounding
      expect(formatCourtDollarRangeK(14100, 14900)).toBe('$14k–$15k')
      expect(feFormatK(14100, 14900)).toBe('$14k–$15k')
      // Distinct bounds inside same $1k bucket still avoid "$14k–$14k": outward gives $14k–$15k
      expect(formatCourtDollarRangeK(14100, 14400)).toBe('$14k–$15k')

      // Fractional month bounds round outward (2.4 -> 2, 3.2 -> 4)
      expect(formatCourtMonthsRange(2.4, 3.2, 'long')).toBe('2–4 months')
      expect(feFormatMonths(2.4, 3.2, 'short')).toBe('2–4 mo')
      expect(feFormatExact(14167, 14167, (n) => `$${n.toLocaleString()}`)).toBe('$14,167')

      // Text normalizer catches duplicate model prose like "2–2 months", "$14,167–$14,167", "$14k–$14k"
      expect(normalizeDuplicateRangeText('Courts award 2–2 months ($14,167–$14,167 or $14k–$14k).')).toBe(
        'Courts award 2 months ($14,167 or $14k).',
      )
      expect(feNormalizeDup('2 to 2 months')).toBe('2 months')
    })

    it('Scenario A (Equal range): BC 2 years, age 34 ($85,000, roleFactor 1.00) presents single clean court figures without duplicates', () => {
      const freeRes = computeFreeResult('CA', {
        province: 'BC',
        age: 34,
        years: 2,
        salary: 85000,
        roleKey: 'clerical',
        roleFactor: 1.00,
      }) as { covered: true; minimum: { amount: number }; common_law: { lowAmount: number; highAmount: number; lowMonths: number; highMonths: number } }

      expect(freeRes.common_law.lowMonths).toBe(freeRes.common_law.highMonths)
      expect(freeRes.common_law.lowAmount).toBe(freeRes.common_law.highAmount)

      const jBC = buildJurisdiction('CA-BC')!
      const html = renderReportHtml(
        makeReportPayload({
          cover: { role_line: 'Associate · 2 years', place_line: 'British Columbia, Canada', name_line: 'Sam Chen' },
          glance: `Court range is $${freeRes.common_law.lowAmount.toLocaleString()}–$${freeRes.common_law.highAmount.toLocaleString()} (${freeRes.common_law.lowMonths}–${freeRes.common_law.highMonths} months).`,
          checks: [
            { topic: 'Their offer', letter_says: '$3,269', status: 'bad', source_id: 'DOC-LETTER' },
            {
              topic: 'Reasonable notice',
              rule_says: `${freeRes.common_law.lowMonths}–${freeRes.common_law.highMonths} months`,
              status: 'info',
              source_id: 'BC-CL-1',
            },
          ],
        }),
        {
          reportId: 'FX-BC-C3',
          jurisdiction: jBC,
          sources: sourcesFor('CA-BC'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: {
            country: 'CA',
            minimum: { amount: freeRes.minimum.amount, weeks: 2, none: false },
            range: {
              low: freeRes.common_law.lowAmount,
              high: freeRes.common_law.highAmount,
              lowMonths: freeRes.common_law.lowMonths,
              highMonths: freeRes.common_law.highMonths,
              basis: 'Bardal',
            },
            offer: 6538,
            gauge: { low: freeRes.minimum.amount, high: freeRes.common_law.highAmount, offer: 6538, position: 0.3, label: 'Your offer — on the low end' },
            factorValues: { service: '2 years', age: '34' },
          },
          answers: { age: 34, years: 2, salary: 85000, offer: 6538 },
          input: {},
        },
      )

      const dupMonth = `${freeRes.common_law.lowMonths}–${freeRes.common_law.highMonths} months`
      const dupDollar = `$${freeRes.common_law.lowAmount.toLocaleString()}–$${freeRes.common_law.highAmount.toLocaleString()}`
      expect(html).not.toContain(dupMonth)
      expect(html).not.toContain(dupDollar)
      expect(html).not.toContain('$14k–$14k')
      expect(html).toContain(`${freeRes.common_law.lowMonths} months`)
    })

    it('Scenario B (Unequal range): BC 2 years, age 34 ($85,000, Middle management / Senior / Director, roleFactor 1.15) preserves distinct court range', () => {
      const freeRes = computeFreeResult('CA', {
        province: 'BC',
        age: 34,
        years: 2,
        salary: 85000,
        roleKey: 'middle_management',
        roleFactor: 1.15,
      }) as { covered: true; minimum: { amount: number }; common_law: { lowAmount: number; highAmount: number; lowMonths: number; highMonths: number } }

      expect(freeRes.common_law.lowMonths).toBeLessThan(freeRes.common_law.highMonths)
      expect(freeRes.common_law.lowAmount).toBeLessThan(freeRes.common_law.highAmount)

      const jBC = buildJurisdiction('CA-BC')!
      const html = renderReportHtml(
        makeReportPayload({
          cover: { role_line: 'Middle management · 2 years', place_line: 'British Columbia, Canada', name_line: 'Sam Chen' },
          glance: `Court range is $${freeRes.common_law.lowAmount.toLocaleString()}–$${freeRes.common_law.highAmount.toLocaleString()} (${freeRes.common_law.lowMonths}–${freeRes.common_law.highMonths} months).`,
          bottom_line: `Common-law range ${freeRes.common_law.lowMonths} to ${freeRes.common_law.highMonths} months.`,
          checks: [
            { topic: 'Their offer', letter_says: '$3,269', status: 'bad', source_id: 'DOC-LETTER' },
            {
              topic: 'Reasonable notice',
              rule_says: `${freeRes.common_law.lowMonths}–${freeRes.common_law.highMonths} months`,
              status: 'info',
              source_id: 'BC-CL-1',
            },
          ],
        }),
        {
          reportId: 'FX-BC-C3-B',
          jurisdiction: jBC,
          sources: sourcesFor('CA-BC'),
          rulesAsOf: '2026-12-01',
          attestedAt: '2026-12-01',
          generatedAt: '2026-12-01',
          numbers: {
            country: 'CA',
            minimum: { amount: freeRes.minimum.amount, weeks: 2, none: false },
            range: {
              low: freeRes.common_law.lowAmount,
              high: freeRes.common_law.highAmount,
              lowMonths: freeRes.common_law.lowMonths,
              highMonths: freeRes.common_law.highMonths,
              basis: 'Bardal',
            },
            offer: 6538,
            gauge: { low: freeRes.minimum.amount, high: freeRes.common_law.highAmount, offer: 6538, position: 0.3, label: 'Your offer — on the low end' },
            factorValues: { service: '2 years', age: '34', job_level: 'Middle management / Senior / Director' },
          },
          answers: { age: 34, years: 2, salary: 85000, offer: 6538, roleKey: 'middle_management', roleFactor: 1.15 },
          input: {},
        },
      )

      const rangeText = formatCourtMonthsRange(freeRes.common_law.lowMonths, freeRes.common_law.highMonths, 'long')
      expect(rangeText).toContain('–')
      expect(html).toContain(formatCourtDollarRangeExact(freeRes.common_law.lowAmount, freeRes.common_law.highAmount, (n) => `$${Math.round(n).toLocaleString()}`, { upToIfNoLow: true }))
    })
  })
})
