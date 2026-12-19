// tests/lib/gift-card-sales.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { gc } = vi.hoisted(() => ({ gc: { current: null as any } }))
vi.mock('@config/providers', () => ({ providers: { get giftcard() { return gc.current } } }))
const { sendGiftCard } = vi.hoisted(() => ({ sendGiftCard: vi.fn() }))
vi.mock('@lib/gift-card-emails', async (orig) => ({ ...(await orig() as any), sendGiftCard }))

import { readSaleInput, isDue, saveSale, getSale, type GiftCardSale } from '@lib/gift-card-sales'
import { finishSale, loadCard } from '@lib/gift-card-fulfil'
import { giftCardEmail, giftCardReceiptEmail, groupGan } from '@lib/gift-card-emails'
import { MockGiftCardProvider } from '@providers/mock/giftcard'

const NOON = new Date('2026-12-19T18:00:00Z') // Dec 19, studio time
const base = {
  design: 'cream', amountCents: 2500, note: '',
  buyer: { name: 'Test Buyer', email: 'Kaden+B@ourhometownstudio.com', phone: '402-980-2907' },
  recipient: { via: 'email', name: 'Friend', email: 'kaden+f@ourhometownstudio.com' },
}

describe('readSaleInput', () => {
  it('cleans what it keeps', () => {
    const r = readSaleInput(base, NOON)
    expect(r).toMatchObject({ amountCents: 2500, buyer: { email: 'kaden+b@ourhometownstudio.com', phone: '4029802907' }, recipient: { via: 'email', phone: null }, sendOn: null })
  })
  it('today means right away; tomorrow through 90 days is a send date; outside is refused', () => {
    expect(readSaleInput({ ...base, sendOn: '2026-12-19' }, NOON)).toMatchObject({ sendOn: null })
    expect(readSaleInput({ ...base, sendOn: '2026-12-25' }, NOON)).toMatchObject({ sendOn: '2026-12-25' })
    expect(typeof readSaleInput({ ...base, sendOn: '2026-12-18' }, NOON)).toBe('string')
    expect(typeof readSaleInput({ ...base, sendOn: '2027-03-20' }, NOON)).toBe('string')
  })
  it('"send it to me" needs no recipient details and ignores a send date', () => {
    expect(readSaleInput({ ...base, recipient: { via: 'me' }, sendOn: '2026-12-25' }, NOON)).toMatchObject({ recipient: { via: 'me', name: 'Test Buyer' }, sendOn: null })
  })
  it('whole dollars from $10 to $500 only', () => {
    for (const a of [999, 1000, 50000, 50100, 1050, '5000']) expect(typeof readSaleInput({ ...base, amountCents: a }, NOON) === 'string').toBe(!(a === 1000 || a === 50000))
  })
})

const sale = (over: Partial<GiftCardSale> = {}): GiftCardSale => ({
  id: 'G-ABC234', createdAt: NOON.toISOString(), draftId: 'd', design: 'holiday', amountCents: 5000,
  buyer: { name: 'Test Buyer', email: 'kaden+b@ourhometownstudio.com', phone: '4029802907' },
  recipient: { name: 'Friend', via: 'email', email: 'kaden+f@ourhometownstudio.com', phone: null },
  note: '', sendOn: null, squareOrderId: 'sq-1', lineUid: 'gift-card-5000', paymentId: 'p', receiptUrl: null,
  giftCardId: null, gan: null, status: 'needs_card', sentAt: null, ...over,
})

describe('isDue (the 8 AM job)', () => {
  it('picks up unloaded cards, cards dated today or earlier, and a send-now that never went', () => {
    expect(isDue(sale(), NOON)).toBe(true)
    expect(isDue(sale({ status: 'scheduled', sendOn: '2026-12-19' }), NOON)).toBe(true)
    expect(isDue(sale({ status: 'scheduled', sendOn: '2026-12-25' }), NOON)).toBe(false)
    expect(isDue(sale({ status: 'sent', sentAt: null }), NOON)).toBe(true)
    expect(isDue(sale({ status: 'sent', sentAt: NOON.toISOString() }), NOON)).toBe(false)
    expect(isDue(sale({ status: 'sent', sendError: 'bounced' }), NOON)).toBe(false) // owners were told; no daily resend
  })
})

describe('finishing a sale', () => {
  beforeEach(() => {
    process.env.BLOB_STORE_FS_DIR = mkdtempSync(join(tmpdir(), 'gc-sales-'))
    gc.current = new MockGiftCardProvider()
    sendGiftCard.mockReset().mockResolvedValue(true)
  })
  it('a rerun after the card was made finishes the SAME card, never a second one', async () => {
    const real = gc.current.activateFromOrder.bind(gc.current)
    gc.current.activateFromOrder = vi.fn().mockRejectedValueOnce(new Error('timeout')).mockImplementation(real)
    const createSpy = vi.spyOn(gc.current, 'createDigital')
    await saveSale(sale())
    await expect(loadCard(sale(), NOON)).rejects.toThrow('timeout')
    const half = (await getSale('G-ABC234'))!
    expect(half.giftCardId).toBeTruthy()
    const done = await finishSale(half, 'https://ourhometownstudio.com', NOON)
    expect(done).toMatchObject({ status: 'sent', giftCardId: half.giftCardId })
    expect(createSpy).toHaveBeenCalledTimes(1)
    expect((await gc.current.get(half.giftCardId)).balanceCents).toBe(5000)
  })
  it('the order line already loaded THIS card (lost answer) is fine; a different card is an error', async () => {
    const card = await gc.current.createDigital({ idempotencyKey: 'sq-1:gc' })
    await gc.current.activateFromOrder({ giftCardId: card.id, orderId: 'sq-1', lineItemUid: 'gift-card-5000', idempotencyKey: 'x' })
    await saveSale(sale({ giftCardId: card.id, gan: card.gan }))
    expect((await loadCard(sale({ giftCardId: card.id, gan: card.gan }), NOON)).status).toBe('sent')
    const other = await gc.current.createDigital({ idempotencyKey: 'other' })
    await expect(loadCard(sale({ giftCardId: other.id }), NOON)).rejects.toThrow(/different gift card/)
  })
  it('a failed send is saved as sendError, not retried every morning', async () => {
    sendGiftCard.mockResolvedValue(false)
    await saveSale(sale())
    const done = await finishSale(sale(), 'https://x', NOON)
    expect(done).toMatchObject({ status: 'sent', sentAt: null, sendError: 'not sent' })
    expect(isDue(done, NOON)).toBe(false)
  })
})

describe('the card email', () => {
  it('shows the number grouped, the amount, the note, and the design picture from the site', () => {
    const e = giftCardEmail(sale({ gan: '7783328644400171', note: 'Go make something <3', status: 'sent' }), 'https://ourhometownstudio.com')
    expect(e.subject).toMatch(/^Test Buyer sent you a Hometown Studio gift card/)
    expect(e.text).toContain('7783 3286 4440 0171')
    // On a narrow phone the number wraps between its two halves, never mid-group.
    expect(e.html).toContain('<span style="white-space:nowrap">7783&nbsp;3286</span> <span style="white-space:nowrap">4440&nbsp;0171</span>')
    expect(e.html).toContain('$50')
    expect(e.html).toContain('Go make something &lt;3')
    expect(e.html).toContain('https://ourhometownstudio.com/images/gift-cards/holiday.jpg')
    expect(e.text).not.toMatch(/happy holidays/i)
    expect(groupGan('7783328644400171')).toBe('7783 3286 4440 0171')
  })

  it('the receipt never carries the card number', () => {
    const e = giftCardReceiptEmail(sale({ gan: '7783328644400171', status: 'sent' }), 'https://ourhometownstudio.com')
    expect(e.html + e.text).not.toMatch(/7783|0171/)
    expect(e.html).toContain('$50')
    expect(e.html).toContain('https://ourhometownstudio.com/images/email/logo-vines-dark.png')
  })
})
