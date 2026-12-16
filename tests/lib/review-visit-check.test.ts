import { describe, it, expect, vi } from 'vitest'

const fakeClient = vi.hoisted(() => ({
  customers: { search: vi.fn(async (_: unknown) => ({ customers: [{ id: 'C1' }] })) },
  orders: { search: vi.fn(async (_: unknown) => ({ orderEntries: [{ orderId: 'O1' }] })) },
  payments: { list: vi.fn(async (_: unknown): Promise<AsyncGenerator<{ id: string; status: string; customerId: string }, void>> => (async function* () {
    yield { id: 'P0', status: 'COMPLETED', customerId: 'OTHER' }
    yield { id: 'P1', status: 'FAILED', customerId: 'C9' }
    yield { id: 'P2', status: 'COMPLETED', customerId: 'C9' }
    throw new Error('should have stopped at the first match')
  })()) },
}))
vi.mock('@providers/square/client', () => ({ createSquareClient: () => fakeClient }))

import { checkRecentVisit, squareVisitApi, type VisitSquare } from '@lib/review-visit-check'

const now = new Date('2026-11-06T18:00:00Z')

function square(over: Partial<VisitSquare> = {}): { [K in keyof VisitSquare]: any } {
  return {
    customerIdsByEmail: vi.fn(async () => []),
    customerIdsByPhone: vi.fn(async () => []),
    hasCompletedOrder: vi.fn(async () => false),
    hasCompletedPayment: vi.fn(async () => false),
    ...over,
  }
}

describe('checkRecentVisit', () => {
  it('finds a completed order in the last 60 days for the customer found by email', async () => {
    const sq = square({ customerIdsByEmail: vi.fn(async () => ['C1']), hasCompletedOrder: vi.fn(async () => true) })
    expect(await checkRecentVisit({ email: ' Kaden+Visit@OurHometownStudio.com ' }, { now, square: sq })).toEqual({ found: true })
    expect(sq.customerIdsByEmail).toHaveBeenCalledWith('kaden+visit@ourhometownstudio.com')
    expect(sq.hasCompletedOrder).toHaveBeenCalledWith(['C1'], '2026-09-07T18:00:00.000Z', '2026-11-06T18:00:00.000Z')
  })
  it('also looks up the phone, in E.164, and checks every customer found', async () => {
    const sq = square({ customerIdsByEmail: vi.fn(async () => ['C1']), customerIdsByPhone: vi.fn(async () => ['C2', 'C1']), hasCompletedOrder: vi.fn(async () => true) })
    await checkRecentVisit({ email: 'kaden+visit@ourhometownstudio.com', phone: '(402) 980-2907' }, { now, square: sq })
    expect(sq.customerIdsByPhone).toHaveBeenCalledWith('+14029802907')
    expect(sq.hasCompletedOrder.mock.calls[0][0]).toEqual(['C1', 'C2'])
  })
  it('a party guest: no order has the customer, but a completed payment does', async () => {
    const sq = square({ customerIdsByEmail: vi.fn(async () => ['C1']), hasCompletedPayment: vi.fn(async () => true) })
    expect(await checkRecentVisit({ email: 'kaden+party@ourhometownstudio.com' }, { now, square: sq })).toEqual({ found: true })
    expect(sq.hasCompletedPayment).toHaveBeenCalledWith(['C1'], '2026-09-07T18:00:00.000Z', '2026-11-06T18:00:00.000Z')
  })
  it('an order match skips the payments lookup', async () => {
    const sq = square({ customerIdsByEmail: vi.fn(async () => ['C1']), hasCompletedOrder: vi.fn(async () => true) })
    await checkRecentVisit({ email: 'kaden+order@ourhometownstudio.com' }, { now, square: sq })
    expect(sq.hasCompletedPayment).not.toHaveBeenCalled()
  })
  it('says why when there is no visit', async () => {
    expect(await checkRecentVisit({ email: 'kaden+nobody@ourhometownstudio.com' }, { now, square: square() }))
      .toEqual({ found: false, reason: 'no Square customer or waiver has this email or phone' })
    const known = square({ customerIdsByEmail: vi.fn(async () => ['C1']) })
    expect(await checkRecentVisit({ email: 'kaden+old@ourhometownstudio.com' }, { now, square: known }))
      .toEqual({ found: false, reason: 'no paid visit or waiver found in the last 60 days' })    // Both were asked: no order AND no payment.
    expect(known.hasCompletedOrder).toHaveBeenCalled()
    expect(known.hasCompletedPayment).toHaveBeenCalled()
  })
  it('signed a waiver or got the review email: counts, without asking Square', async () => {
    const sq = square()
    const cameIn = vi.fn(async () => 'signed a waiver')
    expect(await checkRecentVisit({ email: ' Guest@Example.com ', phone: '(402) 980-2907' }, { now, square: sq, cameIn })).toEqual({ found: true })
    expect(cameIn).toHaveBeenCalledWith({ email: 'guest@example.com', phone: '4029802907' })
    expect(sq.customerIdsByEmail).not.toHaveBeenCalled()
    // Works with Square not connected too.
    expect(await checkRecentVisit({ email: 'guest@example.com' }, { now, square: null, cameIn })).toEqual({ found: true })
  })
  it('a card payment with only a receipt email (no Square customer) counts', async () => {
    const sq = { ...square(), hasPaymentByEmail: vi.fn(async () => true) }
    expect(await checkRecentVisit({ email: 'Buyer@Example.com' }, { now, square: sq, cameIn: async () => null })).toEqual({ found: true })
    expect(sq.hasPaymentByEmail).toHaveBeenCalledWith('buyer@example.com', '2026-09-07T18:00:00.000Z', '2026-11-06T18:00:00.000Z')
  })
  it('without Square connected, nothing counts as a visit', async () => {
    expect((await checkRecentVisit({ email: 'kaden+x@ourhometownstudio.com' }, { now, square: null })).found).toBe(false)
  })
  it('a Square error is thrown for the caller to hold the card', async () => {
    const sq = square({ customerIdsByEmail: vi.fn(async () => { throw new Error('Square down') }) })
    await expect(checkRecentVisit({ email: 'kaden+x@ourhometownstudio.com' }, { now, square: sq })).rejects.toThrow('Square down')
  })
})

describe('squareVisitApi (the Square calls themselves)', () => {
  it('only searches customers and orders (read-only), at the studio location, completed, by closed date', async () => {
    const api = squareVisitApi({ accessToken: 't', environment: 'sandbox', locationId: 'LOC1', applicationId: 'a' })
    expect(await api.customerIdsByEmail('kaden+x@ourhometownstudio.com')).toEqual(['C1'])
    expect(fakeClient.customers.search).toHaveBeenCalledWith({ query: { filter: { emailAddress: { exact: 'kaden+x@ourhometownstudio.com' } } } })
    expect(await api.hasCompletedOrder(['C1'], '2026-09-07T18:00:00.000Z', '2026-11-06T18:00:00.000Z')).toBe(true)
    expect(fakeClient.orders.search).toHaveBeenCalledWith({
      locationIds: ['LOC1'],
      limit: 1,
      returnEntries: true,
      query: {
        filter: {
          customerFilter: { customerIds: ['C1'] },
          stateFilter: { states: ['COMPLETED'] },
          dateTimeFilter: { closedAt: { startAt: '2026-09-07T18:00:00.000Z', endAt: '2026-11-06T18:00:00.000Z' } },
        },
        sort: { sortField: 'CLOSED_AT', sortOrder: 'DESC' },
      },
    })
    expect(Object.keys(fakeClient)).toEqual(['customers', 'orders', 'payments'])
  })
  it('lists payments at the studio location since the window start, sorted (required in v44), stopping at the first match', async () => {
    const api = squareVisitApi({ accessToken: 't', environment: 'sandbox', locationId: 'LOC1', applicationId: 'a' })
    expect(await api.hasCompletedPayment(['C9'], '2026-09-07T18:00:00.000Z', '2026-11-06T18:00:00.000Z')).toBe(true)
    expect(fakeClient.payments.list).toHaveBeenCalledWith({ beginTime: '2026-09-07T18:00:00.000Z', endTime: '2026-11-06T18:00:00.000Z', locationId: 'LOC1', sortField: 'CREATED_AT' })
  })
  it('a failed payment, or someone else’s, is not a visit', async () => {
    fakeClient.payments.list.mockImplementationOnce(async () => (async function* () {
      yield { id: 'P1', status: 'FAILED', customerId: 'C9' }
      yield { id: 'P2', status: 'COMPLETED', customerId: 'OTHER' }
    })())
    const api = squareVisitApi({ accessToken: 't', environment: 'sandbox', locationId: 'LOC1', applicationId: 'a' })
    expect(await api.hasCompletedPayment(['C9'], '2026-09-07T18:00:00.000Z', '2026-11-06T18:00:00.000Z')).toBe(false)
  })
})
