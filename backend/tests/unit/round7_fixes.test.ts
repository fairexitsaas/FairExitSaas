import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { buildCallBInput, buildMinimumAndRange } from '../../src/fairexit/reportInputs'
import { buildModel, setRow, autoConfirmAll, extractedAnnualPayFact, type CheckCtx } from '../../src/fairexit/checkPage'
import { summarizePayments, parseCallAPaymentFact, classifyPaymentCategory } from '../../src/fairexit/payments'
import { summarizePayments as feSummarizePayments, classifyPaymentCategory as feClassify } from '../../../src/lib/payments'
import { extractDocAnnualPay } from '../../../src/lib/confirmation-mismatch'
import { periodNearAmount, periodAtAmount } from '../../src/fairexit/payPeriod'
import { periodNearAmount as fePeriodNearAmount } from '../../../src/lib/payPeriod'
import { detectIsUS } from '../../../src/lib/report-storage'
import { renderReportHtml, reportNumbers, type ReportJson } from '../../src/fairexit/reportOutput'
import { mockCallA } from '../../src/fairexit/mocks'
import { flowService } from '../../src/services/flow.service'
import { caseService } from '../../src/services/case.service'
import { reviewService } from '../../src/services/review.service'
import { documentService } from '../../src/services/document.service'
import { extractionService } from '../../src/services/extraction.service'
import { factsRepository } from '../../src/repositories/facts.repository'
import { PROMPT_VERSION, systemPromptCallB } from '../../src/fairexit/prompts'
import type { CaseRow } from '../../src/fairexit/types'

const ROOT = path.resolve(__dirname, '../../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

function mk(country: 'CA' | 'US', code: string, answers: Record<string, any>, facts: any[] = []) {
  const j = buildJurisdiction(code)!
  const c = { id: 'r7', country, jurisdiction_code: code, jurisdiction: j, answers, call_a: { facts }, call_a2: {}, documents: [] } as unknown as CaseRow
  const ctx = { country, jurisdiction: j, answers, callA: { facts }, check: { rows: {} } } as unknown as CheckCtx
  return { j, c, ctx }
}

function render(c: CaseRow, ctx: CheckCtx) {
  const r = { glance: 'Summary.', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [] } as unknown as ReportJson
  const { input } = buildCallBInput(c, ctx)
  const numbers = reportNumbers(input as any, null)
  return renderReportHtml(r, {
    reportId: 'RPT-R7', jurisdiction: c.jurisdiction as any, sources: [], rulesAsOf: '2026-12-11', attestedAt: null,
    generatedAt: '2026-12-11T12:00:00Z', numbers, input: input as any, answers: input.answers as any,
  })
}

const rowKeys = (ctx: CheckCtx) => buildModel(ctx).groups.flatMap((g: any) => g.rows || []).map((r: any) => r.key)

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Round 7 #3 — Confirm all, attest and build', () => {
  it('"Confirm all" confirms answered rows and leaves the red-box mismatch (age) for the person to pick', () => {
    const { ctx } = mk('CA', 'CA-ON', { age: 45, years: 6, salary: 100000 }, [
      { key: 'age', value: '52', document: 'letter', quote: 'Age 52', where: 'p.1', confidence: 'high' },
      { key: 'notice_weeks', value: '8', document: 'letter', quote: '8 weeks of notice', where: 'p.1', confidence: 'high' },
    ])
    const before = buildModel(ctx)
    expect(before.conflicts.some((x: any) => x.key === 'age')).toBe(true)
    autoConfirmAll(ctx, { skipBlankAndFlagged: true })
    expect((ctx.check.rows as any).age?.status ?? null).toBeNull()
    expect((ctx.check.rows as any).notice_weeks?.status).toBe('confirmed')
  })

  it('flow: Confirm all works with a red box open; attest confirms nothing; a refused build names the rows left', async () => {
    const j = buildJurisdiction('CA-ON')!
    const callA = mockCallA(j, false)
    let c = {
      id: '77777777-7777-7777-7777-777777777777', public_id: 'FX-R7', user_id: null, token_hashes: ['h'], platform: 'web',
      country: 'CA', jurisdiction_code: 'CA-ON', jurisdiction: j, covered: true, industry: null, status: 'checking',
      contract_status: 'none', answers: { province: 'ON', provinceName: 'Ontario', age: 30, years: 6, salary: 90000 },
      call_a: { ...callA, facts: [...(callA.facts || []).filter((f: any) => f.key !== 'age'), { key: 'age', value: '58', document: 'letter', quote: 'Age 58', where: 'p.1', confidence: 'high' }], missing: [] },
      check_state: { rows: {}, agreed: false, attested: false }, documents: [],
    } as unknown as CaseRow
    vi.spyOn(caseService, 'update').mockImplementation(async (_id: any, patch: any) => {
      c = { ...c, ...patch } as CaseRow
      return c
    })
    vi.spyOn(caseService, 'get').mockImplementation(async () => c)

    await flowService.confirmAllRows(c)
    expect((c.check_state as any).rows.age?.status ?? null).toBeNull()

    const before = JSON.stringify((c.check_state as any).rows)
    await flowService.attest(c, true).catch(() => null)
    expect(JSON.stringify((c.check_state as any).rows)).toBe(before)

    // The open red box is refused first; once picked, a refused build lists the rows still to confirm.
    const err1 = await flowService.startBuild(c).then(() => null, (e: any) => e)
    expect(String(err1?.message)).toMatch(/mismatch/i)
    for (const k of buildModel({ country: 'CA', jurisdiction: j, answers: c.answers, callA: c.call_a, check: c.check_state } as any).conflicts.map((x: any) => x.key)) {
      await flowService.resolveConflict(c, k, { choice: 'answers' })
    }
    await flowService.attest(c, true)
    const err2 = await flowService.startBuild(c).then(() => null, (e: any) => e)
    expect(err2).toBeTruthy()
    expect(String(err2.message)).toMatch(/to build your report: \w/)
  })

  it('review pages keep confirmed answers on this device and erase them when a new free check starts', () => {
    const storage = read('src/lib/report-storage.ts')
    expect(storage).toContain('const CONFIRMED_PREFIX = "fairexit_confirmed_"')
    expect(read('src/lib/api/fairexit.ts')).toMatch(/clearAllConfirmedAnswers\(\)\s*\r?\n\s*const r = await fairexit\.createCase/)
    for (const f of ['src/components/report/ca/CanadaReviewPage.tsx', 'src/components/report/us/USReviewPage.tsx']) {
      const src = read(f)
      expect(src).toContain('writeConfirmedAnswers(activeCaseId, entries)')
      expect(src).toContain('readConfirmedAnswers(activeCaseId)')
      const confirmAll = src.slice(src.indexOf('const handleConfirmAll'), src.indexOf('const handleConfirmAll') + 400)
      expect(confirmAll).not.toMatch(/if \(hasBlockingMismatches\) \{[\s\S]*?return;/)
      expect(src).not.toContain("value: currentItem?.originalDocumentValue }).catch(() => {})")
    }
    expect(read('src/app/report/ReportFlow.tsx')).toContain('serverReportStep && (urlStep === "review"')
  })
})

describe('Round 7 #4 — Canada Basics', () => {
  it('typing keeps the form open, Done editing validates, age 15–90 and pay at least $1,000', () => {
    const src = read('src/app/questions/CanadaFlow.tsx')
    expect(src).toContain('ageNum < 15 || ageNum > 90')
    expect(src).toContain('"Age must be between 15 and 90."')
    expect(src).toContain('salNum < 1000 ||')
    expect(src).toContain('"Annual pay must be at least $1,000."')
    expect((src.match(/setEditingBasics\(true\);\r?\n\s*setState\(\{ \.\.\.state, age: e\.target\.value \}\)/g) || []).length).toBe(2)
    expect(src).not.toContain('onClick={() => setEditingBasics(false)}')
  })
})

describe('Round 7 #5 — pay with two figures', () => {
  const ns = 'base salary of $182,000 per annum ($3,500 per week)'
  const tx = 'Your annual base salary is $83,200.00 ($1,600.00 per week)'

  it('reads the period of each figure, not of the bracketed one', () => {
    for (const fn of [periodNearAmount, fePeriodNearAmount]) {
      expect(fn(ns, 182000)).toBe('year')
      expect(fn(ns, 3500)).toBe('week')
      expect(fn(tx, 83200)).toBe('year')
      expect(fn(tx, 1600)).toBe('week')
    }
  })

  it('Nova Scotia $182,000 and Texas $83,200 are the yearly pay (backend and review screen)', () => {
    const nsCtx = mk('CA', 'CA-NS', { salary: 182000 }, [{ key: 'base_salary', value: ns, document: 'contract', quote: ns, where: 's.3', confidence: 'high' }]).ctx
    expect(extractedAnnualPayFact(nsCtx)?.value).toBe(182000)
    const txCtx = mk('US', 'US-TX', { salary: 83200 }, [{ key: 'base_salary', value: tx, document: 'agreement', quote: tx, where: 's.1', confidence: 'high' }]).ctx
    expect(extractedAnnualPayFact(txCtx)?.value).toBe(83200)
    expect(extractDocAnnualPay([{ key: 'base_salary', value: ns, quote: ns } as any], false)?.value).toBe(182000)
    expect(extractDocAnnualPay([{ key: 'base_salary', value: tx, quote: tx } as any], true)?.value).toBe(83200)
  })
})

describe('Round 7 #6 — what counts in the offer', () => {
  it('earned bonuses, commissions and final pay are owed anyway; career transition and legal fees are not cash', () => {
    for (const cls of [classifyPaymentCategory, feClassify]) {
      for (const l of ['Q3 commissions', 'FY2026 bonus', 'Fiscal 2026 annual bonus', 'Management incentive, fiscal 2026', 'Salary for final pay period']) {
        expect(cls(l, { bucket: 'if_signed' } as any)).toBe('owed_anyway')
      }
      expect(cls('Career transition program', { bucket: 'if_signed' } as any)).toBe('non_cash')
      expect(cls('Legal fees up to $1,500', { bucket: 'if_signed' } as any)).toBe('non_cash')
      expect(cls('Severance pay (12 weeks)', { bucket: 'if_signed' } as any)).toBe('if_signed')
    }
  })
})

describe('Round 7 #7 — money box', () => {
  it('Texas: a weekly rate is not a payment total and the item is listed once', () => {
    expect(parseCallAPaymentFact({ value: 'Transition Pay (14 weeks at $1,600.00 per week) | $1,600.00 | only if you sign' })?.amount).toBeNull()
    expect(parseCallAPaymentFact({ value: '8 weeks termination pay ($17,308)' })?.amount).toBe(17308)
    expect(periodAtAmount('Severance | $20,000 | if you sign salary continuation per month', 20000)).toBeNull()
    const facts = [
      { key: 'payment_items', value: 'Transition Pay | $22,400 | only if you sign' },
      { key: 'payment_items', value: 'Transition Pay (14 weeks at $1,600.00 per week) | $1,600.00 | only if you sign' },
    ]
    for (const sum of [summarizePayments(null, facts), feSummarizePayments(null, facts as any)]) {
      expect(sum.ifSigned).toBe(22400)
      expect(sum.ifSignedItems.length).toBe(1)
    }
  })

  it('Manitoba: money paid either way that covers the legal minimum is not added again; sign-only keeps it', () => {
    const { j, c, ctx } = mk('CA', 'CA-MB', { age: 45, years: 6, salary: 58240, roleKey: 'professional' }, [])
    buildModel(ctx)
    setRow(ctx, 'years', 6, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 58240, 'confirmed')
    const min = (buildMinimumAndRange(c, ctx, j) as any).minimum.amount as number
    expect(min).toBeGreaterThan(0)
    const more = `$${(min + 2240).toLocaleString('en-US')}`
    ;(c as any).call_a.facts = [{ key: 'payment_items', value: `Working notice and pay in lieu | ${more} | paid either way` }]
    ;(ctx as any).callA.facts = (c as any).call_a.facts
    expect(render(c, ctx)).not.toContain('<span>Legal minimum</span>')

    ;(c as any).call_a.facts = [{ key: 'payment_items', value: 'Lump sum | $9,000 | only if you sign' }]
    ;(ctx as any).callA.facts = (c as any).call_a.facts
    expect(render(c, ctx)).toContain('<span>Legal minimum</span>')
  })
})

describe('Round 7 #8 / #10 — region', () => {
  it('a saved case wins over the link; no Ontario / California guesses', () => {
    expect(detectIsUS({ cs: { country: 'CA' }, searchParams: new URLSearchParams('country=US') })).toBe(false)
    expect(detectIsUS({ cs: { country: 'US' }, searchParams: new URLSearchParams('country=CA') })).toBe(true)
    expect(detectIsUS({ searchParams: new URLSearchParams('country=US') })).toBe(true)
    expect(read('src/components/report/ca/CanadaReviewPage.tsx')).not.toMatch(/data\.province \|\| "Ontario"/)
    expect(read('src/components/report/us/USReviewPage.tsx')).not.toMatch(/\|\| "California"/)
    expect(read('src/components/report/ChangeJurisdictionModal.tsx')).not.toMatch(/"Ontario" : "California"/)
  })

  it('federal "Yes" saves FED, and changing the region resets the federal answer', () => {
    const flow = read('src/app/questions/CanadaFlow.tsx')
    expect(flow).toContain('setState({ ...state, federal: "yes", payroll: "", province: "FED" })')
    expect(flow).toContain('const prov = state.federal === "yes" ? "FED"')
    expect(read('backend/src/services/flow.service.ts')).toContain("answers.federal = provCode === 'FED' ? 'yes' : 'no'")
  })
})

describe('Round 7 #11 — 40+ questions', () => {
  it('7-day take-back and list of ages show only at 40+ (or when the age is unknown)', () => {
    const grp = { others: '50', groupLayoff: 'yes', salary: 80000 }
    expect(rowKeys(mk('US', 'US-TX', { ...grp, age: 35 }).ctx)).not.toContain('take_back')
    expect(rowKeys(mk('US', 'US-TX', { ...grp, age: 35 }).ctx)).not.toContain('age_list')
    expect(rowKeys(mk('US', 'US-TX', { ...grp, age: 45 }).ctx)).toContain('take_back')
    expect(rowKeys(mk('US', 'US-TX', { ...grp, age: 45 }).ctx)).toContain('age_list')
    expect(rowKeys(mk('US', 'US-TX', { ...grp }).ctx)).toContain('take_back')
    const confirmed = mk('US', 'US-TX', { ...grp, age: 45 }).ctx
    buildModel(confirmed)
    setRow(confirmed, 'age', 38, 'confirmed')
    expect(rowKeys(confirmed)).not.toContain('take_back')
  })
})

describe('Round 7 prompt — v0.11.3', () => {
  it('uses v0.11.3 with the v0.11 rules and keeps the Round 5 lines', () => {
    expect(PROMPT_VERSION).toBe('v0.11.3')
    const b = systemPromptCallB()
    expect(b).toContain('=== v0.11 RULES')
    expect(b).toContain('K9. (v0.11.2)')
    expect(b).toContain('R-A. take_back')
    expect(b).not.toContain('=== NOTES FOR THE SITE')
    expect(fs.existsSync(path.join(ROOT, 'backend/prompts/report-prompt-v0.9.txt'))).toBe(false)
  })
})

describe('Round 7 follow-up — rows not found in the documents', () => {
  const caseFor = (status = 'checking') => {
    const j = buildJurisdiction('CA-FED')!
    let c = {
      id: '88888888-8888-8888-8888-888888888888', public_id: 'FX-R7F', user_id: null, token_hashes: ['h'], platform: 'web',
      country: 'CA', jurisdiction_code: 'CA-FED', jurisdiction: j, covered: true, industry: null, status,
      contract_status: 'none', answers: { province: 'FED', federal: 'yes', age: 40, years: 5, salary: 90000 },
      call_a: { facts: [
        { key: 'vacation_on_notice', value: 'not mentioned', document: 'letter', quote: null, where: 'page 1, whole letter checked', confidence: 'high' },
        { key: 'last_day', value: '2026-12-04', document: 'letter', quote: 'December 4, 2026', where: 'page 1', confidence: 'high' },
      ], missing: ['sign_by'] },
      check_state: { rows: {}, agreed: false, attested: false }, documents: [],
    } as unknown as CaseRow
    vi.spyOn(caseService, 'update').mockImplementation(async (_id: any, patch: any) => { c = { ...c, ...patch } as CaseRow; return c })
    vi.spyOn(caseService, 'get').mockImplementation(async () => c)
    vi.spyOn(documentService, 'viewDocById').mockResolvedValue(null as any)
    vi.spyOn(extractionService, 'getExtractedFacts').mockResolvedValue({ facts: [], missing: [] } as any)
    vi.spyOn(factsRepository, 'getCorrectedFacts').mockResolvedValue({} as any)
    vi.spyOn(factsRepository, 'saveCorrectedFact').mockResolvedValue(undefined as any)
    return () => c
  }
  const row = (c: CaseRow, key: string) =>
    flowService.checkModel(c).groups.flatMap((g: any) => g.rows || []).find((r: any) => r.key === key)

  it('Confirm all keeps the found "Not mentioned" and saves an empty "Decide by" as Not in documents', async () => {
    const get = caseFor()
    await flowService.confirmAllRows(get())
    const rows = (get().check_state as any).rows
    expect(rows.vacation_on_notice.status).toBe('confirmed')
    expect(rows.vacation_on_notice.value).toBe('not_mentioned')
    expect(rows.sign_by.status).toBe('not_in_docs')
    const signBy = row(get(), 'sign_by')
    expect(signBy.counted).toBe(true)
    expect(signBy.display).toBe('Not in your documents')
  })

  it('"Yes" on an empty document row saves Not in documents, so the build no longer stops on it', async () => {
    const get = caseFor()
    const before = row(get(), 'sign_by')
    expect(before.counted).toBe(false)
    expect(before.display).toBe('Not in your documents')
    const res: any = await reviewService.saveUserCorrection(get().id, { key: 'sign_by', action: 'confirm', value: 'Not answered' })
    expect(res.success).toBe(true)
    expect((get().check_state as any).rows.sign_by.status).toBe('not_in_docs')
    const srv = res.review.reviewModel.groups.flatMap((g: any) => g.rows || []).find((r: any) => r.key === 'sign_by')
    expect(srv.counted).toBe(true)
  })

  it('a row that cannot be saved returns an error instead of success; an unknown key is still only logged', async () => {
    const get = caseFor('building')
    await expect(reviewService.saveUserCorrection(get().id, { key: 'sign_by', action: 'confirm', value: 'Not answered' })).rejects.toThrow(/being built/)
    const get2 = caseFor()
    const ok: any = await reviewService.saveUserCorrection(get2().id, { key: 'no_such_row', action: 'confirm', value: 'x' })
    expect(ok.success).toBe(true)
  })

  it('review pages: the tick follows the server and a "Yes" the server did not count is un-ticked', () => {
    for (const f of ['src/components/report/ca/CanadaReviewPage.tsx', 'src/components/report/us/USReviewPage.tsx']) {
      const src = read(f)
      expect(src).toContain('confirmed: srvOk,')
      expect(src).not.toContain('confirmed: srvOk && !stillBlank')
      expect(src).toMatch(/const checkServerSave = [\s\S]*?if \(!srv\.counted\) \{\s*markNotSaved/)
      // Yes, re-sent rows and "Use …" (plus "Keep …" since the second-look follow-up) check the server's reply.
      expect((src.match(/\.then\(\(res\) => checkServerSave\(/g) || []).length).toBeGreaterThanOrEqual(3)
    }
  })
})
