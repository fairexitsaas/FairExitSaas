import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import {
  getUsVerdict,
  shouldSkipUSGroupLayoffQuestions,
  resolveUSNextStep,
  resolveUSPrevStep,
} from '../../../src/lib/free-check-verdict'
import { buildModel, isGroupLayoff, type CheckCtx } from '../../src/fairexit/checkPage'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { computeFreeResult } from '../../src/fairexit/freeCheck'
import { answersForPrompt, buildCallBInput } from '../../src/fairexit/reportInputs'
import { renderReportHtml, type ReportJson } from '../../src/fairexit/reportOutput'
import type { CaseRow } from '../../src/fairexit/types'

describe('Round 5 item 3 — US "Just me" (others = me)', () => {
  it('skips the ages-and-titles question and site-size question in every state', () => {
    expect(shouldSkipUSGroupLayoffQuestions('', 'me')).toBe(true)
    expect(shouldSkipUSGroupLayoffQuestions('no', '50')).toBe(true)
    expect(shouldSkipUSGroupLayoffQuestions('', 'few')).toBe(false)
    expect(resolveUSNextStep('clause-q2', '', 'me')).toBe('clause-q4')
    expect(resolveUSPrevStep('clause-q4', '', 'me')).toBe('clause-q2')
    expect(resolveUSNextStep('clause-q2', 'yes', 'few')).toBe('clause-q3')
  })

  it('suppresses age-40+ group program disclosure and state layoff-law notes in NY, NJ, IL, CA, TX, FL while keeping California non-compete note', () => {
    for (const st of ['California', 'New York', 'New Jersey', 'Illinois', 'Texas', 'Florida']) {
      const verdict = getUsVerdict({
        state: st,
        age: 48,
        ended: 'mass', // stale/group job-end answer overridden by Just me
        others: 'me',
        groupLayoff: 'no',
        empsize: 'big',
        notice: 'wk',
        release: 'yes',
        deadline: 'mid',
        advise: 'yes',
        list: 'no', // stale list answer must NOT trigger group lines
        revoke: 'yes',
        nc: 'no',
      })
      const joined = verdict.reasons.map(([r]) => r).join('\n')
      expect(joined).not.toMatch(/age-40\+ group program/i)
      expect(joined).not.toMatch(/Cal-WARN|New York's WARN|statutory severance for covered mass layoffs|Illinois has its own WARN/i)
      expect(verdict.warn).toBe(false)
      if (st === 'California') {
        expect(joined).toContain('California generally voids non-competes')
      }
    }
  })

  it('hides age_list check row and clears NJ statutory minimum for "Just me" even if ended=mass', () => {
    const jNJ = buildJurisdiction('US-NJ')!
    const answers = { state: 'New Jersey', age: 48, years: 7, salary: 78000, ended: 'mass', others: 'me', groupLayoff: 'no', list: 'no', empsize: 'big', notice: 'mid' }
    expect(isGroupLayoff(answers)).toBe(false)
    const freeRes = computeFreeResult('US', answers)
    expect((freeRes.minimum as any)?.none).toBe(true)

    const ctx = { country: 'US', answers, callA: { facts: [] }, check: { rows: {} } } as unknown as CheckCtx
    const model = buildModel(ctx)
    const keys = model.groups.flatMap((g) => g.rows.map((r) => r.key))
    expect(keys).not.toContain('age_list')

    const c = { id: 'just-me-1', country: 'US', jurisdiction_code: 'US-NY', answers, call_a: { facts: [] }, documents: [] } as unknown as CaseRow
    const promptAns = answersForPrompt(c, buildJurisdiction('US-NY')!, ctx)
    expect((promptAns as any).age_list).toBeNull()

    // Ensure USFlow clears stale `list` on Just me and gates sidebar items properly
    const usFlowSrc = fs.readFileSync(path.resolve(__dirname, '../../../src/app/questions/USFlow.tsx'), 'utf8')
    expect(usFlowSrc).toContain('next.list = ""')
    expect(usFlowSrc).toContain('California generally voids non-competes')

    // Ensure reportOutput treats groupLayoff='no' as explicit individual
    const { input } = buildCallBInput({ ...c, jurisdiction_code: 'US-NY', jurisdiction: buildJurisdiction('US-NY') } as CaseRow, ctx)
    const rep: ReportJson = {
      glance: 'Offer of $10,000.',
      checks: [],
      clauses: [],
      questions: [],
      sources_used: [],
      myths: [],
      next_steps: [],
      release_check: [{ point: '21 days to consider the agreement.', status: 'good', detail: 'Employer offered 21 days.' }],
    }
    const html = renderReportHtml(rep, { reportId: 'RPT-JM', jurisdiction: buildJurisdiction('US-NY')!, sources: [], rulesAsOf: '2026-12-01', attestedAt: null, generatedAt: '2026-12-01T12:00:00Z', input: input as any, answers })
    expect(html).not.toContain('DISCLOSURE WARNING')
  })
})
