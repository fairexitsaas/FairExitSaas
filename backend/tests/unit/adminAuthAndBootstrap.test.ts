import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import request from 'supertest'
import app from '../../src/app'
import { supabase } from '../../src/config/supabase'
import * as dbMod from '../../src/config/db'
import { adminAuth, clearAdminAuthCache } from '../../src/middleware/adminAuth'
import { adminService } from '../../src/services/admin.service'
import { lawyerEarlyAccessService } from '../../src/services/lawyerEarlyAccess.service'
import { nextStepsService } from '../../src/services/nextSteps.service'

function makeFakeJwt(expOffsetSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSec })).toString('base64url')
  return `${header}.${payload}.sig`
}

function runMiddleware(token?: string) {
  return new Promise<{ status: 'next' | 'err'; err?: any; req: any }>((resolve) => {
    const req: any = { headers: token ? { authorization: `Bearer ${token}` } : {} }
    adminAuth(req, {} as any, (err?: any) => {
      if (err) resolve({ status: 'err', err, req })
      else resolve({ status: 'next', req })
    })
  })
}

describe('adminAuth caching & deduplication', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    clearAdminAuthCache()
  })

  afterEach(() => {
    clearAdminAuthCache()
  })

  it('deduplicates concurrent getUser calls and caches verified admins', async () => {
    const token = makeFakeJwt(3600)
    const getUserSpy = vi.spyOn(supabase.auth, 'getUser').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20))
      return {
        data: { user: { id: 'admin-1', email: 'admin@fairexit.io', app_metadata: { role: 'ADMIN' } } as any },
        error: null,
      }
    })

    // 4 concurrent requests share 1 getUser call
    const concurrent = await Promise.all([
      runMiddleware(token),
      runMiddleware(token),
      runMiddleware(token),
      runMiddleware(token),
    ])
    expect(concurrent.every((r) => r.status === 'next' && r.req.isAdmin === true)).toBe(true)
    expect(getUserSpy).toHaveBeenCalledTimes(1)

    // Subsequent call within TTL hits cache without calling getUser again
    const cached = await runMiddleware(token)
    expect(cached.status).toBe('next')
    expect(getUserSpy).toHaveBeenCalledTimes(1)
  })

  it('does not cache non-admin denials so role elevation takes effect immediately', async () => {
    const token = makeFakeJwt(3600)
    let role = 'USER'
    const getUserSpy = vi.spyOn(supabase.auth, 'getUser').mockImplementation(async () => ({
      data: { user: { id: 'user-1', email: 'u@fairexit.io', app_metadata: { role } } as any },
      error: null,
    }))
    vi.spyOn(dbMod, 'db').mockReturnValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: { role }, error: null }),
          }),
        }),
      }),
    } as any)

    const first = await runMiddleware(token)
    expect(first.status).toBe('err')
    expect(first.err?.statusCode).toBe(403)

    role = 'ADMIN'
    const second = await runMiddleware(token)
    expect(second.status).toBe('next')
    expect(getUserSpy).toHaveBeenCalledTimes(2)
  })

  it('protects GET /api/v1/admin/bootstrap without bearer auth', async () => {
    const res = await request(app).get('/api/v1/admin/bootstrap')
    expect(res.status).toBe(401)
  })
})

describe('adminService.bootstrap', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns all sections when includeShared=true and isolates optional table failures', async () => {
    vi.spyOn(adminService, 'overview').mockResolvedValue({ month: '2026-12', country: 'all', kpis: {}, reportStatus: {}, needsAttention: [] } as any)
    vi.spyOn(adminService, 'users').mockResolvedValue([{ userId: 'FX-1' }] as any)
    vi.spyOn(adminService, 'reports').mockResolvedValue([{ caseId: 'c1' }] as any)
    vi.spyOn(adminService, 'leadsAll').mockResolvedValue([{ id: 'l1' }] as any)
    vi.spyOn(adminService, 'lawyers').mockResolvedValue([{ id: 'lw1' }] as any)
    vi.spyOn(lawyerEarlyAccessService, 'list').mockRejectedValue(new Error('relation missing'))
    vi.spyOn(nextStepsService, 'stats').mockResolvedValue({ totalSignups: 2, signupsLast30Days: 2, totalClicks: 5, byService: {}, byRegion: {}, byCountry: {}, bySource: {}, clicksBySource: {} })

    const full = await adminService.bootstrap('all', '2026-12', true)
    expect(full.users).toHaveLength(1)
    expect(full.reports).toHaveLength(1)
    expect(full.leads).toHaveLength(1)
    expect(full.lawyers).toHaveLength(1)
    expect(full.lawyerEarlyAccess).toEqual([])
    expect(full.lawyerEarlyAccessError).toBe('relation missing')
    expect(full.nextSteps?.totalSignups).toBe(2)
  })

  it('skips shared sections when includeShared=false', async () => {
    vi.spyOn(adminService, 'overview').mockResolvedValue({ month: '2026-12', country: 'CA', kpis: {}, reportStatus: {}, needsAttention: [] } as any)
    vi.spyOn(adminService, 'users').mockResolvedValue([])
    vi.spyOn(adminService, 'reports').mockResolvedValue([])
    const leadsSpy = vi.spyOn(adminService, 'leadsAll')
    const lawyersSpy = vi.spyOn(adminService, 'lawyers')
    const nsSpy = vi.spyOn(nextStepsService, 'stats')
    vi.spyOn(dbMod, 'db')

    const partial = await adminService.bootstrap('CA', '2026-12', false)
    expect(partial.country).toBe('CA')
    expect(partial.leads).toBeUndefined()
    expect(leadsSpy).not.toHaveBeenCalled()
    expect(lawyersSpy).not.toHaveBeenCalled()
    expect(nsSpy).not.toHaveBeenCalled()
  })
})
