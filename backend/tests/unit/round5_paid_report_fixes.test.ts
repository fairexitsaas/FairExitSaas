import { describe, it, expect } from 'vitest'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { buildMinimumAndRange } from '../../src/fairexit/reportInputs'
import { buildModel, setRow, autoConfirmAll, type CheckCtx } from '../../src/fairexit/checkPage'
import { overlayConfirmedPaymentRows, resolveOfferAndPayments } from '../../src/fairexit/payments'
import { parseDays } from '../../src/fairexit/values'
import { cleanReportCopy } from '../../src/fairexit/reportOutput'
import type { CaseRow } from '../../src/fairexit/types'

function mk(country: 'CA' | 'US', code: string, answers: Record<string, any>, facts: any[] = []) {
  const j = buildJurisdiction(code)!
  const c = { id: 'r5', country, jurisdiction_code: code, answers, call_a: { facts }, call_a2: {}, documents: [] } as unknown as CaseRow
  const ctx = { country, jurisdiction: j, answers, callA: { facts }, check: { rows: {} } } as unknown as CheckCtx
  return { j, c, ctx }
}

describe('Round 5 #8 — legal minimum', () => {
  it('New Jersey: 7 years, $78,000, 30 days notice = 7 weeks + 4 short-notice weeks = $16,500', () => {
    const { j, c, ctx } = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, notice: 'mid' })
    buildModel(ctx)
    setRow(ctx, 'years', 7, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 78000, 'confirmed')
    const { minimum } = buildMinimumAndRange(c, ctx, j) as any
    expect(minimum.weeks).toBe(11)
    expect(minimum.amount).toBe(16500)
    expect(minimum.arithmetic).toContain('$16,500')
  })
  it('New Jersey with 90+ days notice adds no extra weeks', () => {
    const { j, c, ctx } = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, notice: 'full' })
    ;(c.answers as any).notice = 'full'
    buildModel(ctx)
    setRow(ctx, 'advance_notice', 95, 'confirmed')
    expect((buildMinimumAndRange(c, ctx, j) as any).minimum.amount).toBe(10500)
  })
  it('Nova Scotia: working the full notice never makes the minimum $0', () => {
    const { j, c, ctx } = mk('CA', 'CA-NS', { age: 45, years: 10, salary: 52000, roleKey: 'professional' })
    buildModel(ctx)
    setRow(ctx, 'years', 10, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 52000, 'confirmed')
    setRow(ctx, 'working_notice_weeks', 8, 'confirmed')
    const { minimum } = buildMinimumAndRange(c, ctx, j) as any
    expect(minimum.amount).toBeGreaterThan(0)
    expect(minimum.still_due_amount).toBeLessThanOrEqual(minimum.amount)
  })
})

describe('Round 5 #6/#7 — payment items', () => {
  const facts = [
    { key: 'payment_items', value: 'Termination pay | $5,000 | paid either way' },
    { key: 'payment_items_1', value: 'Lump sum | $2,000 | only if you sign' },
  ]
  it('totals come from items, and an edited item recomputes Money offered', () => {
    const base = resolveOfferAndPayments({ callAFacts: facts })
    expect(base.paidEitherWay).toBe(5000)
    expect(base.ifSigned).toBe(7000)
    const rows = { payment_items_1: { status: 'corrected', change_ack: true, value: 'Lump sum | $3,000 | only if you sign', user_value: 'Lump sum | $3,000 | only if you sign', doc_value: facts[1].value } }
    const edited = resolveOfferAndPayments({ callAFacts: overlayConfirmedPaymentRows(facts, rows) })
    expect(edited.ifSigned).toBe(8000)
  })
  it('confirmed echoes of the same items are not double counted', () => {
    const rows = { payment_items_1: { status: 'confirmed', value: facts[1].value, doc_value: facts[1].value } }
    expect(resolveOfferAndPayments({ callAFacts: overlayConfirmedPaymentRows(facts, rows) }).ifSigned).toBe(7000)
  })
})

describe('Round 5 #9/#10 — parsing and copy', () => {
  it('a date is not read as a number of days', () => {
    expect(parseDays('October 28, 2026')).toBeNull()
    expect(parseDays('2026-10-28')).toBeNull()
    expect(parseDays('21 days')).toBe(21)
    expect(parseDays(45)).toBe(45)
  })
  it('strips "$Canada" and bare FED but leaves ids alone', () => {
    expect(cleanReportCopy('Rules in $Canada apply')).toBe('Rules in Canada apply')
    expect(cleanReportCopy('FED')).toBe('Federal (Canada Labour Code)')
    expect(cleanReportCopy('CA-FED-S1')).toBe('CA-FED-S1')
  })
  it('Confirm all leaves blank rows unconfirmed', () => {
    const { ctx } = mk('CA', 'CA-ON', { age: 40, years: 5, salary: 60000 })
    buildModel(ctx)
    autoConfirmAll(ctx, { skipBlankAndFlagged: true })
    expect(Object.values(ctx.check.rows as any).some((r: any) => r.value === 'Not mentioned')).toBe(false)
  })
})
