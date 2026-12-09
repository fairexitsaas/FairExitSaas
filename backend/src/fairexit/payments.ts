/**
 * Shared offer & payment breakdown helpers (C1).
 *
 * Ensures one consistent calculation across Call A extraction facts,
 * Confirmation screen ("Money offered"), shared report inputs, and PDF output:
 *   paidEitherWay = sum(either_way payments)
 *   ifSigned      = paidEitherWay + sum(if_signed payments)
 *
 * Amounts already owed regardless of signing (earned bonuses, vacation pay,
 * accrued PTO, wages owed through the last day, etc.) remain separate under
 * "Owed to you anyway" and are NEVER added to paidEitherWay or ifSigned.
 */

export type PaymentCategory = 'either_way' | 'if_signed' | 'owed_anyway' | 'held_or_forfeited'

export interface NormalizedPaymentItem {
  label: string
  amount: number | null
  quote?: string | null
  note?: string | null
  expired?: boolean
  category: PaymentCategory
}

export interface PaymentsBreakdownInput {
  unconditional?: Array<{ label?: string; amount?: number | string | null; quote?: string | null; note?: string | null; expired?: boolean; when?: string }> | null
  conditional?: Array<{ label?: string; amount?: number | string | null; quote?: string | null; note?: string | null; expired?: boolean; when?: string }> | null
  held_or_forfeited?: Array<{ label?: string; amount?: number | string | null; quote?: string | null; note?: string | null; expired?: boolean; when?: string }> | null
  owed_anyway?: Array<{ label?: string; amount?: number | string | null; quote?: string | null; note?: string | null; expired?: boolean; when?: string }> | null
  items?: Array<{ label?: string; amount?: number | string | null; quote?: string | null; note?: string | null; expired?: boolean; when?: string; category?: string }> | null
  total_unconditional?: number | null
  total_if_signed?: number | null
}

export interface ComputedPaymentsSummary {
  eitherWay: NormalizedPaymentItem[]
  ifSignedItems: NormalizedPaymentItem[]
  owedAnyway: NormalizedPaymentItem[]
  heldOrForfeited: NormalizedPaymentItem[]
  paidEitherWay: number
  conditionalAdded: number
  ifSigned: number
  owedAnywayTotal: number
  hasOfferPayments: boolean
  hasOwedAnyway: boolean
  hasAnyPayments: boolean
  hasExpiredConditional?: boolean
  expiredTotal?: number
}

const OWED_ANYWAY_RE =
  /\b(owed\s*(?:to\s*you\s*)?anyway|already\s*owed|earned\s*(?:bonus|bonuses|commission|commissions|wages?|pay|incentive)|unpaid\s*(?:wages?|salary|bonus|bonuses|commission|commissions)|wages?\s*(?:owed|earned|due|through|to\s*(?:your\s*)?last\s*day)|final\s*wages|worked\s*hours|salary\s*(?:earned|owed|through|to\s*(?:your\s*)?last\s*day)|vacation\s*pay|accrued\s*vacation|unused\s*(?:vacation|pto)|pto\s*(?:payout|pay|balance)|vacation\s*(?:owed|balance|accrual|payout)|(?:20\d\d|prior|past|last\s*year'?s?)\s*(?:earned\s*)?bonus|expense\s*reimbursements?|unreimbursed\s*expenses?)\b/i

const OFFER_LABEL_EXCLUDE_OWED_RE =
  /\b(termination\s*pay|severance|pay\s*in\s*lieu|in\s*lieu\s*of\s*notice|notice\s*pay|goodwill|ex\s*-?\s*gratia|signing\s*(?:bonus|payment|award)|release\s*(?:payment|bonus)|stay\s*bonus|retention\s*bonus|retiring\s*allowance)\b/i

const IF_SIGNED_RE =
  /\b(only\s*if\s*you\s*sign|if\s*you\s*sign|if\s*signed|conditional|upon\s*signing|in\s*exchange\s*for\s*(?:a\s*)?signing|goodwill|ex\s*-?\s*gratia|signing\s*(?:bonus|payment)|additional\s*(?:lump\s*sum|payment|consideration)|requires?\s*(?:a\s*)?release|sign(?:ing)?\s*(?:the\s*)?release)\b/i

const EITHER_WAY_RE =
  /\b(paid\s*either\s*way|either\s*way|unconditional|even\s*if\s*you\s*(?:do\s*not|don'?t)\s*sign|regardless\s*of\s*signing|without\s*signing|statutory\s*(?:minimum|notice|termination|severance)|termination\s*pay|pay\s*in\s*lieu|notice\s*pay|stay\s*bonus|if\s*you\s*work\s*to)\b/i

export function parsePaymentAmount(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 0 ? raw : null
  }
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  if (!s) return null
  // Prefer explicit currency tokens ($17,308 or $17,307.69) so week/day numbers aren't parsed by mistake
  const dollarMatches = Array.from(s.matchAll(/\$\s*([0-9][0-9,]*(?:\.\d{1,2})?)/g))
  if (dollarMatches.length > 0) {
    // Take the last dollar figure if preceded by rate/count, or sum? Single payment item has one amount;
    // e.g. "8 weeks at $2,000/wk = $16,000" -> usually final or only dollar amount; for pipe "label | $17,308 | cond" there's 1.
    const rawNum = dollarMatches[dollarMatches.length - 1][1].replace(/,/g, '')
    const parsed = parseFloat(rawNum)
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
  }
  if (/^[\s0-9,.]+$/.test(s)) {
    const parsed = parseFloat(s.replace(/,/g, '').trim())
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
  }
  return null
}

/**
 * Determine whether an item represents wages/vacation/earned bonus already owed
 * regardless of signing ("Owed to you anyway").
 */
export function isOwedAnywayItem(text: string, hintCategory?: string | null): boolean {
  const h = (hintCategory || '').trim().toLowerCase()
  if (h === 'owed_anyway' || h === 'owed') return true
  const trimmed = text.trim()
  if (!trimmed) return false
  if (OWED_ANYWAY_RE.test(trimmed)) {
    // Do not misclassify genuine termination/severance/signing items that happen to be phrased oddly,
    // EXCEPT explicit "vacation pay", "wages owed", "earned bonus", "owed anyway" which are ALWAYS owed anyway
    // unless clearly describing a severance/signing item without vacation/wages keywords.
    if (
      /\b(vacation\s*pay|accrued\s*vacation|unused\s*(?:vacation|pto)|pto\s*(?:payout|pay|balance)|wages?\s*(?:owed|earned|through|to\s*(?:your\s*)?last\s*day)|final\s*wages|unpaid\s*wages|earned\s*(?:bonus|commission)|owed\s*(?:to\s*you\s*)?anyway)\b/i.test(
        trimmed,
      )
    ) {
      return true
    }
    return !OFFER_LABEL_EXCLUDE_OWED_RE.test(trimmed)
  }
  return false
}

export function classifyPaymentCategory(
  labelAndText: string,
  opts?: { bucket?: PaymentCategory; when?: string | null; condition?: string | null; note?: string | null },
): PaymentCategory {
  const combined = `${labelAndText} ${opts?.condition || ''} ${opts?.when || ''}`.trim()
  const explicitWhen = (opts?.when || opts?.condition || '').trim().toLowerCase()

  if (
    explicitWhen === 'owed_anyway' ||
    explicitWhen === 'owed' ||
    opts?.bucket === 'owed_anyway' ||
    isOwedAnywayItem(labelAndText, explicitWhen)
  ) {
    return 'owed_anyway'
  }

  // K1: stay bonus tied to working to a date is unconditional unless explicitly contingent on signing a release
  if (
    /\b(stay\s*bonus|retention\s*bonus)\b/i.test(labelAndText) &&
    !/\b(only\s*if\s*you\s*sign|unless\s*you\s*sign|sign(?:ing)?\s*(?:the\s*)?(?:release|agreement))\b/i.test(combined)
  ) {
    return 'either_way'
  }

  if (explicitWhen === 'either_way' || explicitWhen === 'unconditional' || /paid\s*either\s*way|either\s*way|unconditional/i.test(explicitWhen)) {
    return 'either_way'
  }
  if (explicitWhen === 'if_signed' || explicitWhen === 'conditional' || /only\s*if\s*you\s*sign|if\s*you\s*sign|if\s*signed|conditional/i.test(explicitWhen)) {
    return 'if_signed'
  }

  // K1/K9: pay held until signing (not already owed as vacation/wages and not forfeited/cut off) counts if signed
  if (
    /\bheld\s*(?:until|unless)\s*(?:you\s*)?sign\b/i.test(`${explicitWhen} ${opts?.note || ''}`) &&
    !/\b(forfeit|cut\s*off|lost)\b/i.test(combined)
  ) {
    return 'if_signed'
  }

  if (opts?.bucket === 'either_way') return 'either_way'
  if (opts?.bucket === 'if_signed') return 'if_signed'
  if (opts?.bucket === 'held_or_forfeited') {
    // Non-owed held/forfeited items remain in held_or_forfeited (NOT counted in offer totals).
    return 'held_or_forfeited'
  }

  if (IF_SIGNED_RE.test(combined)) return 'if_signed'
  if (EITHER_WAY_RE.test(combined)) return 'either_way'
  return 'either_way'
}

/**
 * Parse a Call A `payment_items` fact string into structured parts.
 * Supports both pipe-delimited `"label | $17,308 | paid either way"` and
 * free-form `"8 weeks termination pay ($17,308)"` / `"$5,000 lump sum if you sign"`.
 */
export function parseCallAPaymentFact(fact: {
  value?: unknown
  quote?: string | null
  note?: string | null
}): NormalizedPaymentItem | null {
  if (fact?.value == null) return null
  const raw = String(fact.value).trim()
  if (!raw) return null

  const parts = raw.split('|').map((p) => p.trim())
  let label = raw
  let amount: number | null = null
  let condition = ''

  if (parts.length >= 2) {
    label = parts[0] || raw
    // Look for amount and condition among remaining segments
    for (let i = 1; i < parts.length; i++) {
      const seg = parts[i]
      const segAmt = parsePaymentAmount(seg)
      if (amount === null && segAmt !== null) {
        amount = segAmt
      } else if (seg) {
        condition = condition ? `${condition} ${seg}` : seg
      }
    }
    if (amount === null) amount = parsePaymentAmount(raw)
  } else {
    amount = parsePaymentAmount(raw)
    label = raw.replace(/\(\s*\$\s*[0-9,]+(?:\.\d{1,2})?\s*\)/g, '').trim() || raw
  }

  const combinedText = `${raw} ${fact.quote || ''}`
  const category = classifyPaymentCategory(`${label} ${condition || combinedText}`, {
    condition: condition || undefined,
  })

  return {
    label,
    amount,
    quote: fact.quote ?? null,
    note: fact.note ?? (condition || null),
    category,
  }
}

/**
 * Compute authoritative payment breakdown & totals from Call B `payments` OR raw Call A `payment_items`.
 */
export function summarizePayments(
  payments?: PaymentsBreakdownInput | null,
  callAPaymentFacts?: Array<{ key?: string; value?: unknown; quote?: string | null }> | null,
): ComputedPaymentsSummary {
  const eitherWay: NormalizedPaymentItem[] = []
  const ifSignedItems: NormalizedPaymentItem[] = []
  const owedAnyway: NormalizedPaymentItem[] = []
  const heldOrForfeited: NormalizedPaymentItem[] = []

  const callBItems: NormalizedPaymentItem[] = []
  const pushToBucket = (normalized: NormalizedPaymentItem, trackCallB = false) => {
    if (trackCallB) callBItems.push(normalized)
    if (normalized.category === 'owed_anyway') owedAnyway.push(normalized)
    else if (normalized.category === 'either_way') eitherWay.push(normalized)
    else if (normalized.category === 'if_signed') ifSignedItems.push(normalized)
    else heldOrForfeited.push(normalized)
  }

  const pushEntry = (
    entry: unknown,
    defaultBucket?: PaymentCategory,
  ) => {
    if (entry == null) return
    if (typeof entry === 'string' || typeof entry === 'number') {
      const parsed = parseCallAPaymentFact({ value: entry })
      if (!parsed) return
      const cat = defaultBucket && parsed.category === 'either_way' ? defaultBucket : parsed.category
      pushToBucket({ ...parsed, category: cat }, true)
      return
    }
    if (typeof entry !== 'object') return
    const rec = entry as {
      label?: unknown
      amount?: number | string | null
      quote?: string | null
      note?: string | null
      expired?: boolean
      when?: string
      category?: string
    }
    const label = String(rec.label ?? '').trim()
    const amount = parsePaymentAmount(rec.amount)
    if (!label && amount === null) return
    const cat = classifyPaymentCategory(`${label} ${rec.note || ''} ${rec.quote || ''}`, {
      bucket: defaultBucket,
      when: rec.when || rec.category || null,
      note: rec.note || null,
    })
    const normalized: NormalizedPaymentItem = {
      label: label || 'Payment',
      amount,
      quote: rec.quote ?? null,
      note: rec.note ?? null,
      expired: Boolean(rec.expired) || undefined,
      category: cat,
    }
    pushToBucket(normalized, true)
  }

  const p = payments && typeof payments === 'object' ? payments : null
  const hasStructuredItems = Boolean(
    p &&
      ((Array.isArray(p.unconditional) && p.unconditional.length > 0) ||
        (Array.isArray(p.conditional) && p.conditional.length > 0) ||
        (Array.isArray(p.held_or_forfeited) && p.held_or_forfeited.length > 0) ||
        (Array.isArray(p.owed_anyway) && p.owed_anyway.length > 0) ||
        (Array.isArray(p.items) && p.items.length > 0)),
  )

  if (hasStructuredItems && p) {
    if (Array.isArray(p.unconditional)) for (const item of p.unconditional) pushEntry(item, 'either_way')
    if (Array.isArray(p.conditional)) for (const item of p.conditional) pushEntry(item, 'if_signed')
    if (Array.isArray(p.owed_anyway)) for (const item of p.owed_anyway) pushEntry(item, 'owed_anyway')
    if (Array.isArray(p.held_or_forfeited)) for (const item of p.held_or_forfeited) pushEntry(item, 'held_or_forfeited')
    if (Array.isArray(p.items)) for (const item of p.items) pushEntry(item)
  }

  // Reconcile Call A payment_items facts so incomplete/partial Call B arrays never drop Call A payments
  if (Array.isArray(callAPaymentFacts) && callAPaymentFacts.length > 0) {
    const PAY_STOP_WORDS = new Set([
      'pay', 'payment', 'payments', 'the', 'and', 'for', 'of', 'in', 'to', 'a', 'an',
      'you', 'your', 'if', 'sign', 'signed', 'signing', 'only', 'paid', 'either', 'way',
      'unconditional', 'conditional', 'lump', 'sum', 'additional', 'extra', 'amount', 'total',
      'weeks', 'week',
    ])
    const normTokens = (s: string): Set<string> => {
      const tokens = s.toLowerCase().match(/[a-z]+/g) || []
      return new Set(tokens.filter((t) => t.length >= 3 && !PAY_STOP_WORDS.has(t)))
    }
    const sharesTokens = (aLabel: string, bLabel: string): boolean => {
      const ta = normTokens(aLabel)
      const tb = normTokens(bLabel)
      for (const t of ta) {
        if (tb.has(t)) return true
      }
      return false
    }

    const parsedCallA: NormalizedPaymentItem[] = []
    for (const f of callAPaymentFacts) {
      if (!f || (f.key && f.key !== 'payment_items' && !/^payment_items_\d+$/.test(f.key))) continue
      const parsed = parseCallAPaymentFact(f)
      if (!parsed) continue
      parsedCallA.push(parsed)
    }

    if (!hasStructuredItems) {
      for (const parsed of parsedCallA) pushToBucket(parsed, false)
    } else if (parsedCallA.length > 0) {
      const matchedCallBIndices = new Set<number>()
      const unmatchedCallA: NormalizedPaymentItem[] = []

      for (const caItem of parsedCallA) {
        // K1: when Call B gave structured payments, ignore Call A non-dollar placeholder entries
        if (caItem.amount === null) continue

        let matchIdx = -1
        for (let i = 0; i < callBItems.length; i++) {
          if (matchedCallBIndices.has(i)) continue
          const cbItem = callBItems[i]
          if (cbItem.amount === null) continue
          if (Math.abs(caItem.amount - cbItem.amount) <= 1) {
            if (cbItem.category === caItem.category || sharesTokens(caItem.label, cbItem.label)) {
              matchIdx = i
              break
            }
          }
        }
        if (matchIdx >= 0) {
          matchedCallBIndices.add(matchIdx)
        } else {
          unmatchedCallA.push(caItem)
        }
      }

      if (unmatchedCallA.length > 0) {
        const categories: PaymentCategory[] = ['either_way', 'if_signed', 'owed_anyway', 'held_or_forfeited']
        for (const cat of categories) {
          const inCat = unmatchedCallA.filter((u) => u.category === cat)
          if (!inCat.length) continue
          const unmatchedSum = inCat.reduce((acc, it) => acc + (it.amount ?? 0), 0)
          const callBCatSum = callBItems
            .filter((b) => b.category === cat && typeof b.amount === 'number' && Number.isFinite(b.amount))
            .reduce((acc, it) => acc + (it.amount as number), 0)
          // Avoid double-counting if Call B aggregated multiple Call A items into one row of equal sum
          if (callBCatSum > 0 && Math.abs(callBCatSum - unmatchedSum) <= 1) continue
          for (const it of inCat) pushToBucket(it, false)
        }
      }
    }
  }

  const sumAmounts = (arr: NormalizedPaymentItem[]): number =>
    arr.reduce((acc, item) => acc + (typeof item.amount === 'number' && Number.isFinite(item.amount) ? item.amount : 0), 0)

  const activeIfSignedItems = ifSignedItems.filter((item) => !item.expired)
  const expiredIfSignedItems = ifSignedItems.filter((item) => Boolean(item.expired))

  const eitherSumRaw = sumAmounts(eitherWay)
  const condSumRaw = sumAmounts(activeIfSignedItems)
  const owedSumRaw = sumAmounts(owedAnyway)
  const expiredSumRaw = sumAmounts(expiredIfSignedItems)

  let paidEitherWay = Math.round(eitherSumRaw)
  let conditionalAdded = Math.round(condSumRaw)
  let ifSigned = Math.round(eitherSumRaw + condSumRaw)
  const owedAnywayTotal = Math.round(owedSumRaw)
  const hasExpiredConditional = expiredIfSignedItems.length > 0
  const expiredTotal = Math.round(expiredSumRaw)

  // Legacy fallback: when Call B only supplied numeric totals and no item arrays
  const hasAnyItemRows = eitherWay.length > 0 || ifSignedItems.length > 0 || owedAnyway.length > 0 || heldOrForfeited.length > 0
  if (!hasAnyItemRows && p) {
    const tu = typeof p.total_unconditional === 'number' && Number.isFinite(p.total_unconditional) ? Math.round(p.total_unconditional) : null
    const ts = typeof p.total_if_signed === 'number' && Number.isFinite(p.total_if_signed) ? Math.round(p.total_if_signed) : null
    if (tu !== null) paidEitherWay = tu
    if (ts !== null) {
      if (tu !== null && ts < tu) {
        conditionalAdded = ts
        ifSigned = tu + ts
      } else {
        ifSigned = ts
        conditionalAdded = Math.max(0, ts - paidEitherWay)
      }
    } else if (tu !== null) {
      ifSigned = tu
    }
  }

  const hasOfferPayments = eitherWay.length > 0 || activeIfSignedItems.length > 0 || (!hasAnyItemRows && p != null && (p.total_unconditional != null || p.total_if_signed != null))
  const hasOwedAnyway = owedAnyway.length > 0
  const hasAnyPayments = hasOfferPayments || hasOwedAnyway || heldOrForfeited.length > 0 || hasExpiredConditional

  return {
    eitherWay,
    ifSignedItems,
    owedAnyway,
    heldOrForfeited,
    paidEitherWay,
    conditionalAdded,
    ifSigned,
    owedAnywayTotal,
    hasOfferPayments,
    hasOwedAnyway,
    hasAnyPayments,
    ...(hasExpiredConditional ? { hasExpiredConditional: true, expiredTotal } : {}),
  }
}

export interface ResolveOfferInput {
  confirmedOfferRow?: {
    value?: unknown
    status?: string | null
    user_value?: unknown
    doc_value?: unknown
    change_ack?: boolean | null
  } | null
  payments?: PaymentsBreakdownInput | null
  callAFacts?: Array<{ key?: string; value?: unknown; quote?: string | null }> | null
  fallbackAnswerOffer?: unknown
  fallbackCheckOffer?: unknown
}

export interface ResolvedOfferTotals {
  /** Active comparative offer amount across report (respects explicit user "Keep $X" override; otherwise uses full ifSigned payment total). */
  offerAmount: number | null
  /** Sum of payable-either-way offer items (never includes owed-anyway items). */
  paidEitherWay: number
  /** paidEitherWay + sum(conditional if_signed items). */
  ifSigned: number
  /** Sum of additional conditional items only. */
  conditionalAdded: number
  /** Sum of owed-anyway items (earned bonus, vacation pay, wages through last day). */
  owedAnywayTotal: number
  /** True when the customer explicitly overrode the document offer (e.g. "Keep $23,800"). */
  isUserOverride: boolean
  payments: ComputedPaymentsSummary
}

function parseOfferNum(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw)
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/[$,\s]/g, '').trim()
    if (!cleaned) return null
    const n = parseFloat(cleaned)
    return Number.isFinite(n) && n >= 0 ? Math.round(n) : null
  }
  return null
}

/**
 * Single authoritative resolution function for C1 offer & payment totals.
 */
export function resolveOfferAndPayments(input: ResolveOfferInput): ResolvedOfferTotals {
  const payFacts = (input.callAFacts || []).filter(
    (f) => f && (f.key === 'payment_items' || /^payment_items_\d+$/.test(String(f.key || ''))),
  )
  const payments = summarizePayments(input.payments, payFacts)

  const row = input.confirmedOfferRow
  const rowConfirmed = row && (row.status === 'confirmed' || (row.status === 'corrected' && row.change_ack !== false))
  const rowNum = row ? parseOfferNum(row.value) : null
  const userNum = row ? parseOfferNum(row.user_value) : null
  const isUserOverride = Boolean(
    row &&
      row.status === 'corrected' &&
      row.change_ack !== false &&
      (userNum !== null ? userNum : rowNum) !== null,
  )

  let offerAmount: number | null = null
  if (isUserOverride) {
    offerAmount = userNum !== null ? userNum : rowNum
  } else if (payments.hasOfferPayments && (payments.ifSigned > 0 || payments.eitherWay.length > 0 || payments.ifSignedItems.some((i) => !i.expired))) {
    offerAmount = payments.ifSigned
  } else if (payments.hasExpiredConditional && payments.ifSigned === 0 && payments.eitherWay.length === 0) {
    offerAmount = 0
  } else if (rowConfirmed && rowNum !== null) {
    // Guard: if payment_items ONLY contained owed_anyway items and rowNum equals that owed_anyway total, don't misreport owed_anyway as offer
    if (payments.hasOwedAnyway && !payments.hasOfferPayments && Math.abs(rowNum - payments.owedAnywayTotal) <= 1) {
      offerAmount = 0
    } else {
      offerAmount = rowNum
    }
  } else if (input.fallbackCheckOffer != null) {
    offerAmount = parseOfferNum(input.fallbackCheckOffer)
  } else if (input.fallbackAnswerOffer != null) {
    offerAmount = parseOfferNum(input.fallbackAnswerOffer)
  }

  return {
    offerAmount,
    paidEitherWay: payments.paidEitherWay,
    ifSigned: payments.ifSigned,
    conditionalAdded: payments.conditionalAdded,
    owedAnywayTotal: payments.owedAnywayTotal,
    isUserOverride,
    payments,
  }
}


/**
 * Round 5 (#7): the report must use what the customer confirmed or corrected on the review screen,
 * not the first extraction. Overlay confirmed `payment_items_N` rows onto the Call A facts so edits
 * to a payment item flow into every total ("Money offered", paid either way, if signed).
 */
export function overlayConfirmedPaymentRows<T extends { key?: string; value?: unknown }>(
  facts: T[] | null | undefined,
  rows: Record<string, any> | null | undefined,
): T[] {
  const list = Array.isArray(facts) ? [...facts] : []
  if (!rows) return list
  for (const [key, row] of Object.entries(rows)) {
    if (!/^payment_items(_\d+)?$/.test(key) || !row) continue
    const ok = row.status === 'confirmed' || (row.status === 'corrected' && row.change_ack !== false)
    if (!ok) continue
    const value = row.status === 'corrected' && row.user_value != null && String(row.user_value).trim() !== '' ? row.user_value : row.value
    if (value == null || String(value).trim() === '') continue
    const idx = list.findIndex((f) => f && f.key === key)
    if (idx >= 0) list[idx] = { ...list[idx], value }
    else if (row.status === 'corrected') {
      // A user-corrected row with no matching extracted fact: only add it when it is not an echo of one already present.
      const echo = list.some((f) => f && /^payment_items(_\d+)?$/.test(String(f.key || '')) && String(f.value ?? '') === String(row.doc_value ?? '__none__'))
      if (!echo) list.push({ key, value } as unknown as T)
    }
  }
  return list
}
