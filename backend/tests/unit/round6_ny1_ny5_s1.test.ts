import fs from 'fs'
import path from 'path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as CP from '../../src/fairexit/checkPage'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import type { CallAOutput, CaseRow } from '../../src/fairexit/types'
import { caseService } from '../../src/services/case.service'
import { reviewService } from '../../src/services/review.service'
import { formatUSConfirmationMoney, resolveDocumentOfferFromFacts } from '../../../src/lib/payments'
import { isUsableContractSeveranceValue, pickContractSeveranceFact } from '../../../src/lib/report-storage'
import {
  hasFreeResultWarningFlags,
  normalizeUSGroupLayoffAnswer,
  resolveLowVerdictCopy,
  resolveUSFreeResultCopy,
  resolveUSNextStep,
  resolveUSPrevStep,
  shouldShowNewYorkWarnNotice,
  shouldSkipUSGroupLayoffQuestions,
} from '../../../src/lib/free-check-verdict'
import { InlineOfferConflictBanner } from '../../../src/components/report/InlineOfferConflictBanner'
import OurStory from '../../../src/components/landing/OurStory'

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..')

function makeUSCase(overrides: Partial<CaseRow> = {}): CaseRow {
  const jNY = buildJurisdiction('US-NY')!
  return {
    id: 'case-ny-batch-test',
    public_id: 'FX-NY-TEST',
    user_id: null,
    token_hashes: [],
    platform: 'web',
    country: 'US',
    jurisdiction_code: 'US-NY',
    jurisdiction: jNY,
    covered: true,
    industry: null,
    answers: {
      usState: 'New York',
      state: 'New York',
      age: 45,
      years: 9,
      salary: 175000,
      offer: 20192.313,
      groupLayoff: 'no',
    },
    free_result: null,
    status: 'checking',
    status_detail: null,
    job_started_at: null,
    email: 'ny-tester@example.com',
    consent: null,
    remind: false,
    paid_at: '2026-12-01T12:00:00Z',
    payment_provider: 'stripe',
    amount_cents: 5900,
    currency: 'USD',
    contract_status: 'added',
    call_a: {
      facts: [
        { key: 'offer_amount', value: '$20,192.313', document: 'agreement', quote: '$20,192.313 lump sum', where: 'Sec. 2', confidence: 'high' },
      ],
      missing: [],
    },
    call_a_at: '2026-12-01T12:00:00Z',
    check_state: { rows: {}, agreed: false, attested: false, dismissed: [] },
    attested_at: null,
    report_id: 'FX-NY-001',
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

describe('Round 6 — NY1–NY5 + S1', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // ═════════════════════════════════════════════════════════════════════════
  // NY1 — Round money on the US confirmation screen
  // ═════════════════════════════════════════════════════════════════════════
  describe('NY1 — Round money on the US confirmation screen', () => {
    it('formats values with >2 decimals to 2 decimals, 1-decimal to 2 decimals, and whole amounts cleanly', () => {
      expect(formatUSConfirmationMoney(20192.313)).toBe('$20,192.31')
      expect(formatUSConfirmationMoney(20192.316)).toBe('$20,192.32')
      expect(formatUSConfirmationMoney(20192.3)).toBe('$20,192.30')
      expect(formatUSConfirmationMoney(20000)).toBe('$20,000')
      expect(formatUSConfirmationMoney(0)).toBe('$0')
      expect(formatUSConfirmationMoney('$20,192.313')).toBe('$20,192.31')
    })

    it('rounds only displayed Money offered in US checkPage model while keeping underlying numeric value and C1 totals intact', () => {
      const ctx: CP.CheckCtx = {
        country: 'US',
        answers: { usState: 'New York', age: 45, years: 9, salary: 175000, offer: 20192.313 },
        callA: {
          facts: [
            { key: 'offer_amount', value: '$20,192.313', document: 'agreement', where: 'Sec. 2', confidence: 'high' },
          ],
          missing: [],
        },
        contractStatus: 'added',
        check: {
          rows: {
            offer_amount: {
              value: 20192.313,
              source: 'agreement',
              status: 'confirmed',
              doc_value: 20192.313,
              user_value: null,
              quote: '$20,192.313',
              where: 'Your agreement, Sec. 2',
            },
          },
          attested: false,
          attested_at: null,
          dismissed: [],
        },
      }

      const model = CP.buildModel(ctx)
      const offerRow = model.groups.flatMap((g) => g.rows).find((r) => r.key === 'offer_amount')
      expect(offerRow?.label).toBe('Money offered')
      expect(offerRow?.display).toBe('$20,192.31 (about 6 weeks)')
      expect(offerRow?.display).not.toContain('20,192.313')
      // Underlying numeric value remains unchanged
      expect(offerRow?.value).toBe(20192.313)
      expect(offerRow?.docValue).toBe(20192.313)

      // C1 payment breakdown & conflict banner remain unchanged for whole-dollar totals
      const c1Facts: CallAOutput['facts'] = [
        { key: 'payment_items', value: 'Termination pay | $17,308 | Paid either way', document: 'letter' },
        { key: 'payment_items', value: 'Severance pay | $31,370 | Paid either way', document: 'letter' },
        { key: 'payment_items', value: 'Goodwill | $5,000 | Only if you sign', document: 'letter' },
      ]
      const feOffer = resolveDocumentOfferFromFacts(c1Facts)
      expect(feOffer.paidEitherWay).toBe(48678)
      expect(feOffer.conditionalAdded).toBe(5000)
      expect(feOffer.ifSigned).toBe(53678)

      const bannerHtml = renderToStaticMarkup(
        React.createElement(InlineOfferConflictBanner, {
          docSourceText: 'Your letter says:',
          docDisplay: '$53,678',
          docBreakdown: { paidEitherWay: 48678, conditionalAdded: 5000, ifSigned: 53678 },
          keepDisplay: '$50,000',
          onUseDocument: () => {},
          onKeepCurrent: () => {},
          onAddClearerCopy: () => {},
        }),
      )
      expect(bannerHtml).toContain('Use document ($48,678 either way · $53,678 if signed)')

      // USReviewPage wires formatUSConfirmationMoney for offerMoney display
      const usReviewSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/report/us/USReviewPage.tsx'), 'utf8')
      expect(usReviewSrc).toContain('formatUSConfirmationMoney')
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // NY2 — Show contractual severance promises for confirmation
  // ═════════════════════════════════════════════════════════════════════════
  describe('NY2 — Show contractual severance promises for confirmation', () => {
    it('shows "Severance your contract promises" when Call A extracts severance_formula or contract_severance_formula', () => {
      for (const keyName of ['severance_formula', 'contract_severance_formula'] as const) {
        const ctx: CP.CheckCtx = {
          country: 'US',
          answers: { usState: 'New York', age: 45, years: 9, salary: 175000 },
          callA: {
            facts: [
              {
                key: keyName,
                value: '2 weeks per full year, min 8, max 26, plus COBRA',
                document: 'contract',
                quote: '2 weeks of base pay per full year of service (8-26 weeks) plus COBRA',
                where: 'Offer Letter p.1',
                confidence: 'high',
              },
            ],
            missing: [],
          },
          contractStatus: 'added',
          check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
        }

        const model = CP.buildModel(ctx)
        const formulaRow = model.groups.flatMap((g) => g.rows).find((r) => r.key === 'severance_formula')
        expect(formulaRow).toBeDefined()
        expect(formulaRow?.label).toBe('Severance your contract promises')
        expect(formulaRow?.display).toBe('2 weeks per full year, min 8, max 26, plus COBRA')
        expect(formulaRow?.sourceLine).toContain('Your contract')
      }
    })

    it('persists confirmation via reviewService and exports confirmed value to downstream Call B facts', async () => {
      let currentCase = makeUSCase({
        call_a: {
          facts: [
            {
              key: 'severance_formula',
              value: '2 weeks per full year (8-26 weeks) plus COBRA',
              document: 'contract',
              quote: '2 weeks per year, min 8 max 26 plus COBRA',
              where: 'Offer Letter s.3',
              confidence: 'high',
            },
          ],
          missing: [],
        },
      })

      vi.spyOn(caseService, 'get').mockImplementation(async () => currentCase)
      vi.spyOn(caseService, 'update').mockImplementation(async (_id, patch) => {
        currentCase = { ...currentCase, ...patch } as CaseRow
        return currentCase
      })

      await reviewService.saveUserCorrection(currentCase.id, {
        key: 'contract_severance_formula',
        action: 'confirm',
        value: '2 weeks per full year (8-26 weeks) plus COBRA',
      })

      expect(currentCase.check_state.rows.severance_formula).toEqual(
        expect.objectContaining({
          status: 'confirmed',
          value: '2 weeks per full year (8-26 weeks) plus COBRA',
        }),
      )

      const exported = CP.exportConfirmedFacts({
        country: 'US',
        answers: currentCase.answers,
        callA: currentCase.call_a,
        contractStatus: 'added',
        check: currentCase.check_state,
      })
      expect((exported.rows as Record<string, any>).severance_formula).toEqual(
        expect.objectContaining({
          status: 'confirmed',
          value: '2 weeks per full year (8-26 weeks) plus COBRA',
          source: 'contract',
        }),
      )
    })

    it('does not show the row when Call A did not find the fact or value is unusable/empty', () => {
      const noFactCtx: CP.CheckCtx = {
        country: 'US',
        answers: { usState: 'New York', age: 45, years: 9, salary: 175000 },
        callA: { facts: [{ key: 'offer_amount', value: '$20,000', document: 'agreement' }], missing: [] },
        contractStatus: 'added',
        check: { rows: {}, attested: false, attested_at: null, dismissed: [] },
      }
      expect(CP.buildModel(noFactCtx).groups.flatMap((g) => g.rows).find((r) => r.key === 'severance_formula')).toBeUndefined()

      for (const bad of ['', '   ', null, undefined, '—', 'not mentioned', 'N/A', 'none', 'Not applicable', 'Not found']) {
        expect(isUsableContractSeveranceValue(bad)).toBe(false)
        expect(pickContractSeveranceFact([{ key: 'severance_formula', value: bad as any }])).toBeUndefined()

        const badCtx: CP.CheckCtx = {
          ...noFactCtx,
          callA: {
            facts: [{ key: 'severance_formula', value: bad as any, document: 'contract' }],
            missing: [],
          },
        }
        expect(CP.buildModel(badCtx).groups.flatMap((g) => g.rows).find((r) => r.key === 'severance_formula')).toBeUndefined()
      }

      const usReviewSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/components/report/us/USReviewPage.tsx'), 'utf8')
      expect(usReviewSrc).toContain('Severance your contract promises')
      expect(usReviewSrc).toContain('pickContractSeveranceFact')
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // NY3 — Correct the US free-results heading when warning flags exist
  // ═════════════════════════════════════════════════════════════════════════
  describe('NY3 — Correct US free-results heading when flags exist', () => {
    it('shows reassuring no-flags heading for 0 flags and required warning heading for 1 or multiple flags', () => {
      const zeroFlags = resolveUSFreeResultCopy({
        level: 'low',
        reasons: [['The release appears to check the main required boxes', 1]],
        warn: false,
      })
      expect(zeroFlags.h).toBe("We didn't spot the things we check for.")
      expect(hasFreeResultWarningFlags({ reasons: [['OK', 1]], warn: false })).toBe(false)

      // Even if broad level is medium with 0 negative flags, underlying flags govern heading
      const zeroFlagsMedium = resolveUSFreeResultCopy({
        level: 'medium',
        reasons: [],
        warn: false,
      })
      expect(zeroFlagsMedium.h).toBe("We didn't spot the things we check for.")

      // One warning flag
      const oneFlag = resolveUSFreeResultCopy({
        level: 'low',
        reasons: [['Your offer letter, contract or handbook may promise severance — worth checking', -1]],
        warn: false,
      })
      expect(oneFlag.h).toBe('A few things are worth understanding before you sign.')
      expect(oneFlag.p).not.toContain('Most of what you told us looks routine')

      // Multiple (4) warning flags as in NY test screenshot
      const fourFlags = resolveUSFreeResultCopy({
        level: 'medium',
        reasons: [
          ['Time to consider looks short', -1],
          ['7-day period to change your mind missing', -1],
          ['Written severance promise in offer letter', -1],
          ['Bonus, equity or PTO on top of base', -1],
        ],
        warn: false,
      })
      expect(fourFlags.h).toBe('A few things are worth understanding before you sign.')
      expect(fourFlags.p).not.toContain('Most of what you told us looks routine')
    })

    it('preserves Canada heading behavior and removes "Most of what you told us looks routine" from USFlow', () => {
      const caZero = resolveLowVerdictCopy({ country: 'CA', reasons: [] })
      expect(caZero.h).toBe("We didn't spot the things we check for.")
      const caOne = resolveLowVerdictCopy({ country: 'CA', reasons: [['Cap flagged', -1]] })
      expect(caOne.h).toBe('A few things worth a closer look.')

      const usFlowSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/app/questions/USFlow.tsx'), 'utf8')
      expect(usFlowSrc).toContain('resolveUSFreeResultCopy')
      expect(usFlowSrc).not.toContain('Most of what you told us looks routine')
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // NY4 — Skip group-layoff questions after "No — just me"
  // ═════════════════════════════════════════════════════════════════════════
  describe('NY4 — Skip group-layoff questions after "No — just me"', () => {
    it('skips layoff-q4 and clause-q3 in both Next and Back navigation when answer is "No — just me"', () => {
      for (const noVal of ['no', 'No — just me', 'just me']) {
        expect(normalizeUSGroupLayoffAnswer(noVal)).toBe('no')
        expect(shouldSkipUSGroupLayoffQuestions(noVal)).toBe(true)
        expect(resolveUSNextStep('layoff-q3', noVal)).toBe('layoff-q5')
        expect(resolveUSPrevStep('layoff-q5', noVal)).toBe('layoff-q3')
        expect(resolveUSNextStep('clause-q2', noVal)).toBe('clause-q4')
        expect(resolveUSPrevStep('clause-q4', noVal)).toBe('clause-q2')
      }
    })

    it('preserves layoff-q4 and clause-q3 for "Yes", "Not sure", and unset answers', () => {
      for (const keepVal of ['yes', 'Yes — several people let go', 'unsure', 'Not sure', '']) {
        expect(shouldSkipUSGroupLayoffQuestions(keepVal)).toBe(false)
        expect(resolveUSNextStep('layoff-q3', keepVal)).toBe('layoff-q4')
        expect(resolveUSNextStep('layoff-q4', keepVal)).toBe('layoff-q5')
        expect(resolveUSPrevStep('layoff-q5', keepVal)).toBe('layoff-q4')
        expect(resolveUSNextStep('clause-q2', keepVal)).toBe('clause-q3')
        expect(resolveUSNextStep('clause-q3', keepVal)).toBe('clause-q4')
        expect(resolveUSPrevStep('clause-q4', keepVal)).toBe('clause-q3')
      }
    })

    it('wires skip guard and navigation in USFlow without altering CanadaFlow', () => {
      const usFlowSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/app/questions/USFlow.tsx'), 'utf8')
      expect(usFlowSrc).toContain('shouldSkipUSGroupLayoffQuestions')
      expect(usFlowSrc).toContain('resolveUSNextStep("layoff-q3", state.groupLayoff, state.others)')
      expect(usFlowSrc).toContain('resolveUSPrevStep("layoff-q5", state.groupLayoff, state.others)')
      expect(usFlowSrc).toContain('resolveUSNextStep("clause-q2", state.groupLayoff, state.others)')
      expect(usFlowSrc).toContain('resolveUSPrevStep("clause-q4", state.groupLayoff, state.others)')
      expect(usFlowSrc).toContain('if (currentStep === "layoff-q4")')
      expect(usFlowSrc).toContain('if (currentStep === "clause-q3")')
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // NY5 — Show New York WARN notice only for relevant layoffs
  // ═════════════════════════════════════════════════════════════════════════
  describe('NY5 — NY WARN sidebar notice visibility', () => {
    it('hides NY WARN notice for "No — just me" and shows it for "Yes" and "Not sure"', () => {
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'no' })).toBe(false)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'No — just me' })).toBe(false)
      // Authoritative homepage answer still suppresses even if other fields weren't set
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'no', others: '', ended: 'layoff' })).toBe(false)

      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'yes' })).toBe(true)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'Yes — several people let go' })).toBe(true)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'unsure' })).toBe(true)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: 'Not sure' })).toBe(true)

      // Direct /questions entry without homepage group param falls back cleanly
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: '', others: 'me' })).toBe(false)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: '', others: '50' })).toBe(true)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: '', others: 'unsure' })).toBe(true)
      expect(shouldShowNewYorkWarnNotice({ groupLayoff: '', ended: 'mass' })).toBe(true)
    })

    it('wires shouldShowNewYorkWarnNotice in USFlow sidebar while keeping other state warnings unchanged', () => {
      const usFlowSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/app/questions/USFlow.tsx'), 'utf8')
      expect(usFlowSrc).toContain('shouldShowNewYorkWarnNotice')
      expect(usFlowSrc).toContain('New York WARN Act requires 90 days notice (broader than federal 60 days)')
      expect(usFlowSrc).toContain('California has its own Cal-WARN Act')
      expect(usFlowSrc).toContain('Illinois WARN Act and separation notice rules apply')
      expect(usFlowSrc).toContain('New Jersey requires mandatory severance pay under state WARN law')
    })
  })

  // ═════════════════════════════════════════════════════════════════════════
  // S1 — Integrate supplied Our Story component into US and Canada homepages
  // ═════════════════════════════════════════════════════════════════════════
  describe('S1 — Our Story component integration', () => {
    it('renders supplied copy, both founder photos, co-founders credit, /about link, and regional attorney/lawyer wording', () => {
      const usHtml = renderToStaticMarkup(React.createElement(OurStory, { country: 'US' }))
      expect(usHtml).toContain("We built this because we&#x27;ve")
      expect(usHtml).toContain('been there.')
      expect(usHtml).toContain('connect you to an attorney if you want.')
      expect(usHtml).not.toContain('connect you to a lawyer if you want.')
      expect(decodeURIComponent(usHtml)).toContain('/team/founder-sundeep.jpg')
      expect(decodeURIComponent(usHtml)).toContain('/team/founder-riaz.jpg')
      expect(usHtml).toContain('Sundeep &amp; Riaz')
      expect(usHtml).toContain('Co-founders')
      expect(usHtml).toContain('href="/about"')
      expect(usHtml).toContain('Meet the founders')
      expect(usHtml).not.toContain("built by someone who's been laid off")

      const caHtml = renderToStaticMarkup(React.createElement(OurStory, { country: 'CA' }))
      expect(caHtml).toContain('connect you to a lawyer if you want.')
      expect(caHtml).not.toContain('connect you to an attorney if you want.')
      expect(decodeURIComponent(caHtml)).toContain('/team/founder-sundeep.jpg')
      expect(decodeURIComponent(caHtml)).toContain('/team/founder-riaz.jpg')
      expect(caHtml).toContain('href="/about"')
    })

    it('copies both founder photographs to /public/team/, preserves /about route, and places OurStory once per homepage in exact order', () => {
      expect(fs.existsSync(path.join(REPO_ROOT, 'public/team/founder-sundeep.jpg'))).toBe(true)
      expect(fs.existsSync(path.join(REPO_ROOT, 'public/team/founder-riaz.jpg'))).toBe(true)
      expect(fs.existsSync(path.join(REPO_ROOT, 'src/app/about/page.tsx'))).toBe(true)

      const homeSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/app/page.tsx'), 'utf8')
      const caOutputIdx = homeSrc.indexOf('<TheOutput country={currentCountry} />')
      const caStoryIdx = homeSrc.indexOf('<OurStory country="CA" />')
      const caRulesIdx = homeSrc.indexOf('<RegionPicker country={currentCountry} />')
      expect(caOutputIdx).toBeGreaterThan(-1)
      expect(caStoryIdx).toBeGreaterThan(caOutputIdx)
      expect(caRulesIdx).toBeGreaterThan(caStoryIdx)

      const usFreeIdx = homeSrc.lastIndexOf('<FirstGetFreeCheck country={currentCountry} />')
      const usStoryIdx = homeSrc.indexOf('<OurStory country="US" />')
      const usAppIdx = homeSrc.lastIndexOf('<GetOnYourPhone country={currentCountry} />')
      expect(usFreeIdx).toBeGreaterThan(-1)
      expect(usStoryIdx).toBeGreaterThan(usFreeIdx)
      expect(usAppIdx).toBeGreaterThan(usStoryIdx)

      expect(homeSrc.match(/<OurStory country="CA" \/>/g)).toHaveLength(1)
      expect(homeSrc.match(/<OurStory country="US" \/>/g)).toHaveLength(1)
    })
  })
})
