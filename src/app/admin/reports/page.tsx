'use client'

import React from 'react'
import { useAdmin } from '../AdminContext'
import { formatCentsValue, formatRevenueMap, getRevenueEntries } from '@/lib/api/admin'

function KpiSkeleton() {
  return (
    <div className="mt-2 space-y-2" aria-label="Loading">
      <div className="h-7 w-16 rounded bg-[#eef0f2] animate-pulse" />
      <div className="h-3 w-20 rounded bg-[#f4f3ef] animate-pulse" />
    </div>
  )
}

export default function ReportsPage() {
  const {
    regionFilter,
    setRegionFilter,
    reports,
    overview,
    loading,
    error,
    refreshData,
    handleExportCSV,
  } = useAdmin()

  const kpis = overview?.kpis ?? null
  const rs = overview?.reportStatus ?? null

  const revenueEntries = kpis ? getRevenueEntries(kpis.revenueCents) : []
  const discountEntries = kpis ? getRevenueEntries(kpis.discountCents).filter((e) => e.cents > 0) : []
  const hasPromoDiscounts = discountEntries.length > 0
  const hasRefundedAmount =
    kpis?.refundedCents && Object.values(kpis.refundedCents).some((v) => v > 0)

  const onExportCSV = () => {
    handleExportCSV(
      'reports',
      ['Report ID', 'User', 'Region', 'Status', 'Paid via', 'Amount', 'Promo Discount', 'Refunded', 'Date'],
      reports.map((r) => [
        r.reportId,
        r.user,
        r.region || '—',
        r.status,
        r.paidVia,
        r.amount || '—',
        r.discountCents ? formatCentsValue(r.discountCents, r.currency || undefined) : '—',
        r.refunded ? formatCentsValue(r.refundedCents || 0, r.currency || undefined) : 'No',
        r.date || '—',
      ]),
    )
  }

  const getStatusChip = (status: string) => {
    if (status.includes('Refunded')) {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#fbeceb] text-[#d42e2b] whitespace-nowrap">
          {status}
        </span>
      )
    }
    if (status.includes('Completed')) {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#eef8f3] text-[#0c8f72] whitespace-nowrap">
          Completed
        </span>
      )
    }
    if (status.includes('Processing')) {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#fbf3df] text-[#b07a00] whitespace-nowrap">
          Processing
        </span>
      )
    }
    if (status.includes('Failed')) {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#fbeceb] text-[#d42e2b] whitespace-nowrap">
          {status}
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#eef0f2] text-[#44525e] whitespace-nowrap">
        {status}
      </span>
    )
  }

  return (
    <section>
      {/* Page Header */}
      <div className="flex items-end gap-3 flex-wrap mb-5">
        <div>
          <h1 className="font-serif font-semibold text-[30px] text-[#062c55] tracking-[-0.4px] leading-[1.1]">
            Reports
          </h1>
          <p className="text-[#5a6b78] text-[13.5px] mt-1 max-w-[70ch]">
            {overview?.month ? `${overview.month} KPIs · ` : ''}Severance Reports sold. Amounts reflect actual post-promo totals collected, with refunds tracked separately.
          </p>
        </div>
        <div className="flex-1" />
        {/* Country Segment Filter */}
        <div className="inline-flex bg-white border border-[#e7e4dd] rounded-[9px] p-[3px]">
          <button
            type="button"
            onClick={() => setRegionFilter('both')}
            className={`border-0 py-1.5 px-3 rounded-[7px] font-bold text-[12.5px] transition-colors cursor-pointer ${
              regionFilter === 'both'
                ? 'bg-[#062c55] text-white'
                : 'bg-transparent text-[#5a6b78] hover:text-[#062c55]'
            }`}
          >
            Both
          </button>
          <button
            type="button"
            onClick={() => setRegionFilter('ca')}
            className={`border-0 py-1.5 px-3 rounded-[7px] font-bold text-[12.5px] transition-colors cursor-pointer ${
              regionFilter === 'ca'
                ? 'bg-[#062c55] text-white'
                : 'bg-transparent text-[#5a6b78] hover:text-[#062c55]'
            }`}
          >
            Canada
          </button>
          <button
            type="button"
            onClick={() => setRegionFilter('us')}
            className={`border-0 py-1.5 px-3 rounded-[7px] font-bold text-[12.5px] transition-colors cursor-pointer ${
              regionFilter === 'us'
                ? 'bg-[#062c55] text-white'
                : 'bg-transparent text-[#5a6b78] hover:text-[#062c55]'
            }`}
          >
            US
          </button>
        </div>
        <button
          type="button"
          onClick={() => refreshData()}
          disabled={loading}
          className="border border-[#e7e4dd] bg-white text-[#062c55] hover:bg-slate-50 disabled:opacity-60 rounded-[9px] py-2 px-3 font-bold text-[12.5px] shadow-xs cursor-pointer transition-colors"
        >
          {loading ? 'Loading…' : 'Refresh'}
        </button>
        <button
          type="button"
          onClick={onExportCSV}
          disabled={loading || reports.length === 0}
          className="border border-[#e7e4dd] bg-white text-[#062c55] hover:bg-slate-50 disabled:opacity-60 rounded-[9px] py-2 px-3.5 font-bold text-[13px] shadow-xs cursor-pointer transition-colors"
        >
          Export CSV
        </button>
      </div>

      {error && (
        <div className="mb-4 p-3.5 rounded-[10px] bg-red-50 border border-red-200 text-red-700 text-[13px] font-semibold">
          {error}
        </div>
      )}

      {/* 4 KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 mb-[18px]">
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Sold this month
          </div>
          {loading ? (
            <KpiSkeleton />
          ) : (
            <>
              <div className="text-[26px] font-extrabold text-[#062c55] mt-1 tabular-nums tracking-[-0.5px] leading-tight">
                {kpis ? kpis.reportsBought.toLocaleString() : '—'}
              </div>
              <div className="text-[12px] text-[#5a6b78] mt-1.5">
                {kpis
                  ? `${kpis.allTimePaidReports ?? reports.length} all-time${kpis.promoUsedCount ? ` · ${kpis.promoUsedCount} promo` : ''}`
                  : 'Unavailable'}
              </div>
            </>
          )}
        </div>

        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Net revenue (this month)
          </div>
          {loading ? (
            <KpiSkeleton />
          ) : (
            <>
              {!kpis ? (
                <div className="text-[26px] font-extrabold text-[#062c55] mt-1 leading-tight">—</div>
              ) : revenueEntries.length === 0 ? (
                <div className="text-[26px] font-extrabold text-[#062c55] mt-1 tabular-nums tracking-[-0.5px] leading-tight">
                  $0
                </div>
              ) : (
                <div className="mt-1 space-y-0.5">
                  {revenueEntries.map((entry) => (
                    <div
                      key={entry.currency}
                      className="flex items-baseline justify-between gap-2 whitespace-nowrap"
                    >
                      <span
                        className={`${
                          revenueEntries.length === 1 ? 'text-[26px]' : 'text-[20px]'
                        } font-extrabold text-[#062c55] tabular-nums tracking-[-0.4px] leading-tight`}
                      >
                        {entry.formatted}
                      </span>
                      <span className="text-[11px] font-bold tracking-[0.5px] uppercase text-[#5a6b78] bg-[#f4f2ec] px-1.5 py-0.5 rounded">
                        {entry.currency}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="text-[11.5px] text-[#5a6b78] mt-1.5 leading-snug">
                {kpis ? (
                  hasPromoDiscounts ? (
                    <span className="text-[#0c8f72] font-semibold">
                      Promos: {discountEntries.map((d) => `-${d.formatted} ${d.currency}`).join(' · ')}
                    </span>
                  ) : (
                    'After promos & refunds'
                  )
                ) : (
                  'Unavailable'
                )}
              </div>
            </>
          )}
        </div>

        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Refunds (this month)
          </div>
          {loading ? (
            <KpiSkeleton />
          ) : (
            <>
              <div className="text-[26px] font-extrabold text-[#062c55] mt-1 tabular-nums tracking-[-0.5px] leading-tight">
                {kpis ? kpis.refunds.toLocaleString() : '—'}
              </div>
              <div className="text-[12px] text-[#5a6b78] mt-1.5">
                {kpis
                  ? hasRefundedAmount
                    ? `-${formatRevenueMap(kpis.refundedCents)} refunded`
                    : 'No refunds this month'
                  : 'Unavailable'}
              </div>
            </>
          )}
        </div>

        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Failed builds (this month)
          </div>
          {loading ? (
            <KpiSkeleton />
          ) : (
            <>
              <div className="text-[26px] font-extrabold text-[#d42e2b] mt-1 tabular-nums tracking-[-0.5px] leading-tight">
                {rs ? rs.failed.toLocaleString() : '—'}
              </div>
              <div className="text-[12px] text-[#5a6b78] mt-1.5">
                {kpis?.failedReportsCount !== undefined
                  ? `${kpis.failedReportsCount} unresolved total`
                  : rs
                  ? 'Needs attention'
                  : 'Unavailable'}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Reports Table Card */}
      <div className="bg-white border border-[#e7e4dd] rounded-[12px] overflow-hidden shadow-xs">
        <div className="flex items-baseline justify-between gap-2 px-4 py-3 border-b border-[#e7e4dd]">
          <h2 className="text-[15px] font-extrabold text-[#062c55]">
            All paid reports{' '}
            <span className="text-[12px] font-semibold text-[#5a6b78] ml-1">
              {loading ? '' : `${reports.length} total`}
            </span>
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#faf9f6] border-b border-[#e7e4dd]">
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Report ID
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  User
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Region
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Status
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Paid via
                </th>
                <th className="text-right text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] tabular-nums whitespace-nowrap">
                  Amount paid
                </th>
                <th className="text-right text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] tabular-nums whitespace-nowrap">
                  Date
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#5a6b78]">
                    Loading reports…
                  </td>
                </tr>
              ) : reports.length > 0 ? (
                reports.map((report, idx) => (
                  <tr
                    key={report.caseId}
                    className={`hover:bg-[#f7fbf9] transition-colors ${
                      idx < reports.length - 1 ? 'border-b border-[#f0ede6]' : ''
                    }`}
                  >
                    <td className="p-[10px_12px] tabular-nums font-bold text-[#062c55] whitespace-nowrap">
                      {report.reportId}
                    </td>
                    <td className="p-[10px_12px] text-[#17242f] font-mono">{report.user}</td>
                    <td className="p-[10px_12px] text-[#17242f]">{report.region || '—'}</td>
                    <td className="p-[10px_12px]">{getStatusChip(report.status)}</td>
                    <td className="p-[10px_12px] text-[#5a6b78]">{report.paidVia}</td>
                    <td className="p-[10px_12px] text-right tabular-nums text-[#17242f] font-medium whitespace-nowrap">
                      <div>{report.amount || '—'}</div>
                      {report.discountCents ? (
                        <div className="text-[11px] font-semibold text-[#0c8f72]">
                          Promo -{formatCentsValue(report.discountCents, report.currency || undefined)}
                        </div>
                      ) : null}
                      {report.refunded ? (
                        <div className="text-[11px] font-semibold text-[#d42e2b]">
                          Refunded -{formatCentsValue(report.refundedCents || 0, report.currency || undefined)}
                        </div>
                      ) : null}
                    </td>
                    <td className="p-[10px_12px] text-right tabular-nums text-[#5a6b78] whitespace-nowrap">
                      {report.date ? new Date(report.date).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-[#5a6b78]">
                    {error ? 'Unable to load reports.' : 'No severance reports purchased yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
