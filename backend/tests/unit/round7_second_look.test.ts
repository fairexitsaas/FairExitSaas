import { describe, it, expect, vi, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'

// The second look (Call A2) and its daily limit are replaced here: no AI call and no database read.
vi.mock('../../src/services/ai.service', async (orig) => {
  const m: any = await orig()
  return {
    ...m,
    assertDailyLimit: vi.fn(async () => {}),
    aiService: {
      ...m.aiService,
      callA2: vi.fn(async () => ({ matches_person: false, found_value: '8 weeks', quote: 'You are required to attend work and perform your duties until the Termination Date', where: 'section 2.1' })),
    },
  }
})

import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { flowService } from '../../src/services/flow.service'
import { caseService } from '../../src/services/case.service'
import { reviewService } from '../../src/services/review.service'
import { documentService } from '../../src/services/document.service'
import { extractionService } from '../../src/services/extraction.service'
import { factsRepository } from '../../src/repositories/facts.repository'
import type { CaseRow } from '../../src/fairexit/types'

const ROOT = path.resolve(__dirname, '../../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

afterEach(() => {
  vi.restoreAllMocks()
})

/** Nova Scotia test case: the letter gives 8 weeks of working notice and a $27,300 fiscal 2026 bonus. */
function nsCase() {
  const j = buildJurisdiction('CA-NS')!
  let c = {
    id: '55555555-5555-5555-5555-555555555555', public_id: 'FX-NS', user_id: null, token_hashes: ['h'], platform: 'web',
    country: 'CA', jurisdiction_code: 'CA-NS', jurisdiction: j, covered: true, industry: null, status: 'checking',
    contract_status: 'added',
    answers: { province: 'NS', age: 48, years: 12.58, salary: 182000, pay: { bonus: true, stock: true, benefits: true } },
    call_a: {
      facts: [
        { key: 'working_notice_weeks', value: '8 weeks', document: 'letter', quote: 'eight (8) weeks\' written notice', where: 'section 1.2', confidence: 'high' },
        { key: 'bonus_amount', value: '$27,300', document: 'letter', quote: 'Fiscal 2026 annual bonus ... $27,300', where: 'section 4.1(iii)', confidence: 'high' },
        { key: 'contract_start', value: '2014-06-16', document: 'contract', quote: 'commencing June 16, 2014', where: 'Article 1.1', confidence: 'high' },
      ],
      missing: [],
    },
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

describe('Round 7 follow-up — Nova Scotia: weeks worked and bonus', () => {
  it('the letter gives both numbers, so the page does not ask them as "your documents don\'t say"', () => {
    const get = nsCase()
    expect(row(get(), 'working_notice_weeks').docValue).toBe(8)
    expect(row(get(), 'bonus_amount').docValue).toBe(27300)
  })

  it('0 weeks against the letter\'s 8 waits for a pick; Confirm all leaves it; "Use" saves 8', async () => {
    const get = nsCase()
    await reviewService.saveUserCorrection(get().id, { key: 'working_notice_weeks', action: 'change', value: 0 })
    let r = row(get(), 'working_notice_weeks')
    expect(r.counted).toBe(false)
    expect(r.pendingSecondLook?.yourValue).toBe(0)
    expect(r.pendingSecondLook?.documentDisplay).toMatch(/8 weeks/)

    await flowService.confirmAllRows(get())
    expect(row(get(), 'working_notice_weeks').counted).toBe(false)

    await reviewService.saveUserCorrection(get().id, { key: 'working_notice_weeks', action: 'use_document' })
    r = row(get(), 'working_notice_weeks')
    expect(r.counted).toBe(true)
    expect(r.value).toBe(8)
    expect(r.pendingSecondLook).toBeNull()
  })

  it('"Keep" saves the person\'s 0 weeks as an acknowledged change', async () => {
    const get = nsCase()
    await reviewService.saveUserCorrection(get().id, { key: 'working_notice_weeks', action: 'change', value: 0 })
    await reviewService.saveUserCorrection(get().id, { key: 'working_notice_weeks', action: 'keep_mine', value: 0, agreed: true })
    const r = row(get(), 'working_notice_weeks')
    expect(r.status).toBe('corrected')
    expect(r.counted).toBe(true)
    expect(r.value).toBe(0)
  })

  it('bonus: the documents\' $27,300 is confirmed as is; a different figure is kept as the person\'s number', async () => {
    const same = nsCase()
    await reviewService.saveUserCorrection(same().id, { key: 'bonus_amount', action: 'confirm', value: 27300 })
    expect(row(same(), 'bonus_amount').counted).toBe(true)
    expect(row(same(), 'bonus_amount').value).toBe(27300)
    vi.restoreAllMocks()

    const own = nsCase()
    await reviewService.saveUserCorrection(own().id, { key: 'bonus_amount', action: 'keep_mine', value: 10000, agreed: true })
    const r = row(own(), 'bonus_amount')
    expect(r.counted).toBe(true)
    expect(r.value).toBe(10000)
    expect((own().check_state as any).rows.bonus_amount.change_ack).toBe(true)
  })

  it('review pages: boxes ask only what the documents don\'t say; waiting rows come back and block the build', () => {
    const ca = read('src/components/report/ca/CanadaReviewPage.tsx')
    expect(ca).toMatch(/\{!workedHasDocValue && \(/)
    expect(ca).toContain("action: 'keep_mine', value: clean, agreed: true")
    expect(ca).toMatch(/const serverRowFrom = /)
    expect(ca).not.toMatch(/const handleSaveWorkingWeeks = \(weeks: string\) => \{\s*setWorkingWeeks\(weeks\);\s*setWorkingWeeksSaved\(true\)/)
    expect(ca).not.toMatch(/const handleSaveBonus = \(amount: string\) => \{\s*setBonusAmount\(amount\);\s*setBonusSaved\(true\)/)
    for (const f of ['src/components/report/ca/CanadaReviewPage.tsx', 'src/components/report/us/USReviewPage.tsx']) {
      const src = read(f)
      expect(src).toMatch(/function secondLookFrom\(mr: any\)/)
      expect(src).toContain('...(modelRow ? secondLookFrom(modelRow) : {}),')
      expect(src).toMatch(/const unresolvedMismatchesCount =\s*pendingSecondLookCount \+/)
      expect(src).toContain("currentItem?.secondLookPending ? 'use_document' : 'confirm'")
      expect(src).toContain('.then((res) => applyChangeReply(res, id, factKey))')
      expect(src).toContain('data-unresolved-mismatch={item.secondLookPending ? "true" : undefined}')
    }
  })
})
