import { describe, it, expect, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { buildCallBInput, buildMinimumAndRange, answersForPrompt } from '../../src/fairexit/reportInputs'
import { buildModel, setRow, autoConfirmAll, extractedNonCompeteFact, extractedAnnualPayFact, ROLE_OPTIONS, resolveRoleOption, type CheckCtx } from '../../src/fairexit/checkPage'
import { engineInputs } from '../../src/fairexit/freeCheck'
import { overlayConfirmedPaymentRows, resolveOfferAndPayments, summarizePayments } from '../../src/fairexit/payments'
import { parseDays } from '../../src/fairexit/values'
import { cleanReportCopy, renderReportHtml, reportNumbers, type ReportJson } from '../../src/fairexit/reportOutput'
import { resolveReportEmailBaseUrl } from '../../src/services/email.service'
import { env } from '../../src/config/env'
import { estimate } from '../../src/fairexit/severanceRules'
import { flowService } from '../../src/services/flow.service'
import { caseService } from '../../src/services/case.service'
import type { CaseRow } from '../../src/fairexit/types'

function mk(country: 'CA' | 'US', code: string, answers: Record<string, any>, facts: any[] = []) {
  const j = buildJurisdiction(code)!
  const c = { id: 'r5', country, jurisdiction_code: code, jurisdiction: j, answers, call_a: { facts }, call_a2: {}, documents: [] } as unknown as CaseRow
  const ctx = { country, jurisdiction: j, answers, callA: { facts }, check: { rows: {} } } as unknown as CheckCtx
  return { j, c, ctx }
}

describe('Round 5 #8 — legal minimum', () => {
  it('New Jersey: 7 years, $78,000, 30 days notice = 7 weeks + 4 short-notice weeks = $16,500', () => {
    const { j, c, ctx } = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, notice: 'mid', empsize: 'big', others: '50' })
    buildModel(ctx)
    setRow(ctx, 'years', 7, 'confirmed'); setRow(ctx, 'age', 45, 'confirmed'); setRow(ctx, 'pay', 78000, 'confirmed')
    const { minimum } = buildMinimumAndRange(c, ctx, j) as any
    expect(minimum.weeks).toBe(11)
    expect(minimum.amount).toBe(16500)
    expect(minimum.arithmetic).toContain('$16,500')

    // Report glance & Section 2 detail include NJ minimum and never say US has no minimum
    const { input } = buildCallBInput(c, ctx)
    const nb = reportNumbers(input as any)
    const html = renderReportHtml(
      { glance: 'Minimum owed is $16,500.', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [] } as ReportJson,
      { reportId: 'RPT-NJ', jurisdiction: j, sources: [], rulesAsOf: '2026-12-01', attestedAt: null, generatedAt: '2026-12-01T12:00:00Z', numbers: nb, input: input as any, answers: input.answers as any },
    )
    expect(html).toContain('Legal minimum')
    expect(html).toContain('$16,500')
    expect(html).not.toContain('US law sets no minimum severance')
    expect(html).not.toContain("Why there's no minimum")
  })

  it('New Jersey with < 90, exact 90, and > 90 days notice (and working notice) applies +4 short-notice weeks strictly under 90 days; non-qualifying events return none ($0)', () => {
    // Below 90 days (89 days): 7 + 4 = 11 weeks = $16,500 consistently across minimum, numbers, Glance & Section 2
    const under90 = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, notice: 'mid', empsize: 'big', others: '50' })
    buildModel(under90.ctx)
    setRow(under90.ctx, 'advance_notice', 89, 'confirmed')
    const min89 = (buildMinimumAndRange(under90.c, under90.ctx, under90.j) as any).minimum
    expect(min89.weeks).toBe(11)
    expect(min89.amount).toBe(16500)
    const { input: in89 } = buildCallBInput(under90.c, under90.ctx)
    const nb89 = reportNumbers(in89 as any)!
    expect(nb89.minimum.amount).toBe(16500)
    const html89 = renderReportHtml(
      { glance: 'NJ WARN minimum is $16,500.', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [] } as ReportJson,
      { reportId: 'RPT-NJ89', jurisdiction: under90.j, sources: [], rulesAsOf: '2026-12-01', attestedAt: null, generatedAt: '2026-12-01T12:00:00Z', numbers: nb89, input: in89 as any, answers: in89.answers as any },
    )
    expect(html89).toContain('$16,500')

    // Exactly 90 days (boundary): no +4 short-notice weeks -> 7 weeks = $10,500
    const exact90 = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, notice: 'full', empsize: 'big', others: '50' })
    buildModel(exact90.ctx)
    setRow(exact90.ctx, 'advance_notice', 90, 'confirmed')
    const min90 = (buildMinimumAndRange(exact90.c, exact90.ctx, exact90.j) as any).minimum
    expect(min90.weeks).toBe(7)
    expect(min90.amount).toBe(10500)
    const { input: in90 } = buildCallBInput(exact90.c, exact90.ctx)
    const html90 = renderReportHtml(
      { glance: 'NJ WARN minimum is $10,500.', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [] } as ReportJson,
      { reportId: 'RPT-NJ90', jurisdiction: exact90.j, sources: [], rulesAsOf: '2026-12-01', attestedAt: null, generatedAt: '2026-12-01T12:00:00Z', numbers: reportNumbers(in90 as any), input: in90 as any, answers: in90.answers as any },
    )
    expect(html90).toContain('$10,500')
    expect(html90).not.toContain('$16,500')

    // Above 90 days (95 days): no +4 short-notice weeks -> $10,500
    const { j, c, ctx } = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, notice: 'full', empsize: 'big', others: '50' })
    ;(c.answers as any).notice = 'full'
    buildModel(ctx)
    setRow(ctx, 'advance_notice', 95, 'confirmed')
    expect((buildMinimumAndRange(c, ctx, j) as any).minimum.amount).toBe(10500)

    // Working notice counts toward the 90-day NJ WARN notice threshold (8 wks = 56d < 90 -> $16,500; 13 wks = 91d >= 90 -> $10,500)
    const workedShort = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, empsize: 'big', others: '50', working_notice_weeks: 8 })
    expect((buildMinimumAndRange(workedShort.c, workedShort.ctx, workedShort.j) as any).minimum.amount).toBe(16500)
    const workedFull = mk('US', 'US-NJ', { age: 45, years: 7, salary: 78000, empsize: 'big', others: '50', working_notice_weeks: 13 })
    expect((buildMinimumAndRange(workedFull.c, workedFull.ctx, workedFull.j) as any).minimum.amount).toBe(10500)

    // Non-qualifying events: individual termination, small employer (<100), or for cause -> $0
    for (const bad of [
      { age: 45, years: 7, salary: 78000, others: 'me', groupLayoff: 'no', empsize: 'big', notice: 'mid' },
      { age: 45, years: 7, salary: 78000, others: 'few', empsize: 'small', notice: 'none' },
      { age: 45, years: 7, salary: 78000, ended: 'cause', empsize: 'big', notice: 'none' },
    ]) {
      const nonQual = mk('US', 'US-NJ', bad)
      const res = buildMinimumAndRange(nonQual.c, nonQual.ctx, nonQual.j) as any
      expect(res.minimum.none).toBe(true)
    }
  })

  it('Nova Scotia: working the full/partial/zero notice keeps statutory minimum non-zero while separating still-due amount, and preserves ON/BC baseline', () => {
    const fullWorked = mk('CA', 'CA-NS', { age: 45, years: 10, salary: 52000, roleKey: 'professional' })
    buildModel(fullWorked.ctx)
    setRow(fullWorked.ctx, 'years', 10, 'confirmed'); setRow(fullWorked.ctx, 'age', 45, 'confirmed'); setRow(fullWorked.ctx, 'pay', 52000, 'confirmed')
    setRow(fullWorked.ctx, 'working_notice_weeks', 8, 'confirmed')
    const minFull = (buildMinimumAndRange(fullWorked.c, fullWorked.ctx, fullWorked.j) as any).minimum
    expect(minFull.amount).toBe(8000)
    expect(minFull.still_due_amount).toBe(0)
    const { input } = buildCallBInput(fullWorked.c, fullWorked.ctx)
    const html = renderReportHtml(
      { glance: 'NS statutory notice was 8 weeks ($8,000), worked in full ($0 still due).', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [] } as ReportJson,
      { reportId: 'RPT-NS', jurisdiction: fullWorked.j, sources: [], rulesAsOf: '2026-12-01', attestedAt: null, generatedAt: '2026-12-01T12:00:00Z', numbers: reportNumbers(input as any), input: input as any, answers: input.answers as any },
    )
    expect(html).toContain('8 weeks × $1,000.00 = $8,000.00')
    expect(html).toContain('Still due as pay after 8 weeks worked: $0')
    expect(html).not.toContain('0 weeks × $1,000.00 = $0.00')

    // Partial and zero working notice
    const part = mk('CA', 'CA-NS', { age: 45, years: 10, salary: 52000, roleKey: 'professional' })
    buildModel(part.ctx)
    setRow(part.ctx, 'working_notice_weeks', 3, 'confirmed')
    const minPart = (buildMinimumAndRange(part.c, part.ctx, part.j) as any).minimum
    expect(minPart.amount).toBe(8000)
    expect(minPart.still_due_amount).toBe(5000)

    const zero = mk('CA', 'CA-NS', { age: 45, years: 10, salary: 52000, roleKey: 'professional' })
    buildModel(zero.ctx)
    setRow(zero.ctx, 'working_notice_weeks', 0, 'confirmed')
    const minZero = (buildMinimumAndRange(zero.c, zero.ctx, zero.j) as any).minimum
    expect(minZero.amount).toBe(8000)
    expect(minZero.still_due_amount).toBe(8000)

    // Other provinces (e.g. BC, ON) preserve exact baseline calculation
    const bc = mk('CA', 'CA-BC', { age: 45, years: 8, salary: 52000, roleKey: 'professional' })
    buildModel(bc.ctx)
    setRow(bc.ctx, 'working_notice_weeks', 3, 'confirmed')
    const minBc = (buildMinimumAndRange(bc.c, bc.ctx, bc.j) as any).minimum
    expect(minBc.weeks).toBe(5)
    expect(minBc.amount).toBe(5000)
    expect(minBc.still_due_amount).toBeUndefined()
    expect(estimate('CA-ON', { years: 10, salary: 52000, age: 45, payrollGlobal: 3e6 }).statutory?.amount).toBe(18000)
  })
})

describe('Round 5 #6/#7 — payment items, Page 5 sync, and review edits', () => {
  const facts = [
    { key: 'payment_items', value: 'Termination pay | $5,000 | paid either way' },
    { key: 'payment_items', value: 'Lump sum | $2,000 | only if you sign' },
  ]
  it('totals come from real Call A payment_items facts, edited item updates Money offered and replaces stale Call B row without double-counting', () => {
    const base = resolveOfferAndPayments({ callAFacts: facts })
    expect(base.paidEitherWay).toBe(5000)
    expect(base.ifSigned).toBe(7000)
    const rows = { payment_items_2: { status: 'corrected', change_ack: true, value: 'Lump sum | $3,000 | only if you sign', user_value: 'Lump sum | $3,000 | only if you sign', doc_value: facts[1].value } }
    const overlaid = overlayConfirmedPaymentRows(facts, rows)
    const callBReportPayments = {
      unconditional: [{ label: 'Termination pay', amount: 5000 }],
      conditional: [{ label: 'Lump sum', amount: 2000 }],
      total_unconditional: 5000,
      total_if_signed: 7000,
    }
    const edited = resolveOfferAndPayments({ callAFacts: overlaid, payments: callBReportPayments })
    expect(edited.paidEitherWay).toBe(5000)
    expect(edited.conditionalAdded).toBe(3000)
    expect(edited.ifSigned).toBe(8000)
  })

  it('excludes third-party career coach / outplacement credits from cash totals and prevents double counting echoes', () => {
    const withCoach = [
      ...facts,
      { key: 'payment_items', value: 'Career coach credit | up to $500 paid directly to a career coach or résumé service | only if you sign' },
    ]
    const sum = summarizePayments(null, withCoach)
    expect(sum.paidEitherWay).toBe(5000)
    expect(sum.conditionalAdded).toBe(2000)
    expect(sum.ifSigned).toBe(7000)
    expect(sum.nonCashBenefits?.length).toBe(1)

    const rows = { payment_items_2: { status: 'confirmed', value: facts[1].value, doc_value: facts[1].value } }
    expect(resolveOfferAndPayments({ callAFacts: overlayConfirmedPaymentRows(facts, rows) }).ifSigned).toBe(7000)
    expect(summarizePayments(null, []).hasAnyPayments).toBe(false)
    expect(summarizePayments(null, []).ifSigned).toBe(0)
  })

  it('forwards review-screen edits (salary, age, years, notice, non_compete, role, deadline, payments) through Call B inputs and Page 5/PDF output', () => {
    const j = buildJurisdiction('CA-PE')!
    const { c, ctx } = mk('CA', 'CA-PE', { province: 'PE', age: 40, years: 5, salary: 52000, roleKey: 'clerical', clause: 'no' }, facts)
    buildModel(ctx)
    setRow(ctx, 'pay', 78000, 'corrected', { user: 78000, doc: 52000 })
    ctx.check.rows.pay.change_ack = true
    setRow(ctx, 'min_only_clause', 'yes', 'corrected', { user: 'yes', doc: 'no' })
    ctx.check.rows.min_only_clause.change_ack = true
    setRow(ctx, 'role', 'Upper management (VP, C-suite, executive)', 'corrected', { user: 'Upper management (VP, C-suite, executive)', doc: 'Clerical / administrative' })
    ctx.check.rows.role.change_ack = true
    setRow(ctx, 'payment_items_2', 'Lump sum | $4,500 | only if you sign', 'corrected', { user: 'Lump sum | $4,500 | only if you sign', doc: facts[1].value })
    ctx.check.rows.payment_items_2.change_ack = true

    const { input, engine } = buildCallBInput(c, ctx)
    const promptAns = answersForPrompt(c, j, ctx)
    expect(promptAns.pay).toBe(78000)
    expect((promptAns as any).contract_clause).toBe('yes')
    expect(promptAns.role).toContain('Upper management')
    expect((engine as any).input?.roleFactor).toBe(1.25)
    expect((input as any).payments_summary?.if_signed).toBe(9500)
    const nb = reportNumbers(input as any)!
    expect(nb.offer).toBe(9500)
    const html = renderReportHtml(
      { glance: 'Total offer $9,500.', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [], payments: { unconditional: [{ label: 'Termination pay', amount: 5000 }], conditional: [{ label: 'Lump sum', amount: 4500 }] } } as ReportJson,
      { reportId: 'RPT-PE', jurisdiction: j, sources: [], rulesAsOf: '2026-12-01', attestedAt: null, generatedAt: '2026-12-01T12:00:00Z', numbers: nb, input: input as any, answers: input.answers as any },
    )
    expect(html).toContain('$9,500')
    expect(html).toContain('.page.glance-page')
    expect(html).toContain('$78,000')
  })

  it('keeps user review edits when keep_mine + agreed=true runs, even without prior pending state, and never clobbers pending on attest', async () => {
    const { c } = mk('US', 'US-FL', { state: 'Florida', age: 50, years: 6, salary: 80000, offer: 5000 }, [
      { key: 'days_to_decide', value: '21', document: 'agreement', quote: '21 days', where: 'p.1', confidence: 'high' },
    ])
    c.status = 'checking'
    c.check_state = { rows: { days_to_decide: { doc_value: 21, value: 21, source: 'agreement', quote: '21 days', where: 'p.1' } }, attested: false } as any
    const spyGet = vi.spyOn(caseService, 'get').mockResolvedValue(c)
    const spyUpdate = vi.spyOn(caseService, 'update').mockImplementation(async (_id, patch: any) => Object.assign(c, patch))
    try {
      await flowService.rowAction(c, 'days_to_decide', { action: 'keep_mine', value: '45 days', agreed: true })
      expect(c.check_state!.rows.days_to_decide.status).toBe('corrected')
      expect(c.check_state!.rows.days_to_decide.value).toBe(45)
      expect(c.check_state!.rows.days_to_decide.change_ack).toBe(true)
    } finally {
      spyGet.mockRestore()
      spyUpdate.mockRestore()
    }
  })
})

describe('Round 5 #9/#10 — parsing, Confirm All, URLs, copy, and assets', () => {
  it('reads weekly vs annual pay accurately, skips dates as days, parses revocation & waived non-compete correctly', () => {
    expect(parseDays('October 28, 2026')).toBeNull()
    expect(parseDays('2026-10-28')).toBeNull()
    expect(parseDays('10/28')).toBeNull()
    expect(parseDays('seven days')).toBe(7)
    expect(parseDays('21 days')).toBe(21)
    expect(parseDays(45)).toBe(45)

    // Weekly pay quoted even if Call A value omitted unit -> converted to yearly $78,000
    const { ctx } = mk('US', 'US-NJ', { state: 'New Jersey', age: 40, years: 7, salary: 1500 }, [
      { key: 'pay', value: '$1,500', document: 'agreement', quote: 'base rate of $1,500 per week', where: 'p.1', confidence: 'high' },
      { key: 'take_back', value: 'Agreement has no 7-day revocation right', document: 'agreement', quote: 'no 7-day revocation right', where: 'p.2', confidence: 'high' },
      { key: 'non_compete', value: 'Yes', document: 'contract', quote: '12 months non-compete', where: 's.4', confidence: 'high' },
      { key: 'non_compete', value: 'Non-compete is waived upon separation', document: 'agreement', quote: 'non-compete is hereby waived', where: 'p.3', confidence: 'high' },
    ])
    const m = buildModel(ctx)
    const rowByKey = Object.fromEntries(m.groups.flatMap((g) => g.rows).map((r) => [r.key, r]))
    const payConflict = m.conflicts.find((c) => c.key === 'pay')
    expect(extractedAnnualPayFact(ctx)?.value).toBe(78000)
    expect(payConflict?.document?.value).toBe(78000)
    expect(rowByKey.take_back.docValue).toBe('not_mentioned')
    expect(extractedNonCompeteFact(ctx)?.value).toBe('no')
  })

  it('strips "$Canada" and bare FED, normalizes missing deadlines, and avoids vercel.app / .com in email URLs', () => {
    expect(cleanReportCopy('Rules in $Canada apply')).toBe('Rules in Canada apply')
    expect(cleanReportCopy('FED')).toBe('Federal (Canada Labour Code)')
    expect(cleanReportCopy('CA-FED-S1')).toBe('CA-FED-S1')

    const jFed = buildJurisdiction('CA-FED')!
    const html = renderReportHtml(
      { glance: 'No deadline.', checks: [], clauses: [], questions: [], sources_used: [], myths: [], next_steps: [] } as ReportJson,
      {
        reportId: 'RPT-FED',
        jurisdiction: jFed,
        sources: [],
        rulesAsOf: '2026-12-01',
        attestedAt: null,
        generatedAt: '2026-12-01T12:00:00Z',
        answers: { federal: 'yes', province: 'FED', age: 45, years: 10, salary: 80000 },
        input: { jurisdiction: jFed, answers: { sign_by: '(Not mentioned)' }, confirmed_facts: { rows: { days_to_decide: { status: 'confirmed', value: 'Not mentioned' } } } } as any,
      },
    )
    expect(html).not.toContain('Not mentioned days')
    expect(html).not.toContain('deadline to decide (Not mentioned)')
    expect(html).toContain('Your documents do not give a deadline to sign by')

    const prevApp = env.APP_WEB_URL
    const prevPub = env.PUBLIC_SITE_URL
    try {
      ;(env as any).APP_WEB_URL = 'https://fair-exit-saas.vercel.app'
      ;(env as any).PUBLIC_SITE_URL = 'https://fairexit.io'
      expect(resolveReportEmailBaseUrl()).toBe('https://fairexit.io')
      ;(env as any).APP_WEB_URL = 'https://fairexit.com'
      ;(env as any).PUBLIC_SITE_URL = 'https://fairexit.io'
      expect(resolveReportEmailBaseUrl()).toBe('https://fairexit.io')
    } finally {
      ;(env as any).APP_WEB_URL = prevApp
      ;(env as any).PUBLIC_SITE_URL = prevPub
    }
  })

  it('Confirm all leaves blank and flagged rows unconfirmed, and all region JSONs are clean of internal engine notes', () => {
    const { ctx } = mk('CA', 'CA-ON', { age: 40, years: 5, salary: 60000, offer: 10000 }, [
      { key: 'offer_amount', value: '25000', document: 'letter', quote: '$25,000', where: 'p.1', confidence: 'high' },
    ])
    buildModel(ctx)
    autoConfirmAll(ctx, { skipBlankAndFlagged: true })
    expect(Object.values(ctx.check.rows as any).some((r: any) => r.value === 'Not mentioned')).toBe(false)
    expect((ctx.check.rows as any).offer_amount?.status).toBeNull()

    const rootDir = path.resolve(__dirname, '../../..')
    const jsonFiles = ['canada', 'us'].flatMap((dir) =>
      fs.readdirSync(path.join(rootDir, 'content/regions', dir)).filter((f) => f.endsWith('.json')).map((f) => path.join(rootDir, 'content/regions', dir, f)),
    )
    for (const file of jsonFiles) {
      const text = fs.readFileSync(file, 'utf8')
      expect(text).not.toMatch(/rules\s+engine|engine\s+version|engine\s+weekly/i)
      expect(() => JSON.parse(text)).not.toThrow()
    }
  })

  it('keeps Canada role initially unselected ("Choose one" / factor 0), computes each selected role factor accurately, and verifies links/videos/sources/CSS', () => {
    const rootDir = path.resolve(__dirname, '../../..')
    const caFlow = fs.readFileSync(path.join(rootDir, 'src/app/questions/CanadaFlow.tsx'), 'utf8')
    const usFlow = fs.readFileSync(path.join(rootDir, 'src/app/questions/USFlow.tsx'), 'utf8')
    const paidReady = fs.readFileSync(path.join(rootDir, 'src/components/report/PaidReportReadyPage.tsx'), 'utf8')
    const footer = fs.readFileSync(path.join(rootDir, 'src/components/layout/Footer.tsx'), 'utf8')
    const guideCss = fs.readFileSync(path.join(rootDir, 'src/components/guide-content.css'), 'utf8')

    // Fix 10: Canada role default is empty ("Choose one") with roleFactor 0 (never 1.15 middle management)
    expect(caFlow).toContain('roleKey: ""')
    expect(caFlow).toContain('roleFactor: 0')
    expect(resolveRoleOption({ roleKey: '', roleFactor: 0 })).toBeUndefined()
    expect(engineInputs({ roleKey: '', roleFactor: 0 }).roleFactor).toBe(1)

    // Every selectable Canada role produces its documented factor
    for (const opt of ROLE_OPTIONS) {
      expect(resolveRoleOption({ roleKey: opt.key })?.factor).toBe(opt.factor)
      expect(engineInputs({ roleKey: opt.key }).roleFactor).toBe(opt.factor)
    }

    // Fix 1 & Fix 2: Next Steps new tab + Footer state/province guide links
    expect(caFlow).toMatch(/href="\/next-steps\?src=free"[\s\S]{0,120}target="_blank"/)
    expect(usFlow).toMatch(/href="\/next-steps\?src=free"[\s\S]{0,120}target="_blank"/)
    expect(paidReady).toMatch(/href="\/next-steps\?src=report"[\s\S]{0,120}target="_blank"/)
    expect(footer).toContain('href="/us/states"')
    expect(footer).toContain('href="/canada/provinces"')

    // Fix 4: Mobile comparison-table scoping in CSS + NJ 7-yr example + AL/ND/IN/WI/UT sources
    expect(guideCss).toContain('.fx-guide .tscroll:has(td[data-label])')
    expect(guideCss).toContain('white-space:nowrap!important')
    const njJson = fs.readFileSync(path.join(rootDir, 'content/regions/us/new-jersey.json'), 'utf8')
    expect(njJson).toContain('$16,500')
    expect(njJson).toContain('7 full years')
    for (const st of ['alabama', 'north-dakota', 'indiana', 'wisconsin', 'utah']) {
      const parsed = JSON.parse(fs.readFileSync(path.join(rootDir, 'content/regions/us', `${st}.json`), 'utf8'))
      const srcSec = parsed.sections?.find((s: any) => s.id === 'sources')
      expect(srcSec?.html).toContain('<ol class="srcs">')
      expect(srcSec?.html).toMatch(/https:\/\//)
    }

    // Fix 5: What's inside CA/US video files match updated placement names
    expect(fs.existsSync(path.join(rootDir, 'public/videos/2 See whats inside - CANADA.mp4'))).toBe(true)
    expect(fs.existsSync(path.join(rootDir, 'public/videos/2 See whats inside - US.mp4'))).toBe(true)

    // Fix 10: No wrong Illinois WARN section (65/99) or wrong Ohio UC subsection in regions/loading-cards
    const regionsData = fs.readFileSync(path.join(rootDir, 'backend/src/data/regions.json'), 'utf8')
    const loadingCards = fs.readFileSync(path.join(rootDir, 'src/data/loading-cards.json'), 'utf8')
    expect(regionsData).not.toContain('820 ILCS 65/99')
    expect(regionsData).toContain('820 ILCS 65/35 and 65/40')
    expect(loadingCards).not.toContain('820 ILCS 65/99')
    expect(loadingCards).toContain('820 ILCS 65/35 and 65/40')
    expect(loadingCards).not.toContain('R.C. 4141.31(A)(2) and (B)')
    expect(loadingCards).toContain('R.C. 4141.31(A)(1) and (A)(4)')

    // Next Steps frontend synchronous double-submit lock
    const nextStepsPage = fs.readFileSync(path.join(rootDir, 'src/app/next-steps/page.tsx'), 'utf8')
    expect(nextStepsPage).toContain('submittingRef.current')
    expect(nextStepsPage).toContain('disabled={!consent || sending}')
  })
})
