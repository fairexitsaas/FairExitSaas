'use client'

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import {
  adminApi,
  buildSafeCsv,
  formatLawyerOption,
  AdminOverviewResponse,
  AdminUserRecord,
  AdminLeadRecord,
  AdminReportRecord,
  AdminLawyerRecord,
  AdminLawyerInput,
  AdminLawyerEarlyAccessRecord,
  LawyerEarlyAccessStatus,
} from '@/lib/api/admin'
import { createClient } from '@/lib/supabase/client'

export type RegionFilter = 'both' | 'ca' | 'us'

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

  const countryParam = regionFilter === 'ca' ? 'CA' : regionFilter === 'us' ? 'US' : 'all'

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)

    // Check client Supabase session first
    let hasSession = false
    try {
      const supabase = createClient()
      const { data: { session } } = await supabase.auth.getSession()
      if (session?.user) {
        hasSession = true
        setCurrentUserEmail(session.user.email || null)
      } else {
        setCurrentUserEmail(null)
      }
    } catch {
      // ignore
    }

    if (!hasSession) {
      setAuthError('unauthorized')
      setLoading(false)
      return
    }

    let detectedForbidden = false
    let detectedUnauthorized = false

    try {
      const fetchErrors: string[] = []
      const captureError = (label: string, err: unknown) => {
        const status = (err as { status?: number })?.status
        const msg = err instanceof Error ? err.message : String(err)
        if (status === 403 || msg.includes('Admins only')) {
          detectedForbidden = true
          return
        }
        if (status === 401 || msg.includes('Sign in')) {
          detectedUnauthorized = true
          return
        }
        console.warn(`${label}:`, msg)
        fetchErrors.push(`${label}: ${msg}`)
      }

      let earlyAccessErr: string | null = null
      const [ovData, usersData, leadsData, reportsData, lawyersData, earlyAccessData] = await Promise.all([
        adminApi.getOverview(countryParam).catch((err) => {
          captureError('Overview', err)
          return null
        }),
        adminApi.getUsers(countryParam).catch((err) => {
          captureError('Users', err)
          return [] as UserRecord[]
        }),
        adminApi.getLeads('all').catch((err) => {
          captureError('Lawyer requests', err)
          return [] as AdminLeadRecord[]
        }),
        adminApi.getReports(countryParam).catch((err) => {
          captureError('Reports', err)
          return [] as ReportRecord[]
        }),
        adminApi.getLawyers().catch((err) => {
          captureError('Lawyers', err)
          return [] as LawyerRecord[]
        }),
        adminApi.getLawyerEarlyAccess().catch((err) => {
          const status = (err as { status?: number })?.status
          const msg = err instanceof Error ? err.message : String(err)
          if (status === 403 || msg.includes('Admins only')) detectedForbidden = true
          if (status === 401 || msg.includes('Sign in')) detectedUnauthorized = true
          earlyAccessErr = msg || 'Failed to load early access requests.'
          console.warn('adminApi.getLawyerEarlyAccess:', msg)
          return [] as LawyerEarlyAccessRecord[]
        }),
      ])

      if (detectedForbidden) {
        setAuthError('forbidden')
        setError(null)
      } else if (detectedUnauthorized) {
        setAuthError('unauthorized')
        setError(null)
      } else {
        setAuthError(null)
        setError(fetchErrors.length ? `Could not load latest data (${fetchErrors.join(' · ')})` : null)
      }

      setOverview(ovData)
      setUsers(usersData || [])
      const mappedLeads = (leadsData || []).map((l) => ({
        ...l,
        daysAgo: formatDaysAgo(l.createdAt),
      }))
      noteSavedRef.current = new Map(mappedLeads.map((l) => [l.id, l.notes || '']))
      setLawyerRequests(mappedLeads)
      setReports(reportsData || [])
      setLawyers(lawyersData || [])
      setLawyerEarlyAccess(earlyAccessData || [])
      setLawyerEarlyAccessError(earlyAccessErr)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to connect to admin services.'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }, [countryParam])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  const signOut = useCallback(async () => {
    try {
      const supabase = createClient()
      await supabase.auth.signOut()
    } catch {
      // ignore
    } finally {
      window.location.href = '/login?redirectTo=/admin/overview'
    }
  }, [])

  const refreshSummary = useCallback(async () => {
    const [ovData, lawyersData] = await Promise.all([
      adminApi.getOverview(countryParam).catch(() => null),
      adminApi.getLawyers().catch(() => null),
    ])
    if (ovData) setOverview(ovData)
    if (lawyersData) setLawyers(lawyersData)
  }, [countryParam])

  const handleStatusChange = async (id: string, newStatus: string) => {
    try {
      setLawyerRequests((prev) =>
        prev.map((req) => (req.id === id ? { ...req, status: newStatus as any } : req))
      )
      await adminApi.updateLead(id, { status: newStatus })
      await refreshSummary()
      showToast(`Updated status for request to "${newStatus}"`)
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to update status.')
      await fetchData()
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

      setLawyerRequests((prev) =>
        prev.map((req) => (req.id === id ? { ...req, lawyer: displayLabel, lawyerId } : req))
      )
      await adminApi.updateLead(id, { lawyerId })
      await refreshSummary()
      showToast(lawyerObj ? `Assigned lawyer: ${displayLabel}` : 'Unassigned lawyer')
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Failed to assign lawyer.')
      await fetchData()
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
        }
      } catch (err: unknown) {
        if (noteSeqRef.current.get(id) === seq) {
          const rollback = noteSavedRef.current.get(id) ?? ''
          setLawyerRequests((prev) =>
            prev.map((req) => (req.id === id ? { ...req, notes: rollback } : req))
          )
          showToast(err instanceof Error ? `Could not save note: ${err.message}` : 'Could not save note.')
        }
      }
    },
    [showToast],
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
    await fetchData()
  }

  const handleEarlyAccessStatusChange = async (id: string, newStatus: LawyerEarlyAccessStatus) => {
    const previous = lawyerEarlyAccess
    setLawyerEarlyAccess((prev) =>
      prev.map((req) => (req.id === id ? { ...req, status: newStatus } : req))
    )
    try {
      await adminApi.updateLawyerEarlyAccess(id, { status: newStatus })
      showToast(`Updated early access status to "${newStatus}"`)
    } catch (err: unknown) {
      setLawyerEarlyAccess(previous)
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
        openLawyerRequestsCount,
        loading,
        error,
        authError,
        currentUserEmail,
        signOut,
        refreshData: fetchData,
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
