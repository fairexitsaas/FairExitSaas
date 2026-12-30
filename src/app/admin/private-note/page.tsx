import { Suspense } from 'react'
import { createClient } from '@/lib/supabase/server'
import CopyCodeButton from './CopyCodeButton'

/**
 * Admin-only private note.
 * Kept strictly in a Server Component so promo codes are never bundled into public client JS.
 * Replace the placeholder codes below with your real CA and US promo codes.
 */
const PRIVATE_PROMO_CODES = [
  {
    country: 'CA',
    label: 'Canada',
    code: 'TEAMPRO29',
    note: 'Replace with your Canada Stripe promo code.',
  },
  {
    country: 'US',
    label: 'United States',
    code: 'TEAMKP29',
    note: 'Replace with your US Stripe promo code.',
  },
] as const

async function PrivateNoteContent() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) {
    return null
  }

  let isAdmin = String(user.app_metadata?.role || '').toUpperCase() === 'ADMIN'
  if (!isAdmin) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', user.id)
      .maybeSingle()
    isAdmin = String(profile?.role || '').toUpperCase() === 'ADMIN'
  }

  if (!isAdmin) {
    return null
  }

  return (
    <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-5 sm:p-6 shadow-xs max-w-2xl">
      <div className="flex items-center gap-2 mb-1">
        <h2 className="text-[16px] font-extrabold text-[#062c55]">Promo codes</h2>
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-extrabold uppercase tracking-[0.5px] bg-[#fbf3df] text-[#8f6000] border border-[#f0dca8]">
          Admin only
        </span>
      </div>
      <p className="text-[13px] text-[#5a6b78] mb-5">
        Internal reference only. Never displayed on any public page or customer-facing screen.
      </p>

      <div className="divide-y divide-[#f0ede6]">
        {PRIVATE_PROMO_CODES.map((item) => (
          <div
            key={item.country}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-4 first:pt-0 last:pb-0"
          >
            <div className="min-w-0">
              <div className="text-[11px] font-extrabold uppercase tracking-[0.7px] text-[#5a6b78]">
                {item.label} ({item.country})
              </div>
              <code className="block mt-1 font-mono text-[16px] font-bold text-[#062c55] bg-[#f6f4ef] border border-[#e7e4dd] rounded-[8px] px-3 py-1.5 w-fit select-all">
                {item.code}
              </code>
              <p className="text-[12px] text-[#5a6b78] mt-1">{item.note}</p>
            </div>
            <CopyCodeButton code={item.code} />
          </div>
        ))}
      </div>
    </div>
  )
}

export default function PrivateNotePage() {
  return (
    <section>
      <div className="mb-5">
        <h1 className="font-serif font-semibold text-[30px] text-[#062c55] tracking-[-0.4px] leading-[1.1]">
          Private note
        </h1>
        <p className="text-[#5a6b78] text-[13.5px] mt-1 max-w-[70ch]">
          Internal notes restricted to authenticated FairExit admins.
        </p>
      </div>

      <Suspense
        fallback={
          <div className="bg-white border border-[#e7e4dd] rounded-[12px] p-6 max-w-2xl space-y-3">
            <div className="h-4 w-32 rounded bg-[#e7e4dd] animate-pulse" />
            <div className="h-12 w-full rounded bg-[#f4f2ec] animate-pulse" />
            <div className="h-12 w-full rounded bg-[#f4f2ec] animate-pulse" />
          </div>
        }
      >
        <PrivateNoteContent />
      </Suspense>
    </section>
  )
}
