/**
 * Admin API client for operations dashboard
 * Requires an authenticated user with profiles.role = 'ADMIN'
 */
import { createClient } from '@/lib/supabase/client'
import { FAIREXIT_API_URL } from '@/lib/api/fairexit'

export interface AdminKpis {
  freeChecks: number
  freeChecksChangePct: number | null
  reportsBought: number
  allTimePaidReports?: number
  conversionPct: number
  revenueCents: Record<string, number>
  grossRevenueCents?: Record<string, number>
  refundedCents?: Record<string, number>
  discountCents?: Record<string, number>
  promoUsedCount?: number
  refunds: number
  lawyerRequests: number
  lawyerRequestsNotSent: number
  openLawyerRequests?: number
  sentToLawyer: number
  failedReportsCount?: number
}

export interface AdminReportStatus {
  completed: number
  processing: number
  failed: number
  pendingPayment: number
}

export interface AdminAttentionItem {
  type: string
  text: string
  ref?: string
}

export interface AdminOverviewResponse {
  month: string
  country: 'CA' | 'US' | 'all'
  kpis: AdminKpis
  reportStatus: AdminReportStatus
  needsAttention: AdminAttentionItem[]
}

export interface AdminUserRecord {
  userId: string
  region: string
  industry: string | null
  freeCheck: string
  report: string
  lawyerRequest: string
  date: string
}

export interface AdminLeadRecord {
  id: string
  request: string
  caseId: string | null
  region: string
  country: 'CA' | 'US'
  jurisdictionCode?: string | null
  name: string | null
  email: string
  phone: string | null
  bestTime: string | null
  enquiryType: string
  sourcePage: string | null
  consent: boolean
  status: 'new' | 'sent' | 'call_happened' | 'retained' | 'closed_no_response'
  lawyerId: string | null
  lawyer: string | null
  dateSent: string | null
  how: string | null
  by: string | null
  whatWeSent: string
  summary: Record<string, unknown>
  notes: string | null
  createdAt: string
}

export interface AdminReportRecord {
  caseId: string
  reportId: string
  user: string
  region: string | null
  status: string
  statusDetail?: string | null
  paidVia: string
  amountCents?: number | null
  currency?: string | null
  discountCents?: number
  refunded?: boolean
  refundedCents?: number
  amount: string | null
  date: string | null
}

export type LawyerStatus = 'active' | 'paused' | 'inactive'

export interface AdminLawyerRecord {
  id: string
  name: string
  firm: string | null
  contact_name: string | null
  address: string | null
  jurisdiction_code: string
  country: 'CA' | 'US'
  email: string | null
  phone: string | null
  status: LawyerStatus
  agreement_signed_on: string | null
  monthly_max: number | null
  notes: string | null
  sentThisMonth: number
  created_at: string
  updated_at?: string
}

export interface AdminLawyerInput {
  name: string
  firm?: string
  contact_name?: string
  address?: string
  jurisdiction_code: string
  country: 'CA' | 'US'
  email?: string
  phone?: string
  status?: LawyerStatus
  agreement_signed_on?: string
  monthly_max?: number
  notes?: string
}

export type LawyerEarlyAccessStatus = 'new' | 'contacted' | 'onboarded' | 'declined'

export interface AdminLawyerEarlyAccessRecord {
  id: string
  country: 'CA' | 'US'
  name: string
  firm: string
  region: string
  jurisdiction_code: string | null
  email: string
  status: LawyerEarlyAccessStatus
  notes: string | null
  created_at: string
  updated_at?: string
}

export function formatCentsValue(cents: number, currency?: string): string {
  const abs = Math.abs(cents) / 100
  const formatted = Number.isInteger(abs)
    ? abs.toLocaleString('en-US')
    : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  const sign = cents < 0 ? '-' : ''
  return `${sign}$${formatted}${currency ? ` ${currency}` : ''}`
}

export function getRevenueEntries(map?: Record<string, number> | null): Array<{ currency: string; formatted: string; cents: number }> {
  if (!map) return []
  return Object.entries(map)
    .filter(([, v]) => Number.isFinite(v))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, cents]) => ({
      currency,
      cents,
      formatted: formatCentsValue(cents),
    }))
}

export function formatRevenueMap(map?: Record<string, number> | null, emptyLabel = '$0'): string {
  if (!map) return emptyLabel
  const entries = Object.entries(map).filter(([, v]) => Number.isFinite(v))
  if (entries.length === 0) return emptyLabel
  entries.sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 1) {
    const [cur, cents] = entries[0]
    return formatCentsValue(cents, cur)
  }
  return entries.map(([cur, cents]) => formatCentsValue(cents, cur)).join(' · ')
}

export function formatLawyerOption(name: string, firm?: string | null): string {
  const cleanFirm = (firm || '').trim()
  return cleanFirm ? `${name} · ${cleanFirm}` : name
}

export function formatEnquiryTypeLabel(type?: string | null): string {
  if (type === '3_point_checklist') return '3-Point Checklist'
  if (type === 'lawyer_request_page') return 'Lawyer Request Page'
  return 'Ask a Lawyer'
}

export function sanitizeCsvCell(val: string | number | boolean | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val)
  const neutralized =
    /^[=+\-@\t\r]/.test(raw) && !/^-\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw
  return `"${neutralized.replace(/"/g, '""')}"`
}

export function buildSafeCsv(
  headers: string[],
  rows: (string | number | boolean | null | undefined)[][],
): string {
  return [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
  ].join('\n')
}

export interface AdminNextStepsStats {
  totalSignups: number
  signupsLast30Days: number
  totalClicks: number
  byService: Record<string, number>
  byRegion: Record<string, number>
  byCountry: Record<string, number>
  bySource: Record<string, number>
  clicksBySource: Record<string, number>
}

export interface AdminBootstrapResponse {
  country: 'CA' | 'US' | 'all'
  overview: AdminOverviewResponse
  users: AdminUserRecord[]
  reports: AdminReportRecord[]
  leads?: AdminLeadRecord[]
  lawyers?: AdminLawyerRecord[]
  lawyerEarlyAccess?: AdminLawyerEarlyAccessRecord[]
  lawyerEarlyAccessError?: string | null
  nextSteps?: AdminNextStepsStats | null
  nextStepsError?: string | null
}

async function adminRequest<T>(
  endpoint: string,
  options: RequestInit & { accessToken?: string } = {},
): Promise<T> {
  const { accessToken, ...fetchOptions } = options
  let token: string | undefined = accessToken
  if (!token && typeof window !== 'undefined') {
    try {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()
      token = session?.access_token
    } catch (e) {
      console.warn('Failed to get Supabase session for admin request:', e)
    }
  }

  const headers = new Headers(fetchOptions.headers)
  if (!headers.has('Content-Type') && !(fetchOptions.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const base = FAIREXIT_API_URL.replace(/\/$/, '')
  const response = await fetch(`${base}${endpoint}`, {
    ...fetchOptions,
    headers,
    cache: 'no-store',
  })

  let json: { success?: boolean; message?: string; data?: T }
  try {
    json = (await response.json()) as { success?: boolean; message?: string; data?: T }
  } catch {
    throw new Error(`Admin endpoint returned invalid response (${response.status})`)
  }

  if (!response.ok || json.success === false) {
    const errorMsg = json.message || `Request failed with status ${response.status}`
    const error = new Error(errorMsg) as Error & { status: number }
    error.status = response.status
    throw error
  }

  return (json.data !== undefined ? json.data : json) as T
}

export const adminApi = {
  /** Single-request admin load: verifies auth once and fetches all admin data in parallel. */
  async getBootstrap(
    country: 'CA' | 'US' | 'all' = 'all',
    opts: { includeShared?: boolean; month?: string; accessToken?: string } = {},
  ): Promise<AdminBootstrapResponse> {
    const query = new URLSearchParams({
      country,
      includeShared: opts.includeShared === false ? '0' : '1',
    })
    if (opts.month) query.set('month', opts.month)
    return adminRequest<AdminBootstrapResponse>(`/admin/bootstrap?${query.toString()}`, {
      accessToken: opts.accessToken,
    })
  },

  /** "Next steps" early-interest counts: sign-ups by service, region and source, plus button clicks. */
  async getNextSteps(): Promise<AdminNextStepsStats> {
    return adminRequest<AdminNextStepsStats>('/admin/next-steps')
  },

  async getOverview(country: 'CA' | 'US' | 'all' = 'all', month?: string): Promise<AdminOverviewResponse> {
    const query = new URLSearchParams({ country })
    if (month) query.set('month', month)
    return adminRequest<AdminOverviewResponse>(`/admin/overview?${query.toString()}`)
  },

  async getUsers(country: 'CA' | 'US' | 'all' = 'all', limit = 200, offset = 0): Promise<AdminUserRecord[]> {
    return adminRequest<AdminUserRecord[]>(`/admin/users?country=${country}&limit=${limit}&offset=${offset}`)
  },

  async getLeads(
    country: 'CA' | 'US' | 'all' = 'all',
    filters: {
      status?: string
      enquiryType?: string
      search?: string
      region?: string
      limit?: number
      offset?: number
    } = {}
  ): Promise<AdminLeadRecord[]> {
    const buildQuery = (limit: number, offset: number) => {
      const query = new URLSearchParams({ country })
      if (filters.status && filters.status !== 'all') query.set('status', filters.status)
      if (filters.enquiryType && filters.enquiryType !== 'all') query.set('enquiryType', filters.enquiryType)
      if (filters.search) query.set('search', filters.search)
      if (filters.region && filters.region !== 'all') query.set('region', filters.region)
      query.set('limit', String(limit))
      query.set('offset', String(offset))
      return query.toString()
    }

    if (filters.limit !== undefined) {
      return adminRequest<AdminLeadRecord[]>(`/admin/leads?${buildQuery(filters.limit, filters.offset || 0)}`)
    }

    // Load all leads in chunks of 1000 so search, filters, pagination, and CSV export aren't capped at 200.
    const pageSize = 1000
    const all: AdminLeadRecord[] = []
    for (let offset = filters.offset || 0; ; offset += pageSize) {
      const batch = await adminRequest<AdminLeadRecord[]>(`/admin/leads?${buildQuery(pageSize, offset)}`)
      all.push(...batch)
      if (batch.length < pageSize) break
    }
    return all
  },

  async updateLead(
    id: string,
    patch: {
      status?: string
      lawyerId?: string | null
      sentHow?: string
      sentBy?: string
      notes?: string
    }
  ): Promise<AdminLeadRecord> {
    return adminRequest<AdminLeadRecord>(`/admin/leads/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  },

  async getReports(country: 'CA' | 'US' | 'all' = 'all'): Promise<AdminReportRecord[]> {
    return adminRequest<AdminReportRecord[]>(`/admin/reports?country=${country}`)
  },

  async getLawyers(): Promise<AdminLawyerRecord[]> {
    return adminRequest<AdminLawyerRecord[]>('/admin/lawyers')
  },

  async createLawyer(data: AdminLawyerInput): Promise<AdminLawyerRecord> {
    return adminRequest<AdminLawyerRecord>('/admin/lawyers', {
      method: 'POST',
      body: JSON.stringify(data),
    })
  },

  async updateLawyer(id: string, data: Partial<AdminLawyerInput>): Promise<AdminLawyerRecord> {
    return adminRequest<AdminLawyerRecord>(`/admin/lawyers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    })
  },

  async deleteLawyer(id: string): Promise<{ deleted: boolean }> {
    return adminRequest<{ deleted: boolean }>(`/admin/lawyers/${id}`, {
      method: 'DELETE',
    })
  },

  async getLawyerEarlyAccess(country: 'CA' | 'US' | 'all' = 'all'): Promise<AdminLawyerEarlyAccessRecord[]> {
    return adminRequest<AdminLawyerEarlyAccessRecord[]>(`/admin/lawyer-early-access?country=${country}`)
  },

  async updateLawyerEarlyAccess(
    id: string,
    patch: { status?: LawyerEarlyAccessStatus; notes?: string | null },
  ): Promise<AdminLawyerEarlyAccessRecord> {
    return adminRequest<AdminLawyerEarlyAccessRecord>(`/admin/lawyer-early-access/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
  },

  async deleteLawyerEarlyAccess(id: string): Promise<{ deleted: boolean }> {
    return adminRequest<{ deleted: boolean }>(`/admin/lawyer-early-access/${id}`, {
      method: 'DELETE',
    })
  },
}

