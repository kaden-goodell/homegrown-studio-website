// tests/lib/gift-card-fix-bounces.test.ts
// "Wrong address? Fix it", "Email + text", and catching a bounced card email (Kaden, 19 Dec 2026).
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { sendEmail, sendQuoText } = vi.hoisted(() => ({ sendEmail: vi.fn(), sendQuoText: vi.fn() }))
vi.mock('@lib/email', () => ({ sendEmail, gmailLogin: vi.fn().mockResolvedValue(null) }))
vi.mock('@lib/quo', () => ({ sendQuoText }))
vi.mock('@lib/posthog-server', () => ({ reportServerEvent: vi.fn().mockResolvedValue(undefined), reportBooking: vi.fn() }))

import { readSaleInput, saveSale, getSale, type GiftCardSale } from '@lib/gift-card-sales'
import { giftCardFixToken, giftCardFixUrl, readGiftCardFixToken, readFixInput, fixRefusal, applyFix, MAX_FIXES } from '@lib/gift-card-fix'
import { failedRecipients, matchBounce, checkGiftCardBounces, type Bounce } from '@lib/gift-card-bounces'
import { sendGiftCard, giftCardReceiptEmail, giftCardBounceEmail } from '@lib/gift-card-emails'
import { GET, POST } from '../../src/pages/api/gift-cards/fix.json'

const SENT_AT = '2026-12-19T19:52:25.000Z'
const sale = (over: Partial<GiftCardSale> = {}): GiftCardSale => ({
  id: 'G-VTER84', createdAt: SENT_AT, draftId: 'd', design: 'holiday', amountCents: 1000,
  buyer: { name: 'Kaden Goodell', email: 'kaden+b@ourhometownstudio.com', phone: '4029802907' },
  recipient: { name: 'Catherine', via: 'email', email: 'catherine.goodell@gmail.com', phone: null },
  note: '', sendOn: null, squareOrderId: 'sq', lineUid: 'gift-card-1000', paymentId: 'p', receiptUrl: null,
  giftCardId: 'gftc:1', gan: '7783000000005592', status: 'sent', sentAt: SENT_AT, ...over,
})
const bounce = (over: Partial<Bounce> = {}): Bounce => ({ messageId: '<b1@mail.gmail.com>', date: '2026-12-19T19:52:27.000Z', failed: ['catherine.goodell@gmail.com'], ...over })

let ip = 0
const get = (t: string) => GET({ url: new URL(`https://ourhometownstudio.com/api/gift-cards/fix.json?t=${encodeURIComponent(t)}`), clientAddress: `198.51.100.${++ip}` } as any)
const post = (body: unknown) => POST({
  url: new URL('https://ourhometownstudio.com/api/gift-cards/fix.json'), clientAddress: `198.51.100.${++ip}`,
  request: new Request('https://ourhometownstudio.com/api/gift-cards/fix.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
} as any)

beforeEach(() => {
  process.env.BLOB_STORE_FS_DIR = mkdtempSync(join(tmpdir(), 'gc-fix-'))
  vi.clearAllMocks()
  sendEmail.mockResolvedValue({ sent: true })
  sendQuoText.mockResolvedValue(undefined)
})

describe('Email + text', () => {
  it('needs both an email and a phone', () => {
    const base = { design: 'cream', amountCents: 2500, buyer: { name: 'B', email: 'b@x.com', phone: '4029802907' } }
    expect(readSaleInput({ ...base, recipient: { via: 'both', name: 'F', email: 'f@x.com', phone: '4029802907' } })).toMatchObject({ recipient: { via: 'both', email: 'f@x.com', phone: '4029802907' } })
    expect(readSaleInput({ ...base, recipient: { via: 'both', name: 'F', email: 'f@x.com' } })).toBe('Check their phone number.')
    expect(readSaleInput({ ...base, recipient: { via: 'both', name: 'F', phone: '4029802907' } })).toBe('Check their email address.')
  })
  it('sends both; counts as sent when one of them goes', async () => {
    const s = sale({ recipient: { name: 'C', via: 'both', email: 'c@x.com', phone: '4029802907' } })
    expect(await sendGiftCard(s, 'https://ourhometownstudio.com')).toBe(true)
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'c@x.com' }))
    expect(sendQuoText).toHaveBeenCalledWith(expect.objectContaining({ to: '4029802907' }))
    sendQuoText.mockRejectedValueOnce(new Error('quo down'))
    expect(await sendGiftCard(s, 'https://ourhometownstudio.com')).toBe(true)
    sendQuoText.mockRejectedValueOnce(new Error('quo down')); sendEmail.mockResolvedValueOnce({ sent: false })
    expect(await sendGiftCard(s, 'https://ourhometownstudio.com')).toBe(false)
  })
})

describe('the fix-it link', () => {
  it('is signed for one sale; anything else is refused', () => {
    expect(readGiftCardFixToken(giftCardFixToken('G-VTER84'))).toBe('G-VTER84')
    expect(readGiftCardFixToken(giftCardFixToken('G-VTER84') + 'x')).toBeNull()
    expect(readGiftCardFixToken(giftCardFixToken('G-VTER84', Date.now() - 200 * 864e5))).toBeNull()
    expect(giftCardFixUrl('https://ourhometownstudio.com/', 'G-VTER84')).toMatch(/^https:\/\/ourhometownstudio\.com\/gift-cards\/fix\?t=/)
  })
  it('is in the buyer receipt, but not for a "send it to me" card', () => {
    expect(giftCardReceiptEmail(sale(), 'https://ourhometownstudio.com').html).toContain('/gift-cards/fix?t=')
    expect(giftCardReceiptEmail(sale({ recipient: { name: 'Kaden', via: 'me', email: null, phone: null } }), 'https://ourhometownstudio.com').html).not.toContain('/gift-cards/fix')
  })
  it('reads email, text, or both', () => {
    expect(readFixInput({ via: 'email', name: 'C', email: 'Catherine@OurHometownStudio.com' })).toEqual({ via: 'email', name: 'C', email: 'catherine@ourhometownstudio.com', phone: null })
    expect(readFixInput({ via: 'text', name: 'C', phone: '(402) 980-2907' })).toEqual({ via: 'text', name: 'C', email: null, phone: '4029802907' })
    expect(readFixInput({ via: 'both', name: 'C', email: 'c@x.com' })).toBe('Check the mobile number.')
    expect(readFixInput({ via: 'email', name: '', email: 'c@x.com' })).toBe('Add their name.')
  })
  it('refuses a "send it to me" card and a card changed too many times', () => {
    expect(fixRefusal(sale({ recipient: { name: 'K', via: 'me', email: null, phone: null } }))).toBe('not_for_me')
    expect(fixRefusal(sale({ fixes: MAX_FIXES }))).toBe('too_many')
    expect(fixRefusal(sale())).toBeNull()
  })
  it('a sent (or bounced) card goes again to the new address; the bounce is cleared', async () => {
    await saveSale(sale({ bouncedTo: 'catherine.goodell@gmail.com', bouncedAt: SENT_AT }))
    const after = await applyFix((await getSale('G-VTER84'))!, { via: 'email', name: 'Catherine', email: 'catherine@ourhometownstudio.com', phone: null }, 'https://ourhometownstudio.com')
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'catherine@ourhometownstudio.com' }))
    expect(after).toMatchObject({ recipient: { email: 'catherine@ourhometownstudio.com' }, fixes: 1, status: 'sent' })
    expect(after.bouncedTo).toBeUndefined()
    expect((await getSale('G-VTER84'))!.recipient.email).toBe('catherine@ourhometownstudio.com')
  })
  it('a card still waiting for its day is only saved, not sent early', async () => {
    await saveSale(sale({ status: 'scheduled', sentAt: null, sendOn: '2026-12-25' }))
    const after = await applyFix((await getSale('G-VTER84'))!, { via: 'text', name: 'Catherine', email: null, phone: '4029802907' }, 'https://ourhometownstudio.com')
    expect(sendEmail).not.toHaveBeenCalled(); expect(sendQuoText).not.toHaveBeenCalled()
    expect(after).toMatchObject({ status: 'scheduled', recipient: { via: 'text', phone: '4029802907' } })
  })
})

describe('the fix-it route', () => {
  it('shows the card, then fixes and resends it; Kaden gets a quiet note', async () => {
    await saveSale(sale({ bouncedTo: 'catherine.goodell@gmail.com' }))
    const t = giftCardFixToken('G-VTER84')
    const shown = await (await get(t)).json()
    expect(shown.data).toMatchObject({ id: 'G-VTER84', bouncedTo: 'catherine.goodell@gmail.com', refusal: null })
    expect(JSON.stringify(shown)).not.toContain('7783') // never the card number
    const res = await post({ t, via: 'email', name: 'Catherine', email: 'catherine@ourhometownstudio.com' })
    expect(res.status).toBe(200)
    expect((await res.json()).data).toMatchObject({ resent: true, sent: true })
    const sent = sendEmail.mock.calls.map((c) => c[0])
    expect(sent.some((m) => m.to === 'catherine@ourhometownstudio.com' && /sent you/.test(m.subject))).toBe(true) // the card itself
    const notes = sent.filter((m) => m.subject.startsWith('Gift card G-VTER84'))
    expect(notes.length).toBeGreaterThan(0)
    expect(notes.every((m) => m.to.startsWith('kaden@'))).toBe(true) // the note is Kaden's only
  })
  it('refuses a forged or missing link', async () => {
    expect((await get('nope')).status).toBe(404)
    expect((await post({ t: 'nope', via: 'email', name: 'C', email: 'c@x.com' })).status).toBe(404)
  })
})

describe('bounces', () => {
  it('reads the failed address from Gmail\'s header, else the message text', () => {
    expect(failedRecipients('X-Failed-Recipients: Catherine.Goodell@gmail.com\r\n')).toEqual(['catherine.goodell@gmail.com'])
    expect(failedRecipients('', "Your message wasn't delivered to someone@nowhere.example because the address couldn't be found.")).toEqual(['someone@nowhere.example'])
    expect(failedRecipients('', 'hello')).toEqual([])
  })
  it('matches an emailed (or email + text) card sent shortly before; not an old one, not a texted one', () => {
    expect(matchBounce([sale()], bounce())?.sale.id).toBe('G-VTER84')
    expect(matchBounce([sale({ recipient: { name: 'C', via: 'both', email: 'catherine.goodell@gmail.com', phone: '4029802907' } })], bounce())).not.toBeNull()
    expect(matchBounce([sale({ sentAt: '2026-12-10T00:00:00Z' })], bounce())).toBeNull()
    expect(matchBounce([sale({ recipient: { name: 'C', via: 'text', email: null, phone: '4029802907' } })], bounce())).toBeNull()
    expect(matchBounce([sale({ bouncedTo: 'catherine.goodell@gmail.com' })], bounce())).toBeNull()
  })
  it('marks the card, emails the buyer the fix link and tells Kaden, once per bounce', async () => {
    await saveSale(sale())
    const read = vi.fn().mockResolvedValue([bounce()])
    expect(await checkGiftCardBounces('https://ourhometownstudio.com', new Date('2026-12-19T20:00:00Z'), read)).toEqual({ seen: 1, matched: 1 })
    expect((await getSale('G-VTER84'))!.bouncedTo).toBe('catherine.goodell@gmail.com')
    const sent = sendEmail.mock.calls.map((c) => c[0])
    const toBuyer = sent.find((m) => m.to === 'kaden+b@ourhometownstudio.com')
    expect(toBuyer?.subject).toMatch(/couldn.t be delivered/)
    expect(toBuyer?.html).toContain('/gift-cards/fix?t=')
    expect(toBuyer?.html + toBuyer?.text).not.toContain('7783') // the bounce email never carries the card number
    expect(sent.some((m) => m.to.startsWith('kaden@') && /bounced/.test(m.subject))).toBe(true)
    expect(sent.some((m) => m.to.startsWith('catherine@'))).toBe(false)
    sendEmail.mockClear()
    expect(await checkGiftCardBounces('https://ourhometownstudio.com', new Date('2026-12-19T20:10:00Z'), read)).toEqual({ seen: 0, matched: 0 })
    expect(sendEmail).not.toHaveBeenCalled()
  })
  it('never throws when the inbox can\'t be read', async () => {
    const r = await checkGiftCardBounces('https://ourhometownstudio.com', new Date(), vi.fn().mockRejectedValue(new Error('imap down')))
    expect(r).toMatchObject({ seen: 0, matched: 0, error: 'imap down' })
  })
  it('the bounce email says the card is safe and links the fix', () => {
    const e = giftCardBounceEmail(sale({ bouncedTo: 'catherine.goodell@gmail.com' }), 'https://ourhometownstudio.com')
    expect(e.text).toMatch(/catherine\.goodell@gmail\.com bounced/)
    expect(e.text).toMatch(/full amount/)
  })
})
