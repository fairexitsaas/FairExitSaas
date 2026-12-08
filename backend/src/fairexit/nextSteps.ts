/**
 * "Next steps" early-interest page (Round 4, Part 4).
 * The consent wording is stored with every sign-up, so the server only accepts this exact text.
 * The web page imports the same strings from src/lib/next-steps.ts; keep the two in step.
 */
export const NEXT_STEPS_SERVICES = [
  { key: 'career_coach', label: 'Career coach' },
  { key: 'resume_linkedin', label: 'Resume and LinkedIn' },
  { key: 'job_search', label: 'Job search help' },
  { key: 'money_planning', label: 'Money planning' },
  { key: 'health_benefits', label: 'Health and benefits cover' },
] as const

export const NEXT_STEPS_TIMINGS = [
  { key: 'now', label: 'Now' },
  { key: '1_3_months', label: 'In 1–3 months' },
  { key: 'just_curious', label: 'Just curious' },
] as const

export const NEXT_STEPS_SOURCES = ['report', 'footer', 'free'] as const
export type NextStepsSource = (typeof NEXT_STEPS_SOURCES)[number]

export const NEXT_STEPS_SOURCE_LABELS: Record<NextStepsSource, string> = {
  report: 'report screen',
  footer: 'footer link',
  free: 'free result screen',
}

export const NEXT_STEPS_CONSENT_TEXT = 'Yes, FairExit can email me about these services. I can unsubscribe at any time.'

export const serviceLabel = (key: string) => NEXT_STEPS_SERVICES.find((s) => s.key === key)?.label || key
export const timingLabel = (key: string | null | undefined) => NEXT_STEPS_TIMINGS.find((t) => t.key === key)?.label || null
