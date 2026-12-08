import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import request from 'supertest'
import app from '../../src/app'
import * as dbModule from '../../src/config/db'
import { env } from '../../src/config/env'
import { emailService } from '../../src/services/email.service'
import { buildAlert, formatEt, nextStepsService } from '../../src/services/nextSteps.service'
import { NEXT_STEPS_CONSENT_TEXT } from '../../src/fairexit/nextSteps'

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
    beforeEach(() => { inserted = undefined; updated = undefined; mockDb() })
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
      await nextStepsService.signup({ ...valid, regionCode: undefined } as any)
      expect(inserted.row).toMatchObject({ country: null, region_code: null })
      await expect(nextStepsService.signup({ ...valid, regionCode: 'Atlantis' } as any)).rejects.toThrow('Unknown province or state')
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
