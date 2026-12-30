import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as dbMod from '../../src/config/db'
import { adminService } from '../../src/services/admin.service'
import { paymentService } from '../../src/services/payment.service'

type Row = Record<string, any>

function mockSupabase(tables: Record<string, Row[]>, failTable?: string) {
  const from = (table: string) => {
    const state: {
      op: 'select' | 'update'
      payload?: any
      head?: boolean
      count?: string
      filters: Array<(r: Row) => boolean>
      range?: [number, number]
    } = { op: 'select', filters: [] }

    const applyFilters = () => {
      const base = (tables[table] || []).map((r) => {
        if (table === 'payments') {
          const caseRow = (tables.cases || []).find((c) => c.id === r.case_id)
          return { ...r, cases: caseRow ? { country: caseRow.country, amount_cents: caseRow.amount_cents, currency: caseRow.currency } : null }
        }
        return r
      })
      return base.filter((r) => state.filters.every((fn) => fn(r)))
    }

    const exec = async () => {
      if (failTable && table === failTable) {
        return { data: null, count: null, error: { message: 'boom' } }
      }
      if (state.op === 'update') {
        const hit = (tables[table] || []).filter((r) => state.filters.every((fn) => fn(r)))
        for (const r of hit) Object.assign(r, state.payload)
        return { data: hit, error: null }
      }
      const filtered = applyFilters()
      if (state.head && state.count === 'exact') {
        return { data: null, count: filtered.length, error: null }
      }
      const sliced = state.range ? filtered.slice(state.range[0], state.range[1] + 1) : filtered
      return { data: sliced, count: filtered.length, error: null }
    }

    const q: any = {
      select(_cols?: string, opts?: { count?: string; head?: boolean }) {
        state.op = 'select'
        state.count = opts?.count
        state.head = opts?.head
        return q
      },
      update(payload: any) {
        state.op = 'update'
        state.payload = payload
        return q
      },
      eq(col: string, val: any) {
        if (col.includes('->')) {
          const parts = col.split(/->>|->/)
          state.filters.push((r) => {
            let cur: any = r
            for (const p of parts) {
              if (cur == null || typeof cur !== 'object') return false
              cur = cur[p]
            }
            return cur === val
          })
          return q
        }
        state.filters.push((r) => r[col] === val)
        return q
      },
      not(col: string, op: string, val: any) {
        if (op === 'is' && val === null) state.filters.push((r) => r[col] !== null && r[col] !== undefined)
        return q
      },
      or(expr: string) {
        const clauses = expr.split(',').map((s) => s.trim())
        state.filters.push((r) => clauses.some((cl) => {
          if (cl.endsWith('.not.is.null')) {
            const col = cl.slice(0, -'.not.is.null'.length)
            return r[col] !== null && r[col] !== undefined
          }
          if (cl.endsWith('.is.null')) {
            const col = cl.slice(0, -'.is.null'.length)
            return r[col] === null || r[col] === undefined
          }
          return false
        }))
        return q
      },
      gte(col: string, val: string) {
        state.filters.push((r) => r[col] != null && String(r[col]) >= val)
        return q
      },
      lt(col: string, val: string) {
        state.filters.push((r) => r[col] != null && String(r[col]) < val)
        return q
      },
      in(col: string, vals: any[]) {
        const set = new Set(vals)
        state.filters.push((r) => set.has(r[col]))
        return q
      },
      contains(col: string, partial: Record<string, any>) {
        const deepMatch = (obj: any, pat: any): boolean => {
          if (pat === null || typeof pat !== 'object') return obj === pat
          if (!obj || typeof obj !== 'object') return false
          return Object.entries(pat).every(([k, v]) => deepMatch(obj[k], v))
        }
        state.filters.push((r) => deepMatch(r[col], partial))
        return q
      },
      order() {
        return q
      },
      range(a: number, b: number) {
        state.range = [a, b]
        return q
      },
      then(onFulfilled: any, onRejected: any) {
        return exec().then(onFulfilled, onRejected)
      },
    }
    return q
  }
  return { from }
}

describe('Admin overview & reports: promos, refunds, failed cases, currencies', () => {
  let dbSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    dbSpy?.mockRestore()
  })

  it('computes net revenue using actual promo totals, separates CAD/USD, deduplicates refunds, and surfaces old failed reports & failed emails', async () => {
    const tables: Record<string, Row[]> = {
      cases: [
        // Dec CA full price $59 -> ready
        { id: 'c1', public_id: 'FX-0001', report_id: 'RPT-1', country: 'CA', currency: 'CAD', amount_cents: 5900, status: 'ready', status_detail: null, payment_provider: 'stripe', paid_at: '2026-12-05T10:00:00.000Z', created_at: '2026-12-05T09:00:00.000Z', updated_at: '2026-12-05T10:00:00.000Z', jurisdiction: { name: 'Ontario' } },
        // Dec CA $20 promo off $59 -> $39 collected -> claude_failed
        { id: 'c2', public_id: 'FX-0002', report_id: 'RPT-2', country: 'CA', currency: 'CAD', amount_cents: 3900, status: 'failed', status_detail: 'claude_failed', payment_provider: 'stripe', paid_at: '2026-12-08T10:00:00.000Z', created_at: '2026-12-08T09:00:00.000Z', updated_at: '2026-12-08T10:05:00.000Z', jurisdiction: { name: 'Alberta' } },
        // Dec US 100% promo off $59 -> $0 collected -> ready
        { id: 'c3', public_id: 'FX-0003', report_id: 'RPT-3', country: 'US', currency: 'USD', amount_cents: 0, status: 'ready', status_detail: null, payment_provider: 'stripe', paid_at: '2026-12-10T10:00:00.000Z', created_at: '2026-12-10T09:00:00.000Z', updated_at: '2026-12-10T10:00:00.000Z', jurisdiction: { name: 'Texas' } },
        // Dec US full price $59 -> ready
        { id: 'c4', public_id: 'FX-0004', report_id: 'RPT-4', country: 'US', currency: 'USD', amount_cents: 5900, status: 'ready', status_detail: null, payment_provider: 'stripe', paid_at: '2026-12-12T10:00:00.000Z', created_at: '2026-12-12T09:00:00.000Z', updated_at: '2026-12-12T10:00:00.000Z', jurisdiction: { name: 'California' } },
        // Nov US purchase refunded in Dec ($20 partial refund) — must count in Dec refunds & subtract $20 USD!
        { id: 'c5', public_id: 'FX-0005', report_id: 'RPT-5', country: 'US', currency: 'USD', amount_cents: 5900, status: 'ready', status_detail: null, payment_provider: 'stripe', paid_at: '2026-11-20T10:00:00.000Z', created_at: '2026-11-20T09:00:00.000Z', updated_at: '2026-11-20T10:00:00.000Z', jurisdiction: { name: 'New York' } },
        // Nov CA validation_failed — must STILL appear in Dec Needs attention!
        { id: 'c6', public_id: 'FX-0006', report_id: 'RPT-6', country: 'CA', currency: 'CAD', amount_cents: 5900, status: 'failed', status_detail: 'validation_failed', payment_provider: 'stripe', paid_at: '2026-11-25T10:00:00.000Z', created_at: '2026-11-25T09:00:00.000Z', updated_at: '2026-11-25T10:05:00.000Z', jurisdiction: { name: 'Ontario' } },
        // Dec CA unpaid free check
        { id: 'c7', public_id: 'FX-0007', report_id: null, country: 'CA', currency: null, amount_cents: null, status: 'free_check', status_detail: null, payment_provider: null, paid_at: null, created_at: '2026-12-15T09:00:00.000Z', updated_at: '2026-12-15T09:00:00.000Z', jurisdiction: { name: 'Ontario' } },
        // Fake test rows (paid_at set, payment_provider null) — must be excluded from KPIs, failed alerts, and reports
        { id: 'fake1', public_id: 'FX-9991', report_id: null, country: 'CA', currency: null, amount_cents: null, status: 'checking', status_detail: null, payment_provider: null, paid_at: '2026-12-16T09:00:00.000Z', created_at: '2026-12-16T09:00:00.000Z', updated_at: '2026-12-16T09:00:00.000Z', jurisdiction: { name: 'Ontario' } },
        { id: 'fake2', public_id: 'FX-9992', report_id: null, country: 'CA', currency: null, amount_cents: null, status: 'failed', status_detail: 'read_failed', payment_provider: null, paid_at: '2026-11-26T09:00:00.000Z', created_at: '2026-11-26T09:00:00.000Z', updated_at: '2026-11-26T09:00:00.000Z', jurisdiction: { name: 'Ontario' } },
      ],
      payments: [
        { id: 'p2', case_id: 'c2', status: 'paid', amount_cents: 3900, currency: 'CAD', raw: { amount_subtotal: 5900, amount_discount: 2000 }, updated_at: '2026-12-08T10:00:00.000Z' },
        { id: 'p3', case_id: 'c3', status: 'paid', amount_cents: 0, currency: 'USD', raw: { amount_subtotal: 5900, amount_discount: 5900 }, updated_at: '2026-12-10T10:00:00.000Z' },
        // Two payment rows (checkout session + payment intent) for the same refunded case c5:
        { id: 'p5a', case_id: 'c5', status: 'refunded', amount_cents: 5900, currency: 'USD', raw: { payment_intent: 'pi_5', amount_refunded_cents: 2000, refunded_at: '2026-12-18T12:00:00.000Z' }, updated_at: '2026-12-18T12:00:00.000Z' },
        { id: 'p5b', case_id: 'c5', status: 'refunded', amount_cents: 5900, currency: 'USD', raw: { payment_intent: 'pi_5', amount_refunded_cents: 2000, refunded_at: '2026-12-18T12:00:00.000Z' }, updated_at: '2026-12-18T12:00:00.000Z' },
      ],
      leads: [
        { id: 'l1', public_id: 'REQ-1', country: 'CA', status: 'new', jurisdiction_code: 'CA-ON', region_name: 'Ontario', created_at: '2026-12-01T10:00:00.000Z', summary: { email_delivery: { status: 'failed' } } },
        { id: 'l2', public_id: 'REQ-2', country: 'US', status: 'sent', jurisdiction_code: 'US-TX', region_name: 'Texas', created_at: '2026-12-10T10:00:00.000Z', summary: {} },
      ],
      lawyers: [
        { id: 'lw1', jurisdiction_code: 'CA-ON', status: 'active' },
      ],
    }

    dbSpy = vi.spyOn(dbMod, 'db').mockReturnValue(mockSupabase(tables) as any)

    const ov = await adminService.overview('all', '2026-12')
    expect(ov.kpis.freeChecks).toBe(5) // c1, c2, c3, c4, c7
    expect(ov.kpis.reportsBought).toBe(4) // c1, c2, c3, c4
    expect(ov.kpis.allTimePaidReports).toBe(6) // c1..c6
    expect(ov.kpis.promoUsedCount).toBe(2) // c2 ($20 off) + c3 ($59 off)
    expect(ov.kpis.discountCents).toEqual({ CAD: 2000, USD: 5900 })
    expect(ov.kpis.grossRevenueCents).toEqual({ CAD: 9800, USD: 5900 }) // CAD: 59+39=98, USD: 0+59=59
    expect(ov.kpis.refunds).toBe(1) // c5 deduped (NOT 2!)
    expect(ov.kpis.refundedCents).toEqual({ USD: 2000 })
    expect(ov.kpis.revenueCents).toEqual({ CAD: 9800, USD: 3900 }) // CAD net $98, USD net $59-$20=$39
    expect(ov.kpis.lawyerRequests).toBe(2)
    expect(ov.kpis.lawyerRequestsNotSent).toBe(1)
    expect(ov.kpis.sentToLawyer).toBe(1)
    expect(ov.kpis.failedReportsCount).toBe(2) // c2 + c6 (excludes fake2)
    expect(ov.reportStatus.failed).toBe(1) // c2 paid in Dec
    expect(ov.reportStatus.processing).toBe(0) // excludes fake1

    const texts = ov.needsAttention.map((i) => i.text).join('\n')
    expect(texts).toContain('report generation failed') // claude_failed mapped
    expect(texts).toContain('report validation failed') // validation_failed mapped (Nov c6 included!)
    expect(texts).toContain('REQ-1 confirmation email failed')
    expect(texts).not.toContain('FX-9992')

    const reports = await adminService.reports('all')
    expect(reports.map((r) => r.user)).not.toContain('FX-9991')
    expect(reports.map((r) => r.user)).not.toContain('FX-9992')
    const r3 = reports.find((r) => r.caseId === 'c3')
    expect(r3?.amount).toBe('$0 USD')
    expect(r3?.discountCents).toBe(5900)
    const r5 = reports.find((r) => r.caseId === 'c5')
    expect(r5?.refunded).toBe(true)
    expect(r5?.refundedCents).toBe(2000)
    expect(r5?.status).toContain('Refunded')
  })

  it('throws on DB count error instead of silently returning 0', async () => {
    dbSpy = vi.spyOn(dbMod, 'db').mockReturnValue(mockSupabase({}, 'cases') as any)
    await expect(adminService.overview('all', '2026-12')).rejects.toThrow('Database error')
  })

  it('charge.refunded webhook preserves raw metadata and records amount_refunded_cents', async () => {
    const tables: Record<string, Row[]> = {
      payments: [
        { id: 'p1', case_id: 'c1', provider: 'stripe', status: 'paid', amount_cents: 5900, raw: { payment_intent: 'pi_abc', amount_discount: 2000 } },
      ],
    }
    dbSpy = vi.spyOn(dbMod, 'db').mockReturnValue(mockSupabase(tables) as any)

    await paymentService.handleStripeEvent({
      id: 'evt_ref_1',
      type: 'charge.refunded',
      data: { object: { payment_intent: 'pi_abc', amount_refunded: 3900, refunded: false } },
    })

    expect(tables.payments[0].status).toBe('refunded')
    expect(tables.payments[0].raw.payment_intent).toBe('pi_abc')
    expect(tables.payments[0].raw.amount_discount).toBe(2000)
    expect(tables.payments[0].raw.amount_refunded_cents).toBe(3900)
    expect(tables.payments[0].raw.refunded_full).toBe(false)
    expect(tables.payments[0].raw.refunded_at).toBeTruthy()
  })
})
