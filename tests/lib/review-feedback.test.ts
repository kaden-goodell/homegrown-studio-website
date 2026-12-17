import { describe, it, expect, vi } from 'vitest'

// Nothing in this file may reach a real email, gift card or Square: every
// dependency is passed in, and the real ones blow up if anything slips through.
vi.mock('@lib/email', () => ({ sendEmail: vi.fn(async () => { throw new Error('real email must not be sent in tests') }) }))
vi.mock('@config/providers', () => ({ providers: { giftcard: { mint: vi.fn(async () => { throw new Error('real mint must not happen in tests') }) } } }))
vi.mock('@lib/review-visit-check', () => ({ checkRecentVisit: vi.fn(async () => { throw new Error('real Square lookup must not happen in tests') }) }))

import {
  saveFeedback, processNewFeedback, approveFeedback, declineFeedback, getFeedback, listFeedback, giftEmail,
  ownerText, ownerEmail, autoCardsOn, REVIEW_ACTOR, type GiftDeps,
} from '@lib/review-feedback'

let n = 0
/** A fresh test person each time (the one-card-per-person index lives across tests). */
const person = () => {
  n++
  return { email: `kaden+review${n}-${Date.now()}@ourhometownstudio.com`, phone: `(402) ${String(9000000 + n).slice(0, 3)}-${String(9000000 + n).slice(3)}` }
}
let day = 0
/** A fresh studio day each time, so the daily cap starts at zero. */
const freshDay = () => new Date(Date.UTC(2027, 0, 1 + ++day, 18))

function deps(over: Partial<GiftDeps> = {}): GiftDeps & { mint: any; saveCard: any; send: any; checkVisit: any } {
  let k = 0
  return {
    mint: vi.fn(async () => ({ id: `gc-sq-${++k}`, gan: `77830000000000${String(k).padStart(2, '0')}`, balanceCents: 2000, state: 'ACTIVE' as const })),
    saveCard: vi.fn(async () => undefined),
    send: vi.fn(async () => ({ sent: true })),
    checkVisit: vi.fn(async () => ({ found: true as const })),
    simulated: false,
    now: freshDay(),
    ...over,
  } as any
}

const note = async (over: any = {}, now = new Date()) => saveFeedback({ rating: 2, text: 'The glue gun was broken.', name: 'Dana Planner', ...person(), ...over }, now)

describe('processNewFeedback', () => {
  it('4 and 5 stars are saved with no card and nothing is checked', async () => {
    const d = deps()
    const f = await processNewFeedback(await note({ rating: 5 }), d)
    expect(f.giftStatus).toBe('none')
    expect(d.checkVisit).not.toHaveBeenCalled()
    expect(d.mint).not.toHaveBeenCalled()
  })

  it('1–3 stars with a paid visit: a $20 card is made, recorded and emailed', async () => {
    const d = deps()
    const f = await processNewFeedback(await note({ rating: 3, name: 'Dana Planner' }), d)
    expect(f.giftStatus).toBe('sent')
    expect(f.gan).toBe('7783000000000001')
    expect(d.mint).toHaveBeenCalledWith({ amountCents: 2000, idempotencyKey: f.giftCardRecordId })
    expect(d.saveCard.mock.calls[0][0]).toMatchObject({ id: f.giftCardRecordId, amountCents: 2000, forWhom: 'Dana Planner', note: 'Review make-it-right', by: REVIEW_ACTOR })
    expect(d.saveCard.mock.calls[0][0].simulated).toBeUndefined()
    const mail = d.send.mock.calls[0][0]
    expect(mail.to).toBe(f.email)
    expect(mail.subject).toBe('We’d love another chance')
    expect(mail.text).toContain('Hi Dana, thank you for telling us how your visit went.')
    expect(mail.text).toContain('Gift card number 7783000000000001')
    expect((await getFeedback(f.id))?.giftStatus).toBe('sent')
  })

  it('marks the card simulated on a preview, as /staff does', async () => {
    const d = deps({ simulated: true })
    await processNewFeedback(await note(), d)
    expect(d.saveCard.mock.calls[0][0].simulated).toBe(true)
  })

  it('one card per person ever, by email', async () => {
    const p = person()
    const d = deps()
    expect((await processNewFeedback(await note({ ...p }), d)).giftStatus).toBe('sent')
    const again = await processNewFeedback(await note({ email: p.email.toUpperCase(), phone: '' }), deps())
    expect(again.giftStatus).toBe('not_eligible')
  })

  it('one card per person ever, by phone (different email)', async () => {
    const p = person()
    expect(p.phone).toMatch(/^\(402\) \d{3}-\d{4}$/)
    expect((await processNewFeedback(await note({ ...p }), deps())).giftStatus).toBe('sent')
    const d2 = deps()
    const again = await processNewFeedback(await note({ email: person().email, phone: `+1 ${p.phone}` }), d2)
    expect(again.giftStatus).toBe('not_eligible')
    expect(d2.checkVisit).not.toHaveBeenCalled()
    expect(d2.mint).not.toHaveBeenCalled()
  })

  it('no paid visit in 60 days: held with the reason, no card', async () => {
    const d = deps({ checkVisit: vi.fn(async () => ({ found: false as const, reason: 'no paid visit found in the last 60 days' })) })
    const f = await processNewFeedback(await note(), d)
    expect(f).toMatchObject({ giftStatus: 'held', reason: 'no paid visit found in the last 60 days' })
    expect(d.checkVisit.mock.calls[0][1].days).toBe(365)
    expect(d.mint).not.toHaveBeenCalled()
  })

  it('a Square lookup error: held, no card', async () => {
    const d = deps({ checkVisit: vi.fn(async () => { throw new Error('Square 500') }) })
    const f = await processNewFeedback(await note(), d)
    expect(f.giftStatus).toBe('held')
    expect(f.reason).toContain('Square 500')
    expect(d.mint).not.toHaveBeenCalled()
  })

  it('at most 5 automatic cards per studio day; the 6th is held', async () => {
    const now = freshDay()
    const results = []
    for (let i = 0; i < 6; i++) results.push((await processNewFeedback(await note(), deps({ now }))).giftStatus)
    expect(results).toEqual(['sent', 'sent', 'sent', 'sent', 'sent', 'held'])
    expect(await autoCardsOn('2027-01-' + String(now.getUTCDate()).padStart(2, '0'))).toBe(5)
  })

  it('mint fails: held, and the person can still get a card later', async () => {
    const p = person()
    const d = deps({ mint: vi.fn(async () => { throw new Error('Square down') }) })
    const f = await processNewFeedback(await note({ ...p }), d)
    expect(f).toMatchObject({ giftStatus: 'held', reason: expect.stringContaining('couldn’t be made') })
    expect(d.send).not.toHaveBeenCalled()
    const ok = await approveFeedback(f.id, deps())
    expect(ok.ok && ok.record.giftStatus).toBe('approved')
  })

  it('email fails after the card is made: held, keeps the card number, and Send reuses the same card', async () => {
    const d = deps({ send: vi.fn(async () => ({ sent: false })) })
    const f = await processNewFeedback(await note(), d)
    expect(f.giftStatus).toBe('held')
    expect(f.gan).toBe('7783000000000001')
    const d2 = deps()
    const res = await approveFeedback(f.id, d2)
    expect(res.ok && res.record.giftStatus).toBe('approved')
    expect(d2.mint).not.toHaveBeenCalled()
    expect(d2.send.mock.calls[0][0].text).toContain('7783000000000001')
  })
})

describe('owner decisions on a held note', () => {
  const held = async (p = person()) => processNewFeedback(await note({ ...p }), deps({ checkVisit: vi.fn(async () => ({ found: false as const, reason: 'no paid visit found in the last 60 days' })) }))

  it('Send $20 card mints and emails exactly like the automatic one, then says approved', async () => {
    const f = await held()
    const d = deps()
    const res = await approveFeedback(f.id, d)
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.record).toMatchObject({ giftStatus: 'approved', gan: '7783000000000001' })
    expect(d.mint).toHaveBeenCalledWith({ amountCents: 2000, idempotencyKey: res.record.giftCardRecordId })
    expect(d.saveCard.mock.calls[0][0].note).toBe('Review make-it-right')
    expect(d.send.mock.calls[0][0].subject).toBe('We’d love another chance')
    // Already decided: a second press does nothing.
    expect(await approveFeedback(f.id, deps())).toMatchObject({ ok: false, status: 409 })
  })

  it('No card marks it declined and sends nothing', async () => {
    const f = await held()
    const res = await declineFeedback(f.id)
    expect(res.ok && res.record.giftStatus).toBe('declined')
    expect(await approveFeedback(f.id, deps())).toMatchObject({ ok: false, status: 409 })
  })

  it('refuses a second card for someone who already got one from another note', async () => {
    const p = person()
    const first = await held(p)
    const second = await held(p)
    expect((await approveFeedback(first.id, deps())).ok).toBe(true)
    expect(await approveFeedback(second.id, deps())).toMatchObject({ ok: false, status: 409 })
  })

  it('an unknown note is a 404', async () => {
    expect(await approveFeedback('2026-01-01-00000000', deps())).toMatchObject({ ok: false, status: 404 })
    expect(await declineFeedback('nope')).toMatchObject({ ok: false, status: 404 })
  })
})

describe('records and words', () => {
  it('lists newest first', async () => {
    const older = await note({}, new Date('2026-01-01T10:00:00Z'))
    const newer = await note({}, new Date('2026-12-31T10:00:00Z'))
    const ids = (await listFeedback()).map((f) => f.id)
    expect(ids.indexOf(newer.id)).toBeLessThan(ids.indexOf(older.id))
  })
  it('the gift email follows the draft copy, with no colon in it', () => {
    const m = giftEmail('Dana Planner', '7783000000000001')
    expect(m.text).toContain('Here’s a $20 gift card toward your next visit to Hometown Studio.')
    expect(m.text).toContain('Show this email at the counter. It works for Craft Café, parties and anything we ring up in the studio.')
    expect(m.text).toContain('— Catherine & Kaden, Hometown Studio')
    expect(m.text).not.toContain(':')
    expect(m.html).toContain('Hi Dana,')
  })
  it('the owner text says the stars, the note and the card', async () => {
    const f = await note({ rating: 1, name: 'Dana Planner', text: 'Broken glue gun.' })
    expect(ownerText({ ...f, giftStatus: 'held' }, 'https://ourhometownstudio.com/admin'))
      .toBe('1-star note from Dana Planner: Broken glue gun. Gift card: waiting for you. Details in your email and at ourhometownstudio.com/admin.')
  })
  it('a note sent without stars reads as a private note and still mentions the card', async () => {
    const f = await note({ rating: 0, name: 'Dana Planner', text: 'Broken glue gun.' })
    expect(ownerText({ ...f, giftStatus: 'held' }, 'https://ourhometownstudio.com/admin'))
      .toBe('Private note from Dana Planner: Broken glue gun. Gift card: waiting for you. Details in your email and at ourhometownstudio.com/admin.')
    expect(ownerEmail({ ...f, giftStatus: 'held' }, 'https://x/admin').summary).toBe('Private note')
  })
})
