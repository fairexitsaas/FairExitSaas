'use client'

import React, { useMemo, useState } from 'react'
import { useAdmin, type AddLawyerPrefill } from './AdminContext'
import { formatEnquiryTypeLabel, type AdminLawyerInput, type LawyerStatus } from '@/lib/api/admin'
import { nextStepsRegions } from '@/lib/next-steps'

function AddLawyerForm({
  prefill,
  onClose,
  onSubmit,
}: {
  prefill: AddLawyerPrefill | null
  onClose: () => void
  onSubmit: (data: AdminLawyerInput, earlyAccessId?: string) => Promise<void>
}) {
  const regions = useMemo(() => nextStepsRegions(), [])
  const initialCountry: 'CA' | 'US' = prefill?.country === 'US' ? 'US' : 'CA'
  const defaultCodeFor = (country: 'CA' | 'US') => (country === 'US' ? 'US-CA' : 'CA-ON')

  const [name, setName] = useState(prefill?.name || '')
  const [firm, setFirm] = useState(prefill?.firm || '')
  const [country, setCountry] = useState<'CA' | 'US'>(initialCountry)
  const [jurisdictionCode, setJurisdictionCode] = useState(() => {
    if (prefill?.jurisdiction_code) {
      const exists = regions.some((r) => r.code === prefill.jurisdiction_code)
      if (exists) return prefill.jurisdiction_code
    }
    if (prefill?.earlyAccessId) return ''
    return defaultCodeFor(initialCountry)
  })
  const [addressStreet, setAddressStreet] = useState(prefill?.address || '')
  const [addressSuite, setAddressSuite] = useState('')
  const [addressCityStateZip, setAddressCityStateZip] = useState('')
  const [email, setEmail] = useState(prefill?.email || '')
  const [phone, setPhone] = useState(prefill?.phone || '')
  const [status, setStatus] = useState<LawyerStatus>(prefill?.status || 'active')
  const [agreementSignedOn, setAgreementSignedOn] = useState(prefill?.agreement_signed_on || '')
  const [monthlyMax, setMonthlyMax] = useState(prefill?.monthly_max ? String(prefill.monthly_max) : '')
  const [notes, setNotes] = useState(prefill?.notes || '')
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')

  const countryRegions = useMemo(
    () => regions.filter((r) => r.group === (country === 'US' ? 'United States' : 'Canada')),
    [regions, country],
  )

  const handleCountryChange = (nextCountry: 'CA' | 'US') => {
    setCountry(nextCountry)
    if (!jurisdictionCode.startsWith(`${nextCountry}-`)) {
      setJurisdictionCode(defaultCodeFor(nextCountry))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setErrorMsg('')

    const cleanName = name.trim()
    if (!cleanName) {
      setErrorMsg('Lawyer name is required.')
      return
    }
    if (!/^(CA|US)-[A-Z]{2,3}$/.test(jurisdictionCode)) {
      setErrorMsg('Please select a valid province or state.')
      return
    }

    const cleanEmail = email.trim().toLowerCase()
    if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMsg('Please enter a valid email address or leave it blank.')
      return
    }

    const parsedMax = monthlyMax.trim() ? Number(monthlyMax.trim()) : undefined
    if (parsedMax !== undefined && (!Number.isInteger(parsedMax) || parsedMax <= 0)) {
      setErrorMsg('Monthly max must be a positive whole number.')
      return
    }

    const combinedAddress = [addressStreet.trim(), addressSuite.trim(), addressCityStateZip.trim()]
      .filter(Boolean)
      .join(', ')
      .slice(0, 300)

    const payload: AdminLawyerInput = {
      name: cleanName,
      country,
      jurisdiction_code: jurisdictionCode,
      status,
      ...(firm.trim() ? { firm: firm.trim() } : {}),
      ...(combinedAddress ? { address: combinedAddress } : {}),
      ...(cleanEmail ? { email: cleanEmail } : {}),
      ...(phone.trim() ? { phone: phone.trim() } : {}),
      ...(agreementSignedOn ? { agreement_signed_on: agreementSignedOn } : {}),
      ...(parsedMax !== undefined ? { monthly_max: parsedMax } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    }

    setSubmitting(true)
    try {
      await onSubmit(payload, prefill?.earlyAccessId)
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save lawyer.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3 text-[13px]">
      {prefill?.earlyAccessId && (
        <div className="rounded-[9px] bg-[#eef8f3] border border-[#c7e6d6] px-3 py-2 text-[12px] text-[#0c7a60] font-medium">
          Prefilled from early access request. Saving will add them to the roster and mark the request onboarded.
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="rounded-[9px] bg-red-50 border border-red-200 px-3 py-2 text-[12.5px] text-red-700 font-semibold"
        >
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Lawyer Name *
          </label>
          <input
            type="text"
            required
            placeholder="e.g. Jordan Ellis"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>

        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Firm Name
          </label>
          <input
            type="text"
            placeholder="e.g. Ellis Employment Law"
            value={firm}
            onChange={(e) => setFirm(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Country *
          </label>
          <select
            value={country}
            onChange={(e) => handleCountryChange(e.target.value === 'US' ? 'US' : 'CA')}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] bg-white focus:outline-none focus:border-[#0eb28d]"
          >
            <option value="CA">Canada</option>
            <option value="US">United States</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            {country === 'US' ? 'State *' : 'Province *'}
          </label>
          <select
            value={jurisdictionCode}
            onChange={(e) => setJurisdictionCode(e.target.value)}
            required
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] bg-white focus:outline-none focus:border-[#0eb28d]"
          >
            {!jurisdictionCode && (
              <option value="">
                {country === 'US' ? 'Select state…' : 'Select province…'}
              </option>
            )}
            {countryRegions.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name} ({r.code})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Street Address
          </label>
          <input
            type="text"
            placeholder="120 Adelaide St W"
            value={addressStreet}
            onChange={(e) => setAddressStreet(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Suite / Unit
          </label>
          <input
            type="text"
            placeholder="Suite 2200"
            value={addressSuite}
            onChange={(e) => setAddressSuite(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
          City, Province/State, Postal/ZIP
        </label>
        <input
          type="text"
          placeholder={country === 'US' ? 'Austin TX 78701' : 'Toronto ON M5H 1T1'}
          value={addressCityStateZip}
          onChange={(e) => setAddressCityStateZip(e.target.value)}
          className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Email
          </label>
          <input
            type="email"
            placeholder="intake@lawfirm.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Phone
          </label>
          <input
            type="text"
            placeholder="(416) 555-0100"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Status
          </label>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as LawyerStatus)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] bg-white focus:outline-none focus:border-[#0eb28d]"
          >
            <option value="active">Active</option>
            <option value="paused">Paused · at monthly max</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Agreement signed
          </label>
          <input
            type="date"
            value={agreementSignedOn}
            onChange={(e) => setAgreementSignedOn(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>
        <div>
          <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
            Monthly max
          </label>
          <input
            type="number"
            min={1}
            step={1}
            placeholder="Optional"
            value={monthlyMax}
            onChange={(e) => setMonthlyMax(e.target.value)}
            className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
          />
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-extrabold uppercase tracking-[0.6px] text-[#5a6b78] mb-1">
          Notes
        </label>
        <input
          type="text"
          placeholder="e.g. Prefers email intros, flat ad fee agreed"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="w-full border border-[#e7e4dd] rounded-[9px] p-[8px_11px] text-[13.5px] text-[#17242f] focus:outline-none focus:border-[#0eb28d]"
        />
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="border border-[#e7e4dd] bg-white text-[#062c55] rounded-[9px] py-2 px-3.5 font-bold text-[13px] hover:bg-slate-50 cursor-pointer disabled:opacity-60"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={submitting}
          className="bg-[#062c55] text-white rounded-[9px] py-2 px-4 font-bold text-[13px] hover:bg-[#041d38] cursor-pointer disabled:opacity-60"
        >
          {submitting ? 'Saving…' : 'Save lawyer'}
        </button>
      </div>
    </form>
  )
}

export default function AdminModals() {
  const {
    toastMessage,
    summaryModalReq,
    setSummaryModalReq,
    addLawyerModalOpen,
    setAddLawyerModalOpen,
    lawyerModalPrefill,
    handleAddLawyer,
  } = useAdmin()

  return (
    <>
      {/* Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          className="print:hidden fixed left-1/2 bottom-[22px] -translate-x-1/2 w-[calc(100vw-32px)] max-w-max text-center bg-[#062c55] text-white py-2.5 px-4 rounded-[10px] text-[13px] font-semibold z-50 shadow-lg animate-in fade-in duration-200"
        >
          {toastMessage}
        </div>
      )}

      {/* Summary Sent to Lawyer Modal */}
      {summaryModalReq && (
        <div
          className="print:hidden fixed inset-0 bg-[#062c55]/45 z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setSummaryModalReq(null)}
        >
          <div
            className="bg-white rounded-[14px] w-full max-w-[480px] p-4 sm:p-[22px_22px_18px] shadow-[0_30px_60px_-20px_rgba(6,44,85,0.5)] border border-[#e7e4dd]"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-serif text-[20px] sm:text-[22px] text-[#062c55] font-semibold mb-2">
              Summary sent to lawyer · {summaryModalReq.request || summaryModalReq.id}
            </h3>
            <p className="text-[13.5px] text-[#5a6b78] mb-3">
              Only structured, anonymized facts from their check are sent. Never the original severance document or report PDF.
            </p>

            <ul className="list-disc ml-[18px] mb-3.5 text-[13px] space-y-1 text-[#17242f]">
              <li><b>Client:</b> {summaryModalReq.name || 'Anonymous'} ({summaryModalReq.email})</li>
              <li><b>Phone:</b> {summaryModalReq.phone || '—'}</li>
              <li><b>Region:</b> {summaryModalReq.region} ({summaryModalReq.country === 'US' ? 'United States' : 'Canada'})</li>
              <li><b>Assigned:</b> {summaryModalReq.lawyer || 'Unassigned'}</li>
              <li><b>Enquiry Type:</b> {formatEnquiryTypeLabel(summaryModalReq.enquiryType)}</li>
              <li><b>Source Page:</b> {summaryModalReq.sourcePage || '—'}</li>
              <li><b>Case ID:</b> {summaryModalReq.caseId || '—'}</li>
              <li><b>Consent:</b> {summaryModalReq.consent ? 'Consented ✓' : 'Not recorded'}</li>
              {summaryModalReq.summary && typeof summaryModalReq.summary === 'object' && (
                <>
                  {(summaryModalReq.summary as any).years_with_employer != null && (
                    <li><b>Tenure:</b> {(summaryModalReq.summary as any).years_with_employer} years</li>
                  )}
                  {(summaryModalReq.summary as any).amount_offered != null && (
                    <li><b>Severance offered:</b> {String((summaryModalReq.summary as any).amount_offered)}</li>
                  )}
                  {(summaryModalReq.summary as any).role_level && (
                    <li><b>Role level:</b> {String((summaryModalReq.summary as any).role_level)}</li>
                  )}
                </>
              )}
            </ul>

            <div className="flex justify-end gap-2 mt-4">
              <button
                type="button"
                onClick={() => setSummaryModalReq(null)}
                className="w-full sm:w-auto border border-[#e7e4dd] bg-[#062c55] text-white rounded-[9px] py-2 px-3.5 font-bold text-[13px] hover:bg-[#041d38] transition-colors cursor-pointer text-center"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add a Lawyer Modal */}
      {addLawyerModalOpen && (
        <div
          className="print:hidden fixed inset-0 bg-[#062c55]/45 z-50 flex items-center justify-center p-3 sm:p-4 animate-in fade-in duration-150"
          onClick={() => setAddLawyerModalOpen(false)}
        >
          <div
            className="bg-white rounded-[14px] w-full max-w-[520px] p-4 sm:p-[22px_22px_18px] shadow-[0_30px_60px_-20px_rgba(6,44,85,0.5)] border border-[#e7e4dd] max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-serif text-[20px] sm:text-[22px] text-[#062c55] font-semibold mb-1">
              Add a lawyer
            </h3>
            <p className="text-[13px] text-[#5a6b78] mb-4">
              Phase 1: Hand-kept list. Lawyer sign-up, invites and profiles are phase 2.
            </p>

            <AddLawyerForm
              key={lawyerModalPrefill?.earlyAccessId || 'new-lawyer'}
              prefill={lawyerModalPrefill}
              onClose={() => setAddLawyerModalOpen(false)}
              onSubmit={handleAddLawyer}
            />
          </div>
        </div>
      )}
    </>
  )
}
