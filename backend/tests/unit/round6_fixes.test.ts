import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { buildCallBInput, buildMinimumAndRange } from '../../src/fairexit/reportInputs'
import { buildModel, setRow, autoConfirmAll, extractedAnnualPayFact, detectLocationMismatch, exportConfirmedFacts, type CheckCtx } from '../../src/fairexit/checkPage'
import { systemPromptCallA, systemPromptCallB } from '../../src/fairexit/prompts'
import { summarizePayments, parsePaymentAmount, classifyPaymentCategory } from '../../src/fairexit/payments'
import { summarizePayments as feSummarizePayments } from '../../../src/lib/payments'
import { buildMismatchRows } from '../../../src/lib/confirmation-mismatch'
import { detectPeriod, periodNearAmount, samePayDifferentPeriod } from '../../src/fairexit/payPeriod'
import { applyConfirmedPayToReportText, renderReportHtml, reportNumbers, type ReportJson } from '../../src/fairexit/reportOutput'
import { estimate } from '../../src/fairexit/severanceRules'
import type { CaseRow } from '../../src/fairexit/types'

const ROOT = path.resolve(__dirname, '../../..')

function mk(country: 'CA' | 'US', code: string, answers: Record<string, any>, facts: any[] = []) {
  const j = buildJurisdiction(code)!
  const c = { id: 'r6', country, jurisdiction_code: code, jurisdiction: j, answers, call_a: { facts }, call_a2: {}, documents: [] } as unknown as CaseRow
  const ctx = { country, jurisdiction: j, answers, callA: { facts }, check: { rows: {} } } as unknown as CheckCtx
  return { j, c, ctx }
}

const emptyReport = (extra: Partial<ReportJson> = {}): ReportJson =>
  ({ glance: 'Summary.', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [], ...extra }) as unknown as ReportJson

function render(c: CaseRow, ctx: CheckCtx, r: ReportJson = emptyReport()) {
  const { input } = buildCallBInput(c, ctx)
  const numbers = reportNumbers(input as any, (r as any).payments || null)
  const html = renderReportHtml(r, {
    reportId: 'RPT-R6', jurisdiction: c.jurisdiction as any, sources: [], rulesAsOf: '2026-12-01', attestedAt: null,
    generatedAt: '2026-12-01T12:00:00Z', numbers, input: input as any, answers: input.answers as any,
  })
  const box = (html.match(/<div class="payments-block">[\s\S]*?<\/div>\s*<\/div>\s*(?=<\/div>|\s*<div class="(?!payment))/) || [''])[0]
  return { html, numbers, input, box }
}

describe('Round 6 #2 — pay period', () => {
  it('reads the period next to the amount, ignores "paid weekly", and tests bi-weekly before weekly', () => {
    expect(periodNearAmount('Your annual salary of $182,000, paid weekly', 182000)).toBe('year')
    expect(periodNearAmount('$182,000 per year, paid bi-weekly', 182000)).toBe('year')
    expect(periodNearAmount('You are paid $900 per week', 900)).toBe('week')
    expect(periodNearAmount('$1,600 a week', 1600)).toBe('week')
    expect(detectPeriod('$2,000 bi-weekly')).toBe('biweek')
    expect(samePayDifferentPeriod(182000, 3500)).toBe(true)
    expect(samePayDifferentPeriod(122680, 83200)).toBe(false)
    expect(samePayDifferentPeriod(0, 100)).toBe(false)
  })

  it('Nova Scotia: $182,000 a year is never multiplied by 52', () => {
    const { ctx } = mk('CA', 'CA-NS', { salary: 182000 }, [
      { key: 'base_salary', value: '$182,000', document: 'contract', quote: 'Your annual salary of $182,000, paid weekly', where: 's.3', confidence: 'high' },
    ])
    expect(extractedAnnualPayFact(ctx)?.value).toBe(182000)
    const m = buildModel(ctx)
    expect(m.conflicts.find((x) => x.key === 'pay')).toBeUndefined()
  })

  it('PEI: $900 a week is read as $46,800 a year, not $900 a year', () => {
    const { ctx } = mk('CA', 'CA-PE', { salary: 46800 }, [
      { key: 'pay_rate', value: 900, document: 'letter', quote: 'You are paid $900 per week', where: 'p.1', confidence: 'high' },
    ])
    expect(extractedAnnualPayFact(ctx)?.value).toBe(46800)
    expect(buildModel(ctx).conflicts.find((x) => x.key === 'pay')).toBeUndefined()
    const rows = buildMismatchRows({ answers: { salary: 46800 }, facts: [{ key: 'pay_rate', value: 900, document: 'letter', quote: 'You are paid $900 per week' } as any], isUS: false })
    // Frontend reads the same weekly figure as $46,800 a year, equal to what the person typed (no mismatch).
    expect(rows.annual_pay?.doc_value ?? 46800).toBe(46800)
  })

  it('keeps the mismatch check: the review screen still shows both figures when they really differ', () => {
    const { ctx } = mk('US', 'US-TX', { salary: 122680 }, [
      { key: 'base_salary', value: '$83,200', document: 'agreement', quote: 'base salary of $83,200 a year', where: 'p.1', confidence: 'high' },
    ])
    const conflict = buildModel(ctx).conflicts.find((x) => x.key === 'pay')
    expect(conflict?.document?.value).toBe(83200)
    expect(conflict?.answers?.value).toBe(122680)
    expect(conflict?.document?.display).toContain('$83,200 a year')
  })

  it('Texas: "$1,600 a week" is a rate, not a second payment (total if you sign stays $22,400)', () => {
    expect(parsePaymentAmount('$1,600 a week')).toBeNull()
    expect(parsePaymentAmount('8 weeks at $2,000 per week = $16,000')).toBe(16000)
    const facts = [
      { key: 'payment_items', value: 'Transition Pay (up to 14 weeks; stops if new work begins) | $22,400 | only if you sign' },
      { key: 'payment_items', value: 'Transition Pay | $1,600 a week | only if you sign' },
    ]
    const be = summarizePayments(null, facts)
    expect(be.ifSigned).toBe(22400)
    const fe = feSummarizePayments(null, facts as any)
    expect(fe.ifSigned).toBe(22400)
  })
})

describe('Round 6 #1 / #4 — one set of totals for the page-5 box and the gauge', () => {
  it('California: vacation with hours is owed anyway, not "held"', () => {
    expect(classifyPaymentCategory('Vacation, 40 hours, held until you sign', { bucket: 'held_or_forfeited' })).toBe('owed_anyway')
    const sum = summarizePayments({ held_or_forfeited: [{ label: 'Vacation, 40 hours, held until you sign', amount: 2850 }] } as any, null)
    expect(sum.heldOrForfeited.length).toBe(0)
    expect(sum.owedAnyway.length).toBe(1)
  })

  it('New Jersey: the legal minimum is listed under "Owed to you anyway" (and the legal math is unchanged)', () => {
    const { j, c, ctx } = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, notice: 'mid', empsize: 'big', others: '50' }, [
      { key: 'payment_items', value: 'Severance pay (6 weeks) | $6,600 | only if you sign' },
      { key: 'payment_items', value: 'accrued, unused PTO (38 hours) | $1,045 | owed to you anyway' },
    ])
    buildModel(ctx)
    setRow(ctx, 'years', 7, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 78000, 'confirmed')
    expect((buildMinimumAndRange(c, ctx, j) as any).minimum.amount).toBe(16500)
    const { html } = render(c, ctx)
    expect(html).toContain('<span>Legal minimum</span><b>$16,500</b>')
    expect(html).toContain('Total owed anyway</span><b>$17,545</b>')
    expect(html).not.toContain('Total paid either way</span><b>$0</b>')
  })

  it('does not count the same money twice: a payment equal to the legal minimum is listed once', () => {
    const { j, c, ctx } = mk('CA', 'CA-NB', { age: 45, years: 10, salary: 52000, roleKey: 'professional' }, [])
    buildModel(ctx)
    setRow(ctx, 'years', 10, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 52000, 'confirmed')
    const min = (buildMinimumAndRange(c, ctx, j) as any).minimum.amount as number
    expect(min).toBeGreaterThan(0)
    const amt = `$${min.toLocaleString('en-US')}`
    ;(c as any).call_a.facts = [{ key: 'payment_items', value: `Pay instead of notice | ${amt} | paid either way` }]
    ;(ctx as any).callA.facts = (c as any).call_a.facts
    const { html } = render(c, ctx)
    expect(html).not.toContain('<span>Legal minimum</span>')
    expect(html).toContain(`Total paid either way</span><b>${amt}</b>`)
  })

  it('Saskatchewan-style correction: "Total if you sign" uses the confirmed offer, not the letter sum', () => {
    const facts = [
      { key: 'payment_items', value: 'Pay instead of notice (4 weeks) | $8,092 | paid either way' },
      { key: 'payment_items', value: 'commission on units delivered and invoiced in November 2026 | $3,870 | paid either way' },
      { key: 'payment_items', value: 'Additional contractual termination payment | $7,908 | only if you sign' },
    ]
    const { c, ctx } = mk('CA', 'CA-SK', { age: 40, years: 5, salary: 105000, offer: 16000, roleKey: 'professional' }, facts)
    buildModel(ctx)
    setRow(ctx, 'years', 5, 'confirmed'); setRow(ctx, 'age', 40, 'confirmed'); setRow(ctx, 'pay', 105000, 'confirmed')
    setRow(ctx, 'offer_amount', 16000, 'corrected', { user: 16000, doc: 19870 })
    ;(ctx.check.rows as any).offer_amount.change_ack = true
    const { html } = render(c, ctx)
    expect(html).toContain('Total if you sign</span><b>$16,000</b>')
    expect(html).not.toContain('Total if you sign</span><b>$19,870</b>')
  })

  it('Nova Scotia: no "$0" total when nothing is paid either way, and the gauge counts worked notice (never "Offer $0")', () => {
    const facts = [
      { key: 'payment_items', value: 'Transition Payment (40 weeks of base salary) | $140,000 | only if you sign' },
      { key: 'payment_items', value: 'Completion Bonus, if you also work to February 1, 2027 and complete the Transition Plan | $10,000 | only if you sign' },
    ]
    const { j, c, ctx } = mk('CA', 'CA-NS', { age: 45, years: 10, salary: 52000, roleKey: 'professional' }, facts)
    buildModel(ctx)
    setRow(ctx, 'years', 10, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 52000, 'confirmed')
    setRow(ctx, 'working_notice_weeks', 8, 'confirmed')
    const min = (buildMinimumAndRange(c, ctx, j) as any).minimum
    expect(min.amount).toBe(8000)
    expect(min.still_due_amount).toBe(0)
    const { html, numbers } = render(c, ctx)
    expect(html).not.toContain('Total paid either way</span><b>$0</b>')
    expect(html).toContain('Total if you sign</span><b>$150,000</b>')
    expect(numbers?.guaranteedOffer).toBe(8000)
    expect(html).not.toContain('Offer $0')
    expect(html).not.toContain('<span>Legal minimum</span>')
    expect(html).toMatch(/\.payments-block \{[^}]*break-inside: avoid/)
  })

  it('other regions keep their legal math (Ontario baseline unchanged)', () => {
    expect(estimate('CA-ON', { years: 10, salary: 52000, age: 45, payrollGlobal: 3e6 }).statutory?.amount).toBe(18000)
  })
})

describe('Round 6 #3 — the confirmed figure is the one the report uses', () => {
  it('Texas: rewrites "uses the document figures" and uses $122,680 outside the "documents say" sentence', () => {
    const r = emptyReport({
      glance: 'Your pay of $83,200 a year is the base for this report.',
      checks: [{
        topic: 'Your details', status: 'ask',
        why: 'Your documents say a base salary of $83,200 a year and a start date of September 16, 2019 (7 full years). You entered $122,680. This report uses the document figures, tell HR in writing if any of them is wrong.',
        letter_says: 'base salary of $83,200 a year',
      }] as any,
    })
    const input = { confirmed_facts: { rows: { pay: { status: 'confirmed', value: 122680, user_value: 122680, doc_value: 83200, source: 'answers' } } } }
    const out = applyConfirmedPayToReportText(r, { input })
    expect(out.glance).toBe('Your pay of $122,680 a year is the base for this report.')
    expect(out.checks[0].why).toContain('Your documents say a base salary of $83,200 a year')
    expect(out.checks[0].why).toContain('This report uses the figures you confirmed')
    expect(out.checks[0].why).not.toContain('uses the document figures')
    expect(out.checks[0].letter_says).toBe('base salary of $83,200 a year')
  })

  it('Texas: never rewrites a weekly amount the letter states, and keeps the employer formula (14 weeks x $1,600 = $22,400)', () => {
    const r = emptyReport({
      glance: 'Your offer is up to 14 weeks of base pay ($1,600 a week). Your pay of $83,200 a year is the base.',
      what_this_means: 'Your contract gives 2 weeks per year: 14 weeks x $1,600 = $22,400.',
    } as any)
    const input = { confirmed_facts: { rows: { pay: { status: 'confirmed', value: 122680, user_value: 122680, doc_value: 83200, source: 'answers' } } } }
    const out: any = applyConfirmedPayToReportText(r, { input })
    expect(out.glance).toBe('Your offer is up to 14 weeks of base pay ($1,600 a week). Your pay of $122,680 a year is the base.')
    expect(out.what_this_means).toBe('Your contract gives 2 weeks per year: 14 weeks x $1,600 = $22,400.')
  })

  it('leaves the report untouched when nothing was confirmed', () => {
    const r = emptyReport({ glance: 'Pay $83,200.' })
    expect(applyConfirmedPayToReportText(r, { input: {} }).glance).toBe('Pay $83,200.')
  })
})

describe('Round 6 #5 / #6 — labels, Confirm all, deadlines and dates', () => {
  it('Federal: shows "Federal (Canada Labour Code)", never "FED"', () => {
    const { ctx } = mk('CA', 'CA-FED', { province: 'FED', federal: 'yes' }, [
      { key: 'document_place', value: 'Toronto, Ontario', document: 'letter', quote: 'Toronto, Ontario', where: 'p.1', confidence: 'high' },
    ])
    const lm = detectLocationMismatch(ctx)
    expect(lm.selectedPlace).toBe('Federal (Canada Labour Code)')
    if (lm.message) expect(lm.message).not.toMatch(/\bFED\b/)
  })

  it('removes the stray "$" before the place name on the Canada review screen', () => {
    const ca = fs.readFileSync(path.join(ROOT, 'src/components/report/ca/CanadaReviewPage.tsx'), 'utf8')
    expect(ca).not.toContain('If you worked in ${locationMismatch')
  })

  it('"Confirm all" does not confirm a blank "Days to decide" with the intake bucket "short"', () => {
    const { ctx } = mk('US', 'US-TX', { deadline: 'short', salary: 80000 }, [])
    buildModel(ctx)
    autoConfirmAll(ctx, { skipBlankAndFlagged: true })
    // Round 7 follow-up (client): a row with nothing in the documents is saved as "Not in documents",
    // never confirmed with the intake bucket "short".
    expect((ctx.check.rows as any).days_to_decide?.status).toBe('not_in_docs')
    expect((ctx.check.rows as any).days_to_decide?.value ?? null).toBeNull()
  })

  it('never prints "short days" and shows dates in full', () => {
    const { c, ctx } = mk('CA', 'CA-ON', { age: 45, years: 10, salary: 52000, roleKey: 'professional' }, [])
    buildModel(ctx)
    setRow(ctx, 'years', 10, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 52000, 'confirmed')
    setRow(ctx, 'sign_by', '2026-12-21', 'confirmed')
    const { html } = render(c, ctx)
    expect(html).toContain('December 21, 2026')
    expect(html).not.toContain('2026-12-21</')

    const us = mk('US', 'US-TX', { age: 45, years: 7, salary: 80000 }, [])
    buildModel(us.ctx)
    setRow(us.ctx, 'days_to_decide', 'short', 'confirmed')
    expect(render(us.c, us.ctx).html).not.toMatch(/short days/i)
  })

  it('review pages use full month names and a working date regex', () => {
    for (const f of ['src/components/report/ca/CanadaReviewPage.tsx', 'src/components/report/us/USReviewPage.tsx']) {
      const src = fs.readFileSync(path.join(ROOT, f), 'utf8')
      expect(src).toContain('"December"]')
      expect(src).toContain('([a-zA-Z]{3,})\\s+([0-9]{1,2}),?\\s+([0-9]{4})')
    }
  })
})

describe('Round 6 #7-#10 — terms pop-up and /legal', () => {
  const modal = fs.readFileSync(path.join(ROOT, 'src/components/dialogs/TermsConditionsModal.tsx'), 'utf8')
  const legal = fs.readFileSync(path.join(ROOT, 'src/app/legal/page.tsx'), 'utf8')
  it('no "working draft" / "pending legal review" labels', () => {
    expect(modal).not.toMatch(/working draft/i)
    expect(modal).not.toMatch(/pending legal review/i)
  })
  it('refund line uses the client wording', () => {
    expect(modal).not.toContain('Refunds are handled case by case')
    expect(modal).toContain('All sales are final. Reports are not refundable, except where the law requires.')
  })
  it('privacy contact is support@fairexit.io', () => {
    expect(modal).not.toContain('privacy@fairexit.com')
    expect(modal).toContain('support@fairexit.io')
  })
  it('/legal shows the same 3 documents as the pop-up (one source) and no stale pre-launch copy', () => {
    expect(legal).toContain('TC_DOCUMENTS')
    for (const stale of ['pre-launch', 'no documents are uploaded', 'FairExit is free for people', 'Draft wording', 'not yet live', 'Still to confirm before launch']) {
      expect(legal).not.toContain(stale)
    }
  })
})

describe('Round 6 follow-up (client answers of Dec 10)', () => {
  const salaryFact = (v: string) => ({ key: 'base_salary', value: v, document: 'agreement', quote: `base salary of ${v} a year`, where: 'p.1', confidence: 'high' })
  const ack = (ctx: CheckCtx, key: string) => { (ctx.check.rows as any)[key].change_ack = true }

  it('Q1 Texas: the confirmed pay is "value" and the document pay stays in "doc_value"', () => {
    const { ctx } = mk('US', 'US-TX', { salary: 122680 }, [salaryFact('$83,200')])
    setRow(ctx, 'pay', 122680, 'corrected', { user: 122680, doc: 83200 })
    ack(ctx, 'pay')
    const rows: any = exportConfirmedFacts(ctx).rows
    expect(rows.pay.value).toBe(122680)
    expect(rows.base_salary.value).toBe(122680)
    expect(rows.base_salary.doc_value).toBe('$83,200')
    expect(rows.base_salary.status).toBe('corrected')
    expect(rows.base_salary.change_ack).toBe(true)
  })

  it('Q1: unchanged pay is sent as the confirmed figure', () => {
    const { ctx } = mk('CA', 'CA-ON', { salary: 70000 }, [salaryFact('$70,000')])
    setRow(ctx, 'pay', 70000, 'confirmed')
    const rows: any = exportConfirmedFacts(ctx).rows
    expect(rows.base_salary.value).toBe(70000)
    expect(rows.base_salary.status).toBe('confirmed')
  })

  it('Q1: "not sure" and an unacknowledged correction are never sent as confirmed figures', () => {
    const a = mk('CA', 'CA-ON', { salary: 70000 }, [salaryFact('$83,200')])
    setRow(a.ctx, 'pay', null, 'not_sure')
    const r1: any = exportConfirmedFacts(a.ctx).rows
    expect(r1.base_salary.value).toBeNull()
    expect(r1.base_salary.status).toBe('not_sure')
    const b = mk('CA', 'CA-ON', { salary: 70000 }, [salaryFact('$83,200')])
    setRow(b.ctx, 'pay', 70000, 'corrected', { user: 70000, doc: 83200 })
    const r2: any = exportConfirmedFacts(b.ctx).rows
    expect(r2.base_salary.value).toBeNull()
    expect(r2.base_salary.doc_value).toBe('$83,200')
  })

  it('Q1: confirmed age replaces the document age; the document age stays as evidence', () => {
    const { ctx } = mk('US', 'US-NY', { age: 45 }, [{ key: 'age_stated', value: 54, document: 'agreement', quote: 'age 54', where: 'p.2', confidence: 'high' }])
    setRow(ctx, 'age', 45, 'corrected', { user: 45, doc: 54 })
    ack(ctx, 'age')
    const rows: any = exportConfirmedFacts(ctx).rows
    expect(rows.age_stated.value).toBe(45)
    expect(rows.age_stated.doc_value).toBe(54)
  })

  it('Q1: the start date is only sent when the confirmed years agree with the documents', () => {
    const hire = { key: 'hire_date', value: 'April 24, 2017', document: 'contract', quote: 'start date April 24, 2017', where: 'p.1', confidence: 'high' }
    const a = mk('CA', 'CA-ON', { years: 7 }, [hire])
    setRow(a.ctx, 'years', 7, 'corrected', { user: 7, doc: 9 })
    ack(a.ctx, 'years')
    expect((exportConfirmedFacts(a.ctx).rows as any).hire_date).toBeUndefined()
    const b = mk('CA', 'CA-ON', { years: 9 }, [hire])
    setRow(b.ctx, 'years', 9, 'confirmed', { doc: 9 })
    expect((exportConfirmedFacts(b.ctx).rows as any).hire_date?.value).toBe('April 24, 2017')
  })

  it('Q1: the prompt uses the confirmed-figures rules and keeps the Round 5 additions', () => {
    const callB = systemPromptCallB()
    const callA = systemPromptCallA(buildJurisdiction('CA-ON')!)
    expect(callB).toContain('D1. (v0.10) What the person confirmed wins.')
    expect(callB).toContain('D3. (v0.10) The person\'s age for the 40+ rules is the confirmed age under D1.')
    expect(callB).toContain('K17. (v0.10) The "Your details" check (D1) compares doc_value with the CONFIRMED value.')
    expect(callB).not.toContain('Documents beat typed answers')
    expect(callA).toContain('R-A. take_back')
    expect(callA).toContain('R-D. days_to_decide and advance_notice are NUMBERS OF DAYS')
  })

  it('Q2: all three Terms sections show January 2027 (pop-up and /legal share them)', () => {
    const modal = fs.readFileSync(path.join(ROOT, 'src/components/dialogs/TermsConditionsModal.tsx'), 'utf8')
    expect(modal.match(/effectiveDate: "Effective date: January 2027/g)?.length).toBe(3)
    expect(modal).not.toContain('September 2026')
  })

  it('Q7: the "Get the app" link uses fairexit.io', () => {
    const getApp = fs.readFileSync(path.join(ROOT, 'src/components/dialogs/GetAppModal.tsx'), 'utf8')
    expect(getApp).toContain('const appUrl = "https://fairexit.io/#app"')
    expect(getApp).not.toContain('fairexit.com')
  })
})
