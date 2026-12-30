/**
 * Ops dashboard phase 1 (command-center/dashboard-phase1.html): Overview, Users, Lawyer requests,
 * Reports, Lawyers. Users are an ID, a region and an industry only: no names, emails or documents.
 */
import { db, check } from '../config/db'
import { env } from '../config/env'
import { ApiError } from '../utils/ApiError'
import { leadSummary } from './lead.service'
import { lawyerEarlyAccessService } from './lawyerEarlyAccess.service'
import { nextStepsService } from './nextSteps.service'

type CountryFilter = 'CA' | 'US' | 'all'

function monthBounds(month?: string) {
  const now = new Date()
  const [y, m] = month && /^\d{4}-\d{2}$/.test(month) ? month.split('-').map(Number) : [now.getUTCFullYear(), now.getUTCMonth() + 1]
  const start = new Date(Date.UTC(y, m - 1, 1))
  const end = new Date(Date.UTC(y, m, 1))
  const prevStart = new Date(Date.UTC(y, m - 2, 1))
  return { start: start.toISOString(), end: end.toISOString(), prevStart: prevStart.toISOString() }
}

function businessDaysSince(iso: string) {
  let d = new Date(iso)
  const now = new Date()
  let n = 0
  while (d < now) {
    d = new Date(d.getTime() + 864e5)
    const wd = d.getUTCDay()
    if (wd !== 0 && wd !== 6 && d <= now) n++
  }
  return n
}

function filterCountry<T extends { eq: (c: string, v: string) => T }>(q: T, country: CountryFilter): T {
  return country === 'all' ? q : q.eq('country', country)
}

async function fetchAll<T>(
  buildQuery: () => any,
  what: string,
  pageSize = 1000,
): Promise<T[]> {
  const out: T[] = []
  for (let offset = 0; ; offset += pageSize) {
    const batch = check(await buildQuery().range(offset, offset + pageSize - 1), what) as T[]
    out.push(...batch)
    if (!batch || batch.length < pageSize) break
  }
  return out
}

async function fetchPaymentsForCases(caseIds: string[]) {
  const uniqueIds = Array.from(new Set(caseIds.filter(Boolean)))
  if (!uniqueIds.length) return []
  const chunks: string[][] = []
  for (let i = 0; i < uniqueIds.length; i += 100) {
    chunks.push(uniqueIds.slice(i, i + 100))
  }
  const results = await Promise.all(
    chunks.map(async (chunk) =>
      check(
        await db()
          .from('payments')
          .select('id,case_id,provider,status,amount_cents,currency,raw,updated_at,created_at')
          .in('case_id', chunk),
        'payments',
      ) as any[],
    ),
  )
  return results.flat()
}

function formatMoney(cents: number, currency?: string | null): string {
  const abs = Math.abs(cents) / 100
  const num = Number.isInteger(abs)
    ? abs.toLocaleString('en-US')
    : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const sign = cents < 0 ? '-' : ''
  return `${sign}$${num}${currency ? ` ${currency}` : ''}`
}

function addCurrency(map: Record<string, number>, currency: string, delta: number) {
  if (!Number.isFinite(delta)) return
  map[currency] = (map[currency] || 0) + delta
}

const PAID_VIA: Record<string, string> = { stripe: 'Web · Stripe', apple: 'App · Apple', google: 'App · Google', mock: 'Test · mock' }
const REPORT_STATUS: Record<string, string> = { ready: 'Completed', building: 'Processing', reading: 'Processing', checking: 'Processing', paid: 'Processing', failed: 'Failed', pending_payment: 'Pending payment' }
const FAIL_REASON: Record<string, string> = {
  read_failed: 'scan unreadable',
  build_failed: 'report build failed',
  claude_failed: 'report generation failed',
  validation_failed: 'report validation failed',
  jurisdiction_not_covered: 'region not covered',
}

export function toCsv(rows: Array<Record<string, unknown>>): string {
  if (!rows.length) return ''
  const cols = Object.keys(rows[0])
  const cell = (v: unknown) => {
    const raw = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
    // Neutralize spreadsheet formula prefixes (except plain negative numbers) before CSV quoting
    const s = /^[=+\-@\t\r]/.test(raw) && !/^-\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n')
}

export const adminService = {
  async overview(country: CountryFilter, month?: string) {
    const { start, end, prevStart } = monthBounds(month)
    const startMs = new Date(start).getTime()
    const endMs = new Date(end).getTime()

    const countCases = async (build: (q: any) => any) => {
      const r = await build(filterCountry(db().from('cases').select('id', { count: 'exact', head: true }) as any, country))
      if (r.error) throw new ApiError(500, `Database error (cases count): ${r.error.message}`, undefined, false)
      return r.count || 0
    }

    const [
      freeChecks,
      freeChecksPrev,
      allTimePaidReports,
      paidWithPayments,
      refundedRows,
      pending,
      leads,
      openNew,
      failedEmailLeads,
      allFailedCases,
      lawyers,
    ] = await Promise.all([
      countCases((q) => q.gte('created_at', start).lt('created_at', end).or('paid_at.is.null,payment_provider.not.is.null')),
      countCases((q) => q.gte('created_at', prevStart).lt('created_at', start).or('paid_at.is.null,payment_provider.not.is.null')),
      countCases((q) => q.not('paid_at', 'is', null).not('payment_provider', 'is', null)),
      fetchAll<any>(
        () => filterCountry(
          db().from('cases').select('id,public_id,amount_cents,currency,status,status_detail,report_id,jurisdiction,country,payment_provider,paid_at') as any,
          country,
        )
          .gte('paid_at', start)
          .lt('paid_at', end)
          .not('payment_provider', 'is', null)
          .order('paid_at', { ascending: false })
          .order('id', { ascending: false }),
        'cases',
      ).then(async (paidRows) => ({
        paid: paidRows,
        paidCasePayments: paidRows.length ? await fetchPaymentsForCases(paidRows.map((p) => p.id)) : [],
      })),
      // Refunds processed in this month (deduplicated per case_id so cs_ + pi_ rows never double-count)
      fetchAll<any>(
        () => db()
          .from('payments')
          .select('id,case_id,amount_cents,currency,raw,updated_at,created_at,cases!inner(country,amount_cents,currency)')
          .eq('status', 'refunded')
          .order('updated_at', { ascending: false })
          .order('id', { ascending: false }),
        'payments',
      ),
      countCases((q) => q.eq('status', 'pending_payment').gte('updated_at', start).lt('updated_at', end)),
      fetchAll<any>(
        () => filterCountry(
          db().from('leads').select('id,public_id,status,created_at,region_name,jurisdiction_code,summary') as any,
          country,
        )
          .gte('created_at', start)
          .lt('created_at', end)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }),
        'leads',
      ),
      fetchAll<any>(
        () => filterCountry(
          db().from('leads').select('id,public_id,created_at,region_name,jurisdiction_code') as any,
          country,
        )
          .eq('status', 'new')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }),
        'leads',
      ),
      // Uses expression index idx_leads_email_delivery_status from migration 006
      fetchAll<any>(
        () => filterCountry(
          db().from('leads').select('id,public_id,region_name,summary') as any,
          country,
        )
          .eq('summary->email_delivery->>status', 'failed')
          .order('created_at', { ascending: false })
          .order('id', { ascending: false }),
        'leads',
      ),
      // All unresolved failed cases (not restricted to current month's paid_at)
      fetchAll<any>(
        () => filterCountry(
          db().from('cases').select('id,public_id,report_id,status,status_detail,paid_at,created_at') as any,
          country,
        )
          .eq('status', 'failed')
          .or('paid_at.is.null,payment_provider.not.is.null')
          .order('updated_at', { ascending: false })
          .order('id', { ascending: false }),
        'cases',
      ),
      fetchAll<any>(
        () => db().from('lawyers').select('id,jurisdiction_code,status').eq('status', 'active').order('id', { ascending: true }),
        'lawyers',
      ),
    ])

    const { paid, paidCasePayments } = paidWithPayments
    const discountByCase = new Map<string, number>()
    for (const pay of paidCasePayments) {
      const d = Number(pay.raw?.amount_discount)
      if (Number.isFinite(d) && d > 0) {
        discountByCase.set(pay.case_id, Math.max(discountByCase.get(pay.case_id) || 0, Math.round(d)))
      }
    }

    const grossRevenueCents: Record<string, number> = {}
    const discountCents: Record<string, number> = {}
    let promoUsedCount = 0

    for (const p of paid) {
      const cur = String(p.currency || (p.country === 'US' ? 'USD' : 'CAD')).toUpperCase()
      // cases.amount_cents already stores the actual post-promo total (e.g. 0 for $59 promo, 3900 for $20 off)
      const actualCents = typeof p.amount_cents === 'number' && Number.isFinite(p.amount_cents) ? p.amount_cents : 0
      addCurrency(grossRevenueCents, cur, actualCents)

      const disc = discountByCase.get(p.id) || 0
      if (disc > 0) {
        addCurrency(discountCents, cur, disc)
        promoUsedCount++
      } else if (p.payment_provider === 'stripe' && actualCents === 0) {
        promoUsedCount++
      }
    }

    const refundByCase = new Map<string, { cents: number; currency: string }>()
    for (const row of refundedRows) {
      const caseInfo = Array.isArray(row.cases) ? row.cases[0] : row.cases
      if (!caseInfo) continue
      if (country !== 'all' && caseInfo.country !== country) continue
      const tsStr = row.raw?.refunded_at || row.updated_at || row.created_at
      const tsMs = tsStr ? new Date(tsStr).getTime() : NaN
      if (!Number.isFinite(tsMs) || tsMs < startMs || tsMs >= endMs) continue

      const cur = String(row.currency || caseInfo.currency || (caseInfo.country === 'US' ? 'USD' : 'CAD')).toUpperCase()
      const rawRefunded = typeof row.raw?.amount_refunded_cents === 'number' && Number.isFinite(row.raw.amount_refunded_cents)
        ? row.raw.amount_refunded_cents
        : null
      const fallback = typeof row.amount_cents === 'number' && Number.isFinite(row.amount_cents)
        ? row.amount_cents
        : (typeof caseInfo.amount_cents === 'number' ? caseInfo.amount_cents : 0)
      const cents = Math.max(0, Math.round(rawRefunded ?? fallback))

      const existing = refundByCase.get(row.case_id)
      if (!existing || cents > existing.cents) {
        refundByCase.set(row.case_id, { cents, currency: cur })
      }
    }

    const refundedCents: Record<string, number> = {}
    for (const r of refundByCase.values()) {
      addCurrency(refundedCents, r.currency, r.cents)
    }
    const refunds = refundByCase.size

    const revenueCents: Record<string, number> = {}
    const allCurrencies = new Set([...Object.keys(grossRevenueCents), ...Object.keys(refundedCents)])
    for (const cur of allCurrencies) {
      revenueCents[cur] = (grossRevenueCents[cur] || 0) - (refundedCents[cur] || 0)
    }

    const statusCount = (s: string) => paid.filter((p) => (REPORT_STATUS[p.status] || p.status) === s).length
    const covered = new Set(lawyers.map((l) => l.jurisdiction_code))

    const attention: Array<{ type: string; text: string; ref?: string }> = []
    for (const l of openNew) {
      const days = businessDaysSince(l.created_at)
      if (days >= 2) attention.push({ type: 'lead_not_sent', ref: l.public_id, text: `${l.public_id} not sent yet · ${days} business days old. Promise is 3 business days.` })
    }
    for (const l of failedEmailLeads) {
      attention.push({
        type: 'lead_email_failed',
        ref: l.public_id,
        text: `${l.public_id} confirmation email failed (${l.region_name || 'unknown region'}).`,
      })
    }
    for (const f of allFailedCases) {
      const label = f.report_id || f.public_id || 'Report'
      const reason = FAIL_REASON[f.status_detail] || f.status_detail || 'unknown error'
      attention.push({
        type: 'report_failed',
        ref: f.report_id || f.id,
        text: `${label} failed · ${reason}.${f.paid_at ? ' Email the person.' : ''}`,
      })
    }
    for (const region of Array.from(new Set(openNew.map((l) => l.jurisdiction_code).filter(Boolean)))) {
      if (!covered.has(region)) attention.push({ type: 'no_lawyer', ref: region, text: `No lawyer listed for ${openNew.find((l) => l.jurisdiction_code === region)?.region_name || region} yet. Requests from there wait until you add one.` })
    }

    return {
      month: start.slice(0, 7),
      country,
      kpis: {
        freeChecks,
        freeChecksChangePct: freeChecksPrev ? Math.round(((freeChecks - freeChecksPrev) / freeChecksPrev) * 100) : null,
        reportsBought: paid.length,
        allTimePaidReports,
        conversionPct: freeChecks ? Math.round((paid.length / freeChecks) * 100) : 0,
        revenueCents,
        grossRevenueCents,
        refundedCents,
        discountCents,
        promoUsedCount,
        refunds,
        lawyerRequests: leads.length,
        lawyerRequestsNotSent: leads.filter((l) => l.status === 'new').length,
        openLawyerRequests: openNew.length,
        sentToLawyer: leads.filter((l) => l.status !== 'new').length,
        failedReportsCount: allFailedCases.length,
      },
      reportStatus: {
        completed: statusCount('Completed'),
        processing: statusCount('Processing'),
        failed: statusCount('Failed'),
        pendingPayment: pending,
      },
      needsAttention: attention,
    }
  },

  async users(country: CountryFilter, limit = 200, offset = 0) {
    const rows = check(await filterCountry(db().from('cases').select('id,public_id,jurisdiction,country,industry,free_result,paid_at,created_at') as any, country).order('created_at', { ascending: false }).range(offset, offset + limit - 1), 'cases') as any[]
    const ids = rows.map((r) => r.id)
    const leadCases = new Set(ids.length ? ((await db().from('leads').select('case_id').in('case_id', ids)).data || []).map((l: any) => l.case_id) : [])
    return rows.map((r) => ({
      userId: r.public_id, region: r.jurisdiction?.name || r.country, industry: r.industry || null,
      freeCheck: r.free_result ? 'Done' : '—', report: r.paid_at ? 'Bought' : '—', lawyerRequest: leadCases.has(r.id) ? 'Yes' : '—', date: r.created_at,
    }))
  },

  async leads(
    country: CountryFilter,
    filters?: {
      status?: string
      enquiryType?: string
      search?: string
      region?: string
      limit?: number
      offset?: number
    }
  ) {
    const status = typeof filters === 'string' ? filters : filters?.status
    const enquiryType = typeof filters === 'object' ? filters?.enquiryType : undefined
    const search = typeof filters === 'object' ? filters?.search?.trim().toLowerCase() : undefined
    const region = typeof filters === 'object' ? filters?.region : undefined
    const limit = typeof filters === 'object' && filters?.limit ? filters.limit : 500
    const offset = typeof filters === 'object' && filters?.offset ? filters.offset : 0

    let q = filterCountry(db().from('leads').select('*, lawyers(name, firm)') as any, country)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit - 1)

    if (status) q = q.eq('status', status)
    if (region && region !== 'all') q = q.eq('region_name', region)

    const rows = check(await q, 'leads') as any[]
    let mapped = rows.map((l) => {
      const eType = l.enquiry_type || l.summary?.enquiry_type || 'ask_lawyer'
      const sPage = l.source_page || l.summary?.source_page || null
      const cStatus = l.consent !== undefined && l.consent !== null ? l.consent : (l.summary?.consent !== undefined ? l.summary.consent : true)
      return {
        id: l.id,
        request: l.public_id,
        caseId: l.case_id,
        region: l.region_name,
        country: l.country,
        jurisdictionCode: l.jurisdiction_code,
        name: l.name,
        email: l.email,
        phone: l.phone,
        bestTime: l.best_time,
        enquiryType: eType,
        sourcePage: sPage,
        consent: cStatus,
        status: l.status,
        lawyerId: l.lawyer_id,
        lawyer: l.lawyers ? `${l.lawyers.name}${l.lawyers.firm ? ' · ' + l.lawyers.firm : ''}` : null,
        dateSent: l.sent_at,
        how: l.sent_how,
        by: l.sent_by,
        whatWeSent: 'Summary · no documents',
        summary: l.summary,
        notes: l.notes,
        createdAt: l.created_at,
      }
    })

    if (enquiryType && enquiryType !== 'all') {
      mapped = mapped.filter((r) => r.enquiryType === enquiryType)
    }

    if (search) {
      mapped = mapped.filter(
        (r) =>
          (r.email && r.email.toLowerCase().includes(search)) ||
          (r.name && r.name.toLowerCase().includes(search)) ||
          (r.request && r.request.toLowerCase().includes(search)) ||
          (r.region && r.region.toLowerCase().includes(search))
      )
    }

    return mapped
  },

  async updateLead(id: string, patch: { status?: string; lawyerId?: string | null; sentHow?: string; sentBy?: string; notes?: string }) {
    const cur = check(await db().from('leads').select('*').eq('id', id).single(), 'Lead') as any
    const upd: Record<string, unknown> = {}
    if (patch.status) {
      upd.status = patch.status
      if (['sent', 'call_happened', 'retained'].includes(patch.status) && !cur.sent_at) upd.sent_at = new Date().toISOString()
      if (['retained', 'closed_no_response'].includes(patch.status)) {
        const closed = new Date()
        upd.closed_at = closed.toISOString()
        upd.delete_after = new Date(new Date(closed).setMonth(closed.getMonth() + env.RETENTION_LEADS_MONTHS)).toISOString()
      }
    }
    if (patch.lawyerId !== undefined) upd.lawyer_id = patch.lawyerId
    if (patch.sentHow !== undefined) upd.sent_how = patch.sentHow
    if (patch.sentBy !== undefined) upd.sent_by = patch.sentBy
    if (patch.notes !== undefined) upd.notes = patch.notes
    return check(await db().from('leads').update(upd).eq('id', id).select('*').single(), 'Lead')
  },

  async reports(country: CountryFilter) {
    const rows = await fetchAll<any>(
      () => filterCountry(
        db().from('cases').select('id,public_id,report_id,jurisdiction,country,status,status_detail,payment_provider,amount_cents,currency,paid_at') as any,
        country,
      )
        .not('paid_at', 'is', null)
        .not('payment_provider', 'is', null)
        .order('paid_at', { ascending: false })
        .order('id', { ascending: false }),
      'cases',
    )

    const payments = rows.length ? await fetchPaymentsForCases(rows.map((r) => r.id)) : []
    const discountByCase = new Map<string, number>()
    const refundByCase = new Map<string, number>()

    for (const pay of payments) {
      const d = Number(pay.raw?.amount_discount)
      if (Number.isFinite(d) && d > 0) {
        discountByCase.set(pay.case_id, Math.max(discountByCase.get(pay.case_id) || 0, Math.round(d)))
      }
      if (pay.status === 'refunded') {
        const rawRefunded = typeof pay.raw?.amount_refunded_cents === 'number' && Number.isFinite(pay.raw.amount_refunded_cents)
          ? pay.raw.amount_refunded_cents
          : (typeof pay.amount_cents === 'number' ? pay.amount_cents : 0)
        const ref = Math.max(0, Math.round(rawRefunded))
        refundByCase.set(pay.case_id, Math.max(refundByCase.get(pay.case_id) || 0, ref))
      }
    }

    return rows.map((r) => {
      const cur = String(r.currency || (r.country === 'US' ? 'USD' : 'CAD')).toUpperCase()
      const amountCents = typeof r.amount_cents === 'number' && Number.isFinite(r.amount_cents) ? r.amount_cents : null
      const disc = discountByCase.get(r.id) || 0
      const refCents = refundByCase.get(r.id)
      const isRefunded = refCents !== undefined
      const baseStatus = (REPORT_STATUS[r.status] || r.status) +
        (r.status === 'failed' && r.status_detail ? ` · ${FAIL_REASON[r.status_detail] || r.status_detail}` : '')
      return {
        caseId: r.id,
        reportId: r.report_id || '—',
        user: r.public_id,
        region: r.jurisdiction?.name || null,
        status: isRefunded ? `${baseStatus} · Refunded` : baseStatus,
        statusDetail: r.status_detail || null,
        paidVia: PAID_VIA[r.payment_provider] || r.payment_provider,
        amountCents,
        currency: cur,
        discountCents: disc,
        refunded: isRefunded,
        refundedCents: refCents ?? 0,
        amount: amountCents != null ? formatMoney(amountCents, cur) : null,
        date: r.paid_at,
      }
    })
  },

  async leadsAll(country: CountryFilter = 'all') {
    const rows = await fetchAll<any>(
      () => filterCountry(db().from('leads').select('*, lawyers(name, firm)') as any, country)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false }),
      'leads',
    )
    return rows.map((l) => {
      const eType = l.enquiry_type || l.summary?.enquiry_type || 'ask_lawyer'
      const sPage = l.source_page || l.summary?.source_page || null
      const cStatus = l.consent !== undefined && l.consent !== null ? l.consent : (l.summary?.consent !== undefined ? l.summary.consent : true)
      return {
        id: l.id,
        request: l.public_id,
        caseId: l.case_id,
        region: l.region_name,
        country: l.country,
        jurisdictionCode: l.jurisdiction_code,
        name: l.name,
        email: l.email,
        phone: l.phone,
        bestTime: l.best_time,
        enquiryType: eType,
        sourcePage: sPage,
        consent: cStatus,
        status: l.status,
        lawyerId: l.lawyer_id,
        lawyer: l.lawyers ? `${l.lawyers.name}${l.lawyers.firm ? ' · ' + l.lawyers.firm : ''}` : null,
        dateSent: l.sent_at,
        how: l.sent_how,
        by: l.sent_by,
        whatWeSent: 'Summary · no documents',
        summary: l.summary,
        notes: l.notes,
        createdAt: l.created_at,
      }
    })
  },

  /** Single-request admin bootstrap: verifies auth once and runs all queries in parallel. */
  async bootstrap(country: CountryFilter, month?: string, includeShared = true) {
    const countryPromise = Promise.all([
      this.overview(country, month),
      this.users(country, 200, 0),
      this.reports(country),
    ])

    if (!includeShared) {
      const [overview, users, reports] = await countryPromise
      return { country, overview, users, reports }
    }

    const [
      [overview, users, reports],
      leads,
      lawyers,
      earlyAccessResult,
      nextStepsResult,
    ] = await Promise.all([
      countryPromise,
      this.leadsAll('all'),
      this.lawyers(),
      lawyerEarlyAccessService
        .list('all', { limit: 1000 })
        .then((data) => ({ data, error: null as string | null }))
        .catch((err: unknown) => ({
          data: [] as Array<Record<string, unknown>>,
          error: err instanceof Error ? err.message : 'Failed to load early access requests.',
        })),
      nextStepsService
        .stats()
        .then((data) => ({ data, error: null as string | null }))
        .catch((err: unknown) => ({
          data: null,
          error: err instanceof Error ? err.message : 'Could not load the Next steps counts.',
        })),
    ])

    return {
      country,
      overview,
      users,
      reports,
      leads,
      lawyers,
      lawyerEarlyAccess: earlyAccessResult.data,
      lawyerEarlyAccessError: earlyAccessResult.error,
      nextSteps: nextStepsResult.data,
      nextStepsError: nextStepsResult.error,
    }
  },

  async caseDetail(id: string) {
    const [caseRes, callsRes, paymentsRes] = await Promise.all([
      db().from('cases').select('*').eq('id', id).single(),
      db().from('ai_calls').select('call,model,status,input_tokens,output_tokens,duration_ms,error,created_at').eq('case_id', id).order('created_at', { ascending: false }).limit(50),
      db().from('payments').select('provider,provider_ref,status,amount_cents,currency,created_at').eq('case_id', id),
    ])
    const c = check(caseRes, 'Case') as any
    const calls = check(callsRes, 'ai_calls')
    const payments = check(paymentsRes, 'payments')
    const { token_hashes, email, consent, ...safe } = c
    void token_hashes; void consent
    return { case: { ...safe, email_on_file: !!email }, aiCalls: calls, payments, leadSummary: leadSummary(c) }
  },

  // ---- lawyers
  async lawyers() {
    const [rowsRes, sent] = await Promise.all([
      db().from('lawyers').select('*').order('created_at', { ascending: true }),
      fetchAll<any>(
        () => db().from('leads').select('id,lawyer_id,sent_at').not('lawyer_id', 'is', null).gte('sent_at', monthBounds().start).order('id', { ascending: true }),
        'leads',
      ),
    ])
    const rows = check(rowsRes, 'lawyers') as any[]
    return rows.map((l) => ({ ...l, sentThisMonth: sent.filter((s) => s.lawyer_id === l.id).length }))
  },
  async createLawyer(input: Record<string, unknown>) {
    return check(await db().from('lawyers').insert(input).select('*').single(), 'lawyer')
  },
  async updateLawyer(id: string, input: Record<string, unknown>) {
    return check(await db().from('lawyers').update(input).eq('id', id).select('*').single(), 'Lawyer')
  },
  async deleteLawyer(id: string) {
    const r = await db().from('lawyers').delete().eq('id', id)
    if (r.error) throw new ApiError(500, r.error.message)
  },
}
