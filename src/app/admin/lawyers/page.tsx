'use client'

import React from 'react'
import { useAdmin, type LawyerEarlyAccessRecord } from '../AdminContext'
import type { LawyerEarlyAccessStatus } from '@/lib/api/admin'
import { findJurisdictionCode, formatJurisdictionLabel } from '@/lib/lawyer-early-access'

export default function LawyersPage() {
  const {
    lawyers,
    lawyerEarlyAccess,
    lawyerEarlyAccessError,
    loading,
    error,
    openAddLawyerModal,
    handleEarlyAccessStatusChange,
  } = useAdmin()

  const newEarlyAccessCount = lawyerEarlyAccess.filter((r) => r.status === 'new').length

  const getStatusChip = (status: string) => {
    const s = (status || '').toLowerCase()
    if (s === 'active') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#eef8f3] text-[#0c8f72] whitespace-nowrap">
          Active
        </span>
      )
    }
    if (s === 'paused') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#fbf3df] text-[#b07a00] whitespace-nowrap">
          Paused · at monthly max
        </span>
      )
    }
    if (s === 'inactive') {
      return (
        <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#eef0f2] text-[#44525e] whitespace-nowrap">
          Inactive
        </span>
      )
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11.5px] font-bold py-0.5 px-2.5 rounded-full bg-[#eef0f2] text-[#44525e] whitespace-nowrap">
        {status}
      </span>
    )
  }

  const formatSignedDate = (dateStr: string | null | undefined) => {
    if (!dateStr) return '—'
    const parsed = new Date(`${dateStr.slice(0, 10)}T00:00:00`)
    if (Number.isNaN(parsed.getTime())) return dateStr
    return parsed.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  }

  const handleMoveToRoster = (req: LawyerEarlyAccessRecord) => {
    const matchedCode = req.jurisdiction_code || findJurisdictionCode(req.region, req.country)
    openAddLawyerModal({
      earlyAccessId: req.id,
      name: req.name,
      firm: req.firm,
      country: req.country,
      jurisdiction_code: matchedCode || undefined,
      email: req.email,
      status: 'active',
    })
  }

  return (
    <section className="space-y-6">
      {/* Page Header */}
      <div className="flex items-end gap-4 flex-wrap">
        <div>
          <h1 className="font-serif font-semibold text-[30px] text-[#062c55] tracking-[-0.4px] leading-[1.1]">
            Lawyers
          </h1>
          <p className="text-[#5a6b78] text-[13.5px] mt-1 max-w-[70ch]">
            The lawyers we work with, kept by hand: who has agreed to take requests, where they are, and whether they are taking requests right now. No lawyer logins or invites in phase 1. Fee terms live in each signed agreement.
          </p>
        </div>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => openAddLawyerModal(null)}
          className="border border-[#062c55] bg-[#062c55] text-white hover:bg-[#041d38] rounded-[9px] py-2 px-3.5 font-bold text-[13px] shadow-xs cursor-pointer transition-colors"
        >
          Add a lawyer
        </button>
      </div>

      {error && (
        <div className="p-3.5 rounded-[10px] bg-red-50 border border-red-200 text-red-700 text-[13px] font-semibold">
          {error}
        </div>
      )}

      {/* Card 1: Partner Lawyers Roster */}
      <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-5 shadow-xs">
        <div className="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
          <h2 className="text-[15px] font-extrabold text-[#062c55]">
            Partner lawyers{' '}
            <span className="text-[12px] font-semibold text-[#5a6b78] ml-1">
              {loading ? '' : `${lawyers.length} total`}
            </span>
          </h2>
        </div>

        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#faf9f6] border-y border-[#e7e4dd]">
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Lawyer · firm
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Address
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Province / State · country
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Email · phone
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Status
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Agreement signed
                </th>
                <th className="text-right text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] tabular-nums whitespace-nowrap">
                  Sent · month
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Notes
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-[#5a6b78]">
                    Loading lawyers…
                  </td>
                </tr>
              ) : lawyers.length > 0 ? (
                lawyers.map((lawyer, idx) => (
                  <tr
                    key={lawyer.id || idx}
                    className={`hover:bg-[#f7fbf9] transition-colors ${
                      idx < lawyers.length - 1 ? 'border-b border-[#f0ede6]' : ''
                    }`}
                  >
                    {/* Lawyer · Firm */}
                    <td className="p-[10px_12px] whitespace-nowrap leading-tight">
                      <b className="text-[#062c55] font-bold block">{lawyer.name}</b>
                      <span className="text-[#5a6b78] text-[12px]">{lawyer.firm || 'Independent Counsel'}</span>
                    </td>

                    {/* Address */}
                    <td className="p-[10px_12px] text-[#5a6b78] text-[12px] max-w-[240px]">
                      {lawyer.address || '—'}
                    </td>

                    {/* Province / State · country */}
                    <td className="p-[10px_12px] text-[#17242f] whitespace-nowrap">
                      {formatJurisdictionLabel(lawyer.jurisdiction_code, lawyer.country)}
                    </td>

                    {/* Email · Phone */}
                    <td className="p-[10px_12px] text-[#5a6b78] whitespace-nowrap leading-tight">
                      <div>{lawyer.email || '—'}</div>
                      <div className="text-[12px] text-[#5a6b78]">{lawyer.phone || '—'}</div>
                    </td>

                    {/* Status */}
                    <td className="p-[10px_12px] whitespace-nowrap">
                      {getStatusChip(lawyer.status)}
                    </td>

                    {/* Agreement */}
                    <td className="p-[10px_12px] text-[#5a6b78] text-[12px] whitespace-nowrap">
                      {formatSignedDate(lawyer.agreement_signed_on)}
                    </td>

                    {/* Sent · month */}
                    <td className="p-[10px_12px] text-right tabular-nums text-[#062c55] font-bold whitespace-nowrap">
                      {lawyer.sentThisMonth ?? 0}
                      {lawyer.monthly_max ? (
                        <span className="text-[#5a6b78] font-medium"> / {lawyer.monthly_max}</span>
                      ) : null}
                    </td>

                    {/* Notes */}
                    <td className="p-[10px_12px] text-[#5a6b78] max-w-[220px]">
                      {lawyer.notes || '—'}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={8} className="p-8 text-center text-[#5a6b78]">
                    No lawyers in the roster yet. Click &quot;Add a lawyer&quot; to register a partner counsel.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Card 2: Lawyer / Attorney Early Access Requests */}
      <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-5 shadow-xs">
        <div className="flex items-start justify-between gap-3 mb-3 flex-wrap">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-extrabold text-[#062c55]">
                Early access requests
              </h2>
              {!loading && newEarlyAccessCount > 0 && (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-[#0eb28d] text-[#04291f]">
                  {newEarlyAccessCount} new
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-[#5a6b78] mt-0.5">
              Inbound requests from the &ldquo;Are you a lawyer?&rdquo; (/lawyers) and &ldquo;Are you an attorney?&rdquo; (/attorneys) pages.
            </p>
          </div>
        </div>

        {lawyerEarlyAccessError && (
          <div className="mb-3 p-3 rounded-[9px] bg-red-50 border border-red-200 text-red-700 text-[12.5px] font-semibold">
            {lawyerEarlyAccessError}
          </div>
        )}

        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="bg-[#faf9f6] border-y border-[#e7e4dd]">
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Lawyer · firm
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Country / Region
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Email
                </th>
                <th className="text-left text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Status
                </th>
                <th className="text-right text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] tabular-nums whitespace-nowrap">
                  Requested
                </th>
                <th className="text-right text-[10.5px] font-extrabold tracking-[0.7px] uppercase text-[#5a6b78] p-[9px_12px] whitespace-nowrap">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-[#5a6b78]">
                    Loading requests…
                  </td>
                </tr>
              ) : lawyerEarlyAccess.length > 0 ? (
                lawyerEarlyAccess.map((req, idx) => (
                  <tr
                    key={req.id}
                    className={`hover:bg-[#f7fbf9] transition-colors ${
                      idx < lawyerEarlyAccess.length - 1 ? 'border-b border-[#f0ede6]' : ''
                    }`}
                  >
                    <td className="p-[10px_12px] whitespace-nowrap leading-tight">
                      <b className="text-[#062c55] font-bold block">{req.name}</b>
                      <span className="text-[#5a6b78] text-[12px]">{req.firm}</span>
                    </td>

                    <td className="p-[10px_12px] whitespace-nowrap leading-tight">
                      <div className="text-[#17242f] font-medium">{req.region}</div>
                      <span className="text-[11px] text-[#5a6b78] font-bold uppercase tracking-[0.5px]">
                        {req.country === 'US' ? 'United States' : 'Canada'}
                        {req.jurisdiction_code ? ` · ${req.jurisdiction_code}` : ''}
                      </span>
                    </td>

                    <td className="p-[10px_12px] text-[#062c55] whitespace-nowrap">
                      <a href={`mailto:${req.email}`} className="hover:underline">
                        {req.email}
                      </a>
                    </td>

                    <td className="p-[10px_12px] whitespace-nowrap">
                      <select
                        value={req.status}
                        aria-label={`Early access status ${req.name}`}
                        onChange={(e) =>
                          handleEarlyAccessStatusChange(req.id, e.target.value as LawyerEarlyAccessStatus)
                        }
                        className="border border-[#d6dbe0] rounded-[7px] py-1 px-2 text-[12.5px] bg-white text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
                      >
                        <option value="new">New</option>
                        <option value="contacted">Contacted</option>
                        <option value="onboarded">Onboarded</option>
                        <option value="declined">Declined</option>
                      </select>
                    </td>

                    <td className="p-[10px_12px] text-right tabular-nums text-[#5a6b78] whitespace-nowrap">
                      {req.created_at ? new Date(req.created_at).toLocaleDateString() : '—'}
                    </td>

                    <td className="p-[10px_12px] text-right whitespace-nowrap">
                      {req.status === 'onboarded' ? (
                        <span className="text-[12px] font-bold text-[#0c8f72]">Added</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleMoveToRoster(req)}
                          className="text-[12px] font-bold text-[#062c55] bg-[#eef8f3] hover:bg-[#d8f1e6] border border-[#c7e6d6] rounded-[7px] px-2.5 py-1 transition-colors cursor-pointer"
                        >
                          Add to roster
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-[#5a6b78]">
                    {lawyerEarlyAccessError
                      ? 'Unable to load early access requests.'
                      : 'No early access requests yet. Submissions from /lawyers and /attorneys will appear here.'}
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
