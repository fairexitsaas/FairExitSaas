import fs from 'fs'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { fmtLongDate, resolveCustomerTimeZone, resolveValidTimeZone } from '../../src/fairexit/values'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { mockCallB } from '../../src/fairexit/mocks'
import { sourcesFor } from '../../src/fairexit/regionData'
import { filterVisibleChecks, renderReportHtml, reportNumbers } from '../../src/fairexit/reportOutput'
import { flowService } from '../../src/services/flow.service'
import type { CaseRow } from '../../src/fairexit/types'
import {
  formatThingsToCheckLabel,
  hasFreeResultWarningFlags,
  resolveLowVerdictCopy,
  shouldShowSeverancePayBox,
} from '../../../src/lib/free-check-verdict'
import { buildReportReadySidebarModel } from '../../../src/lib/report-ready-sidebar'

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..')

function makeReadyCase(overrides: Partial<CaseRow> = {}): CaseRow {
  const jON = buildJurisdiction('CA-ON')!
  return {
    id: 'case-r5-1',
    public_id: 'FX-5001',
    user_id: null,
    token_hashes: [],
    platform: 'web',
    country: 'CA',
    jurisdiction_code: 'CA-ON',
    jurisdiction: jON,
    covered: true,
    industry: null,
    answers: {
      province: 'ON',
      provinceName: 'Ontario',
      age: 48,
      years: 9,
      salary: 105000,
      offer: 22000,
      roleKey: 'professional',
      role: 'Professional (accountant, engineer, etc.)',
      payroll: 'yes',
      customer_name: 'Gurpreet Sandhu',
      name: 'Gurpreet Sandhu',
    },
    free_result: null,
    status: 'ready',
    status_detail: null,
    job_started_at: null,
    email: 'gurpreet@example.com',
    consent: null,
    remind: false,
    paid_at: '2026-10-08T18:00:00.000Z',
    payment_provider: 'mock',
    amount_cents: 5900,
    currency: 'CAD',
    contract_status: 'added',
    call_a: {
      facts: [
        { key: 'employee_name', value: 'Gurpreet Sandhu', document: 'letter', confidence: 'high' },
        { key: 'offer_amount', value: '$22,000', document: 'letter', confidence: 'high' },
      ],
      missing: [],
    },
    check_state: { rows: {}, attested: true, attested_at: '2026-10-09T02:30:00.000Z' },
    attested_at: '2026-10-09T02:30:00.000Z',
    report_id: 'RPT-R5TEST',
    report: null,
    report_inputs: null,
    report_ready_at: '2026-10-09T02:35:00.000Z',
    report_pdf_path: null,
    docs_delete_after: null,
    docs_deleted_at: null,
    report_delete_after: null,
    rules_version: '0.4.0',
    prompt_version: 'v0.9',
    prompt_sha256: null,
    created_at: '2026-10-08T17:50:00.000Z',
    updated_at: '2026-10-09T02:35:00.000Z',
    ...overrides,
  }
}

describe('Round 5 — Approved Changes L4–L7 and L9–L12', () => {
  describe('L4 — Report date uses the customer timezone', () => {
    it('formats midnight-adjacent timestamps in each customer timezone without altering stored timestamps', () => {
      const nearMidnightUtc = '2026-10-09T02:30:00.000Z'
      // 2026-10-09 02:30 UTC is Oct 8 at 22:30 EDT (Toronto) and Oct 8 at 19:30 PDT (Vancouver)
      expect(fmtLongDate(nearMidnightUtc, 'America/Toronto')).toBe('October 8, 2026')
      expect(fmtLongDate(nearMidnightUtc, 'America/Vancouver')).toBe('October 8, 2026')
      expect(fmtLongDate(nearMidnightUtc, 'Europe/London')).toBe('October 9, 2026')
      expect(fmtLongDate(nearMidnightUtc, 'UTC')).toBe('October 9, 2026')

      // Late evening UTC is already the next day in Tokyo
      const lateUtc = '2026-10-09T22:30:00.000Z'
      expect(fmtLongDate(lateUtc, 'Asia/Tokyo')).toBe('October 10, 2026')
      expect(fmtLongDate(lateUtc, 'America/New_York')).toBe('October 9, 2026')

      // Pure calendar dates (e.g. rulesAsOf) never shift across timezones
      expect(fmtLongDate('2026-10-08', 'America/Vancouver')).toBe('October 8, 2026')
    })

    it('handles missing or invalid timezones safely using UTC fallback', () => {
      expect(resolveValidTimeZone('Mars/Olympus_Mons')).toBeNull()
      expect(resolveValidTimeZone('')).toBeNull()
      expect(resolveCustomerTimeZone(undefined, null, 'Invalid/Zone')).toBe('UTC')
      expect(fmtLongDate('2026-10-09T02:30:00.000Z', 'Invalid/Zone')).toBe('October 9, 2026')
      expect(fmtLongDate('2026-10-09T02:30:00.000Z', null)).toBe('October 9, 2026')
    })

    it('renders consistent local dates across Cover, confirmed_line, and footer in HTML and flowService.report', () => {
      const jON = buildJurisdiction('CA-ON')!
      const rawAttested = '2026-10-09T02:30:00.000Z'
      const rawGenerated = '2026-10-09T02:35:00.000Z'
      const rep = mockCallB({
        jurisdiction: jON,
        answers: { timezone: 'America/Toronto' },
        confirmed_facts: { attested_at: rawAttested, rows: {} },
        minimum: { weeks: 8 },
        sources: sourcesFor('CA-ON'),
      })
      // Simulate Call B returning UTC date in confirmed_line despite customer being in Vancouver
      rep.confirmed_line = 'Built on the details you confirmed on October 9, 2026.'

      const htmlVancouver = renderReportHtml(rep, {
        reportId: 'RPT-TZ-VAN',
        jurisdiction: jON,
        sources: sourcesFor('CA-ON'),
        rulesAsOf: '2026-10-08',
        attestedAt: rawAttested,
        generatedAt: rawGenerated,
        timezone: 'America/Vancouver',
        answers: { timezone: 'America/Vancouver' },
        input: {},
      })
      expect(htmlVancouver).toContain('<div class="meta-value">October 8, 2026</div>')
      expect(htmlVancouver).toContain('Built on the details you confirmed on October 8, 2026.')
      expect(htmlVancouver).toContain('Report ID RPT-TZ-VAN · generated October 8, 2026')

      const c = makeReadyCase({
        answers: { province: 'ON', age: 45, years: 8, salary: 100000, timezone: 'America/Vancouver' },
        attested_at: rawAttested,
        report_ready_at: rawGenerated,
        report: { ...rep, _meta: { rules_as_of: '2026-10-08' } },
        report_inputs: { timezone: 'America/Vancouver', input: { timezone: 'America/Vancouver', confirmed_facts: { rows: {} } } },
      })
      const apiReport = flowService.report(c)
      expect(apiReport.report.confirmed_line).toBe('Built on the details you confirmed on October 8, 2026.')
      // Stored timestamps remain unchanged
      expect(c.attested_at).toBe(rawAttested)
      expect(c.report_ready_at).toBe(rawGenerated)
    })
  })

  describe('L5 — Hide the document-ownership row when names match', () => {
    const baseChecks = [
      {
        topic: 'Document ownership',
        letter_says: 'Gurpreet Sandhu',
        contract_says: 'Gurpreet Sandhu',
        rule_says: 'Confirm these documents belong to you',
        status: 'ask' as const,
        why: 'The documents are for Gurpreet Sandhu. If they are not yours, please add your own documents.',
      },
      {
        topic: 'Money offered',
        letter_says: '$22,000',
        contract_says: '—',
        rule_says: 'ESA minimum: $16,154',
        status: 'ok' as const,
        why: 'Above the legal minimum.',
      },
    ]

    it('hides the ownership row when document name matches customer name (case/format tolerant)', () => {
      const visible = filterVisibleChecks(baseChecks, {
        customerName: '  gurpreet sandhu  ',
        answers: { customer_name: 'gurpreet sandhu' },
        input: {
          call_a: { facts: [{ key: 'employee_name', value: 'Sandhu, Gurpreet', confidence: 'high' }] },
          confirmed_facts: { rows: { employee_name: { value: 'Gurpreet Sandhu', doc_value: 'Gurpreet Sandhu', status: 'confirmed' } } },
        },
      })
      expect(visible).toHaveLength(1)
      expect(visible[0].topic).toBe('Money offered')
    })

    it('keeps the ownership row visible when names do not match', () => {
      const visible = filterVisibleChecks(baseChecks, {
        customerName: 'Alex Mercer',
        answers: { customer_name: 'Alex Mercer' },
        input: {
          call_a: { facts: [{ key: 'employee_name', value: 'Gurpreet Sandhu', confidence: 'high' }] },
          confirmed_facts: { rows: { employee_name: { value: 'Gurpreet Sandhu', doc_value: 'Gurpreet Sandhu', status: 'confirmed' } } },
        },
      })
      expect(visible).toHaveLength(2)
      expect(visible.some((r) => r.topic === 'Document ownership')).toBe(true)
    })

    it('preserves safe handling when names are missing or uncertain', () => {
      // Missing customer name
      const missingCustomer = filterVisibleChecks(baseChecks, {
        customerName: null,
        answers: {},
        input: {
          call_a: { facts: [{ key: 'employee_name', value: 'Gurpreet Sandhu', confidence: 'high' }] },
          confirmed_facts: { rows: {} },
        },
      })
      expect(missingCustomer).toHaveLength(2)

      // Low-confidence unconfirmed document name
      const lowConfidence = filterVisibleChecks(baseChecks, {
        customerName: 'Gurpreet Sandhu',
        answers: { customer_name: 'Gurpreet Sandhu' },
        input: {
          call_a: { facts: [{ key: 'employee_name', value: 'Gurpreet Sandhu', confidence: 'low' }] },
          confirmed_facts: { rows: {} },
        },
      })
      expect(lowConfidence).toHaveLength(2)

      // Placeholder document name
      const placeholderDoc = filterVisibleChecks(baseChecks, {
        customerName: 'Not mentioned',
        answers: { customer_name: 'Not mentioned' },
        input: {
          call_a: { facts: [{ key: 'employee_name', value: 'Not mentioned', confidence: 'high' }] },
          confirmed_facts: { rows: {} },
        },
      })
      expect(placeholderDoc).toHaveLength(2)
    })

    it('omits hidden ownership row from HTML checks table and summary pills', () => {
      const jON = buildJurisdiction('CA-ON')!
      const rep = mockCallB({
        jurisdiction: jON,
        answers: {},
        confirmed_facts: { attested_at: '2026-10-08T12:00:00Z', rows: {} },
        minimum: { weeks: 8 },
        sources: sourcesFor('CA-ON'),
      })
      rep.checks = baseChecks
      const html = renderReportHtml(rep, {
        reportId: 'RPT-L5',
        jurisdiction: jON,
        sources: sourcesFor('CA-ON'),
        rulesAsOf: '2026-10-08',
        attestedAt: '2026-10-08T12:00:00Z',
        generatedAt: '2026-10-08T12:05:00Z',
        customerName: 'Gurpreet Sandhu',
        answers: { customer_name: 'Gurpreet Sandhu' },
        input: {
          call_a: { facts: [{ key: 'employee_name', value: 'Gurpreet Sandhu', confidence: 'high' }] },
          confirmed_facts: { rows: {} },
        },
      })
      expect(html).not.toContain('Document ownership')
      expect(html).not.toContain('If they are not yours')
      expect(html).toContain('Money offered')
      expect(html).not.toContain('TO ASK ABOUT')
    })
  })

  describe('L6 — Free-results page count and conditional heading', () => {
    it('replaces "13-page" wording with "about 25-page report" wording across free-results and sales copy', () => {
      const caFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'questions', 'CanadaFlow.tsx'), 'utf8')
      const salesPage = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'ReportSalesPage.tsx'), 'utf8')
      expect(caFlow).not.toMatch(/13-page/i)
      expect(salesPage).not.toMatch(/13\+\s*page/i)
      expect(caFlow.toLowerCase()).toContain('about 25-page report')
      expect(salesPage.toLowerCase()).toContain('about 25-page report')
    })

    it('shows "We didn\'t spot the things we check for." only when zero warning flags exist', () => {
      const zeroFlagsUS = resolveLowVerdictCopy({ country: 'US', reasons: [['The release appears to check the main required boxes', 1]], warn: false })
      expect(zeroFlagsUS.h).toBe("We didn't spot the things we check for.")

      const zeroFlagsCA = resolveLowVerdictCopy({ country: 'CA', reasons: [] })
      expect(zeroFlagsCA.h).toBe("We didn't spot the things we check for.")

      const oneFlagUS = resolveLowVerdictCopy({
        country: 'US',
        reasons: [['An age-40+ release must advise you in writing to consult an attorney — yours may not. Worth confirming', -1]],
        warn: false,
      })
      expect(oneFlagUS.h).toBe('A few things worth a closer look.')
      expect(oneFlagUS.h).not.toContain("didn't spot")

      const multiFlagsUS = resolveLowVerdictCopy({
        country: 'US',
        reasons: [
          ['Flag 1', -1],
          ['Flag 2', -1],
        ],
        warn: true,
      })
      expect(multiFlagsUS.h).toBe('A few things worth a closer look.')
      expect(hasFreeResultWarningFlags({ reasons: [['Flag 1', -1], ['Flag 2', -1]], warn: true })).toBe(true)

      const oneFlagCA = resolveLowVerdictCopy({
        country: 'CA',
        reasons: [['Your answers mention a cap to the minimum — a lawyer would check what it means', -1]],
      })
      expect(oneFlagCA.h).toBe('A few things worth a closer look.')
    })
  })

  describe('L7 — Remove post-upload video placeholder while preserving homepage video', () => {
    it('removes ReportVideoPlayer from ReportSalesPage while keeping homepage and upload videos', () => {
      const salesPage = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'ReportSalesPage.tsx'), 'utf8')
      const hero = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'landing', 'HeroSection.tsx'), 'utf8')
      const firstFreeCheck = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'landing', 'FirstGetFreeCheck.tsx'), 'utf8')
      const uploadPage = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'ReportUploadPage.tsx'), 'utf8')

      expect(salesPage).not.toContain('<ReportVideoPlayer')
      expect(salesPage).not.toContain('45 sec')
      expect(hero).toContain('getSiteVideoPath')
      expect(firstFreeCheck).toContain('getSiteVideoPath')
      expect(uploadPage).toContain('getSiteVideoPath')
    })
  })

  describe('L9 — Restrict severance-pay box to Ontario and federal cases', () => {
    it('shows severance-pay box for Ontario and federal cases and hides for BC, AB, and other provinces', () => {
      expect(shouldShowSeverancePayBox('ON', 'no')).toBe(true)
      expect(shouldShowSeverancePayBox('ON', 'yes')).toBe(true)
      expect(shouldShowSeverancePayBox('BC', 'no')).toBe(false)
      expect(shouldShowSeverancePayBox('AB', 'no')).toBe(false)
      for (const prov of ['SK', 'MB', 'NB', 'NS', 'PE', 'NL']) {
        expect(shouldShowSeverancePayBox(prov, 'no')).toBe(false)
        expect(shouldShowSeverancePayBox(prov, 'yes')).toBe(true)
      }
    })
  })

  describe('L10 — Report-building time estimate wording', () => {
    it('uses identical 5–8 minutes wording under Continue to payment and on the report-building screen', () => {
      const expectedText = "Your report can take 5–8 minutes to build. Keep this page open; we'll also email it to you."
      const uploadPage = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'ReportUploadPage.tsx'), 'utf8')
      const loadingExp = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'loading', 'FullScreenLoadingExperience.tsx'), 'utf8')
      const reportFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'report', 'ReportFlow.tsx'), 'utf8')

      const normalize = (s: string) => s.replace(/&apos;/g, "'")
      expect(normalize(uploadPage)).toContain(expectedText)
      expect(normalize(loadingExp)).toContain(expectedText)
      expect(normalize(reportFlow)).toContain(expectedText)
      expect(loadingExp).not.toContain('2–3 minutes')
    })
  })

  describe('L11 — Report-ready sidebar uses current confirmed answers only', () => {
    it('displays distinct answers per report/case without stale localStorage or mock defaults', () => {
      const model1 = buildReportReadySidebarModel({
        activeCaseId: 'case-1',
        cs: {
          id: 'case-1',
          country: 'CA',
          jurisdiction: buildJurisdiction('CA-BC')!,
          answers: {
            province: 'BC',
            federal: 'no',
            age: 34,
            years: 4,
            yearsWhole: 4,
            months: 0,
            salary: 62000,
            offer: 12000,
            roleKey: 'clerical',
            role: 'Clerical / administrative',
            union: 'no',
            contract: 'none',
            reason: 'layoff',
            market: 'easy',
            redflag: 'none',
          },
          report: { reportId: 'RPT-1', available: true },
        },
        reportData: {
          caseId: 'case-1',
          reportId: 'RPT-1',
          jurisdiction: buildJurisdiction('CA-BC')!,
          answers: {
            province: 'BC',
            federal: 'no',
            age: 34,
            years: 4,
            yearsWhole: 4,
            months: 0,
            salary: 62000,
            offer: 12000,
            roleKey: 'clerical',
            role: 'Clerical / administrative',
            union: 'no',
            contract: 'none',
            reason: 'layoff',
            market: 'easy',
            redflag: 'none',
          },
          confirmedFacts: {
            age: { value: 35, status: 'corrected', change_ack: true },
          },
          numbers: {
            country: 'CA',
            minimum: { amount: 4769, weeks: 4 },
            range: { low: 4769, high: 20667, lowMonths: 3, highMonths: 4 },
            offer: 12000,
            factorValues: { job_level: 'Clerical / administrative' },
          },
        },
      })

      expect(model1).not.toBeNull()
      expect(model1!.rows.find((r) => r.label === 'Province')?.value).toBe('British Columbia')
      expect(model1!.rows.find((r) => r.label === 'Age')?.value).toBe('35')
      expect(model1!.rows.find((r) => r.label === 'Pay')?.value).toBe('$62k/yr')
      expect(model1!.rows.find((r) => r.label === 'Contract')?.value).toBe('No written contract')
      expect(model1!.rangeFormatted).toBe('$4k–$21k')

      const model2 = buildReportReadySidebarModel({
        activeCaseId: 'case-2',
        cs: {
          id: 'case-2',
          country: 'US',
          jurisdiction: buildJurisdiction('US-NY')!,
          answers: {
            usState: 'New York',
            age: 58,
            years: 16,
            yearsWhole: 16,
            months: 0,
            salary: 185000,
            offer: 40000,
            roleKey: 'upper_management',
            role: 'Upper management (VP, C-suite, executive)',
            empsize: 'big',
            ended: 'mass',
            redflag: 'discrim',
          },
          report: { reportId: 'RPT-2', available: true },
        },
      })
      expect(model2).not.toBeNull()
      expect(model2!.isCanada).toBe(false)
      expect(model2!.rows.find((r) => r.label === 'State')?.value).toBe('New York')
      expect(model2!.rows.find((r) => r.label === 'Age')?.value).toBe('58')
      expect(model2!.rows.find((r) => r.label === 'Pay')?.value).toBe('$185k/yr')
      expect(model2!.rows.find((r) => r.label === 'Offer')?.value).toBe('$40k')
    })

    it('hides sidebar when case/report IDs mismatch or reliable answers are unavailable', () => {
      expect(
        buildReportReadySidebarModel({
          activeCaseId: 'case-2',
          cs: { id: 'case-1', answers: { province: 'ON', age: 52, years: 14, salary: 110000 } },
        }),
      ).toBeNull()

      expect(
        buildReportReadySidebarModel({
          activeCaseId: 'case-empty',
          cs: { id: 'case-empty', answers: {} },
        }),
      ).toBeNull()

      const paidReadySrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'report', 'PaidReportReadyPage.tsx'), 'utf8')
      expect(paidReadySrc).not.toContain('getReportInputs')
    })
  })

  describe('L12 — US grammar and attorney terminology', () => {
    it('formats singular/plural "thing to check" vs "things to check" dynamically', () => {
      expect(formatThingsToCheckLabel(1)).toBe('1 thing to check')
      expect(formatThingsToCheckLabel(2)).toBe('2 things to check')
      expect(formatThingsToCheckLabel(0)).toBe('0 things to check')
      expect(formatThingsToCheckLabel(5)).toBe('5 things to check')

      const usFlow = fs.readFileSync(path.join(REPO_ROOT, 'src', 'app', 'questions', 'USFlow.tsx'), 'utf8')
      expect(usFlow).toContain('formatThingsToCheckLabel(thingsToCheck.length)')
      expect(usFlow).not.toContain('{thingsToCheck.length} things to check')
    })

    it('uses "Do I need an attorney?" for US FAQ while preserving "lawyer" for Canada FAQ', () => {
      const faqSection = fs.readFileSync(path.join(REPO_ROOT, 'src', 'components', 'landing', 'FaqSection.tsx'), 'utf8')
      expect(faqSection).toContain('Do I need a lawyer for my severance?')
      expect(faqSection).toContain('Do I need an attorney?')
      expect(faqSection).not.toContain('>Do I need a lawyer?<')
    })
  })
})
