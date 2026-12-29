/**
 * Partner lawyer / attorney early-access requests submitted on /lawyers (CA) and /attorneys (US).
 * Saved to public.lawyer_early_access FIRST; optional internal ops alert is best-effort.
 */
import { db, check } from '../config/db'
import { logger } from '../utils/logger'
import { ApiError } from '../utils/ApiError'
import { normalizeCode, type Country } from '../fairexit/jurisdictions'
import { emailService } from './email.service'

export type LawyerEarlyAccessStatus = 'new' | 'contacted' | 'onboarded' | 'declined'

export interface LawyerEarlyAccessInput {
  country: Country
  name: string
  firm: string
  region: string
  email: string
}

const oneLine = (v: unknown) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim()

export const lawyerEarlyAccessService = {
  async create(input: LawyerEarlyAccessInput) {
    const name = oneLine(input.name)
    const firm = oneLine(input.firm)
    const region = oneLine(input.region)
    const email = oneLine(input.email).toLowerCase()
    const jurisdictionCode = normalizeCode(region, input.country) || null

    const row = check(
      await db()
        .from('lawyer_early_access')
        .insert({
          country: input.country,
          name,
          firm,
          region,
          jurisdiction_code: jurisdictionCode,
          email,
          status: 'new',
        })
        .select('*')
        .single(),
      'lawyer_early_access',
    ) as any

    try {
      const alert = await emailService.opsNewLawyerEarlyAccess({
        name,
        firm,
        region,
        country: input.country,
        email,
      })
      if (alert.error) {
        logger.warn('[LAWYER_EARLY_ACCESS][ALERT_FAILED]', { id: row.id, error: alert.error })
      }
    } catch (err: any) {
      logger.warn('[LAWYER_EARLY_ACCESS][ALERT_EXCEPTION]', { id: row.id, error: err?.message })
    }

    return {
      id: row.id as string,
      country: row.country as Country,
      status: row.status as LawyerEarlyAccessStatus,
      createdAt: row.created_at as string,
    }
  },

  async list(
    country: 'CA' | 'US' | 'all' = 'all',
    filters: { status?: string; limit?: number; offset?: number } = {},
  ) {
    const safeLimit = Math.min(1000, Math.max(1, Number.isFinite(filters.limit) ? Math.floor(Number(filters.limit)) : 200))
    const safeOffset = Math.max(0, Number.isFinite(filters.offset) ? Math.floor(Number(filters.offset)) : 0)

    let q: any = db()
      .from('lawyer_early_access')
      .select('*')
      .order('created_at', { ascending: false })
      .range(safeOffset, safeOffset + safeLimit - 1)

    if (country !== 'all') q = q.eq('country', country)
    if (filters.status && filters.status !== 'all') q = q.eq('status', filters.status)

    return check(await q, 'lawyer_early_access') as Array<Record<string, unknown>>
  },

  async update(id: string, patch: { status?: LawyerEarlyAccessStatus; notes?: string | null }) {
    const upd: Record<string, unknown> = {}
    if (patch.status !== undefined) upd.status = patch.status
    if (patch.notes !== undefined) upd.notes = patch.notes
    if (!Object.keys(upd).length) {
      return check(await db().from('lawyer_early_access').select('*').eq('id', id).single(), 'Lawyer early access request')
    }
    return check(
      await db().from('lawyer_early_access').update(upd).eq('id', id).select('*').single(),
      'Lawyer early access request',
    )
  },

  async remove(id: string) {
    const r = await db().from('lawyer_early_access').delete().eq('id', id).select('id')
    if (r.error) throw new ApiError(500, r.error.message)
    if (!r.data || r.data.length === 0) throw ApiError.notFound('Lawyer early access request not found')
  },
}
