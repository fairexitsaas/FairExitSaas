import fs from 'fs'
import path from 'path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as CP from '../../src/fairexit/checkPage'
import { computeFreeResult } from '../../src/fairexit/freeCheck'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { mockCallB } from '../../src/fairexit/mocks'
import { sourcesFor } from '../../src/fairexit/regionData'
import { answersForPrompt, buildCallBInput } from '../../src/fairexit/reportInputs'
import { renderReportHtml, reportNumbers } from '../../src/fairexit/reportOutput'
import { getQrSiteOrigin, reportLawyerUrl, reportQrSvg } from '../../src/fairexit/reportQr'
import { estimate } from '../../src/fairexit/severanceRules'
import type { CaseRow } from '../../src/fairexit/types'
import { calculateAgeOnDate } from '../../src/fairexit/values'
import * as aiMod from '../../src/services/ai.service'
import { caseService } from '../../src/services/case.service'
import { flowService } from '../../src/services/flow.service'
import { leadSummary } from '../../src/services/lead.service'
import { reviewService } from '../../src/services/review.service'
import * as bg from '../../src/utils/background'
import { MismatchRow, findMismatches } from '../../../src/components/report/mismatch-row'
import { buildMismatchRows, extractDocAge } from '../../../src/lib/confirmation-mismatch'
import { ROLE_FACTOR_BY_KEY, ROLE_OPTIONS, resolveRoleOption } from '../../../src/lib/roles'

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..')

function makeCase(overrides: Partial<CaseRow> = {}): CaseRow {
  const jON = buildJurisdiction('CA-ON')!
  return {
    id: 'case-dec01-test',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    session_id: 'sess-dec01',
    country: 'CA',
    region: 'ON',
    jurisdiction_code: 'CA-ON',
    jurisdiction: jON,
    answers: {
      province: 'ON',
      age: 54,
      years: 10,
      salary: 120000,
      offer: 25000,
      roleKey: 'salesperson',
      roleFactor: 1.08,
      roleLabel: 'Salesperson / Sales manager',
      role: 'salesperson',
      payroll: 'yes',
    },
    free_result: null,
    paid: true,
    paid_at: '2026-12-01T10:01:00Z',
    stripe_session_id: 'cs_dec01',
    stripe_amount_cents: 5900,
    email: 'tester@example.com',
    contract_status: 'added',
    call_a: {
      facts: [
        { key: 'date_of_birth', value: '1969-05-10', document: 'contract', quote: 'DOB: May 10, 1969', where: 'Employment Agreement s.1' },
        { key: 'last_day', value: '2026-10-15', document: 'letter', quote: 'Last working day October 15, 2026', where: 'Termination Letter p.1' },
        { key: 'offer_amount', value: '$25,000', document: 'letter' },
        { key: 'annual_pay', value: '$120,000', document: 'letter' },
      ],
      missing: [],
    } as any,
    check_state: { rows: {}, agreed: false, attested: false },
    report_id: 'FE-2026-DEC01',
    report: null,
    status: 'checking',
    status_detail: null,
    error_message: null,
    free_email_sent: false,
    ready_email_sent: false,
    ...overrides,
  }
}


// Round 7 #3: attest no longer confirms rows. Before attesting, the person confirms every row:
// "Confirm all", then "Not sure" on any required row still left (blank rows are never auto-ticked).
async function confirmEveryRow(getCase: () => Promise<any>) {
  await flowService.confirmAllRows(await getCase())
  const model: any = flowService.checkModel(await getCase())
  for (const r of model.groups.flatMap((g: any) => g.rows || [])) {
    if (r.required && !r.counted) await flowService.rowAction(await getCase(), r.key, { action: 'not_sure' })
  }
}

describe('FairExit Consolidated Corrections (2026-12-01)', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete process.env.PUBLIC_SITE_URL
  })

  describe('H1 — Fix Salesperson dropdown value collision', () => {
    it('assigns unique keys and preserves exact factors across all 8 roles', () => {
      expect(ROLE_OPTIONS).toHaveLength(8)
      const keys = ROLE_OPTIONS.map((r) => r.key)
      expect(new Set(keys).size).toBe(8)
      expect(CP.ROLE_OPTIONS).toHaveLength(8)
      expect(new Set(CP.ROLE_OPTIONS.map((r) => r.key)).size).toBe(8)

      const expectedFactors: Array<[string, string, number]> = [
        ['upper_management', 'Upper management (VP, C-suite, executive)', 1.25],
        ['middle_management', 'Middle management / Senior / Director', 1.15],
        ['lower_management', 'Lower management / Supervisor', 1.10],
        ['professional', 'Professional (accountant, engineer, etc.)', 1.12],
        ['technical', 'Technical / skilled trade', 1.08],
        ['salesperson', 'Salesperson / Sales manager', 1.08],
        ['clerical', 'Clerical / administrative', 1.00],
        ['labourer', 'Labourer / general', 1.00],
      ]

      for (const [key, label, factor] of expectedFactors) {
        const opt = ROLE_OPTIONS.find((r) => r.key === key)
        expect(opt).toBeDefined()
        expect(opt!.label).toBe(label)
        expect(opt!.factor).toBe(factor)
        expect(ROLE_FACTOR_BY_KEY[key]).toBe(factor)
        expect(CP.ROLE_FACTOR_BY_KEY[key]).toBe(factor)
      }
    })

    it('keeps Salesperson distinct from Technical across persistence, answer restoration, calculations, lead notes, and report output', () => {
      const salesperson = resolveRoleOption({ roleKey: 'salesperson' })
      expect(salesperson?.key).toBe('salesperson')
      expect(salesperson?.label).toBe('Salesperson / Sales manager')
      expect(salesperson?.factor).toBe(1.08)

      // Navigating backward/refresh with saved answers preserves Salesperson and never flips to Technical
      const restored = resolveRoleOption({ role: 'salesperson', roleFactor: 1.08, roleLabel: 'Salesperson / Sales manager' })
      expect(restored?.key).toBe('salesperson')

      // Legacy 1.08 + Salesperson label fallback also resolves to salesperson
      const legacy = resolveRoleOption({ role: '1.08', roleLabel: 'Salesperson / Sales manager' })
      expect(legacy?.key).toBe('salesperson')
      expect(legacy?.factor).toBe(1.08)

      // Calculations keep exact 1.08 Bardal factor
      const freeSales = computeFreeResult('CA', { province: 'ON', age: 45, years: 8, salary: 100000, roleKey: 'salesperson', roleFactor: 1.08 })
      const freeTech = computeFreeResult('CA', { province: 'ON', age: 45, years: 8, salary: 100000, roleKey: 'technical', roleFactor: 1.08 })
      expect(freeSales.common_law).toEqual(freeTech.common_law)

      // CheckPage role row writes unique roleKey, label, and numeric factor back to answers
      const roleRow = CP.rowDefs('CA').find((r) => r.key === 'role')!
      const ans: Record<string, unknown> = { province: 'ON', age: 45, years: 8, salary: 100000 }
      roleRow.toAnswers!('salesperson', ans)
      expect(ans.roleKey).toBe('salesperson')
      expect(ans.role).toBe('Salesperson / Sales manager')
      expect(ans.roleLabel).toBe('Salesperson / Sales manager')
      expect(ans.roleFactor).toBe(1.08)

      // Lead notes & Report output preserve "Salesperson / Sales manager"
      const lead = leadSummary({ answers: ans, jurisdiction_code: 'CA-ON' } as CaseRow)
      expect(lead.role_level).toBe('Salesperson / Sales manager')

      const c = makeCase({ answers: ans })
      const ctx: CP.CheckCtx = { country: 'CA', answers: c.answers, callA: c.call_a, contractStatus: 'added', check: c.check_state }
      const { input } = buildCallBInput(c, ctx)
      const numbers = reportNumbers(input)!
      expect(numbers.factorValues?.job_level).toBe('Salesperson / Sales manager')
      expect(answersForPrompt(c, c.jurisdiction, ctx).role).toContain('Salesperson / Sales manager')

      // UI flows use occ.key instead of colliding factor strings
      const caFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'questions', 'CanadaFlow.tsx'), 'utf8')
      const usFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'questions', 'USFlow.tsx'), 'utf8')
      const caRev = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'ca', 'CanadaReviewPage.tsx'), 'utf8')
      expect(caFlow).toContain('ROLE_OPTIONS')
      expect(caFlow.includes('value={occ.key}')).toBe(true)
      expect(usFlow.includes('resolveRoleOption') && usFlow.includes('roleKey: selectedRole.key')).toBe(true)
      expect(caRev).toContain('ROLE_OPTIONS')
    })
  })

  describe('H2 — Remove "Explain each question" hints and fix region gating/wording', () => {
    it('removes Explain each question toggles, whyCopy, and hint boxes from CA and US flows', () => {
      const caFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'questions', 'CanadaFlow.tsx'), 'utf8')
      const usFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'questions', 'USFlow.tsx'), 'utf8')

      for (const content of [caFlow, usFlow]) {
        expect(/explainOn|whyCopy|Explain each question|Why we ask/i.test(content)).toBe(false)
        expect(content.includes('fx_plain')).toBe(false)
      }

      // Ontario-only $2.5M payroll gating (excluded in federal, BC, AB, NB, etc.)
      expect(caFlow.includes('state.province === "ON" && state.federal !== "yes"')).toBe(true)
      // Federal explanation sub-line uses selected province name rather than hardcoded Ontario
      expect(caFlow.includes('Most ${PROVINCE_NAMES[state.province] || state.province} jobs are provincially regulated.')).toBe(true)
      expect(caFlow.includes('federal law in Ottawa applies, not Ontario law')).toBe(false)
    })

    it('removes Ontario-specific clause wording from the upload page and gates payroll sidebar display to ON non-federal', () => {
      const raw = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'ReportUploadPage.tsx'), 'utf8')
      const normalized = raw.replace(/\s+/g, ' ')
      expect(normalized.includes('Courts have struck down many of these clauses.')).toBe(true)
      expect(/Ontario courts|Ontario minimum/i.test(raw)).toBe(false)
      expect(raw.includes('data.province === "ON" || data.provinceName === "Ontario"') && raw.includes('data.federal !== "Yes"')).toBe(true)
    })
  })

  describe('H3 — Verify document date of birth against entered age on last working day', () => {
    it('calculates age on last working day (respecting birthday boundary and without Date.now)', () => {
      // Born May 10, 1969 -> on Oct 15, 2026 = 57
      expect(calculateAgeOnDate('1969-05-10', '2026-10-15')).toBe(57)
      // Born Oct 20, 1969 -> on Oct 15, 2026 = 56 (birthday not yet reached)
      expect(calculateAgeOnDate('1969-10-20', '2026-10-15')).toBe(56)
      // Born Oct 15, 1969 -> exact birthday on Oct 15, 2026 = 57
      expect(calculateAgeOnDate('1969-10-15', '2026-10-15')).toBe(57)
      // Historical reference date proves last_day is used rather than today
      expect(calculateAgeOnDate('1969-05-10', '2020-05-10')).toBe(51)
    })

    it('detects 57 vs 54 mismatch on Ontario documents and propagates chosen age to engine, Call B, and HTML report', async () => {
      const c = makeCase()
      const docAge = extractDocAge(c.call_a!.facts as any, false, '2026-10-15')
      expect(docAge?.value).toBe(57)

      const mmRows = buildMismatchRows({
        answers: c.answers,
        facts: c.call_a!.facts as any,
        isUS: false,
      })
      expect(mmRows.age).toBeDefined()
      expect(mmRows.age!.user_value).toBe(54)
      expect(mmRows.age!.doc_value).toBe(57)
      expect(findMismatches(mmRows).map((m) => m.key)).toEqual(['age'])

      const htmlMismatch = renderToStaticMarkup(
        React.createElement(MismatchRow, {
          m: findMismatches(mmRows)[0],
          onChoose: () => {},
        }),
      )
      expect(htmlMismatch).toContain('Use document')
      expect(htmlMismatch).toContain('57')
      expect(htmlMismatch).toContain('Use my answer')
      expect(htmlMismatch).toContain('54')

      // Backend checkPage detects conflict and respects confirmed last_day override
      const ctx: CP.CheckCtx = { country: 'CA', answers: c.answers, callA: c.call_a, contractStatus: 'added', check: c.check_state }
      const conflicts = CP.conflicts(ctx)
      const ageConflict = conflicts.find((cf) => cf.key === 'age')
      expect(ageConflict?.document.value).toBe(57)
      expect(ageConflict?.answers.value).toBe(54)

      // Choosing document age 57 propagates downstream to engine, Call B, and rendered PDF/HTML report
      let storedDoc = makeCase()
      vi.spyOn(caseService, 'update').mockImplementation(async (_id, patch) => {
        storedDoc = { ...storedDoc, ...patch } as CaseRow
        return storedDoc
      })
      await flowService.resolveConflict(storedDoc, 'age', { choice: 'document' })
      expect(storedDoc.answers.age).toBe(57)
      expect(storedDoc.check_state.rows?.age?.value).toBe(57)

      const ctxDoc: CP.CheckCtx = { country: 'CA', answers: storedDoc.answers, callA: storedDoc.call_a, contractStatus: 'added', check: storedDoc.check_state }
      const { input: input57 } = buildCallBInput(storedDoc, ctxDoc)
      const numbers57 = reportNumbers(input57)!
      expect(numbers57.factorValues?.age).toBe('57')
      expect(answersForPrompt(storedDoc, storedDoc.jurisdiction, ctxDoc).age).toBe(57)

      const est57 = estimate('CA-ON', { age: 57, years: 10, salary: 120000, roleFactor: 1.08 }).commonLaw!
      const est54 = estimate('CA-ON', { age: 54, years: 10, salary: 120000, roleFactor: 1.08 }).commonLaw!
      expect(numbers57.range?.lowMonths).toBe(est57.lowMonths)
      expect(numbers57.range?.highMonths).toBe(est57.highMonths)
      expect(est57.highMonths).toBeGreaterThanOrEqual(est54.highMonths)

      const report57 = mockCallB(input57)
      const html57 = renderReportHtml(report57, {
        jurisdiction: storedDoc.jurisdiction,
        sources: sourcesFor('CA-ON'),
        reportId: storedDoc.report_id!,
        generatedDate: 'Dec 1, 2026',
        numbers: numbers57,
        answers: storedDoc.answers,
        input: { facts: storedDoc.call_a!.facts },
        pages: { cover: 1, toc: 2, before: 3, s1: 4, s2: 5, s3: 8, s4: 13, s5: 16, s6_sources: 21, s7_lawyer: 22, total: 22 },
      })
      expect(html57).toContain('Age: 57.')
      expect(html57).not.toContain('Age: 54.')

      // Selecting user answer 54 preserves override
      let storedUser = makeCase()
      vi.spyOn(caseService, 'update').mockImplementation(async (_id, patch) => {
        storedUser = { ...storedUser, ...patch } as CaseRow
        return storedUser
      })
      await flowService.resolveConflict(storedUser, 'age', { choice: 'answers' })
      expect(storedUser.answers.age).toBe(54)
      expect(storedUser.check_state.rows?.age?.value).toBe(54)
      const ctxUser: CP.CheckCtx = { country: 'CA', answers: storedUser.answers, callA: storedUser.call_a, contractStatus: 'added', check: storedUser.check_state }
      const { input: input54 } = buildCallBInput(storedUser, ctxUser)
      const numbers54 = reportNumbers(input54)!
      expect(numbers54.factorValues?.age).toBe('54')
      expect(answersForPrompt(storedUser, storedUser.jurisdiction, ctxUser).age).toBe(54)
    })

    it('does not trigger age mismatch when difference is less than one year', () => {
      const c = makeCase({
        answers: { province: 'ON', age: 57, years: 10, salary: 120000, offer: 25000 },
        call_a: {
          facts: [
            // On Oct 15, 2026, DOB 1969-01-01 is 57.79 years (age 57 -> diff < 1 year)
            { key: 'date_of_birth', value: '1969-01-01', document: 'contract' },
            { key: 'last_day', value: '2026-10-15', document: 'letter' },
          ],
          missing: [],
        } as any,
      })
      const mm = buildMismatchRows({ answers: c.answers, facts: c.call_a!.facts as any, isUS: false })
      expect(findMismatches(mm)).toEqual([])
      expect(CP.conflicts({ country: 'CA', answers: c.answers, callA: c.call_a, contractStatus: 'added', check: c.check_state }).find((cf) => cf.key === 'age')).toBeUndefined()
    })
  })

  describe('L1 — Correct QR code and report link domain', () => {
    it('uses PUBLIC_SITE_URL (https://fairexit.io) instead of Vercel preview or localhost URLs', () => {
      process.env.PUBLIC_SITE_URL = 'https://fairexit.io/'
      expect(getQrSiteOrigin()).toBe('https://fairexit.io')
      expect(reportLawyerUrl('FE-2026-841923')).toBe('https://fairexit.io/r/FE-2026-841923')

      // Never falls back to a Vercel or localhost URL
      process.env.PUBLIC_SITE_URL = 'https://fair-exit-saas.vercel.app'
      expect(getQrSiteOrigin()).toBe('https://fairexit.io')
      expect(reportLawyerUrl('FE-2026-841923')).toBe('https://fairexit.io/r/FE-2026-841923')
    })

    it('renders matching printed link and SVG QR code pointing to https://fairexit.io/r/<id>', async () => {
      process.env.PUBLIC_SITE_URL = 'https://fairexit.io'
      const url = reportLawyerUrl('FE-2026-841923')
      const svg = await reportQrSvg('FE-2026-841923')
      expect(url).toBe('https://fairexit.io/r/FE-2026-841923')
      expect(svg).toContain('<svg')

      const c = makeCase()
      const { input } = buildCallBInput(c, { country: 'CA', answers: c.answers, callA: c.call_a, contractStatus: 'added', check: c.check_state })
      const numbers = reportNumbers(input)!
      const report = mockCallB(input)
      const html = renderReportHtml(report, {
        jurisdiction: c.jurisdiction,
        sources: sourcesFor('CA-ON'),
        reportId: 'FE-2026-841923',
        generatedDate: 'Dec 1, 2026',
        numbers,
        answers: c.answers,
        input: {},
        pages: { cover: 1, toc: 2, before: 3, s1: 4, s2: 5, s3: 8, s4: 13, s5: 16, s6_sources: 21, s7_lawyer: 22, total: 22 },
        qrUrl: url,
        qrSvg: svg,
      })
      expect(html).toContain('href="https://fairexit.io/r/FE-2026-841923"')
      expect(html).toContain('fairexit.io/r/FE-2026-841923')
      expect(html).not.toContain('fair-exit-saas.vercel.app')
    })
  })

  describe('L2 — Separate Confirm all from personal attestation', () => {
    it('confirms all rows without checking personal attestation and keeps attestation strictly required before build', async () => {
      let cleanCase = makeCase({
        answers: { province: 'ON', age: 57, years: 10, salary: 120000, offer: 25000 },
      })
      vi.spyOn(caseService, 'get').mockImplementation(async () => cleanCase)
      vi.spyOn(caseService, 'update').mockImplementation(async (_id, patch) => {
        cleanCase = { ...cleanCase, ...patch } as CaseRow
        return cleanCase
      })
      vi.spyOn(caseService, 'claimBuild').mockImplementation(async (_id, patch) => {
        cleanCase = { ...cleanCase, ...patch } as CaseRow
        return cleanCase
      })
      vi.spyOn(aiMod, 'assertDailyLimit').mockResolvedValue(undefined as any)
      vi.spyOn(bg, 'reserveBackground').mockReturnValue('job-l2' as any)
      vi.spyOn(bg, 'runReservedBackground').mockImplementation(() => {})

      await reviewService.saveUserCorrection(cleanCase.id, { action: 'confirm_all' })
      expect(cleanCase.check_state.attested).toBe(false)
      expect(cleanCase.check_state.agreed).toBe(false)
      expect(Object.keys(cleanCase.check_state.rows || {}).length).toBeGreaterThan(0)
      await confirmEveryRow(async () => cleanCase)
      await expect(flowService.startBuild(cleanCase)).rejects.toThrow()

      await flowService.attest(cleanCase, true)
      expect(cleanCase.check_state.attested).toBe(true)
      const built = await flowService.startBuild(cleanCase)
      expect(built.started).toBe(true)

      // Frontend review pages do not auto-call attest or setDeclaredCorrect(true) in handleConfirmAll
      for (const relPath of [
        path.join(REPO_ROOT, 'src', 'components', 'report', 'ca', 'CanadaReviewPage.tsx'),
        path.join(REPO_ROOT, 'src', 'components', 'report', 'us', 'USReviewPage.tsx'),
      ]) {
        const src = fs.readFileSync(relPath, 'utf8')
        const fnStart = src.indexOf('const handleConfirmAll')
        const fnEnd = src.indexOf('const handleChoose', fnStart)
        const handleConfirmAllSrc = src.slice(fnStart, fnEnd)
        expect(handleConfirmAllSrc).not.toContain('fairexit.attest')
        expect(handleConfirmAllSrc).not.toContain('setDeclaredCorrect(true)')
      }
    })
  })

  describe('L3 — Correct report contents page hierarchy (CA and US)', () => {
    it('numbers only sections 1–5 and places unnumbered sub-items underneath Section 5 with no 21/22', () => {
      const caCase = makeCase()
      const caCtx: CP.CheckCtx = { country: 'CA', answers: caCase.answers, callA: caCase.call_a, contractStatus: 'added', check: caCase.check_state }
      const { input: caIn } = buildCallBInput(caCase, caCtx)
      const caNums = reportNumbers(caIn)!
      const caRep = mockCallB(caIn)
      const caHtml = renderReportHtml(caRep, {
        jurisdiction: caCase.jurisdiction,
        sources: sourcesFor('CA-ON'),
        reportId: 'FE-CA-TOC',
        generatedDate: 'Dec 1, 2026',
        numbers: caNums,
        answers: caCase.answers,
        input: {},
        pages: { cover: 1, toc: 2, before: 3, s1: 4, s2: 5, s3: 8, s4: 13, s5: 16, s6_sources: 21, s7_lawyer: 22, total: 22 },
      })
      const caTocStart = caHtml.indexOf('<div class="page toc-page">')
      const caTocEnd = caHtml.indexOf('<div class="page', caTocStart + 10)
      const caTocBlock = caHtml.slice(caTocStart, caTocEnd)
      const caNumsInToc = [...caTocBlock.matchAll(/<div class="toc-num">([^<]+)<\/div>/g)].map((m) => m[1])
      expect(caNumsInToc).toEqual(['1', '2', '3', '4', '5'])
      expect(caTocBlock).not.toContain('>21<')
      expect(caTocBlock).not.toContain('>22<')
      expect(caTocBlock).toContain('Where every number comes from')
      expect(caTocBlock).toContain('Talking to a lawyer')
      expect(caTocBlock).toContain('toc-sub-list')
      // Page ordering & page numbers inside Section 5 / s6_sources / s7_lawyer stay preserved
      expect(caHtml).toContain('YOUR NEXT STEP')
      expect(caHtml).toContain('Where every number comes from')

      const jCAUS = buildJurisdiction('US-CA')!
      const usCase = makeCase({
        country: 'US',
        region: 'CA',
        jurisdiction_code: 'US-CA',
        jurisdiction: jCAUS,
        answers: { state: 'CA', age: 44, years: 5, salary: 130000, offer: 20000 },
        call_a: { facts: [], missing: [] } as any,
      })
      const usCtx: CP.CheckCtx = { country: 'US', answers: usCase.answers, callA: usCase.call_a, contractStatus: 'added', check: usCase.check_state }
      const { input: usIn } = buildCallBInput(usCase, usCtx)
      const usNums = reportNumbers(usIn)!
      const usRep = mockCallB(usIn)
      const usHtml = renderReportHtml(usRep, {
        jurisdiction: jCAUS,
        sources: sourcesFor('US-CA'),
        reportId: 'FE-US-TOC',
        generatedDate: 'Dec 1, 2026',
        numbers: usNums,
        answers: usCase.answers,
        input: {},
        pages: { cover: 1, toc: 2, before: 3, s1: 4, s2: 5, s3: 8, s4: 13, s5: 16, s6_sources: 21, s7_lawyer: 22, total: 22 },
      })
      const usTocStart = usHtml.indexOf('<div class="page toc-page">')
      const usTocEnd = usHtml.indexOf('<div class="page', usTocStart + 10)
      const usTocBlock = usHtml.slice(usTocStart, usTocEnd)
      const usNumsInToc = [...usTocBlock.matchAll(/<div class="toc-num">([^<]+)<\/div>/g)].map((m) => m[1])
      expect(usNumsInToc).toEqual(['1', '2', '3', '4', '5'])
      expect(usTocBlock).toContain('Talking to an attorney')
      expect(usTocBlock).not.toContain('>21<')
      expect(usTocBlock).not.toContain('>22<')
    })
  })

  describe('P1, P2, P3, P4 — Display precision, P2 check, and Free Check copy', () => {
    it('P1: rounds displayed long decimals to max 2 decimal places while preserving underlying calculation numbers', () => {
      const exactYears = 14 + 7 / 12 // 14.583333333333334
      const estUnsure = estimate('CA-ON', { age: 57, years: exactYears, salary: 100000, roleFactor: 1.0, payrollUnknown: true })
      expect(estUnsure.statutory?.potentialSeveranceWeeks).toBeCloseTo(14.583333333333334, 6)
      expect(estUnsure.statutory?.potentialSeveranceMessage || '').not.toContain('14.583333333333334')
      expect(estUnsure.statutory?.potentialSeveranceMessage || '').toContain('14.58')

      const estConfirmed = estimate('CA-ON', { age: 57, years: exactYears, salary: 100000, roleFactor: 1.0, payrollGlobal: 3000000 })
      expect(estConfirmed.statutory?.severanceWeeks).toBeCloseTo(14.583333333333334, 6)

      const c = makeCase({
        answers: { province: 'ON', age: 57, years: exactYears, salary: 100000, offer: 25000, payroll: 'yes', workingNotice: 1.333333333333333 },
      })
      const { input } = buildCallBInput(c, { country: 'CA', answers: c.answers, callA: c.call_a, contractStatus: 'added', check: c.check_state })
      const numbers = reportNumbers(input)!
      expect(numbers.minimum?.arithmetic || '').not.toContain('1.333333333333333')
      const callBWithFloats = mockCallB(input)
      callBWithFloats.glance = 'Your minimum includes 14.583333333333334 weeks severance compared to 22.583333333333336 months range.'
      if (callBWithFloats.checks?.length) {
        callBWithFloats.checks[0].rule_says = 'Rule provides 14.583333333333334 weeks of severance and 22.583333333333336 months court benchmark.'
      }
      const html = renderReportHtml(callBWithFloats, {
        jurisdiction: c.jurisdiction,
        sources: sourcesFor('CA-ON'),
        reportId: 'FE-P1-DEC',
        generatedDate: 'Dec 1, 2026',
        numbers,
        answers: c.answers,
        input: {},
        pages: { cover: 1, toc: 2, before: 3, s1: 4, s2: 5, s3: 8, s4: 13, s5: 16, s6_sources: 21, s7_lawyer: 22, total: 22 },
      })
      expect(html).not.toContain('14.583333333333334')
      expect(html).not.toContain('22.583333333333336')
      expect(html).toContain('14.58 weeks')
      expect(html).toContain('22.58 months')
    })

    it('P2: keeps existing contract_start/hire_date vs years comparison functional when present and does not hallucinate when missing', () => {
      const withStart = makeCase({
        answers: { province: 'ON', age: 40, years: 3, salary: 90000, offer: 15000 },
        call_a: {
          facts: [
            { key: 'contract_start', value: '2016-05-01', document: 'contract' },
            { key: 'last_day', value: '2026-10-15', document: 'letter' },
          ],
          missing: [],
        } as any,
      })
      const withStartConflicts = CP.conflicts({ country: 'CA', answers: withStart.answers, callA: withStart.call_a, contractStatus: 'added', check: withStart.check_state })
      expect(withStartConflicts.some((cf) => cf.key === 'years')).toBe(true)

      const withoutStart = makeCase({
        answers: { province: 'ON', age: 40, years: 3, salary: 90000, offer: 15000 },
        call_a: {
          facts: [{ key: 'last_day', value: '2026-10-15', document: 'letter' }],
          missing: [],
        } as any,
      })
      const withoutStartConflicts = CP.conflicts({ country: 'CA', answers: withoutStart.answers, callA: withoutStart.call_a, contractStatus: 'added', check: withoutStart.check_state })
      expect(withoutStartConflicts.some((cf) => cf.key === 'years')).toBe(false)
    })

    it('P3 & P4: replaces generic minimum/offer-sitting-between copy on Canada Free Results', () => {
      const caFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'questions', 'CanadaFlow.tsx'), 'utf8')
      const normalized = caFlow.replace(/\s+/g, ' ')
      expect(/the minimum everyone gets/i.test(caFlow)).toBe(false)
      expect(/will usually sit somewhere between/i.test(caFlow)).toBe(false)
      expect(caFlow.includes('${state.federal === "yes" ? "federal " : ""}statutory minimum notice pay')).toBe(true)
      expect(normalized.includes('Your offer can be compared against these two reference points.')).toBe(true)
    })
  })
})
