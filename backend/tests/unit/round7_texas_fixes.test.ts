import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { summarizePayments, classifyPaymentCategory } from '../../src/fairexit/payments'
import { summarizePayments as feSummarizePayments, classifyPaymentCategory as feClassify } from '../../../src/lib/payments'

const ROOT = path.resolve(__dirname, '../../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

/** Texas test letter (Caprock Wireline, Dec 11 test case): payment lines as Call A lists them. */
const TEXAS_ITEMS = [
  { key: 'payment_items', value: 'Final wages, Oct 26 – Nov 6 | $3,200.00 | paid either way', quote: 'Your base salary for the pay period October 26 through December 4, 2026 ($3,200.00 gross) will be included in the Company\'s regular payroll' },
  { key: 'payment_items', value: 'Q3 commissions | $9,870.00 | paid either way', quote: 'Commissions on invoices issued through October 28, 2026 (Q3 statement: $9,870.00) will be paid on December 18, 2026.' },
  { key: 'payment_items', value: 'November 2026 commissions | $6,240.00 | not payable', quote: 'Commissions on November 2026 invoices ($6,240.00) and on invoices issued November 1 through 6, 2026 ($1,150.00) are therefore not payable to you.' },
  { key: 'payment_items', value: 'Commissions on invoices issued November 1 through 6, 2026 | $1,150.00 | paid either way', quote: 'Commissions on November 2026 invoices ($6,240.00) and on invoices issued November 1 through 6, 2026 ($1,150.00) are therefore not payable to you.' },
  { key: 'payment_items', value: 'Transition Pay | $22,400.00 | only if you sign', quote: 'The Company will continue your base salary, at $1,600.00 per week, for up to fourteen (14) weeks following the Separation Date (a maximum of $22,400.00 gross), paid in equal installments ... after the Company receives this letter signed by you.' },
]

describe('Round 7 follow-up — Texas money box', () => {
  it('November commissions the letter says are not payable are held or forfeited, not paid either way', () => {
    for (const summarize of [summarizePayments, feSummarizePayments]) {
      const s = summarize(null, TEXAS_ITEMS as any)
      expect(s.paidEitherWay).toBe(0)
      expect(s.conditionalAdded).toBe(22400)
      expect(s.ifSigned).toBe(22400)
      expect(s.heldOrForfeited.map((i: any) => i.amount).sort()).toEqual([1150, 6240])
      expect(s.owedAnyway.map((i: any) => i.amount).sort((a: number, b: number) => a - b)).toEqual([3200, 9870])
    }
  })

  it('PTO the letter says lapses is held or forfeited; vacation pay or wages owed without such words stay owed anyway', () => {
    for (const classify of [classifyPaymentCategory, feClassify]) {
      expect(classify('PTO balance 56.0 hours', { quote: 'Your PTO balance of 56.0 hours lapses on the Separation Date.' })).toBe('held_or_forfeited')
      expect(classify('Accrued vacation pay $7,700', { quote: 'will be paid with your final pay ($7,700)' })).toBe('owed_anyway')
      expect(classify('Wages owed through your last day $3,200')).toBe('owed_anyway')
      expect(classify('Q3 2026 commissions $9,870')).toBe('owed_anyway')
    }
  })

  it('items tied to signing keep their signing group, and groups set by Call A / Call B are kept', () => {
    for (const classify of [classifyPaymentCategory, feClassify]) {
      // Nova Scotia: the whole Settlement lapses if the Release is not signed.
      // (Round 7 #6 already lists this earned fiscal-year bonus as owed anyway; it must not become held or forfeited.)
      expect(classify('Fiscal 2026 annual bonus $27,300', { quote: 'If the Release is not signed and returned by the date in section 6.1, the Settlement lapses in its entirety, including item (iii)' })).not.toBe('held_or_forfeited')
      expect(classify('Transition payment $140,000', { condition: 'only if you sign', quote: 'If the Release is not signed ... the Settlement lapses in its entirety' })).toBe('if_signed')
      expect(classify('Commission not payable', { bucket: 'either_way' })).toBe('either_way')
      expect(classify('Severance pay forfeited on breach $40,000')).not.toBe('held_or_forfeited')
    }
  })
})

describe('Round 7 follow-up — Texas final base salary', () => {
  const LETTER_ITEMS = [
    { key: 'payment_items', value: 'Final base salary, October 26 through December 4, 2026 | $3,200.00 | paid either way', quote: 'Your base salary for the pay period October 26 through December 4, 2026 ($3,200.00 gross) will be included in the Company\'s regular payroll on Friday, December 18, 2026.' },
    ...TEXAS_ITEMS.filter((i) => !/^Final wages/.test(i.value)),
  ]

  it('final base salary is owed anyway, so Money offered stays $0 either way and $22,400 if signed', () => {
    for (const summarize of [summarizePayments, feSummarizePayments]) {
      const s = summarize(null, LETTER_ITEMS as any)
      expect(s.paidEitherWay).toBe(0)
      expect(s.ifSigned).toBe(22400)
      expect(s.owedAnyway.map((i: any) => i.amount).sort((a: number, b: number) => a - b)).toEqual([3200, 9870])
    }
    for (const classify of [classifyPaymentCategory, feClassify]) {
      expect(classify('Final salary $3,200')).toBe('owed_anyway')
      expect(classify('Base salary for the pay period October 26 through December 4 $3,200')).toBe('owed_anyway')
    }
  })

  it('salary continuation and severance worded with salary are not moved to owed anyway', () => {
    for (const classify of [classifyPaymentCategory, feClassify]) {
      expect(classify('Salary continuation $20,000 paid either way')).toBe('either_way')
      expect(classify('Severance: we will continue your base salary for 14 weeks $22,400', { condition: 'only if you sign' })).toBe('if_signed')
      expect(classify('Transition Pay: continue your base salary, at $1,600.00 per week $22,400', { condition: 'only if you sign' })).toBe('if_signed')
    }
  })
})

describe('Round 7 follow-up — California salary for a dated period', () => {
  const CA_ITEMS = [
    { key: 'payment_items', value: 'Salary, October 12 to December 4, 2026 | $5,700.00 | paid either way', quote: 'Your salary for the pay period of October 12 through December 4, 2026, $5,700.00 gross, will be included in the Company\'s next regular payroll' },
    { key: 'payment_items', value: 'Separation Payment | $17,100.00 | only if you sign', quote: 'the Company will pay you six (6) weeks of base salary, $17,100.00 gross, in a lump sum, if you sign and return the enclosed Confidential Separation Agreement' },
  ]

  it('"Salary, October 12 to December 4, 2026" is owed anyway: $0 either way, $17,100 if signed', () => {
    for (const summarize of [summarizePayments, feSummarizePayments]) {
      const s = summarize(null, CA_ITEMS as any)
      expect(s.paidEitherWay).toBe(0)
      expect(s.conditionalAdded).toBe(17100)
      expect(s.ifSigned).toBe(17100)
      expect(s.owedAnyway.map((i: any) => i.amount)).toEqual([5700])
    }
    for (const classify of [classifyPaymentCategory, feClassify]) {
      expect(classify('Wages, Nov 1 to Nov 15, 2026 $2,000')).toBe('owed_anyway')
      expect(classify('Base salary for the period of Sept 1 to Sept 30 $8,000')).toBe('owed_anyway')
    }
  })

  it('salary continuation, severance and dated salary tied to signing keep their groups', () => {
    for (const classify of [classifyPaymentCategory, feClassify]) {
      expect(classify('Salary continuation, January 5 to April 10, 2027 $20,000 paid either way')).toBe('either_way')
      expect(classify('We will continue your salary for the period January 5 to April 10, 2027 $20,000 paid either way')).toBe('either_way')
      expect(classify('Salary, January 5 to April 10, 2027 $20,000', { condition: 'only if you sign' })).toBe('if_signed')
      expect(classify('Severance pay, salary for January 5 to April 10 $20,000 paid either way')).toBe('either_way')
    }
  })
})

describe('Round 7 #11 follow-up — 40+ rows on the US review screen', () => {
  it('rows the server leaves out are hidden in the offer section too (and still in the layoff section)', () => {
    const us = read('src/components/report/us/USReviewPage.tsx')
    expect(us).toContain('items.filter((item) => item.section === "offer").filter((item) => !item.hiddenByServer)')
    expect(us).toContain('items.filter((item) => item.section === "layoff").filter((item) => !item.hiddenByServer)')
    expect(us).toMatch(/id: "revocationPeriod",\s*section: "offer"/)
    expect(us).toMatch(/id: "agesTitlesList",\s*section: "offer"/)
  })
})
