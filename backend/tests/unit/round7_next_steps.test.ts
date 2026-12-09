import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import app from '../../src/app'
import * as dbModule from '../../src/config/db'
import { env } from '../../src/config/env'
import { emailService } from '../../src/services/email.service'
import { buildAlert, formatEt, nextStepsService } from '../../src/services/nextSteps.service'
import { NEXT_STEPS_CONSENT_TEXT } from '../../src/fairexit/nextSteps'
import { normalizeCode } from '../../src/fairexit/jurisdictions'
import { toCsv } from '../../src/services/admin.service'
import { nextStepsSignupsQuery } from '../../src/validators/fairexit.validator'

const valid = {
  source: 'report',
  regionCode: 'ON',
  firstName: 'Priya',
  email: 'Priya@Example.com',
  services: ['money_planning', 'career_coach'],
  timing: 'now',
  consent: true,
  consentText: NEXT_STEPS_CONSENT_TEXT,
}

describe('Round 4 Part 4: Next steps sign-ups', () => {
  describe('POST /api/v1/next-steps/signups validation (nothing is saved unless every rule passes)', () => {
    const post = (body: unknown) => request(app).post('/api/v1/next-steps/signups').send(body as object)

    it('rejects a sign-up without consent', async () => {
      expect((await post({ ...valid, consent: false })).status).toBe(422)
      expect((await post({ ...valid, consent: undefined })).status).toBe(422)
    })
    it('rejects consent wording that is not the exact text shown', async () => {
      expect((await post({ ...valid, consentText: 'Sure' })).status).toBe(422)
    })
    it('rejects no services, an unknown service, a bad email and an unknown source', async () => {
      expect((await post({ ...valid, services: [] })).status).toBe(422)
      expect((await post({ ...valid, services: ['crypto'] })).status).toBe(422)
      expect((await post({ ...valid, email: 'nope' })).status).toBe(422)
      expect((await post({ ...valid, source: 'popup' })).status).toBe(422)
    })
    it('rejects an unknown click source', async () => {
      const res = await request(app).post('/api/v1/next-steps/clicks').send({ source: 'email' })
      expect(res.status).toBe(422)
    })
  })

  describe('alert email (to Sundeep and Riaz only)', () => {
    it('matches the format in the spec', () => {
      const a = buildAlert({
        source: 'report', first_name: 'Priya', email: 'priya@example.com', services: ['money_planning', 'career_coach'],
        timing: 'now', region_code: 'CA-ON', region_name: 'Ontario', consent_at: '2026-12-02T15:41:00Z', consent_text: NEXT_STEPS_CONSENT_TEXT,
      })
      expect(a.subject).toBe('New "Next steps" sign-up: Money planning, Career coach (ON)')
      expect(a.text).toBe([
        'Name: Priya',
        'Email: priya@example.com',
        'Province/state: Ontario',
        'Wants: Money planning, Career coach',
        'When: Now',
        'Came from: report screen',
        'Consent: yes, 2026-12-02 10:41 ET ("Yes, FairExit can email me about these services…")',
      ].join('\n'))
    })
    it('shows Eastern time across the winter/summer change and never 24:xx', () => {
      expect(formatEt('2026-12-02T15:41:00Z')).toBe('2026-12-02 10:41 ET')
      expect(formatEt('2026-07-02T15:41:00Z')).toBe('2026-07-02 11:41 ET')
      expect(formatEt('2026-12-02T05:05:00Z')).toBe('2026-12-02 00:05 ET')
    })
    it('keeps a name with line breaks on one line (no header or line injection)', () => {
      const a = buildAlert({
        source: 'footer', first_name: 'Eve\r\nBcc: x@y.z', email: 'e@e.co', services: ['job_search'],
        timing: null, region_code: null, region_name: null, consent_at: '2026-12-02T15:41:00Z', consent_text: NEXT_STEPS_CONSENT_TEXT,
      })
      expect(a.text.split('\n').filter((l) => l.startsWith('Bcc'))).toEqual([])
      expect(a.subject).toBe('New "Next steps" sign-up: Job search help')
    })
  })

  describe('saving a sign-up', () => {
    let inserted: any
    let updated: any
    const mockDb = () => {
      const fake: any = {
        from: (table: string) => ({
          insert: (row: any) => {
            inserted = { table, row }
            return { select: () => ({ single: async () => ({ data: { id: 'row-1', ...row }, error: null }) }) }
          },
          update: (patch: any) => {
            updated = patch
            return { eq: async () => ({ data: null, error: null }) }
          },
        }),
      }
      vi.spyOn(dbModule, 'db').mockReturnValue(fake)
    }
    beforeEach(() => {
      inserted = undefined
      updated = undefined
      mockDb()
      emailService.setMockTransport(async () => ({ sent: true }))
    })
    afterEach(() => { vi.restoreAllMocks(); emailService.setMockTransport(null) })

    it('stores everything the spec lists, with the consent text and a 12-month delete date', async () => {
      const sent: any[] = []
      emailService.setMockTransport(async (to, subject, text) => { sent.push({ to, subject, text }); return { sent: true } })
      const prev = env.NEXT_STEPS_NOTIFY_EMAIL
      ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = 'sundeep@example.com, riaz@example.com'
      try {
        const r = await nextStepsService.signup({ ...valid, email: 'priya@example.com' } as any)
        expect(r).toEqual({ id: 'row-1' })
        expect(inserted.table).toBe('next_steps_signups')
        expect(inserted.row).toMatchObject({
          source: 'report', country: 'CA', region_code: 'CA-ON', region_name: 'Ontario', first_name: 'Priya',
          email: 'priya@example.com', services: ['money_planning', 'career_coach'], timing: 'now', consent: true,
          consent_text: NEXT_STEPS_CONSENT_TEXT,
        })
        expect(new Date(inserted.row.consent_at).getTime()).toBeGreaterThan(Date.now() - 5000)
        const months = (new Date(inserted.row.delete_after).getFullYear() - new Date().getFullYear()) * 12 + new Date(inserted.row.delete_after).getMonth() - new Date().getMonth()
        expect(months).toBe(env.RETENTION_LEADS_MONTHS)
        // Alerts go to the two founders only, never to the person who signed up
        expect(sent.map((s) => s.to)).toEqual(['sundeep@example.com', 'riaz@example.com'])
        expect(sent.some((s) => s.to === 'priya@example.com')).toBe(false)
        expect(updated).toEqual({ notify_status: 'sent' })
      } finally {
        ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = prev
      }
    })

    it('still saves the sign-up when no alert address is set or the email fails', async () => {
      const prev = env.NEXT_STEPS_NOTIFY_EMAIL
      ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = ''
      try {
        expect(await nextStepsService.signup(valid as any)).toEqual({ id: 'row-1' })
        expect(updated).toEqual({ notify_status: 'skipped' })
        ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = 'sundeep@example.com'
        emailService.setMockTransport(async () => ({ sent: false, error: 'boom' }))
        expect(await nextStepsService.signup(valid as any)).toEqual({ id: 'row-1' })
        expect(updated).toEqual({ notify_status: 'failed' })
      } finally {
        ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = prev
      }
    })

    it('accepts a US state and no region at all; rejects an unknown region', async () => {
      await nextStepsService.signup({ ...valid, regionCode: 'TX' } as any)
      expect(inserted.row).toMatchObject({ country: 'US', region_code: 'US-TX', region_name: 'Texas' })
      await nextStepsService.signup({ ...valid, regionCode: 'CA-FED' } as any)
      expect(inserted.row).toMatchObject({ country: 'CA', region_code: 'CA-FED' })
      await nextStepsService.signup({ ...valid, regionCode: 'US-DC' } as any)
      expect(inserted.row).toMatchObject({ country: 'US', region_code: 'US-DC', region_name: 'Washington, DC' })
      await nextStepsService.signup({ ...valid, regionCode: undefined } as any)
      expect(inserted.row).toMatchObject({ country: null, region_code: null })
      await expect(nextStepsService.signup({ ...valid, regionCode: 'Atlantis' } as any)).rejects.toThrow('Unknown province or state')
      await expect(nextStepsService.signup({ ...valid, regionCode: 'US-ZZ' } as any)).rejects.toThrow('Unknown province or state')
    })

    it('deduplicates accidental identical entries in NEXT_STEPS_NOTIFY_EMAIL while preserving multiple distinct recipients and separate valid submissions', async () => {
      const sentTo: string[] = []
      emailService.setMockTransport(async (to) => { sentTo.push(to); return { sent: true } })
      const prev = env.NEXT_STEPS_NOTIFY_EMAIL
      ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = 'Sundeep@example.com, sundeep@example.com, riaz@example.com'
      try {
        await nextStepsService.signup({ ...valid, email: 'user1@example.com' } as any)
        expect(sentTo).toEqual(['Sundeep@example.com', 'riaz@example.com'])
        // A separate valid submission later still notifies both recipients cleanly
        await nextStepsService.signup({ ...valid, email: 'user2@example.com' } as any)
        expect(sentTo).toEqual([
          'Sundeep@example.com',
          'riaz@example.com',
          'Sundeep@example.com',
          'riaz@example.com',
        ])
      } finally {
        ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = prev
      }
    })

    it('never triggers live emails in Vitest default mode, nor from clicks or admin stats/purge', async () => {
      expect(process.env.EMAIL_MODE).toBe('mock')
      emailService.setMockTransport(null)
      const fetchSpy = vi.spyOn(globalThis, 'fetch')
      const alertSpy = vi.spyOn(emailService, 'nextStepsSignupAlert')

      // Even without a mockTransport, unmocked test mode does not dispatch via Resend
      const prev = env.NEXT_STEPS_NOTIFY_EMAIL
      const prevMode = env.EMAIL_MODE
      ;(env as any).EMAIL_MODE = 'mock'
      ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = 'sundeep@example.com, riaz@example.com'
      try {
        await nextStepsService.signup({ ...valid, email: 'safe@example.com' } as any)
        expect(fetchSpy).not.toHaveBeenCalled()
        expect(alertSpy).toHaveBeenCalledTimes(1)

        // Click tracking & admin ops never invoke nextStepsSignupAlert
        const origFrom = (dbModule.db() as any).from
        const mkQuery = () => {
          const q: any = { order: () => q, range: async () => ({ data: [], error: null }) }
          return q
        }
        const fakeAdminDb: any = {
          from: (table: string) => {
            if (table === 'next_steps_clicks') {
              return {
                insert: () => ({ select: () => ({ single: async () => ({ data: { id: 'clk-1' }, error: null }) }) }),
                select: mkQuery,
              }
            }
            if (table === 'next_steps_signups') {
              return {
                ...origFrom(table),
                select: mkQuery,
                delete: () => ({ lt: () => ({ select: async () => ({ data: [], error: null }) }) }),
              }
            }
            return origFrom(table)
          },
        }
        vi.spyOn(dbModule, 'db').mockReturnValue(fakeAdminDb)
        await nextStepsService.click({ source: 'footer' })
        await nextStepsService.stats()
        await nextStepsService.purgeExpired()
        expect(alertSpy).toHaveBeenCalledTimes(1)
      } finally {
        ;(env as any).EMAIL_MODE = prevMode
        ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = prev
      }
    })
  })

  describe('jurisdiction & admin hardening (B2, B9, B11, stats pagination, purge error)', () => {
    afterEach(() => { vi.restoreAllMocks() })

    it('rejects unknown CA-*/US-* codes while keeping valid CA-FED, CA-QC, US-DC, and state codes', () => {
      expect(normalizeCode('US-ZZ')).toBeNull()
      expect(normalizeCode('CA-ZZ')).toBeNull()
      expect(normalizeCode('US-TX', 'CA')).toBeNull()
      expect(normalizeCode('CA-ON', 'US')).toBeNull()
      expect(normalizeCode('CA-FED')).toBe('CA-FED')
      expect(normalizeCode('CA-QC')).toBe('CA-QC')
      expect(normalizeCode('US-DC')).toBe('US-DC')
      expect(normalizeCode('Georgia', 'US')).toBe('US-GA')
    })

    it('deleteByEmail escapes LIKE wildcards and deletes only exact lowercase matches', async () => {
      let ilikeArg = ''
      let deletedIds: string[] = []
      const fake: any = {
        from: () => ({
          select: () => ({
            ilike: async (_col: string, val: string) => {
              ilikeArg = val
              return {
                data: [
                  { id: 'id-match-1', email: 'a_b@example.com' },
                  { id: 'id-match-2', email: 'A_B@example.com' },
                  { id: 'id-other', email: 'axb@example.com' },
                ],
                error: null,
              }
            },
          }),
          delete: () => ({
            in: (_col: string, ids: string[]) => {
              deletedIds = ids
              return { select: async () => ({ data: ids.map((id) => ({ id })), error: null }) }
            },
          }),
        }),
      }
      vi.spyOn(dbModule, 'db').mockReturnValue(fake)
      const res = await nextStepsService.deleteByEmail(' A_B@example.com ')
      expect(ilikeArg).toBe('a\\_b@example.com')
      expect(deletedIds).toEqual(['id-match-1', 'id-match-2'])
      expect(res).toEqual({ deleted: 2 })
    })

    it('stats paginates beyond 1,000 rows without truncating', async () => {
      const nowIso = new Date().toISOString()
      const allSignups = Array.from({ length: 1250 }, (_, i) => ({
        id: `s-${i}`,
        source: 'report',
        region_name: 'Ontario',
        country: 'CA',
        services: ['career_coach'],
        created_at: nowIso,
      }))
      const allClicks = Array.from({ length: 1100 }, (_, i) => ({ id: `c-${i}`, source: 'footer' }))
      const makeChain = (rows: any[]) => {
        const chain: any = {
          order: () => chain,
          range: async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null }),
        }
        return chain
      }
      const fake: any = {
        from: (table: string) => ({
          select: () => makeChain(table === 'next_steps_signups' ? allSignups : allClicks),
        }),
      }
      vi.spyOn(dbModule, 'db').mockReturnValue(fake)
      const stats = await nextStepsService.stats()
      expect(stats.totalSignups).toBe(1250)
      expect(stats.totalClicks).toBe(1100)
      expect(stats.byService['Career coach']).toBe(1250)
    })

    it('purgeExpired returns 0 gracefully when DB returns an error', async () => {
      const fake: any = {
        from: () => ({
          delete: () => ({
            lt: () => ({ select: async () => ({ data: null, error: { message: 'db down' } }) }),
          }),
        }),
      }
      vi.spyOn(dbModule, 'db').mockReturnValue(fake)
      expect(await nextStepsService.purgeExpired()).toBe(0)
    })

    it('toCsv neutralizes formula prefixes while keeping plain negative numbers', () => {
      const csv = toCsv([
        { email: '=HYPERLINK("http://evil")', note: '+1+1', tag: '@SUM(A1)', plainNeg: -42 },
      ])
      const lines = csv.split('\n')
      expect(lines[1]).toContain('\'=HYPERLINK(""http://evil"")')
      expect(lines[1]).toContain("'+1+1")
      expect(lines[1]).toContain("'@SUM(A1)")
      expect(lines[1]).toContain(',-42')
    })

    it('validates nextStepsSignupsQuery defaults and rejects malformed limit/offset/format', () => {
      expect(nextStepsSignupsQuery.parse({})).toEqual({ format: 'json', limit: 500, offset: 0 })
      expect(nextStepsSignupsQuery.parse({ format: 'csv', limit: '2500', offset: '10' })).toEqual({ format: 'csv', limit: 1000, offset: 10 })
      expect(() => nextStepsSignupsQuery.parse({ limit: 'abc' })).toThrow()
      expect(() => nextStepsSignupsQuery.parse({ offset: '-1' })).toThrow()
      expect(() => nextStepsSignupsQuery.parse({ format: 'xml' })).toThrow()
    })
  })

  it('has no email to the person: the alert method only targets NEXT_STEPS_NOTIFY_EMAIL', async () => {
    const prev = env.NEXT_STEPS_NOTIFY_EMAIL
    ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = ''
    try {
      expect(await emailService.nextStepsSignupAlert({ subject: 's', text: 't' })).toEqual({ sent: false, reason: 'no_notify_email' })
    } finally {
      ;(env as any).NEXT_STEPS_NOTIFY_EMAIL = prev
    }
  })
})
