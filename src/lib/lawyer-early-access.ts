import { FAIREXIT_API_URL } from '@/lib/api/fairexit'
import { nextStepsRegions } from '@/lib/next-steps'

export interface LawyerEarlyAccessPayload {
  country: 'CA' | 'US'
  name: string
  firm: string
  region: string
  email: string
}

export async function submitLawyerEarlyAccess(input: LawyerEarlyAccessPayload): Promise<void> {
  const base = FAIREXIT_API_URL.replace(/\/$/, '')
  const res = await fetch(`${base}/lawyer-early-access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      country: input.country,
      name: input.name.trim(),
      firm: input.firm.trim(),
      region: input.region.trim(),
      email: input.email.trim().toLowerCase(),
    }),
  })

  if (!res.ok) {
    let message = 'We could not submit your request. Please try again.'
    try {
      const body = (await res.json()) as {
        message?: string
        errors?: Array<{ field?: string; message?: string }>
      }
      if (res.status === 429) {
        message = 'Too many tries. Please wait a minute and try again.'
      } else if (body?.errors?.[0]?.message) {
        message = body.errors[0].message
      } else if (body?.message) {
        message = body.message
      }
    } catch {
      /* keep default */
    }
    throw new Error(message)
  }
}

export function findJurisdictionCode(region: string, country: 'CA' | 'US'): string {
  const raw = region.trim()
  if (!raw) return ''
  const upper = raw.toUpperCase()
  const lower = raw.toLowerCase()
  const options = nextStepsRegions().filter((r) => r.group === (country === 'US' ? 'United States' : 'Canada'))

  // Direct code match ("CA-ON", "US-TX", "ON", "TX", "FED")
  const direct = options.find(
    (r) => r.code === upper || r.code === `${country}-${upper}` || r.name.toLowerCase() === lower,
  )
  if (direct) return direct.code

  // Handle "Washington DC" / "District of Columbia"
  if (country === 'US' && (lower === 'washington dc' || lower === 'district of columbia')) {
    return 'US-DC'
  }

  // Handle federal aliases in Canada
  if (country === 'CA' && (lower.includes('federal') || lower === 'canada labour code')) {
    return 'CA-FED'
  }

  return ''
}

export function formatJurisdictionLabel(code: string | null | undefined, country?: 'CA' | 'US'): string {
  if (!code) return country === 'US' ? 'United States' : country === 'CA' ? 'Canada' : '—'
  const match = nextStepsRegions().find((r) => r.code === code.toUpperCase())
  if (match) {
    return `${match.name} · ${country || (match.group === 'United States' ? 'US' : 'CA')}`
  }
  return country ? `${code} · ${country}` : code
}
