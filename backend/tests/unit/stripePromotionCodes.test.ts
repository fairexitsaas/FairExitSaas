import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { paymentService, setStripe, clearPriceValidationCache } from '../../src/services/payment.service'
import { caseService } from '../../src/services/case.service'
import { emailService } from '../../src/services/email.service'
import { env } from '../../src/config/env'
import type { CaseRow } from '../../src/fairexit/types'

describe('Stripe Promotion Code Support', () => {
  const originalPaymentsMode = env.PAYMENTS_MODE
  const originalStripeSecretKey = env.STRIPE_SECRET_KEY
  const originalUSPrice = env.US_PAID_REPORT
  const originalCAPrice = env.CANADA_PAID_REPORT
  const originalEmailMode = env.EMAIL_MODE

  const baseCase: CaseRow = {
    id: '11111111-1111-4111-8111-111111111111',
    public_id: 'FX-PROMO1',
    user_id: null,
    token_hashes: ['hash'],
    platform: 'web',
    country: 'US',
    jurisdiction_code: 'US-CA',
    jurisdiction: { name: 'California', code: 'US-CA', country: 'US' } as any,
    covered: true,
    industry: null,
    answers: { usState: 'California', salary: 148200 },
    free_result: null,
    status: 'pending_payment',
    status_detail: null,
    job_started_at: null,
    email: 'buyer@example.com',
    consent: null,
    remind: false,
    paid_at: null,
    payment_provider: null,
    amount_cents: null,
    currency: null,
    contract_status: null,
    call_a: null,
    call_a_at: null,
    check_state: { rows: {}, attested: false, attested_at: null },
    attested_at: null,
    report_id: null,
    report: null,
    report_inputs: null,
    report_ready_at: null,
    report_pdf_path: null,
    docs_delete_after: null,
    docs_deleted_at: null,
    report_delete_after: null,
    rules_version: '0.2.0',
    prompt_version: 'v0.11.3',
    prompt_sha256: 'sha',
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }

  beforeEach(() => {
    vi.restoreAllMocks()
    clearPriceValidationCache()
    ;(env as any).PAYMENTS_MODE = 'live'
    ;(env as any).STRIPE_SECRET_KEY = 'sk_test_mock_key'
    ;(env as any).US_PAID_REPORT = 'price_us_promo_test'
    ;(env as any).CANADA_PAID_REPORT = 'price_ca_promo_test'
    emailService.setMockTransport(null)
  })

  afterEach(() => {
    setStripe(null)
    ;(env as any).PAYMENTS_MODE = originalPaymentsMode
    ;(env as any).STRIPE_SECRET_KEY = originalStripeSecretKey
    ;(env as any).US_PAID_REPORT = originalUSPrice
    ;(env as any).CANADA_PAID_REPORT = originalCAPrice
    ;(env as any).EMAIL_MODE = originalEmailMode
  })

  it('enables allow_promotion_codes without setting discounts for US and Canada Checkout Sessions', async () => {
    const createdParams: any[] = []
    const mockStripe = {
      prices: {
        retrieve: vi.fn().mockImplementation(async (id: string) => ({
          id,
          active: true,
          currency: id.includes('_us_') ? 'usd' : 'cad',
          unit_amount: 5900,
        })),
      },
      checkout: {
        sessions: {
          create: vi.fn().mockImplementation(async (params: any) => {
            createdParams.push(params)
            return {
              id: `cs_test_${createdParams.length}`,
              url: `https://checkout.stripe.com/c/pay/cs_test_${createdParams.length}`,
            }
          }),
        },
      },
    }
    setStripe(mockStripe as any)

    const { db } = await import('../../src/config/db')
    vi.spyOn(db(), 'from').mockReturnValue({
      upsert: vi.fn().mockResolvedValue({ data: {}, error: null }),
    } as any)

    await paymentService.stripeCheckout(baseCase, {
      successUrl: 'https://example.com/report?case=1',
      cancelUrl: 'https://example.com/report?case=1&step=pay&canceled=true',
    })
    await paymentService.stripeCheckout(
      { ...baseCase, id: '22222222-2222-4222-8222-222222222222', country: 'CA', jurisdiction_code: 'CA-ON' },
      {
        successUrl: 'https://example.com/report?case=2',
        cancelUrl: 'https://example.com/report?case=2&step=pay&canceled=true',
      }
    )

    expect(createdParams).toHaveLength(2)
    for (const params of createdParams) {
      expect(params.mode).toBe('payment')
      expect(params.allow_promotion_codes).toBe(true)
      expect(params.discounts).toBeUndefined()
    }
    expect(createdParams[0].line_items).toEqual([{ price: 'price_us_promo_test', quantity: 1 }])
    expect(createdParams[1].line_items).toEqual([{ price: 'price_ca_promo_test', quantity: 1 }])
  })

  it('confirmStripe records actual discounted amount_total and discount metadata for partial discount', async () => {
    setStripe({
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: 'cs_test_partial_discount',
            status: 'complete',
            payment_status: 'paid',
            amount_subtotal: 5900,
            amount_total: 4720,
            total_details: { amount_discount: 1180, amount_tax: 0 },
            currency: 'usd',
            client_reference_id: baseCase.id,
            metadata: { case_id: baseCase.id },
            payment_intent: 'pi_test_partial',
            customer: 'cus_test_1',
            customer_details: { email: 'buyer@example.com' },
          }),
        },
      },
    } as any)

    const markPaidSpy = vi.spyOn(paymentService, 'markPaid').mockResolvedValue({
      paid: true,
      alreadyPaid: false,
      case: { ...baseCase, status: 'paid', paid_at: new Date().toISOString(), amount_cents: 4720, currency: 'USD' },
    })

    const res = await paymentService.confirmStripe(baseCase, { sessionId: 'cs_test_partial_discount' })
    expect(res.paid).toBe(true)
    expect(markPaidSpy).toHaveBeenCalledWith(
      baseCase.id,
      'stripe',
      'cs_test_partial_discount',
      4720,
      'USD',
      expect.objectContaining({
        session: 'cs_test_partial_discount',
        payment_intent: 'pi_test_partial',
        payment_status: 'paid',
        amount_subtotal: 5900,
        amount_discount: 1180,
      })
    )
  })

  it('confirmStripe accepts 100%-off completed session (no_payment_required) and stores 0 cents', async () => {
    setStripe({
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: 'cs_test_full_discount',
            status: 'complete',
            payment_status: 'no_payment_required',
            amount_subtotal: 5900,
            amount_total: 0,
            total_details: { amount_discount: 5900, amount_tax: 0 },
            currency: 'usd',
            client_reference_id: baseCase.id,
            metadata: { case_id: baseCase.id },
            payment_intent: null,
            customer: 'cus_test_2',
            customer_details: { email: 'buyer@example.com' },
          }),
        },
      },
    } as any)

    const markPaidSpy = vi.spyOn(paymentService, 'markPaid').mockResolvedValue({
      paid: true,
      alreadyPaid: false,
      case: { ...baseCase, status: 'paid', paid_at: new Date().toISOString(), amount_cents: 0, currency: 'USD' },
    })

    const res = await paymentService.confirmStripe(baseCase, { sessionId: 'cs_test_full_discount' })
    expect(res.paid).toBe(true)
    expect(markPaidSpy).toHaveBeenCalledWith(
      baseCase.id,
      'stripe',
      'cs_test_full_discount',
      0,
      'USD',
      expect.objectContaining({
        session: 'cs_test_full_discount',
        payment_intent: null,
        payment_status: 'no_payment_required',
        amount_subtotal: 5900,
        amount_discount: 5900,
      })
    )
  })

  it('confirmStripe rejects open or expired no_payment_required sessions', async () => {
    const markPaidSpy = vi.spyOn(paymentService, 'markPaid')
    setStripe({
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: 'cs_test_open_free',
            status: 'open',
            payment_status: 'no_payment_required',
            amount_total: 0,
            currency: 'usd',
            client_reference_id: baseCase.id,
          }),
        },
      },
    } as any)

    const res = await paymentService.confirmStripe(baseCase, { sessionId: 'cs_test_open_free' })
    expect(res.paid).toBe(false)
    expect(markPaidSpy).not.toHaveBeenCalled()
  })

  // Issue 1: a $0 session unlocks the report only once Stripe reports the checkout "complete".
  const STATUS_TABLE: Array<[string, string | null | undefined, boolean]> = [
    ['paid', 'complete', true],
    ['paid', 'open', true], // existing paid behaviour is kept
    ['no_payment_required', 'complete', true],
    ['no_payment_required', 'open', false],
    ['no_payment_required', 'expired', false],
    ['no_payment_required', null, false],
    ['no_payment_required', undefined, false],
    ['no_payment_required', 'some_future_status', false],
    ['unpaid', 'complete', false],
    ['unpaid', 'open', false],
  ]

  it.each(STATUS_TABLE)('confirmStripe: payment_status %s with session status %s -> accepted %s', async (paymentStatus, status, accepted) => {
    const markPaidSpy = vi.spyOn(paymentService, 'markPaid').mockResolvedValue({
      paid: true,
      alreadyPaid: false,
      case: { ...baseCase, status: 'paid', paid_at: new Date().toISOString() },
    })
    setStripe({
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: 'cs_test_table',
            status,
            payment_status: paymentStatus,
            amount_subtotal: 5900,
            amount_total: paymentStatus === 'no_payment_required' ? 0 : 5900,
            total_details: { amount_discount: paymentStatus === 'no_payment_required' ? 5900 : 0 },
            currency: 'usd',
            client_reference_id: baseCase.id,
          }),
        },
      },
    } as any)

    const res = await paymentService.confirmStripe(baseCase, { sessionId: 'cs_test_table' })
    expect(res.paid).toBe(accepted)
    if (accepted) expect(markPaidSpy).toHaveBeenCalledTimes(1)
    else expect(markPaidSpy).not.toHaveBeenCalled()
  })

  it.each(STATUS_TABLE)('webhook: payment_status %s with session status %s -> accepted %s', async (paymentStatus, status, accepted) => {
    const markPaidSpy = vi.spyOn(paymentService, 'markPaid').mockResolvedValue({
      paid: true,
      alreadyPaid: false,
      case: { ...baseCase, status: 'paid', paid_at: new Date().toISOString() },
    })
    vi.spyOn(caseService, 'get').mockResolvedValue(baseCase)

    await paymentService.handleStripeEvent({
      id: 'evt_table',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_table',
          status,
          payment_status: paymentStatus,
          amount_subtotal: 5900,
          amount_total: paymentStatus === 'no_payment_required' ? 0 : 5900,
          total_details: { amount_discount: paymentStatus === 'no_payment_required' ? 5900 : 0, amount_tax: 0 },
          currency: 'usd',
          client_reference_id: baseCase.id,
        },
      },
    })
    if (accepted) expect(markPaidSpy).toHaveBeenCalledTimes(1)
    else expect(markPaidSpy).not.toHaveBeenCalled()
  })

  it('a normal Canadian CAD 59 payment is still accepted', async () => {
    const caCase = { ...baseCase, id: '33333333-3333-4333-8333-333333333333', country: 'CA', jurisdiction_code: 'CA-ON' } as CaseRow
    const markPaidSpy = vi.spyOn(paymentService, 'markPaid').mockResolvedValue({
      paid: true,
      alreadyPaid: false,
      case: { ...caCase, status: 'paid', paid_at: new Date().toISOString() },
    })
    setStripe({
      checkout: {
        sessions: {
          retrieve: vi.fn().mockResolvedValue({
            id: 'cs_test_cad',
            status: 'complete',
            payment_status: 'paid',
            amount_subtotal: 5900,
            amount_total: 5900,
            total_details: { amount_discount: 0, amount_tax: 0 },
            currency: 'cad',
            client_reference_id: caCase.id,
          }),
        },
      },
    } as any)

    const res = await paymentService.confirmStripe(caCase, { sessionId: 'cs_test_cad' })
    expect(res.paid).toBe(true)
    expect(markPaidSpy).toHaveBeenCalledWith(caCase.id, 'stripe', 'cs_test_cad', 5900, 'CAD', expect.objectContaining({ payment_status: 'paid' }))
  })

  it('webhook accepts partial discount, 100% discount, discounted missing subtotal, and undiscounted payments', async () => {
    const markPaidSpy = vi.spyOn(paymentService, 'markPaid').mockResolvedValue({
      paid: true,
      alreadyPaid: false,
      case: { ...baseCase, status: 'paid', paid_at: new Date().toISOString() },
    })
    vi.spyOn(caseService, 'get').mockResolvedValue(baseCase)

    // Partial discount (20% off: $59 -> $47.20)
    await paymentService.handleStripeEvent({
      id: 'evt_partial',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_partial',
          status: 'complete',
          payment_status: 'paid',
          amount_subtotal: 5900,
          amount_total: 4720,
          total_details: { amount_discount: 1180, amount_tax: 0 },
          currency: 'usd',
          client_reference_id: baseCase.id,
          payment_intent: 'pi_partial',
        },
      },
    })
    expect(markPaidSpy).toHaveBeenLastCalledWith(
      baseCase.id,
      'stripe',
      'cs_partial',
      4720,
      'USD',
      expect.objectContaining({
        session_id: 'cs_partial',
        amount_subtotal: 5900,
        amount_discount: 1180,
        payment_status: 'paid',
      })
    )

    // 100% discount ($59 -> $0, no_payment_required)
    await paymentService.handleStripeEvent({
      id: 'evt_full_off',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_full_off',
          status: 'complete',
          payment_status: 'no_payment_required',
          amount_subtotal: 5900,
          amount_total: 0,
          total_details: { amount_discount: 5900, amount_tax: 0 },
          currency: 'usd',
          client_reference_id: baseCase.id,
          payment_intent: null,
        },
      },
    })
    expect(markPaidSpy).toHaveBeenLastCalledWith(
      baseCase.id,
      'stripe',
      'cs_full_off',
      0,
      'USD',
      expect.objectContaining({
        session_id: 'cs_full_off',
        amount_subtotal: 5900,
        amount_discount: 5900,
        payment_status: 'no_payment_required',
      })
    )

    // Discounted event without amount_subtotal
    await paymentService.handleStripeEvent({
      id: 'evt_disc_no_subtotal',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_disc_no_subtotal',
          status: 'complete',
          payment_status: 'paid',
          amount_total: 2950,
          total_details: { amount_discount: 2950 },
          currency: 'usd',
          client_reference_id: baseCase.id,
        },
      },
    })
    expect(markPaidSpy).toHaveBeenLastCalledWith(
      baseCase.id,
      'stripe',
      'cs_disc_no_subtotal',
      2950,
      'USD',
      expect.objectContaining({ session_id: 'cs_disc_no_subtotal', amount_discount: 2950 })
    )

    // Normal undiscounted payment with tax ($59 + $5 tax = $64)
    await paymentService.handleStripeEvent({
      id: 'evt_full_price',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_full_price',
          status: 'complete',
          payment_status: 'paid',
          amount_subtotal: 5900,
          amount_total: 6400,
          total_details: { amount_discount: 0, amount_tax: 500 },
          currency: 'usd',
          client_reference_id: baseCase.id,
        },
      },
    })
    expect(markPaidSpy).toHaveBeenLastCalledWith(
      baseCase.id,
      'stripe',
      'cs_full_price',
      6400,
      'USD',
      expect.objectContaining({ session_id: 'cs_full_price', amount_subtotal: 5900, amount_discount: 0 })
    )
  })

  it('webhook still rejects underpriced undiscounted payments and undiscounted zero-dollar sessions', async () => {
    const markPaidSpy = vi.spyOn(paymentService, 'markPaid')
    vi.spyOn(caseService, 'get').mockResolvedValue(baseCase)

    await paymentService.handleStripeEvent({
      id: 'evt_tampered',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_tampered',
          status: 'complete',
          payment_status: 'paid',
          amount_subtotal: 1000,
          amount_total: 1000,
          total_details: { amount_discount: 0 },
          currency: 'usd',
          client_reference_id: baseCase.id,
        },
      },
    })
    await paymentService.handleStripeEvent({
      id: 'evt_tampered_no_subtotal',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_tampered_no_subtotal',
          status: 'complete',
          payment_status: 'paid',
          amount_total: 1000,
          currency: 'usd',
          client_reference_id: baseCase.id,
        },
      },
    })
    await paymentService.handleStripeEvent({
      id: 'evt_zero_no_discount',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_zero_no_discount',
          status: 'complete',
          payment_status: 'no_payment_required',
          amount_subtotal: 0,
          amount_total: 0,
          total_details: { amount_discount: 0 },
          currency: 'usd',
          client_reference_id: baseCase.id,
        },
      },
    })

    expect(markPaidSpy).not.toHaveBeenCalled()
  })

  it('duplicate discounted webhook delivery stays idempotent', async () => {
    ;(env as any).EMAIL_MODE = 'live'
    let emailsSent = 0
    emailService.setMockTransport(async () => {
      emailsSent++
      return { sent: true, mocked: true }
    })

    const { db } = await import('../../src/config/db')
    const upsertSpy = vi.fn().mockResolvedValue({ data: {}, error: null })
    vi.spyOn(db(), 'from').mockImplementation((table: string) => {
      if (table === 'payments') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: { case_id: baseCase.id }, error: null }),
              }),
            }),
          }),
          upsert: upsertSpy,
        } as any
      }
      return {} as any
    })

    const paidCase: CaseRow = {
      ...baseCase,
      status: 'paid',
      paid_at: '2026-12-16T05:00:00.000Z',
      payment_provider: 'stripe',
      amount_cents: 4720,
      currency: 'USD',
    }
    vi.spyOn(caseService, 'get').mockResolvedValue(paidCase)
    const updateSpy = vi.spyOn(caseService, 'update')

    const res = await paymentService.markPaid(baseCase.id, 'stripe', 'cs_dup_discount', 4720, 'USD', {
      session_id: 'cs_dup_discount',
      amount_subtotal: 5900,
      amount_discount: 1180,
    })

    expect(res.paid).toBe(true)
    expect(res.alreadyPaid).toBe(true)
    expect(upsertSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy).not.toHaveBeenCalled()
    expect(emailsSent).toBe(0)
  })
})
