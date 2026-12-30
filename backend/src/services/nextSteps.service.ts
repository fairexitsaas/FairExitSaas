/**
 * "Next steps" early-interest sign-ups (Round 4, Part 4).
 * - The sign-up is saved FIRST. The alert email to Sundeep and Riaz is best-effort and never loses the row.
 * - Nothing is ever emailed to the person, and nothing is shared with a provider.
 * - Rows are deleted 12 months after sign-up, or when the person asks (admin delete by email).
 */
import { db, check } from '../config/db'
import { env } from '../config/env'
import { logger } from '../utils/logger'
import { ApiError } from '../utils/ApiError'
import { emailService } from './email.service'
import { buildJurisdiction, normalizeCode, CA_NOT_COVERED } from '../fairexit/jurisdictions'
import {
  NEXT_STEPS_CONSENT_TEXT, NEXT_STEPS_SERVICES, NEXT_STEPS_SOURCE_LABELS, serviceLabel, timingLabel,
  type NextStepsSource,
} from '../fairexit/nextSteps'

export interface NextStepsSignupInput {
  source: NextStepsSource
  regionCode?: string
  firstName?: string
  email: string
  services: string[]
  timing?: string
  consent: true
  consentText: string
}

const oneLine = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim()

/** "ON" for Canada, "TX" for the US: the short region code used in the alert subject. */
function shortCode(code: string | null) {
  return code ? code.replace(/^(CA|US)-/, '') : ''
}

function resolveRegion(regionCode?: string): { country: 'CA' | 'US' | null; code: string | null; name: string | null } {
  if (!regionCode) return { country: null, code: null, name: null }
  const code = normalizeCode(regionCode)
  if (!code) throw ApiError.badRequest('Unknown province or state')
  const country = code.startsWith('CA-') ? 'CA' : 'US'
  const name = buildJurisdiction(code)?.name || CA_NOT_COVERED[code.slice(3)] || null
  return { country, code, name }
}

/** "2026-12-02 10:41 ET", the time shown in the alert email. */
export function formatEt(iso: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(iso))
  const g = (t: string) => parts.find((p) => p.type === t)?.value || ''
  const hour = g('hour') === '24' ? '00' : g('hour')
  return `${g('year')}-${g('month')}-${g('day')} ${hour}:${g('minute')} ET`
}

export function buildAlert(row: { source: NextStepsSource; first_name: string | null; email: string; services: string[]; timing: string | null; region_code: string | null; region_name: string | null; consent_at: string; consent_text: string }) {
  const wants = row.services.map(serviceLabel).join(', ')
  const code = shortCode(row.region_code)
  const subject = `New "Next steps" sign-up: ${wants}${code ? ` (${code})` : ''}`
  const text = [
    `Name: ${oneLine(row.first_name) || '(not given)'}`,
    `Email: ${oneLine(row.email)}`,
    `Province/state: ${row.region_name || '(not given)'}`,
    `Wants: ${wants}`,
    `When: ${timingLabel(row.timing) || '(not given)'}`,
    `Came from: ${NEXT_STEPS_SOURCE_LABELS[row.source]}`,
    `Consent: yes, ${formatEt(row.consent_at)} ("${row.consent_text.split('.')[0]}…")`,
  ].join('\n')
  return { subject, text }
}

export const nextStepsService = {
  async signup(input: NextStepsSignupInput) {
    if (input.consentText !== NEXT_STEPS_CONSENT_TEXT) throw ApiError.badRequest('Consent wording does not match')
    const region = resolveRegion(input.regionCode)
    const now = new Date()
    const deleteAfter = new Date(now)
    deleteAfter.setMonth(deleteAfter.getMonth() + env.RETENTION_LEADS_MONTHS)

    const row = check(
      await db().from('next_steps_signups').insert({
        source: input.source,
        country: region.country,
        region_code: region.code,
        region_name: region.name,
        first_name: oneLine(input.firstName) || null,
        email: input.email,
        services: input.services,
        timing: input.timing || null,
        consent: true,
        consent_at: now.toISOString(),
        consent_text: NEXT_STEPS_CONSENT_TEXT,
        delete_after: deleteAfter.toISOString(),
      }).select('*').single(),
      'next_steps_signups',
    ) as any

    // Alert Sundeep and Riaz. Best effort: a failure is recorded, never thrown.
    let notify = 'skipped'
    try {
      const alert = buildAlert(row)
      const r = await emailService.nextStepsSignupAlert(alert)
      notify = r.sent ? 'sent' : r.error ? 'failed' : 'skipped'
      if (r.error) logger.warn('[NEXT_STEPS][ALERT_FAILED]', { id: row.id, error: r.error })
    } catch (err: any) {
      notify = 'failed'
      logger.warn('[NEXT_STEPS][ALERT_EXCEPTION]', { id: row.id, error: err?.message })
    }
    await db().from('next_steps_signups').update({ notify_status: notify }).eq('id', row.id)
    return { id: row.id as string }
  },

  async click(source: NextStepsSource) {
    check(await db().from('next_steps_clicks').insert({ source }).select('id').single(), 'next_steps_clicks')
    return { counted: true }
  },

  /** Ops dashboard: sign-ups by service, region and source, plus button clicks. */
  async stats() {
    const fetchAll = async <T>(table: string, cols: string, orders: Array<[string, boolean]>): Promise<T[]> => {
      const out: T[] = []
      const PAGE = 1000
      for (let offset = 0; ; offset += PAGE) {
        let q: any = db().from(table).select(cols)
        for (const [col, asc] of orders) q = q.order(col, { ascending: asc })
        const batch = check(await q.range(offset, offset + PAGE - 1), table) as T[]
        out.push(...batch)
        if (batch.length < PAGE) break
      }
      return out
    }
    const [signups, clicks] = await Promise.all([
      fetchAll<any>('next_steps_signups', 'source,region_name,country,services,created_at', [['created_at', false], ['id', false]]),
      fetchAll<any>('next_steps_clicks', 'source', [['id', true]]),
    ])
    const tally = (items: string[]) => {
      const m: Record<string, number> = {}
      for (const i of items) m[i] = (m[i] || 0) + 1
      return m
    }
    const byService = Object.fromEntries(NEXT_STEPS_SERVICES.map((s) => [s.label, 0])) as Record<string, number>
    for (const r of signups) for (const k of r.services || []) byService[serviceLabel(k)] = (byService[serviceLabel(k)] || 0) + 1
    const bySource = tally(signups.map((r) => NEXT_STEPS_SOURCE_LABELS[r.source as NextStepsSource] || r.source))
    const clicksBySource = tally(clicks.map((r) => NEXT_STEPS_SOURCE_LABELS[r.source as NextStepsSource] || r.source))
    const since = Date.now() - 30 * 864e5
    return {
      totalSignups: signups.length,
      signupsLast30Days: signups.filter((r) => new Date(r.created_at).getTime() >= since).length,
      totalClicks: clicks.length,
      byService,
      byRegion: tally(signups.map((r) => r.region_name || 'Not given')),
      byCountry: tally(signups.map((r) => r.country || 'Not given')),
      bySource,
      clicksBySource,
    }
  },

  async list(limit = 500, offset = 0) {
    const safeLimit = Math.min(1000, Math.max(1, Number.isFinite(limit) ? Math.floor(limit) : 500))
    const safeOffset = Math.max(0, Number.isFinite(offset) ? Math.floor(offset) : 0)
    const rows = check(await db().from('next_steps_signups').select('*').order('created_at', { ascending: false }).range(safeOffset, safeOffset + safeLimit - 1), 'next_steps_signups') as any[]
    return rows.map((r) => ({
      id: r.id, createdAt: r.created_at, source: r.source, country: r.country, region: r.region_name, firstName: r.first_name,
      email: r.email, services: (r.services || []).map(serviceLabel).join('; '), timing: timingLabel(r.timing),
      consent: r.consent ? 'yes' : 'no', consentAt: r.consent_at, consentText: r.consent_text, alert: r.notify_status,
    }))
  },

  /** "Delete my details": removes every sign-up for this exact email (escaping LIKE wildcards). */
  async deleteByEmail(email: string) {
    const target = String(email || '').trim().toLowerCase()
    if (!target) return { deleted: 0 }
    const escaped = target.replace(/[\\%_]/g, (ch) => `\\${ch}`)
    const candidates = check(
      await db().from('next_steps_signups').select('id, email').ilike('email', escaped),
      'next_steps_signups',
    ) as Array<{ id: string; email: string | null }>
    const ids = candidates.filter((r) => String(r.email || '').trim().toLowerCase() === target).map((r) => r.id)
    if (!ids.length) return { deleted: 0 }
    let deleted = 0
    for (let i = 0; i < ids.length; i += 100) {
      const r = await db().from('next_steps_signups').delete().in('id', ids.slice(i, i + 100)).select('id')
      if (r.error) throw new ApiError(500, `Database error (next_steps_signups): ${r.error.message}`, undefined, false)
      deleted += r.data?.length || 0
    }
    return { deleted }
  },

  /** Retention job: removes sign-ups older than their delete_after date (12 months). */
  async purgeExpired() {
    const r = await db().from('next_steps_signups').delete().lt('delete_after', new Date().toISOString()).select('id')
    if (r.error) {
      logger.warn('[NEXT_STEPS][PURGE_FAILED]', { error: r.error.message })
      return 0
    }
    return r.data?.length || 0
  },
}
