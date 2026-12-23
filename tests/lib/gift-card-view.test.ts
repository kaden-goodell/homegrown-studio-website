// tests/lib/gift-card-view.test.ts
// "See your card": the link in the gift card text and email (Kaden, 22 Dec 2026).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { sendEmail, sendQuoText } = vi.hoisted(() => ({ sendEmail: vi.fn(), sendQuoText: vi.fn() }))
vi.mock('@lib/email', () => ({ sendEmail, gmailLogin: vi.fn().mockResolvedValue(null) }))
vi.mock('@lib/quo', () => ({ sendQuoText }))

import type { GiftCardSale } from '@lib/gift-card-sales'
import { giftCardViewToken, giftCardViewUrl, readGiftCardViewToken } from '@lib/gift-card-view'
import { sendGiftCard, giftCardEmail } from '@lib/gift-card-emails'

const GAN = '7783000000005592'
const sale = (over: Partial<GiftCardSale> = {}): GiftCardSale => ({
  id: 'G-VTER84', createdAt: '2026-12-22T19:00:00.000Z', draftId: 'd', design: 'holiday', amountCents: 5000,
  buyer: { name: 'Kaden Goodell', email: 'kaden+b@ourhometownstudio.com', phone: '4029802907' },
  recipient: { name: 'Catherine', via: 'text', email: null, phone: '4029802907' },
  note: 'Merry Christmas, love you', sendOn: null, squareOrderId: 'sq', lineUid: 'gift-card-5000', paymentId: 'p', receiptUrl: null,
  giftCardId: 'gftc:1', gan: GAN, status: 'paid', sentAt: null, ...over,
})

beforeEach(() => {
  vi.clearAllMocks()
  sendEmail.mockResolvedValue({ sent: true })
  sendQuoText.mockResolvedValue(undefined)
})

describe('the card link', () => {
  it('reads back the sale it names', () => {
    expect(readGiftCardViewToken(giftCardViewToken('G-VTER84'))).toBe('G-VTER84')
    expect(giftCardViewUrl('https://ourhometownstudio.com/', 'G-VTER84')).toMatch(/^https:\/\/ourhometownstudio\.com\/gift-cards\/c\/G-VTER84\.[A-Za-z0-9_-]{16}$/)
  })
  it('refuses a changed, swapped or made-up link', () => {
    const t = giftCardViewToken('G-VTER84')
    expect(readGiftCardViewToken(t.replace('G-VTER84', 'G-VTER85'))).toBeNull()
    expect(readGiftCardViewToken(`G-VTER85.${t.split('.')[1]}`)).toBeNull()
    expect(readGiftCardViewToken(`${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`)).toBeNull()
    expect(readGiftCardViewToken('G-VTER84')).toBeNull()
    expect(readGiftCardViewToken('G-VTER84.')).toBeNull()
    expect(readGiftCardViewToken('nope.abc')).toBeNull()
    expect(readGiftCardViewToken(undefined)).toBeNull()
  })
  it('never carries the card number', () => {
    expect(giftCardViewUrl('https://ourhometownstudio.com', 'G-VTER84')).not.toContain(GAN.slice(-4))
  })
})

describe('the gift card text', () => {
  it('has the approved wording, with the link before the number', async () => {
    await sendGiftCard(sale(), 'https://ourhometownstudio.com')
    const content: string = sendQuoText.mock.calls[0][0].content
    const link = giftCardViewUrl('https://ourhometownstudio.com', 'G-VTER84')
    expect(content).toBe(`Kaden sent you a $50 Hometown Studio gift card! "Merry Christmas, love you" See your card: ${link} Card number 7783 0000 0000 5592. Show it at the register or use it when you book online.`)
  })
  it('leaves the note out when there is none', async () => {
    await sendGiftCard(sale({ note: '' }), 'https://ourhometownstudio.com')
    expect(sendQuoText.mock.calls[0][0].content).toMatch(/^Kaden sent you a \$50 Hometown Studio gift card! See your card: /)
  })
})

describe('the gift card email', () => {
  it('has a See your card button and link', () => {
    const e = giftCardEmail(sale({ recipient: { name: 'Catherine', via: 'email', email: 'c@x.com', phone: null } }), 'https://ourhometownstudio.com')
    const link = giftCardViewUrl('https://ourhometownstudio.com', 'G-VTER84')
    expect(e.html).toContain(link)
    expect(e.html).toContain('See your card')
    expect(e.text).toContain(`See your card: ${link}`)
  })
})
