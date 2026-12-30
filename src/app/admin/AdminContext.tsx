'use client'

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import {
  adminApi,
  buildSafeCsv,
  formatLawyerOption,
  AdminBootstrapResponse,
  AdminOverviewResponse,
  AdminUserRecord,
  AdminLeadRecord,
  AdminReportRecord,
  AdminLawyerRecord,
  AdminLawyerInput,
  AdminLawyerEarlyAccessRecord,
  AdminNextStepsStats,
  LawyerEarlyAccessStatus,
} from '@/lib/api/admin'
import { createClient } from '@/lib/supabase/client'

export type RegionFilter = 'both' | 'ca' | 'us'
type CountryParam = 'CA' | 'US' | 'all'

export interface LawyerRequestRecord extends AdminLeadRecord {
  daysAgo: string
}

export type UserRecord = AdminUserRecord
export type ReportRecord = AdminReportRecord
export type LawyerRecord = AdminLawyerRecord
export type LawyerEarlyAccessRecord = AdminLawyerEarlyAccessRecord

export type AddLawyerPrefill = Partial<AdminLawyerInput> & {
  earlyAccessId?: string
}

interface CountryCacheEntry {
  overview: AdminOverviewResponse
  users: UserRecord[]
  reports: ReportRecord[]
  fetchedAt: number
}

interface SharedCacheEntry {
  leads: LawyerRequestRecord[]
  lawyers: LawyerRecord[]
  lawyerEarlyAccess: LawyerEarlyAccessRecord[]
  lawyerEarlyAccessError: string | null
  nextSteps: AdminNextStepsStats | null
  nextStepsError: string | null
  fetchedAt: number
}

const ADMIN_CACHE_TTL_MS = 120_000

interface AdminContextType {
  regionFilter: RegionFilter
  setRegionFilter: (filter: RegionFilter) => void
  overview: AdminOverviewResponse | null
  users: UserRecord[]
  lawyerRequests: LawyerRequestRecord[]
  reports: ReportRecord[]
  lawyers: LawyerRecord[]
  lawyerEarlyAccess: LawyerEarlyAccessRecord[]
  lawyerEarlyAccessError: string | null
  nextSteps: AdminNextStepsStats | null
  nextStepsError: string | null
  openLawyerRequestsCount: number
  loading: boolean
  error: string | null
  authError: 'unauthorized' | 'forbidden' | null
  currentUserEmail: string | null
  signOut: () => Promise<void>
  refreshData: () => Promise<void>
  toastMessage: string | null
  showToast: (msg: string) => void
  summaryModalReq: LawyerRequestRecord | null
  setSummaryModalReq: (req: LawyerRequestRecord | null) => void
  addLawyerModalOpen: boolean
  setAddLawyerModalOpen: (open: boolean) => void
  lawyerModalPrefill: AddLawyerPrefill | null
  openAddLawyerModal: (prefill?: AddLawyerPrefill | null) => void
  handleStatusChange: (id: string, newStatus: string) => Promise<void>
  handleLawyerChange: (id: string, newLawyer: string) => Promise<void>
  handleNoteChange: (id: string, newNote: string, flush?: boolean) => void
  handleAddLawyer: (newLawyer: AdminLawyerInput, earlyAccessId?: string) => Promise<void>
  handleEarlyAccessStatusChange: (id: string, newStatus: LawyerEarlyAccessStatus) => Promise<void>
  handleExportCSV: (filename: string, headers: string[], rows: (string | number | boolean | null | undefined)[][]) => void
  handleExportPDF: () => void
}

const AdminContext = createContext<AdminContextType | null>(null)

function formatDaysAgo(isoDate: string): string {
  try {
    const diffMs = Date.now() - new Date(isoDate).getTime()
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
    if (diffHours < 1) return 'Just now'
    if (diffHours < 24) return 'Today'
    const diffDays = Math.floor(diffHours / 24)
    if (diffDays === 1) return 'Yesterday'
    return `${diffDays} days ago`
  } catch {
    return '—'
  }
}

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const [regionFilter, setRegionFilter] = useState<RegionFilter>('both')
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null)
  const [users, setUsers] = useState<UserRecord[]>([])
  const [lawyerRequests, setLawyerRequests] = useState<LawyerRequestRecord[]>([])
  const [reports, setReports] = useState<ReportRecord[]>([])
  const [lawyers, setLawyers] = useState<LawyerRecord[]>([])
  const [lawyerEarlyAccess, setLawyerEarlyAccess] = useState<LawyerEarlyAccessRecord[]>([])
  const [lawyerEarlyAccessError, setLawyerEarlyAccessError] = useState<string | null>(null)
  const [nextSteps, setNextSteps] = useState<AdminNextStepsStats | null>(null)
  const [nextStepsError, setNextStepsError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [authError, setAuthError] = useState<'unauthorized' | 'forbidden' | null>(null)
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null)

  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const [summaryModalReq, setSummaryModalReq] = useState<LawyerRequestRecord | null>(null)
  const [addLawyerModalOpen, setAddLawyerModalOpenState] = useState(false)
  const [lawyerModalPrefill, setLawyerModalPrefill] = useState<AddLawyerPrefill | null>(null)

  const noteTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())
  const noteSeqRef = useRef<Map<string, number>>(new Map())
  const noteSavedRef = useRef<Map<string, string>>(new Map())
  const countryCacheRef = useRef<Map<CountryParam, CountryCacheEntry>>(new Map())
  const sharedCacheRef = useRef<SharedCacheEntry | null>(null)
  const inFlightRef = useRef<Map<string, Promise<AdminBootstrapResponse>>>(new Map())

  useEffect(() => {
    const timers = noteTimersRef.current
    return () => {
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const setAddLawyerModalOpen = useCallback((open: boolean) => {
    setAddLawyerModalOpenState(open)
    if (!open) setLawyerModalPrefill(null)
  }, [])

  const openAddLawyerModal = useCallback((prefill: AddLawyerPrefill | null = null) => {
    setLawyerModalPrefill(prefill)
    setAddLawyerModalOpenState(true)
  }, [])

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg)
    setTimeout(() => {
      setToastMessage(null)
    }, 3200)
  }, [])

  const countryParam: CountryParam = regionFilter === 'ca' ? 'CA' : regionFilter === 'us' ? 'US' : 'all'

  const fetchData = useCallback(
    async (opts: { force?: boolean } = {}) => {
      const force = opts.force === true
      const now = Date.now()
      const cachedCountry = !force ? countryCacheRef.current.get(countryParam) : undefined
      const cachedShared = !force ? sharedCacheRef.current : null
      const countryFresh = Boolean(cachedCountry && now - cachedCountry.fetchedAt < ADMIN_CACHE_TTL_MS)
      const sharedFresh = Boolean(cachedShared && now - cachedShared.fetchedAt < ADMIN_CACHE_TTL_MS)

      // Fast path: serve immediately from in-memory cache (0 network calls).
      if (countryFresh && sharedFresh && cachedCountry && cachedShared) {
        setOverview(cachedCountry.overview)
        setUsers(cachedCountry.users)
        setReports(cachedCountry.reports)
        setLawyerRequests(cachedShared.leads)
        setLawyers(cachedShared.lawyers)
        setLawyerEarlyAccess(cachedShared.lawyerEarlyAccess)
        setLawyerEarlyAccessError(cachedShared.lawyerEarlyAccessError)
        setNextSteps(cachedShared.nextSteps)
        setNextStepsError(cachedShared.nextStepsError)
        setError(null)
        setAuthError(null)
        setLoading(false)
        return
      }

      if (force) {
        countryCacheRef.current.clear()
        sharedCacheRef.current = null
      }

      setLoading(true)
      setError(null)

      // Check Supabase session once and reuse access_token for the single bootstrap request.
      let accessToken: string | undefined
      try {
        const supabase = createClient()
        const { data: { session } } = await supabase.auth.getSession()
        if (session?.user && session.access_token) {
          accessToken = session.access_token
          setCurrentUserEmail(session.user.email || null)
        } else {
          setCurrentUserEmail(null)
        }
      } catch {
        // ignore
      }

      if (!accessToken) {
        setAuthError('unauthorized')
        setLoading(false)
        return
      }

      const includeShared = force || !sharedFresh
      const reqKey = `${countryParam}:${includeShared ? '1' : '0'}`

      try {
        let pending = inFlightRef.current.get(reqKey)
        if (!pending) {
          pending = adminApi.getBootstrap(countryParam, { includeShared, accessToken })
          inFlightRef.current.set(reqKey, pending)
          pending
            .finally(() => {
              if (inFlightRef.current.get(reqKey) === pending) {
                inFlightRef.current.delete(reqKey)
              }
            })
            .catch(() => undefined)
        }

        const data = await pending
        const fetchedAt = Date.now()

        const countryEntry: CountryCacheEntry = {
          overview: data.overview,
          users: data.users || [],
          reports: data.reports || [],
          fetchedAt,
        }
        countryCacheRef.current.set(countryParam, countryEntry)
        setOverview(countryEntry.overview)
        setUsers(countryEntry.users)
        setReports(countryEntry.reports)

        if (includeShared && data.leads) {
          const mappedLeads = data.leads.map((l) => ({
            ...l,
            daysAgo: formatDaysAgo(l.createdAt),
          }))
          noteSavedRef.current = new Map(mappedLeads.map((l) => [l.id, l.notes || '']))
          const sharedEntry: SharedCacheEntry = {
            leads: mappedLeads,
            lawyers: data.lawyers || [],
            lawyerEarlyAccess: data.lawyerEarlyAccess || [],
            lawyerEarlyAccessError: data.lawyerEarlyAccessError || null,
            nextSteps: data.nextSteps ?? null,
            nextStepsError: data.nextStepsError || null,
            fetchedAt,
          }
          sharedCacheRef.current = sharedEntry
          setLawyerRequests(sharedEntry.leads)
          setLawyers(sharedEntry.lawyers)
          setLawyerEarlyAccess(sharedEntry.lawyerEarlyAccess)
          setLawyerEarlyAccessError(sharedEntry.lawyerEarlyAccessError)
          setNextSteps(sharedEntry.nextSteps)
          setNextStepsError(sharedEntry.nextStepsError)
        }

        setAuthError(null)
        setError(null)
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status
        const msg = err instanceof Error ? err.message : 'Failed to connect to admin services.'
        if (status === 403 || msg.includes('Admins only')) {
          setAuthError('forbidden')
          setError(null)
        } else if (status === 401 || msg.includes('Sign in')) {
          setAuthError('unauthorized')
          setError(null)
        } else {
          setAuthError(null)
          setError(`Could not load latest data (${msg})`)
        }
      } finally {
        setLoading(false)
      }
    },
    [countryParam],
  )

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  const refreshData = useCallback(() => fetchData({ force: true }), [fetchData])

  const signOut = useCallback(async () => {
    countryCacheRef.current.clear()
    sharedCacheRef.current = null
    try {
      const supabase = createClient()
      await supabase.auth.signOut()
    } catch {
      // ignore
    } finally {
      window.location.href = '/login?redirectTo=/admin/overview'
    }
  }, [])

  const syncSharedCache = useCallback((updater: (prev: SharedCacheEntry) => SharedCacheEntry) => {
    if (sharedCacheRef.current) {
      sharedCacheRef.current = updater(sharedCacheRef.current)
    }
  }, [])

  const refreshSummary = useCallback(async () => {
    countryCacheRef.current.clear()
    const [ovData, lawyersData] = await Promise.all([
      adminApi.getOverview(countryParam).catch(() => null),
      adminApi.getLawyers().catch(() => null),
    ])
    if (ovData) setOverview(ovData)
    if (lawyersData) {
      setLawyers(lawyersData)
      syncSharedCache((prev) => ({ ...prev, lawyers: lawyersData, fetchedAt: Date.now() }))
    }
  }, [countryParam, syncSharedCache])

  const handleStatusChange = async (id: string, newStatus: string) => {
    try {
      setLawyerRequests((prev) => {
        const next = prev.map((req) => (req.id === id ? { ...req, status: newStatus as any } : req))
        syncSharedCache((s) => ({ ...s, leads: next }))
        return next
      })
      await adminApi.updateLead(id, { status: newStatus })
      await refreshSummary()
      showToast(`Updated status for request to "${newStatus}"`)
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update status.')
      await fetchData({ force: true })
    }
  }

  const handleLawyerChange = async (id: string, newLawyer: string) => {
    try {
      const lawyerObj =
        newLawyer && newLawyer !== 'Choose…'
          ? lawyers.find((l) => l.name === newLawyer || formatLawyerOption(l.name, l.firm) === newLawyer)
          : undefined
      const lawyerId = lawyerObj ? lawyerObj.id : null
      const displayLabel = lawyerObj ? formatLawyerOption(lawyerObj.name, lawyerObj.firm) : null

      setLawyerRequests((prev) => {
        const next = prev.map((req) => (req.id === id ? { ...req, lawyer: displayLabel, lawyerId } : req))
        syncSharedCache((s) => ({ ...s, leads: next }))
        return next
      })
      await adminApi.updateLead(id, { lawyerId })
      await refreshSummary()
      showToast(lawyerObj ? `Assigned lawyer: ${displayLabel}` : 'Unassigned lawyer')
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to assign lawyer.')
      await fetchData({ force: true })
    }
  }

  const persistNote = useCallback(
    async (id: string, noteValue: string) => {
      const seq = (noteSeqRef.current.get(id) || 0) + 1
      noteSeqRef.current.set(id, seq)
      try {
        await adminApi.updateLead(id, { notes: noteValue })
        if (noteSeqRef.current.get(id) === seq) {
          noteSavedRef.current.set(id, noteValue)
          syncSharedCache((s) => ({
            ...s,
            leads: s.leads.map((req) => (req.id === id ? { ...req, notes: noteValue } : req)),
          }))
        }
      } catch (err: unknown) {
        if (noteSeqRef.current.get(id) === seq) {
          const rollback = noteSavedRef.current.get(id) ?? ''
          setLawyerRequests((prev) => {
            const next = prev.map((req) => (req.id === id ? { ...req, notes: rollback } : req))
            syncSharedCache((s) => ({ ...s, leads: next }))
            return next
          })
          showToast(err instanceof Error ? `Could not save note: ${err.message}` : 'Could not save note.')
        }
      }
    },
    [showToast, syncSharedCache],
  )

  const handleNoteChange = useCallback(
    (id: string, newNote: string, flush = false) => {
      setLawyerRequests((prev) =>
        prev.map((req) => (req.id === id ? { ...req, notes: newNote } : req))
      )

      const existing = noteTimersRef.current.get(id)
      if (existing) {
        clearTimeout(existing)
        noteTimersRef.current.delete(id)
      }

      const lastSaved = noteSavedRef.current.get(id) ?? ''
      if (flush) {
        if (newNote !== lastSaved) void persistNote(id, newNote)
        return
      }

      const timer = setTimeout(() => {
        noteTimersRef.current.delete(id)
        if (newNote !== (noteSavedRef.current.get(id) ?? '')) {
          void persistNote(id, newNote)
        }
      }, 600)
      noteTimersRef.current.set(id, timer)
    },
    [persistNote],
  )

  const handleAddLawyer = async (newLawyerData: AdminLawyerInput, earlyAccessId?: string) => {
    await adminApi.createLawyer(newLawyerData)
    if (earlyAccessId) {
      try {
        await adminApi.updateLawyerEarlyAccess(earlyAccessId, { status: 'onboarded' })
      } catch (err: unknown) {
        console.warn('Failed to mark early access request onboarded:', err)
      }
    }
    setAddLawyerModalOpen(false)
    showToast(earlyAccessId ? 'Added lawyer to roster and marked request onboarded' : 'Added lawyer to roster')
    await fetchData({ force: true })
  }

  const handleEarlyAccessStatusChange = async (id: string, newStatus: LawyerEarlyAccessStatus) => {
    const previous = lawyerEarlyAccess
    setLawyerEarlyAccess((prev) => {
      const next = prev.map((req) => (req.id === id ? { ...req, status: newStatus } : req))
      syncSharedCache((s) => ({ ...s, lawyerEarlyAccess: next }))
      return next
    })
    try {
      await adminApi.updateLawyerEarlyAccess(id, { status: newStatus })
      showToast(`Updated early access status to "${newStatus}"`)
    } catch (err: unknown) {
      setLawyerEarlyAccess(previous)
      syncSharedCache((s) => ({ ...s, lawyerEarlyAccess: previous }))
      showToast(err instanceof Error ? err.message : 'Failed to update early access request.')
    }
  }

  const handleExportCSV = (
    filename: string,
    headers: string[],
    rows: (string | number | boolean | null | undefined)[][]
  ) => {
    const csv = buildSafeCsv(headers, rows)
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.setAttribute('href', url)
    link.setAttribute('download', `${filename}-${new Date().toISOString().slice(0, 10)}.csv`)
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    showToast(`Exported ${filename}.csv`)
  }

  const handleExportPDF = () => {
    window.print()
  }

  const openLawyerRequestsCount =
    regionFilter === 'both'
      ? (overview?.kpis.openLawyerRequests ?? lawyerRequests.filter((r) => r.status === 'new').length)
      : lawyerRequests.filter((r) => r.status === 'new').length

  return (
    <AdminContext.Provider
      value={{
        regionFilter,
        setRegionFilter,
        overview,
        users,
        lawyerRequests,
        reports,
        lawyers,
        lawyerEarlyAccess,
        lawyerEarlyAccessError,
        nextSteps,
        nextStepsError,
        openLawyerRequestsCount,
        loading,
        error,
        authError,
        currentUserEmail,
        signOut,
        refreshData,
        toastMessage,
        showToast,
        summaryModalReq,
        setSummaryModalReq,
        addLawyerModalOpen,
        setAddLawyerModalOpen,
        lawyerModalPrefill,
        openAddLawyerModal,
        handleStatusChange,
        handleLawyerChange,
        handleNoteChange,
        handleAddLawyer,
        handleEarlyAccessStatusChange,
        handleExportCSV,
        handleExportPDF,
      }}
    >
      {children}
    </AdminContext.Provider>
  )
}

export function useAdmin() {
  const context = useContext(AdminContext)
  if (!context) {
    throw new Error('useAdmin must be used within an AdminProvider')
  }
  return context
}
