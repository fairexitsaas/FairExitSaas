import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import request from 'supertest'
import app from '../../src/app'
import * as dbMod from '../../src/config/db'
import { emailService } from '../../src/services/email.service'
import { lawyerEarlyAccessService } from '../../src/services/lawyerEarlyAccess.service'
import { lawyerSchema } from '../../src/validators/fairexit.validator'

type Row = Record<string, any>

function fakeDb(initialRows: Row[] = []) {
  const rows: Row[] = [...initialRows]
  let seq = 1

  const from = (table: string) => {
    const state: {
      op?: 'insert' | 'select' | 'update' | 'delete'
      payload?: any
      eqs: Array<[string, any]>
      order?: [string, boolean]
      range?: [number, number]
      single?: boolean
    } = { eqs: [] }

    const match = (r: Row) => state.eqs.every(([k, v]) => r[k] === v)

    const exec = async () => {
      if (table !== 'lawyer_early_access') return { data: [], error: null }
      if (state.op === 'insert') {
        const rec: Row = {
          id: `ea-${seq++}`,
          status: 'new',
          notes: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...state.payload,
        }
        rows.push(rec)
        return { data: state.single ? rec : [rec], error: null }
      }
      if (state.op === 'update') {
        const hit = rows.filter(match)
        if (state.single && hit.length !== 1) {
          return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        }
        for (const r of hit) Object.assign(r, state.payload, { updated_at: new Date().toISOString() })
        return { data: state.single ? hit[0] : hit, error: null }
      }
      if (state.op === 'delete') {
        const deleted: Row[] = []
        for (let i = rows.length - 1; i >= 0; i--) {
          if (match(rows[i])) deleted.push(...rows.splice(i, 1))
        }
        return { data: deleted, error: null }
      }
      let out = rows.filter(match)
      if (state.order) {
        const [col, asc] = state.order
        out = [...out].sort((a, b) =>
          String(a[col] || '').localeCompare(String(b[col] || '')) * (asc ? 1 : -1),
        )
      }
      if (state.range) out = out.slice(state.range[0], state.range[1] + 1)
      if (state.single) {
        if (out.length !== 1) return { data: null, error: { code: 'PGRST116', message: 'Not found' } }
        return { data: out[0], error: null }
      }
      return { data: out, error: null }
    }

    const q: any = {
      insert(payload: any) {
        state.op = 'insert'
        state.payload = payload
        return q
      },
      select() {
        if (!state.op) state.op = 'select'
        return q
      },
      update(payload: any) {
        state.op = 'update'
        state.payload = payload
        return q
      },
      delete() {
        state.op = 'delete'
        return q
      },
      eq(k: string, v: any) {
        state.eqs.push([k, v])
        return q
      },
      order(col: string, opts?: { ascending?: boolean }) {
        state.order = [col, opts?.ascending !== false]
        return q
      },
      range(a: number, b: number) {
        state.range = [a, b]
        return q
      },
      single() {
        state.single = true
        return exec()
      },
      then(onFulfilled: any, onRejected: any) {
        return exec().then(onFulfilled, onRejected)
      },
    }
    return q
  }

  return { rows, client: { from } }
}

describe('Lawyer / attorney early access & Add a lawyer validation', () => {
  let store = fakeDb()
  let dbSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    store = fakeDb()
    dbSpy = vi.spyOn(dbMod, 'db').mockReturnValue(store.client as any)
    emailService.setMockTransport(async () => ({ sent: true, id: 'mock-email-1' }))
  })

  afterEach(() => {
    dbSpy?.mockRestore()
    emailService.setMockTransport(null)
  })

  it('rejects invalid payloads on POST /api/v1/lawyer-early-access', async () => {
    const r1 = await request(app).post('/api/v1/lawyer-early-access').send({
      country: 'CA',
      name: '',
      firm: 'Test LLP',
      region: 'Ontario',
      email: 'not-an-email',
    })
    expect(r1.status).toBe(422)

    const r2 = await request(app).post('/api/v1/lawyer-early-access').send({
      country: 'UK',
      name: 'Alex',
      firm: 'Test LLP',
      region: 'London',
      email: 'alex@firm.com',
    })
    expect(r2.status).toBe(422)
    expect(store.rows.length).toBe(0)
  })

  it('saves CA and US requests with normalized jurisdiction_code even when ops email fails', async () => {
    emailService.setMockTransport(async () => ({ sent: false, error: 'smtp down' }))

    const caRes = await request(app).post('/api/v1/lawyer-early-access').send({
      country: 'CA',
      name: 'Jordan Ellis',
      firm: 'Ellis Employment Law',
      region: 'Ontario',
      email: 'Jordan@EllisLaw.ca',
    })
    expect(caRes.status).toBe(201)
    expect(caRes.body.data.status).toBe('new')

    const usRes = await request(app).post('/api/v1/lawyer-early-access').send({
      country: 'US',
      name: 'Morgan Taylor',
      firm: 'Taylor Counsel',
      region: 'Texas',
      email: 'morgan@taylorcounsel.com',
    })
    expect(usRes.status).toBe(201)

    expect(store.rows).toHaveLength(2)
    expect(store.rows[0].jurisdiction_code).toBe('CA-ON')
    expect(store.rows[0].email).toBe('jordan@ellislaw.ca')
    expect(store.rows[1].jurisdiction_code).toBe('US-TX')
  })

  it('protects admin early-access routes without bearer auth', async () => {
    expect((await request(app).get('/api/v1/admin/lawyer-early-access')).status).toBe(401)
    expect(
      (await request(app).patch('/api/v1/admin/lawyer-early-access/00000000-0000-0000-0000-000000000001').send({ status: 'contacted' })).status,
    ).toBe(401)
    expect(
      (await request(app).delete('/api/v1/admin/lawyer-early-access/00000000-0000-0000-0000-000000000001')).status,
    ).toBe(401)
  })

  it('lists, filters, updates, and deletes early-access requests via service', async () => {
    const a = await lawyerEarlyAccessService.create({
      country: 'CA',
      name: 'Pat Lee',
      firm: 'Lee LLP',
      region: 'Alberta',
      email: 'pat@lee.ca',
    })
    await lawyerEarlyAccessService.create({
      country: 'US',
      name: 'Sam Brooks',
      firm: 'Brooks Law',
      region: 'California',
      email: 'sam@brooks.com',
    })

    expect(await lawyerEarlyAccessService.list('CA')).toHaveLength(1)
    expect(await lawyerEarlyAccessService.list('all')).toHaveLength(2)

    const updated = (await lawyerEarlyAccessService.update(a.id, { status: 'onboarded', notes: 'Signed' })) as Row
    expect(updated.status).toBe('onboarded')
    expect(updated.notes).toBe('Signed')

    await lawyerEarlyAccessService.remove(a.id)
    expect(await lawyerEarlyAccessService.list('all')).toHaveLength(1)
  })

  it('accepts fixed Add a lawyer modal payloads in lawyerSchema', () => {
    const caParsed = lawyerSchema.safeParse({
      name: 'Jordan Ellis',
      firm: 'Ellis Employment Law',
      country: 'CA',
      jurisdiction_code: 'CA-ON',
      address: '120 Adelaide St W, Suite 2200, Toronto ON M5H 1T1',
      email: 'intake@ellislaw.ca',
      phone: '(416) 555-0100',
      status: 'active',
      agreement_signed_on: '2026-10-15',
      monthly_max: 10,
      notes: 'Flat ad fee agreed',
    })
    expect(caParsed.success).toBe(true)

    const usMinimal = lawyerSchema.safeParse({
      name: 'Morgan Taylor',
      country: 'US',
      jurisdiction_code: 'US-TX',
      status: 'paused',
    })
    expect(usMinimal.success).toBe(true)
  })
})
