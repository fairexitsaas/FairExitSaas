'use client'

import React from 'react'
import { useAdmin } from '../AdminContext'

function Kpi({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-4">
      <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#5a6b78]">{label}</div>
      <div className="font-serif font-semibold text-[32px] text-[#062c55] leading-tight mt-1">{value.toLocaleString()}</div>
      {note && <div className="text-[12px] text-[#5a6b78] mt-0.5">{note}</div>}
    </div>
  )
}

function Tally({ title, data }: { title: string; data: Record<string, number> }) {
  const rows = Object.entries(data).sort((a, b) => b[1] - a[1])
  const max = Math.max(1, ...rows.map(([, n]) => n))
  return (
    <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-4">
      <h2 className="font-serif font-semibold text-[18px] text-[#062c55] mb-3">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-[13px] text-[#5a6b78]">Nothing yet.</p>
      ) : (
        <ul className="space-y-2">
          {rows.map(([name, n]) => (
            <li key={name} className="text-[13.5px]">
              <div className="flex justify-between gap-3">
                <span className="text-[#17242f]">{name}</span>
                <b className="text-[#062c55]">{n}</b>
              </div>
              <div className="h-1.5 bg-[#eef0f2] rounded-full mt-1" aria-hidden="true">
                <div className="h-1.5 bg-[#0eb28d] rounded-full" style={{ width: `${(n / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function NextStepsAdminPage() {
  const { nextSteps: stats, nextStepsError, error: contextError, loading, refreshData } = useAdmin()
  const error = nextStepsError || (!stats ? contextError : null)

  return (
    <section>
      <div className="flex items-end gap-3 flex-wrap mb-5">
        <div>
          <h1 className="font-serif font-semibold text-[30px] text-[#062c55] tracking-[-0.4px] leading-[1.1]">Next steps</h1>
          <p className="text-[#5a6b78] text-[13.5px] mt-1 max-w-[70ch]">
            People who said which extra services they would like (career coach, money planning and so on). Interest only: nothing is emailed to them and nothing is shared with a provider.
            Sign-ups are kept for 12 months.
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
      </div>

      {error && <p role="alert" className="text-[13px] font-semibold text-[#d42e2b] mb-4">{error}</p>}
      {loading && !stats && !error && <p className="text-[13.5px] text-[#5a6b78]">Loading…</p>}

      {stats && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Kpi label="Sign-ups" value={stats.totalSignups} note={`${stats.signupsLast30Days} in the last 30 days`} />
            <Kpi label="Button clicks" value={stats.totalClicks} note="See what's coming + footer link" />
            <Kpi
              label="Clicks that signed up"
              value={stats.totalClicks ? Math.round((stats.totalSignups / stats.totalClicks) * 100) : 0}
              note="% of clicks (rough)"
            />
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Tally title="Sign-ups by service" data={stats.byService} />
            <Tally title="Sign-ups by region" data={stats.byRegion} />
            <Tally title="Sign-ups by source" data={stats.bySource} />
            <Tally title="Button clicks by source" data={stats.clicksBySource} />
          </div>
        </div>
      )}
    </section>
  )
}
