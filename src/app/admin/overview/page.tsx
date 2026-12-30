'use client'

import React from 'react'
import Link from 'next/link'
import { useAdmin } from '../AdminContext'
import { formatRevenueMap, getRevenueEntries } from '@/lib/api/admin'

function KpiSkeleton() {
  return (
    <div className="mt-2 space-y-2" aria-label="Loading">
      <div className="h-7 w-16 rounded bg-[#eef0f2] animate-pulse" />
      <div className="h-3 w-24 rounded bg-[#f4f3ef] animate-pulse" />
    </div>
  )
}

export default function OverviewPage() {
  const { regionFilter, setRegionFilter, overview, users, loading, error, refreshData } = useAdmin()

  const recentUsers = users.slice(0, 5)
  const kpis = overview?.kpis ?? null
  const rs = overview?.reportStatus ?? null

  const revenueEntries = kpis ? getRevenueEntries(kpis.revenueCents) : []
  const discountEntries = kpis ? getRevenueEntries(kpis.discountCents).filter((e) => e.cents > 0) : []
  const refundedEntries = kpis ? getRevenueEntries(kpis.refundedCents).filter((e) => e.cents > 0) : []
  const hasPromoDiscounts = discountEntries.length > 0
  const hasRefundedAmount = refundedEntries.length > 0

  const reportTotal = rs
    ? rs.completed + rs.processing + rs.failed + rs.pendingPayment
    : 0
  const calcPct = (count: number) => (reportTotal > 0 ? Math.round((count / reportTotal) * 100) : 0)

  return (
    <section>
      {/* Page Header */}
      <div className="flex items-end gap-3 flex-wrap mb-5">
        <div>
          <h1 className="font-serif font-semibold text-[30px] text-[#062c55] tracking-[-0.4px] leading-[1.1]">
            Overview
          </h1>
          <p className="text-[#5a6b78] text-[13.5px] mt-1 max-w-[70ch]">
            {overview?.month ? `${overview.month} · ` : ''}Live numbers from the database. Revenue reflects actual post-promo amounts collected minus refunds processed this month.
          </p>
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => refreshData()}
          disabled={loading}
          className="border border-[#e7e4dd] bg-white text-[#062c55] hover:bg-slate-50 disabled:opacity-60 rounded-[9px] py-1.5 px-3 font-bold text-[12.5px] shadow-xs cursor-pointer transition-colors"
        >
          {loading ? 'Loading…' : 'Refresh'}
        </button>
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
      </div>

      {error && (
        <div className="mb-4 p-3.5 rounded-[10px] bg-red-50 border border-red-200 text-red-700 text-[13px] font-semibold">
          {error}
        </div>
      )}

      {/* 5 KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 mb-[18px]">
        {/* KPI 1: Free checks */}
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Free checks
          </div>
          {loading ? (
            <KpiSkeleton />
          ) : (
            <>
              <div className="text-[26px] font-extrabold text-[#062c55] mt-1 tabular-nums tracking-[-0.5px] leading-tight">
                {kpis ? kpis.freeChecks.toLocaleString() : '—'}
              </div>
              <div className="text-[12px] text-[#0c8f72] font-bold mt-1.5">
                {kpis
                  ? kpis.freeChecksChangePct !== null
                    ? `${kpis.freeChecksChangePct >= 0 ? '+' : ''}${kpis.freeChecksChangePct}% vs last month`
                    : 'This month'
                  : 'Unavailable'}
              </div>
            </>
          )}
        </div>

        {/* KPI 2: Reports bought */}
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Reports bought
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
                  ? `${kpis.conversionPct}% of free checks${kpis.promoUsedCount ? ` · ${kpis.promoUsedCount} promo` : ''}`
                  : 'Unavailable'}
              </div>
            </>
          )}
        </div>

        {/* KPI 3: Net revenue */}
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Net revenue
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
                  <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                    <span className="whitespace-nowrap">
                      {kpis.refunds} {kpis.refunds === 1 ? 'refund' : 'refunds'}
                      {hasRefundedAmount ? ` (-${formatRevenueMap(kpis.refundedCents)})` : ''}
                    </span>
                    {hasPromoDiscounts && (
                      <span className="whitespace-nowrap text-[#0c8f72] font-semibold">
                        Promos: {discountEntries.map((d) => `-${d.formatted} ${d.currency}`).join(' · ')}
                      </span>
                    )}
                  </div>
                ) : (
                  'Unavailable'
                )}
              </div>
            </>
          )}
        </div>

        {/* KPI 4: Lawyer requests */}
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Lawyer requests
          </div>
          {loading ? (
            <KpiSkeleton />
          ) : (
            <>
              <div className="text-[26px] font-extrabold text-[#062c55] mt-1 tabular-nums tracking-[-0.5px] leading-tight">
                {kpis ? kpis.lawyerRequests.toLocaleString() : '—'}
              </div>
              <div className="text-[12px] text-[#b07a00] font-bold mt-1.5">
                {kpis
                  ? `${kpis.lawyerRequestsNotSent} not sent yet${
                      kpis.openLawyerRequests !== undefined && kpis.openLawyerRequests > kpis.lawyerRequestsNotSent
                        ? ` (${kpis.openLawyerRequests} open)`
                        : ''
                    }`
                  : 'Unavailable'}
              </div>
            </>
          )}
        </div>

        {/* KPI 5: Sent to a lawyer */}
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-[14px_16px] flex flex-col justify-between min-w-0">
          <div className="text-[10.5px] font-extrabold tracking-[0.8px] uppercase text-[#5a6b78]">
            Sent to a lawyer
          </div>
          {loading ? (
            <KpiSkeleton />
          ) : (
            <>
              <div className="text-[26px] font-extrabold text-[#062c55] mt-1 tabular-nums tracking-[-0.5px] leading-tight">
                {kpis ? kpis.sentToLawyer.toLocaleString() : '—'}
              </div>
              <div className="text-[12px] text-[#5a6b78] mt-1.5">
                {kpis ? 'Updated by the team' : 'Unavailable'}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Grid: 2 Equal Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Card 1: Report status this month */}
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-5 min-w-0">
          <h2 className="text-[15px] font-extrabold text-[#062c55] flex items-baseline gap-2.5 mb-3">
            Report status{' '}
            <span className="text-[12px] font-semibold text-[#5a6b78]">this month</span>
          </h2>

          {loading ? (
            <div className="space-y-3 py-2" aria-label="Loading report status">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="space-y-1.5">
                  <div className="h-3 w-36 rounded bg-[#eef0f2] animate-pulse" />
                  <div className="h-2 w-full rounded bg-[#f4f3ef] animate-pulse" />
                </div>
              ))}
            </div>
          ) : !rs ? (
            <div className="text-[13px] text-[#5a6b78] py-8 text-center">
              Report status is unavailable right now.
            </div>
          ) : (
            <div className="grid gap-2.5">
              {/* Completed */}
              <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[13px]">
                <span>Completed</span>
                <b className="tabular-nums text-[#062c55]">{rs.completed}</b>
                <div className="col-span-2 h-2 bg-[#f0ede6] rounded-[5px] overflow-hidden">
                  <span
                    className="block h-full bg-[#0eb28d] rounded-[5px] transition-all"
                    style={{ width: `${calcPct(rs.completed)}%` }}
                  />
                </div>
              </div>

              {/* Processing */}
              <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[13px]">
                <span>Processing</span>
                <b className="tabular-nums text-[#062c55]">{rs.processing}</b>
                <div className="col-span-2 h-2 bg-[#f0ede6] rounded-[5px] overflow-hidden">
                  <span
                    className="block h-full bg-[#062c55] rounded-[5px] transition-all"
                    style={{ width: `${calcPct(rs.processing)}%` }}
                  />
                </div>
              </div>

              {/* Failed */}
              <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[13px]">
                <span>
                  Failed (needs a look)
                  {kpis?.failedReportsCount !== undefined && kpis.failedReportsCount > rs.failed
                    ? ` · ${kpis.failedReportsCount} unresolved total`
                    : ''}
                </span>
                <b className="tabular-nums text-[#d42e2b]">{rs.failed}</b>
                <div className="col-span-2 h-2 bg-[#f0ede6] rounded-[5px] overflow-hidden">
                  <span
                    className="block h-full bg-[#d42e2b] rounded-[5px] transition-all"
                    style={{ width: `${calcPct(rs.failed)}%` }}
                  />
                </div>
              </div>

              {/* Pending payment */}
              <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[13px]">
                <span>Pending payment</span>
                <b className="tabular-nums text-[#062c55]">{rs.pendingPayment}</b>
                <div className="col-span-2 h-2 bg-[#f0ede6] rounded-[5px] overflow-hidden">
                  <span
                    className="block h-full bg-[#8fb0cf] rounded-[5px] transition-all"
                    style={{ width: `${calcPct(rs.pendingPayment)}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Card 2: Needs attention */}
        <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-5 min-w-0">
          <h2 className="text-[15px] font-extrabold text-[#062c55] flex items-baseline gap-2.5 mb-3">
            Needs attention
          </h2>
          {loading ? (
            <div className="space-y-3 py-2" aria-label="Loading attention items">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-2.5 items-center">
                  <div className="w-2 h-2 rounded-full bg-[#e7e4dd] animate-pulse" />
                  <div className="h-3.5 w-3/4 rounded bg-[#eef0f2] animate-pulse" />
                </div>
              ))}
            </div>
          ) : !overview ? (
            <div className="text-[13px] text-[#5a6b78] py-8 text-center">
              Attention items are unavailable right now.
            </div>
          ) : overview.needsAttention.length > 0 ? (
            <ul className="space-y-0 text-[13px] max-h-[380px] overflow-y-auto pr-1">
              {overview.needsAttention.map((item, idx) => (
                <li
                  key={`${item.type}-${item.ref || idx}`}
                  className={`flex gap-2.5 py-2.5 ${
                    idx < overview.needsAttention.length - 1 ? 'border-b border-[#f0ede6]' : ''
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                      item.type === 'lead_not_sent' || item.type === 'lead_email_failed'
                        ? 'bg-[#d42e2b]'
                        : item.type === 'report_failed'
                        ? 'bg-[#b07a00]'
                        : 'bg-[#2c62b8]'
                    }`}
                  />
                  <div>
                    <b className="text-[#17242f]">{item.text}</b>
                    {(item.type === 'lead_not_sent' || item.type === 'lead_email_failed') && (
                      <small className="block text-[#5a6b78] text-[12px]">
                        <Link href="/admin/lawyer-requests" className="text-[#0c8f72] font-semibold hover:underline">
                          Open Lawyer requests.
                        </Link>
                      </small>
                    )}
                    {item.type === 'report_failed' && (
                      <small className="block text-[#5a6b78] text-[12px]">
                        <Link href="/admin/reports" className="text-[#0c8f72] font-semibold hover:underline">
                          Open Reports.
                        </Link>
                      </small>
                    )}
                    {item.type === 'no_lawyer' && (
                      <small className="block text-[#5a6b78] text-[12px]">
                        <Link href="/admin/lawyers" className="text-[#0c8f72] font-semibold hover:underline">
                          Open Lawyers.
                        </Link>
                      </small>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="text-[13px] text-[#5a6b78] py-8 text-center flex flex-col items-center justify-center">
              <span className="text-[#0c8f72] text-[20px] mb-1">✓</span>
              <span>All clear. No items require immediate attention.</span>
            </div>
          )}
        </div>
      </div>

      {/* Card: Recent users Table */}
      <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-0 mt-[18px] overflow-hidden">
        <h2 className="text-[15px] font-extrabold text-[#062c55] p-[14px_16px_10px] mb-0">
          Recent users
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#faf9f6] border-y border-[#e7e4dd]">
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  User ID
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Region
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Industry
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Report
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Lawyer request
                </th>
                <th className="text-right text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] tabular-nums whitespace-nowrap">
                  Date
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-[#5a6b78]">
                    Loading recent users…
                  </td>
                </tr>
              ) : recentUsers.length > 0 ? (
                recentUsers.map((user, idx) => (
                  <tr
                    key={user.userId || idx}
                    className={`hover:bg-[#f7fbf9] transition-colors ${
                      idx < recentUsers.length - 1 ? 'border-b border-[#f0ede6]' : ''
                    }`}
                  >
                    <td className="p-[10px_12px] tabular-nums font-bold text-[#062c55] whitespace-nowrap">
                      {user.userId}
                    </td>
                    <td className="p-[10px_12px] text-[#17242f]">{user.region || '—'}</td>
                    <td className="p-[10px_12px] text-[#17242f]">{user.industry || '—'}</td>
                    <td className="p-[10px_12px] text-[#17242f]">{user.report}</td>
                    <td className="p-[10px_12px] text-[#17242f]">{user.lawyerRequest}</td>
                    <td className="p-[10px_12px] text-right tabular-nums text-[#5a6b78]">
                      {user.date ? new Date(user.date).toLocaleDateString() : '—'}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-[#5a6b78]">
                    No users recorded yet.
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
