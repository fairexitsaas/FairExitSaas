import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import regionData from '../../src/data/regions.json'
import { buildJurisdiction } from '../../src/fairexit/jurisdictions'
import { sourcesFor } from '../../src/fairexit/regionData'
import { mockCallB } from '../../src/fairexit/mocks'
import { renderReportHtml } from '../../src/fairexit/reportOutput'

function walkJson(dir: string): string[] {
  const out: string[] = []
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) out.push(...walkJson(p))
    else if (ent.name.endsWith('.json')) out.push(p)
  }
  return out.sort()
}

describe('Round 4 PDF audit fixes compliance', () => {
  it('content/regions JSONs (65 files) have valid #src-* targets and clean descriptions without leaked sup digits', () => {
    const regionsDir = path.resolve(__dirname, '../../../content/regions')
    const files = walkJson(regionsDir)
    expect(files.length).toBe(65)

    for (const f of files) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'))
      const fullHtml = (j.sections || []).map((s: any) => s.html || '').join('\n')
      const ids = new Set([...fullHtml.matchAll(/id="(src-\d+)"/g)].map((m) => m[1]))
      for (const m of fullHtml.matchAll(/href="#(src-\d+)"/g)) {
        expect(ids.has(m[1]), `${path.basename(f)} broken #${m[1]}`).toBe(true)
      }

      if (j.answerHtml && /<sup\b/i.test(j.answerHtml)) {
        const cleanAnswer = String(j.answerHtml)
          .replace(/<sup\b[^>]*>.*?<\/sup>/gi, '')
          .replace(/<[^>]+>/g, '')
          .replace(/&amp;/g, '&')
          .replace(/&#39;/g, "'")
          .replace(/&apos;/g, "'")
          .replace(/&quot;/g, '"')
          .replace(/\s+/g, ' ')
          .replace(/^Short answer\.\s*/i, '')
          .trim()
        expect(j.description, `${path.basename(f)} leaked footnote digits`).toBe(cleanAnswer)
      }
    }
  })

  it('regions.json has CA-SK-D6 pointing to CA-SK-S4 and Ohio WARN effective September 30, 2025', () => {
    const regions = (regionData as any).regions
    const skRules = regions['CA-SK'].region_rules as any[]
    const d6 = skRules.find((x: any) => x.id === 'CA-SK-D6')
    expect(d6?.source_id).toBe('CA-SK-S4')

    const ohRules = regions['US-OH'].region_rules as any[]
    const ohF2 = ohRules.find((x: any) => x.id === 'US-OH-F2')
    const ohD1 = ohRules.find((x: any) => x.id === 'US-OH-D1')
    const ohU1 = ohRules.find((x: any) => x.id === 'US-OH-U1')
    expect(ohF2.fact).toContain('September 30, 2025')
    expect(ohD1.fact).toContain('September 30, 2025')
    expect(ohU1.reason).toContain('September 30, 2025')
    expect(JSON.stringify(ohRules)).not.toContain('September 29, 2025')
  })

  it('reportOutput US WARN fallback resolves verified US-FED-S3 (29 U.S.C. 2101), never US-FED-S1', () => {
    const jGA = buildJurisdiction('US-GA')!
    const allGaSources = sourcesFor('US-GA')
    const rep = mockCallB({
      jurisdiction: jGA,
      answers: { age: 45, years: 6, salary: 90000 },
      confirmed_facts: { attested_at: '2026-12-01T12:00:00Z', rows: {} },
      minimum: { weeks: 0 },
      sources: allGaSources,
    })
    rep.checks = (rep.checks || []).filter((c) => !/warn/i.test(`${c.topic} ${c.rule_says || ''}`))
    rep.citations_used = (rep.citations_used || []).filter((id) => id !== 'US-FED-S3' && id !== 'US-FED-S4' && id !== 'US-FED-S5')
    rep.clauses = []

    const html = renderReportHtml(rep, {
      reportId: 'RPT-WARN-FALLBACK',
      jurisdiction: jGA,
      sources: allGaSources,
      rulesAsOf: '2026-12-01',
      attestedAt: '2026-12-01T12:00:00Z',
      generatedAt: '2026-12-01T12:05:00Z',
      timezone: 'America/New_York',
      answers: {},
      input: {},
    })
    expect(html).toContain('https://www.law.cornell.edu/uscode/text/29/2101')
    expect(html).not.toContain('https://www.dol.gov/general/topic/wages/severancepay')

    // Even when m.sources has no federal WARN rows at all, fallback uses US-FED-S3, not US-FED-S1
    const htmlNoFed = renderReportHtml(rep, {
      reportId: 'RPT-WARN-FALLBACK-2',
      jurisdiction: jGA,
      sources: [],
      rulesAsOf: '2026-12-01',
      attestedAt: '2026-12-01T12:00:00Z',
      generatedAt: '2026-12-01T12:05:00Z',
      timezone: 'America/New_York',
      answers: {},
      input: {},
    })
    expect(htmlNoFed).toContain('https://www.law.cornell.edu/uscode/text/29/2101')
    expect(htmlNoFed).toContain('29 U.S.C. 2101 (Cornell LII)')
  })
})
