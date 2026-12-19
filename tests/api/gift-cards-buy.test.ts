// tests/api/gift-cards-buy.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { bypass } = vi.hoisted(() => ({ bypass: vi.fn().mockReturnValue(false) }))
vi.mock('@lib/dev-flags', () => ({ paymentBypassEnabled: bypass }))
const { sendGiftCard } = vi.hoisted(() => ({ sendGiftCard: vi.fn() }))
vi.mock('@lib/gift-card-emails', async (orig) => ({
  ...(await orig() as any),
  sendGiftCard,
  sendGiftCardReceipt: vi.fn().mockResolvedValue({ sent: true }),
  sendGiftCardOwnerNotice: vi.fn().mockResolvedValue({ sent: true }),
}))
vi.mock('@lib/posthog-server', () => ({ reportBooking: vi.fn().mockResolvedValue(undefined) }))
const createOrder = vi.fn(); const processPayment = vi.fn(); const cancelOrder = vi.fn(); const findOrderPayment = vi.fn(); const findOrCreate = vi.fn()
const { gc } = vi.hoisted(() => ({ gc: { current: null as any } }))
vi.mock('@config/providers', () => ({
  providers: {
    payment: {
      createOrder: (...a: any[]) => createOrder(...a), processPayment: (...a: any[]) => processPayment(...a),
      cancelOrder: (...a: any[]) => cancelOrder(...a), findOrderPayment: (...a: any[]) => findOrderPayment(...a),
    },
    customer: { findOrCreate: (...a: any[]) => findOrCreate(...a) },
    get giftcard() { return gc.current },
  },
}))

import { POST } from '../../src/pages/api/gift-cards/buy.json'
import { listSales, markPending } from '@lib/gift-card-sales'
import { MockGiftCardProvider } from '@providers/mock/giftcard'
import { sendGiftCardOwnerNotice, sendGiftCardReceipt } from '@lib/gift-card-emails'

const DRAFT = '0f8fad5b-d9cb-469f-a165-70867728950e'
const ATTEMPT = '9b2f6a52-7c1e-4d7a-9a51-1f1f1f1f1f1f'
let ip = 0
const call = (body: unknown) => POST({
  clientAddress: `203.0.113.${++ip}`,
  request: new Request('https://ourhometownstudio.com/api/gift-cards/buy.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
} as any)

beforeEach(() => {
  process.env.BLOB_STORE_FS_DIR = mkdtempSync(join(tmpdir(), 'gc-buy-'))
  vi.clearAllMocks()
  bypass.mockReturnValue(false)
  gc.current = new MockGiftCardProvider()
  sendGiftCard.mockResolvedValue(true)
  findOrCreate.mockResolvedValue({ id: 'cust' })
  findOrderPayment.mockResolvedValue(null)
  createOrder.mockImplementation(async ({ lineItems }: any) => ({ id: 'sq-order', version: 1, lineItems, discounts: [], currency: 'USD', status: 'open', totalAmount: lineItems.reduce((t: number, l: any) => t + l.quantity * l.pricePerUnit, 0) }))
  processPayment.mockResolvedValue({ id: 'pay', orderId: 'sq-order', amount: 5000, status: 'completed', receiptUrl: 'https://r' })
})

const good = (over: Record<string, unknown> = {}) => ({
  draftId: DRAFT, attemptId: ATTEMPT, design: 'cream', amountCents: 5000, note: 'Merry Christmas!', paymentToken: 'tok',
  buyer: { name: 'Test Buyer', email: 'kaden+gcbuyer@ourhometownstudio.com', phone: '(402) 980-2907' },
  recipient: { via: 'email', name: 'Test Friend', email: 'kaden+gcfriend@ourhometownstudio.com' },
  ...over,
})

describe('POST /api/gift-cards/buy.json', () => {
  it('sells one untaxed GIFT_CARD line, loads a real card from that order, and sends it', async () => {
    const res = await call(good())
    expect(res.status).toBe(200)
    const line = createOrder.mock.calls[0][0].lineItems
    expect(line).toEqual([{ name: 'Gift Card', quantity: 1, pricePerUnit: 5000, itemType: 'GIFT_CARD', uid: 'gift-card-5000', note: 'For Test Friend' }])
    expect(line[0].tax).toBeUndefined()
    expect(processPayment.mock.calls[0][0]).toMatchObject({ amount: 5000, idempotencyKey: `${ATTEMPT}:pay` })
    const [sale] = await listSales()
    expect(sale).toMatchObject({ status: 'sent', amountCents: 5000, design: 'cream', squareOrderId: 'sq-order' })
    expect(sale.sentAt).toBeTruthy()
    const card = await gc.current.get(sale.giftCardId)
    expect(card).toMatchObject({ state: 'ACTIVE', balanceCents: 5000, gan: sale.gan })
    expect(sendGiftCard).toHaveBeenCalledTimes(1)
    expect(sendGiftCardReceipt).toHaveBeenCalledTimes(1)
  })

  it('a send date in the future loads the card now but waits to send it', async () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
    const res = await call(good({ sendOn: future }))
    expect(res.status).toBe(200)
    expect((await res.json()).data.sendOn).toBe(future)
    const [sale] = await listSales()
    expect(sale).toMatchObject({ status: 'scheduled', sendOn: future, sentAt: null })
    expect((await gc.current.get(sale.giftCardId)).state).toBe('ACTIVE')
    expect(sendGiftCard).not.toHaveBeenCalled()
  })

  it('refuses bad input before anything reaches Square', async () => {
    for (const bad of [
      good({ amountCents: 500 }), good({ amountCents: 60000 }), good({ amountCents: 2550 }), good({ design: 'gold' }),
      good({ recipient: { via: 'email', name: 'X', email: 'nope' } }), good({ recipient: { via: 'text', name: 'X', phone: '123' } }),
      good({ recipient: { via: 'email', name: '', email: 'a@b.co' } }), good({ sendOn: '2099-01-01' }),
    ]) expect((await call(bad)).status).toBe(400)
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('a second press of the same order returns the first sale, no second charge or card', async () => {
    await call(good())
    const again = await call(good())
    expect(again.status).toBe(200)
    expect(processPayment).toHaveBeenCalledTimes(1)
    expect(await listSales()).toHaveLength(1)
  })

  it('declined: cancels the order, saves nothing, makes no card', async () => {
    processPayment.mockResolvedValueOnce({ id: 'pay', orderId: 'sq-order', amount: 0, status: 'failed' })
    expect((await call(good())).status).toBe(402)
    expect(cancelOrder).toHaveBeenCalled()
    expect(await listSales()).toEqual([])
  })

  it('unclear charge: says unknown, and a retry with a new attempt finds the earlier payment instead of charging again', async () => {
    processPayment.mockRejectedValueOnce(new Error('socket hang up'))
    const first = await call(good())
    expect((await first.json()).code).toBe('unknown_outcome')
    findOrderPayment.mockImplementation(async (id: string) => (id === 'sq-order' ? { id: 'pay-earlier', orderId: 'sq-order', amount: 5000, status: 'completed', receiptUrl: null } : null))
    const retry = await call(good({ attemptId: '1c2f6a52-7c1e-4d7a-9a51-1f1f1f1f1f1f' }))
    expect(retry.status).toBe(200)
    expect(processPayment).toHaveBeenCalledTimes(1)
    expect((await listSales())[0].paymentId).toBe('pay-earlier')
  })

  it('paid but the card would not load: keeps the sale as needs_card, tells Kaden, and the buyer hears "within a day"', async () => {
    gc.current.activateFromOrder = vi.fn().mockRejectedValue(new Error('Square 500'))
    const res = await call(good())
    expect(res.status).toBe(200)
    expect((await res.json()).data.delayed).toBe(true)
    const [sale] = await listSales()
    expect(sale.status).toBe('needs_card')
    expect(sale.giftCardId).toBeTruthy() // made, so the retry loads the SAME card
    expect(vi.mocked(sendGiftCardOwnerNotice).mock.calls[0][1]).toMatch(/isn't loaded/)
    expect(sendGiftCard).not.toHaveBeenCalled()
  })

  it('preview/dev (payments bypassed): no Square at all, a simulated sale', async () => {
    bypass.mockReturnValue(true)
    expect((await call(good({ paymentToken: undefined }))).status).toBe(200)
    expect(createOrder).not.toHaveBeenCalled()
    const [sale] = await listSales({ includeSimulated: true })
    expect(sale).toMatchObject({ simulated: true, giftCardId: 'simulated', status: 'sent' })
    expect(sale.gan).toMatch(/^7783\d{12}$/)
  })
})
