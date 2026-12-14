import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import * as CP from '../../src/fairexit/checkPage'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { summarizePayments, resolveOfferAndPayments } from '../../src/fairexit/payments'
import { summarizePayments as feSummarizePayments } from '../../../src/lib/payments'
import { buildCallBInput, answersForPrompt } from '../../src/fairexit/reportInputs'
import { renderReportHtml, reportNumbers, ReportJson } from '../../src/fairexit/reportOutput'
import { sourcesFor } from '../../src/fairexit/regionData'
import { yearsBetweenStrict, parseDate } from '../../src/fairexit/values'
import { flowService } from '../../src/services/flow.service'
import { caseService } from '../../src/services/case.service'
import { paymentService, setStripe } from '../../src/services/payment.service'
import { promptSha256 } from '../../src/fairexit/prompts'
import { env } from '../../src/config/env'
import type { CaseRow } from '../../src/fairexit/types'
import {
  extractDocYearsOfService,
  extractDocNonCompete,
  parseCalendarDate,
} from '../../../src/lib/confirmation-mismatch'
import { getUsVerdict, shouldShowNewYorkWarnNotice } from '../../../src/lib/free-check-verdict'

function makeTestCase(country: 'US' | 'CA', jCode: string, answers: Record<string, any>, facts: any[], overrides: Partial<CaseRow> = {}): CaseRow {
  const j = buildJurisdiction(jCode)!
  return {
    id: `case-verify-${country.toLowerCase()}`,
    public_id: `FX-VER-${country}`,
    user_id: null,
    token_hashes: ['tok'],
    platform: 'web',
    country,
    jurisdiction_code: jCode,
    jurisdiction: j,
    covered: true,
    industry: null,
    answers,
    free_result: null,
    status: 'checking',
    status_detail: null,
    job_started_at: null,
    email: 'verify@example.com',
    consent: null,
    remind: false,
    paid_at: '2026-12-01T10:00:00Z',
    payment_provider: 'mock',
    amount_cents: 5900,
    currency: country === 'US' ? 'USD' : 'CAD',
    contract_status: 'added',
    call_a: { facts, missing: [] },
    call_a_at: '2026-12-01T10:01:00Z',
    check_state: { rows: {}, attested: false, attested_at: null, dismissed: [] },
    attested_at: null,
    report_id: `RPT-VER-${country}`,
    report: null,
    report_inputs: null,
    report_ready_at: null,
    report_pdf_path: null,
    docs_delete_after: null,
    docs_deleted_at: null,
    report_delete_after: null,
    rules_version: '0.4.0',
    prompt_version: 'v0.9',
    prompt_sha256: promptSha256(),
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:01:00Z',
    ...overrides,
  }
}

describe('Outstanding Issues 1–5 + Prompt Integrity + Round 4 L8', () => {
  const origPayMode = env.PAYMENTS_MODE
  const origNodeEnv = env.NODE_ENV
  const origUsPrice = env.US_PAID_REPORT

  afterEach(() => {
    vi.restoreAllMocks()
    setStripe(null)
    ;(env as any).PAYMENTS_MODE = origPayMode
    ;(env as any).NODE_ENV = origNodeEnv
    ;(env as any).US_PAID_REPORT = origUsPrice
  })

  it('Prompt integrity: report-prompt-v0.11.3.txt hash remains completely unchanged (Round 7)', () => {
    expect(promptSha256()).toBe('91e5a385c1049594493d035e02a9c6bb2b9019f900b88059efe7b37790b88fbc')
  })

  // ═════════════════════════════════════════════════════════════════════════
  // ISSUE 1 — Years-of-service mismatch
  // ═════════════════════════════════════════════════════════════════════════
  describe('Issue 1 — Years-of-service mismatch detection & propagation', () => {
    const hireDate = 'April 24, 2017'
    const lastDay = 'October 2, 2026'

    it('detects 10 years 5 months typed vs April 24, 2017 – October 2, 2026 (~9 years 5 months) across US & CA (even if start row confirmed or hire_date in letter)', async () => {
      for (const country of ['US', 'CA'] as const) {
        const jCode = country === 'US' ? 'US-NY' : 'CA-ON'
        const answers = {
          ...(country === 'US' ? { usState: 'New York', state: 'New York' } : { province: 'ON', payroll: 'yes' }),
          age: 50,
          years: 10 + 5 / 12,
          yearsWhole: 10,
          months: 5,
          yearsText: '10 years, 5 months',
          salary: 120000,
          offer: 25000,
        }
        const facts = [
          { key: 'hire_date', value: hireDate, document: country === 'US' ? 'agreement' : 'letter', quote: 'Start date: April 24, 2017', where: 'p.1' },
          { key: 'last_day', value: lastDay, document: country === 'US' ? 'agreement' : 'letter', quote: 'Last day: October 2, 2026', where: 'p.1' },
        ]

        // Works even when contract_status is 'never' and contract_start was already confirmed
        let c = makeTestCase(country, jCode, answers, facts, {
          contract_status: 'never',
          check_state: {
            rows: {
              contract_start: { value: '2017-04-24', source: 'agreement', status: 'confirmed', user_value: null, doc_value: '2017-04-24', quote: null, where: null },
            },
            attested: false,
            attested_at: null,
            dismissed: [],
          },
        })

        const ctx: CP.CheckCtx = {
          country,
          answers: { ...c.answers },
          callA: c.call_a,
          contractStatus: c.contract_status,
          check: { ...c.check_state, rows: { ...c.check_state.rows }, dismissed: [] },
        }
        const conflict = CP.conflicts(ctx).find((x) => x.key === 'years')
        expect(conflict).toBeDefined()
        expect(conflict?.document.value).toBe(9.4)
        expect(conflict?.document.display).toBe('About 9 years, 5 months')
        expect(conflict?.answers.display).toBe('10 years, 5 months')

        // Client fallback agrees
        const feConflict = extractDocYearsOfService({ facts, checkRows: c.check_state.rows, answers, isUS: country === 'US' })
        expect(feConflict).not.toBeNull()
        expect(feConflict!.docYears).toBe(9.4)
        expect(feConflict!.docDisplay).toBe('About 9 years, 5 months')
        expect(feConflict!.userDisplay).toBe('10 years, 5 months')

        // Resolving via existing workflow propagates confirmed value to Call B and rules engine
        vi.spyOn(caseService, 'update').mockImplementation(async (_id, patch) => {
          c = { ...c, ...patch } as CaseRow
          return c
        })
        await flowService.resolveConflict(c, 'years', { choice: 'document' })
        expect(c.check_state.rows.years.value).toBe(9.4)
        expect(c.check_state.rows.years.status).toBe('confirmed')
        expect(c.answers.years).toBe(9.4)

        const resolvedCtx: CP.CheckCtx = {
          country,
          answers: c.answers,
          callA: c.call_a,
          contractStatus: c.contract_status,
          check: c.check_state,
        }
        CP.autoConfirmAll(resolvedCtx)
        const { input } = buildCallBInput(c, resolvedCtx) as any
        expect(input.answers.years).toBe(9.4)
        expect(input.confirmed_facts.rows.years.value).toBe(9.4)
        expect(input.minimum.inputs.years).toBe(9.4)
        expect(answersForPrompt(c, c.jurisdiction, resolvedCtx).years).toBe(9.4)
      }
    })

    it('handles matching dates, missing hire date, missing last day, invalid dates, below-tolerance (<0.5), at/above tolerance (>=0.5), and 0 years', () => {
      // Invalid calendar date never rolls over or invents duration
      expect(parseDate('February 30, 2026')).toBeNull()
      expect(parseCalendarDate('2026-02-30')).toBeNull()
      expect(yearsBetweenStrict('2017-04-24', 'February 30, 2026')).toBeNull()
      expect(yearsBetweenStrict('2017-04-24', null)).toBeNull()
      expect(yearsBetweenStrict('2026-10-02', '2026-01-01')).toBeNull() // end before start

      const makeCheck = (yearsAns: number, facts: any[]) =>
        CP.conflicts({
          country: 'US',
          answers: { usState: 'New York', age: 40, years: yearsAns, salary: 100000 },
          callA: { facts, missing: [] },
          contractStatus: 'added',
          check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
        }).find((x) => x.key === 'years')

      const baseFacts = [
        { key: 'contract_start', value: '2017-04-24', document: 'contract' },
        { key: 'last_day', value: '2026-10-02', document: 'agreement' },
      ]

      // Matching answer (~9.42 yrs) & below 0.5 tolerance (9.7 yrs) -> no conflict
      expect(makeCheck(9 + 5 / 12, baseFacts)).toBeUndefined()
      expect(makeCheck(9.7, baseFacts)).toBeUndefined()
      expect(extractDocYearsOfService({ facts: baseFacts, answers: { years: 9.7 }, isUS: true })).toBeNull()

      // At/above 0.5 tolerance (exact 0.51 diff) & 0 years typed vs 0.65 doc years -> triggers conflict
      expect(makeCheck(10.0, baseFacts)).toBeDefined()
      const zeroUserConflict = makeCheck(0, [
        { key: 'hire_date', value: '2026-01-01', document: 'agreement' },
        { key: 'last_day', value: '2026-09-01', document: 'agreement' },
      ])
      expect(zeroUserConflict).toBeDefined()
      expect(zeroUserConflict?.answers.value).toBe(0)

      // Missing hire date, missing last day, or invalid dates -> no conflict and NO Date.now() invention
      expect(makeCheck(2, [{ key: 'last_day', value: '2026-10-02', document: 'agreement' }])).toBeUndefined()
      expect(makeCheck(2, [{ key: 'contract_start', value: '2017-04-24', document: 'contract' }])).toBeUndefined()
      expect(makeCheck(2, [{ key: 'contract_start', value: '2017-04-24', document: 'contract' }, { key: 'last_day', value: 'February 30, 2026', document: 'agreement' }])).toBeUndefined()
      expect(extractDocYearsOfService({ facts: [{ key: 'contract_start', value: '2017-04-24', document: 'contract' }], answers: { years: 2 }, isUS: true })).toBeNull()
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // ISSUE 2 — Non-compete mismatch
  // ═════════════════════════════════════════════════════════════════════════
  describe('Issue 2 — Non-compete multi-document evidence & confirmation', () => {
    it('detects 18-month offer-letter non-compete reaffirmed by agreement even when agreement non_compete says "not mentioned" and user answered No', async () => {
      const facts = [
        {
          key: 'non_compete',
          value: 'not mentioned',
          document: 'agreement',
          quote: null,
          where: 'Separation Agreement',
          confidence: 'high',
        },
        {
          key: 'non_compete',
          value: '18 months',
          document: 'contract',
          quote: 'You agree not to compete for eighteen (18) months following separation.',
          where: 'Offer Letter, Section 7',
          confidence: 'high',
        },
        {
          key: 'contract_mentioned',
          value: 'Section 9 reaffirms your non-compete obligations from the Offer Letter.',
          document: 'agreement',
          quote: 'Your post-employment non-compete obligations remain in effect.',
          where: 'Separation Agreement, Section 9',
          confidence: 'high',
        },
      ]

      let c = makeTestCase('US', 'US-NY', { usState: 'New York', age: 45, years: 9, salary: 120000, nc: 'no' }, facts)
      const ctx: CP.CheckCtx = {
        country: 'US',
        answers: { ...c.answers },
        callA: c.call_a,
        contractStatus: 'added',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }

      const list = CP.conflicts(ctx)
      const ncConflicts = list.filter((x) => x.key === 'non_compete')
      expect(ncConflicts).toHaveLength(1) // Never duplicated
      expect(ncConflicts[0].document.value).toBe('yes')
      expect(ncConflicts[0].answers.value).toBe('no')
      expect(ncConflicts[0].document.quote).toContain('eighteen (18) months')
      expect(ncConflicts[0].document.where).toContain('Offer Letter, Section 7')

      // Client extractor produces exact same result
      const feNc = extractDocNonCompete(facts, true)
      expect(feNc?.value).toBe('yes')
      expect(feNc?.display).toContain('18 months')
      expect(feNc?.source).toBe('contract')

      // Confirming document value updates answers & Call B inputs
      vi.spyOn(caseService, 'update').mockImplementation(async (_id, patch) => {
        c = { ...c, ...patch } as CaseRow
        return c
      })
      await flowService.resolveConflict(c, 'non_compete', { choice: 'document' })
      expect(c.check_state.rows.non_compete.value).toBe('yes')
      expect(c.check_state.rows.non_compete.status).toBe('confirmed')
      expect(c.answers.nc).toBe('yes')

      const nextCtx: CP.CheckCtx = { country: 'US', answers: c.answers, callA: c.call_a, contractStatus: 'added', check: c.check_state }
      CP.autoConfirmAll(nextCtx)
      const { input } = buildCallBInput(c, nextCtx) as any
      expect(input.answers.non_compete).toBe('yes')
      expect(input.confirmed_facts.rows.non_compete.value).toBe('yes')
    })

    it('handles no non-compete + No, non-compete + Yes, ambiguous evidence, and unrelated agreement references safely', () => {
      const makeNcConflict = (ncAnswer: string, facts: any[]) =>
        CP.conflicts({
          country: 'US',
          answers: { usState: 'New York', age: 45, years: 5, salary: 100000, nc: ncAnswer },
          callA: { facts, missing: [] },
          contractStatus: 'added',
          check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
        }).filter((x) => x.key === 'non_compete')

      // 1. No non-compete exists and user answers No -> no mismatch
      expect(makeNcConflict('no', [{ key: 'non_compete', value: 'No', document: 'agreement' }])).toEqual([])

      // 2. Non-compete exists and user answers Yes -> no mismatch
      expect(makeNcConflict('yes', [{ key: 'non_compete', value: 'Yes (18 months)', document: 'contract' }])).toEqual([])

      // 3. Ambiguous / insufficient evidence or unrelated Confidentiality Agreement reference -> NEVER invent non-compete
      const ambiguousFacts = [
        { key: 'non_compete', value: 'ambiguous / unclear', document: 'contract' },
        { key: 'contract_mentioned', value: 'Employee Confidentiality and Proprietary Rights Agreement', document: 'agreement' },
      ]
      expect(extractDocNonCompete(ambiguousFacts, true)).toBeNull()
      expect(makeNcConflict('no', ambiguousFacts)).toEqual([])
      expect(makeNcConflict('no', [])).toEqual([])
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // ISSUES 3 & 4 — Payment reconciliation & unified authoritative PDF/HTML path
  // ═════════════════════════════════════════════════════════════════════════
  describe('Issues 3 & 4 — Call A/B payment reconciliation and unified rendering path', () => {
    it('reconciles Call A unconditional items when Call B returns empty unconditional + non-empty conditional (never drops to $0)', () => {
      const callAFacts = [
        { key: 'payment_items', value: 'Termination pay | $17,308 | Paid either way', document: 'letter' },
        { key: 'payment_items', value: 'Severance pay | $31,370 | Paid either way', document: 'letter' },
        { key: 'payment_items', value: 'Additional payment | $5,000 | Only if you sign', document: 'letter' },
      ]
      const incompleteCallBPayments = {
        unconditional: [],
        conditional: [{ label: 'Conditional payment', amount: 5000 }],
      }

      const beSum = summarizePayments(incompleteCallBPayments, callAFacts)
      const feSum = feSummarizePayments(incompleteCallBPayments, callAFacts)
      expect(beSum).toEqual(feSum)
      expect(beSum.paidEitherWay).toBe(48678)
      expect(beSum.conditionalAdded).toBe(5000)
      expect(beSum.ifSigned).toBe(53678) // $5,000 is not double-counted
      expect(beSum.eitherWay).toHaveLength(2)
      expect(beSum.ifSignedItems).toHaveLength(1)

      // Unified through reportInputs -> reportNumbers -> renderReportHtml -> flowService.report
      const jON = buildJurisdiction('CA-ON')!
      const c = makeTestCase('CA', 'CA-ON', { province: 'ON', age: 57, years: 14.6, salary: 112500, payroll: 'yes', offer: 48678 }, callAFacts)
      const ctx: CP.CheckCtx = { country: 'CA', answers: c.answers, callA: c.call_a, contractStatus: 'never', check: c.check_state }
      CP.autoConfirmAll(ctx)
      ctx.check.attested = true
      const { input } = buildCallBInput(c, ctx)
      const nums = reportNumbers(input, incompleteCallBPayments)!
      expect(nums.payments?.paidEitherWay).toBe(48678)
      expect(nums.payments?.conditionalAdded).toBe(5000)
      expect(nums.payments?.ifSigned).toBe(53678)
      expect(nums.gauge?.offer).toBe(48678)

      const reportPayload: ReportJson = {
        cover: { name_line: 'Alex', role_line: 'Manager · 14.6 years', place_line: 'Ontario' },
        glance: 'Paid either way: $48,678. Only if you sign: $5,000.',
        confirmed_line: 'Confirmed December 1, 2026.',
        rules_as_of: 'Rules as of December 1, 2026.',
        payments: incompleteCallBPayments,
        checks: [{ topic: 'Their offer', letter_says: '$48,678', status: 'ok', source_id: 'DOC-LETTER' }],
        release_check: [],
        myths: [],
        clauses: [],
        questions: [],
        next_steps: [],
        citations_used: [],
      }

      const html = renderReportHtml(reportPayload, {
        reportId: 'FX-PAY-RECON',
        jurisdiction: jON,
        sources: sourcesFor(jON),
        rulesAsOf: '2026-12-01',
        attestedAt: '2026-12-01T12:00:00Z',
        generatedAt: '2026-12-01T12:05:00Z',
        numbers: nums,
        answers: c.answers,
        input,
      })

      expect(html).toContain('Total paid either way</span><b>$48,678</b>')
      expect(html).toContain('Total if you sign</span><b>$53,678</b>')
      expect(html).toContain('$48,678 paid either way · $53,678 if you sign')
      expect(html).not.toContain('Total paid either way</span><b>$0</b>')

      // flowService.report exposes same reconciled breakdown
      const readyCase: CaseRow = {
        ...c,
        status: 'ready',
        attested_at: '2026-12-01T12:00:00Z',
        report_ready_at: '2026-12-01T12:05:00Z',
        report_inputs: { input } as any,
        report: reportPayload as any,
      }
      const apiRep = flowService.report(readyCase)
      expect(apiRep.numbers?.payments?.paidEitherWay).toBe(48678)
      expect(apiRep.report.payments.total_unconditional).toBe(48678)
      expect(apiRep.report.payments.total_if_signed).toBe(53678)
      expect(apiRep.report.payments.unconditional).toHaveLength(2)
    })

    it('preserves genuine $0 paid either way, handles null/malformed payloads safely, and honors stay bonus / owed_anyway / held / expired rules', () => {
      // Genuine $0 paid either way
      const conditionalOnly = summarizePayments(
        { unconditional: [], conditional: [{ label: 'Severance lump sum', amount: 20192 }] },
        [{ key: 'payment_items', value: 'Severance lump sum | $20,192 | Only if you sign' }],
      )
      expect(conditionalOnly.paidEitherWay).toBe(0)
      expect(conditionalOnly.conditionalAdded).toBe(20192)
      expect(conditionalOnly.ifSigned).toBe(20192)

      // Malformed/null inputs never throw
      const malformed = summarizePayments({
        unconditional: [null as any, { label: '', amount: null }, 'Stay bonus if you work to Dec 31 | $4,000 | conditional on working until Dec 31' as any],
        conditional: 'bad-type' as any,
        held_or_forfeited: [
          { label: 'Unused vacation pay', amount: 1800, note: 'held until you sign' },
          { label: 'Q4 pro-rata commission', amount: 3000, when: 'held until you sign', note: 'paid if you sign' },
          { label: 'Unvested RSUs', amount: 9000, note: 'forfeited on termination' },
        ],
      })
      expect(malformed.paidEitherWay).toBe(4000) // Stay bonus
      expect(malformed.owedAnywayTotal).toBe(1800) // K9 vacation excluded from offer totals
      expect(malformed.conditionalAdded).toBe(3000) // K1 non-owed held until signing counts in ifSigned
      expect(malformed.ifSigned).toBe(7000)
      expect(malformed.heldOrForfeited).toHaveLength(1)

      // K16: Expired offer never counts as currently available offer
      const expired = summarizePayments({
        unconditional: [],
        conditional: [{ label: 'Release severance', amount: 15000, expired: true }],
      })
      expect(expired.hasExpiredConditional).toBe(true)
      expect(expired.conditionalAdded).toBe(0)
      expect(expired.ifSigned).toBe(0)
      const resolvedExp = resolveOfferAndPayments({
        payments: { unconditional: [], conditional: [{ label: 'Release severance', amount: 15000, expired: true }] },
        fallbackAnswerOffer: 15000,
      })
      expect(resolvedExp.offerAmount).toBe(0)

      const jUS = buildJurisdiction('US-NY')!
      const expHtml = renderReportHtml(
        {
          cover: { name_line: 'Sam', role_line: 'Analyst · 4 years', place_line: 'New York' },
          glance: 'The signing date passed and the offer may no longer be open.',
          confirmed_line: 'Confirmed Dec 1, 2026.',
          payments: { unconditional: [], conditional: [{ label: 'Release severance', amount: 15000, expired: true }] },
          checks: [],
          release_check: [],
          myths: [],
          clauses: [],
          questions: [],
          next_steps: [],
          citations_used: [],
        } as any,
        { reportId: 'FX-EXP', jurisdiction: jUS, sources: sourcesFor(jUS), rulesAsOf: '2026-12-01', attestedAt: '2026-12-01', generatedAt: '2026-12-01', answers: {}, input: {} },
      )
      expect(expHtml).toContain('(deadline passed)')
      expect(expHtml).toContain('Offer expired (deadline passed)')
      expect(expHtml).not.toContain('Total if you sign</span><b>$15,000</b>')
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // ISSUE 5 — New York WARN in USFlow.tsx getUsVerdict & sidebar
  // ═════════════════════════════════════════════════════════════════════════
  describe('Issue 5 — New York WARN excluded for individual termination across verdict and sidebar', () => {
    it('omits NY WARN 90-day note for confirmed individual termination and includes it for group layoff / unsure', () => {
      const individual = getUsVerdict({ state: 'New York', age: 42, groupLayoff: 'no', others: 'me', ended: 'layoff' })
      expect(individual.reasons.some(([msg]) => /New York's WARN Act/i.test(msg))).toBe(false)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'no', others: 'me', ended: 'layoff' })).toBe(false)

      const groupYes = getUsVerdict({ state: 'New York', age: 42, groupLayoff: 'yes', others: '50', ended: 'mass' })
      expect(groupYes.reasons.some(([msg]) => /New York's WARN Act/i.test(msg))).toBe(true)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'yes', others: '50', ended: 'mass' })).toBe(true)

      const unsure = getUsVerdict({ state: 'New York', age: 42, groupLayoff: 'unsure', others: 'unsure' })
      expect(unsure.reasons.some(([msg]) => /New York's WARN Act/i.test(msg))).toBe(true)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'unsure', others: 'unsure' })).toBe(true)

      // Round 5 item 3c: "Just me" hides the state layoff-law line in CA/NY/NJ/IL, but California keeps its non-compete note
      const ca = getUsVerdict({ state: 'California', age: 42, groupLayoff: 'no', others: 'me' })
      expect(ca.reasons.some(([msg]) => /Cal-WARN/i.test(msg))).toBe(false)
      expect(ca.reasons.some(([msg]) => /non-compete/i.test(msg))).toBe(true)
      const caGroup = getUsVerdict({ state: 'California', age: 42, groupLayoff: 'yes', others: '50', ended: 'mass' })
      expect(caGroup.reasons.some(([msg]) => /Cal-WARN/i.test(msg))).toBe(true)
      for (const st of ['New Jersey', 'Illinois']) {
        const r = getUsVerdict({ state: st, age: 42, groupLayoff: 'no', others: 'me' })
        expect(r.reasons.some(([msg]) => new RegExp(st.split(' ').pop()!, 'i').test(msg) && /WARN|severance/i.test(msg))).toBe(false)
      }
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // ROUND 4 L8 — Exclude Klarna (card + link only) on Stripe checkout & PI
  // ═════════════════════════════════════════════════════════════════════════
  describe('Round 4 L8 — Stripe allowed_payment_method_types restricted to card + link', () => {
    it('passes allowed_payment_method_types: ["card", "link"] on Checkout Sessions and PaymentIntents', async () => {
      ;(env as any).PAYMENTS_MODE = 'live'
      ;(env as any).NODE_ENV = 'production'
      ;(env as any).US_PAID_REPORT = 'price_us_l8_test'

      const createSession = vi.fn().mockResolvedValue({ id: 'cs_l8', url: 'https://checkout.stripe.com/pay/cs_l8' })
      const createPi = vi.fn().mockResolvedValue({ id: 'pi_l8', client_secret: 'sec_l8', amount: 5900, currency: 'usd' })
      setStripe({
        prices: { retrieve: vi.fn().mockResolvedValue({ id: 'price_us_l8_test', active: true, currency: 'usd', unit_amount: 5900 }) },
        checkout: { sessions: { create: createSession } },
        paymentIntents: { create: createPi },
      } as any)

      const dbModule = await import('../../src/config/db')
      vi.spyOn(dbModule, 'db').mockReturnValue({
        from: () => ({ upsert: vi.fn().mockResolvedValue({ data: null, error: null }) }),
      } as any)

      const c = makeTestCase('US', 'US-NY', {}, [], { paid_at: null, status: 'free_check' })
      await paymentService.stripeCheckout(c, { successUrl: 'https://fairexit.io/report', cancelUrl: 'https://fairexit.io/report' })
      expect(createSession).toHaveBeenCalledWith(
        expect.objectContaining({ allowed_payment_method_types: ['card', 'link'] }),
        expect.anything(),
      )

      await paymentService.stripePaymentIntent(c)
      expect(createPi).toHaveBeenCalledWith(
        expect.objectContaining({ allowed_payment_method_types: ['card', 'link'] }),
        expect.anything(),
      )
    })
  })

  it('Frontend review components wire Issues 1 & 2 conflict resolution and last_day refresh cleanly', () => {
    const repoRoot = path.resolve(__dirname, '..', '..', '..')
    const usSrc = fs.readFileSync(path.join(repoRoot, 'src/components/report/us/USReviewPage.tsx'), 'utf8')
    const caSrc = fs.readFileSync(path.join(repoRoot, 'src/components/report/ca/CanadaReviewPage.tsx'), 'utf8')

    expect(usSrc).toContain('extractDocYearsOfService')
    expect(usSrc).toContain('extractDocNonCompete')
    expect(usSrc).toContain('data-testid="years-conflict-card"')
    expect(usSrc).toContain('data-testid="noncompete-conflict-card"')
    expect(usSrc).toContain('handleChooseNonCompeteConflict')
    expect(usSrc).toContain('unresolvedNonCompeteConflict')

    expect(caSrc).toContain('extractDocYearsOfService')
    expect(caSrc).toContain('data-testid="years-conflict-card"')
    expect(caSrc).toContain('nextYrs = extractDocYearsOfService')
  })
})
