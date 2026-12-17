import { describe, it, expect } from 'vitest'
import { checkFeedback, emailKeyOf, phoneKeyOf, giftDecision } from '@lib/review-feedback-rules'

const good = (over: any = {}) => ({ rating: 2, text: 'The glue gun was broken.', name: 'Dana Planner', email: 'kaden+review@ourhometownstudio.com', phone: '', ...over })

describe('checkFeedback', () => {
  it('accepts a note with no phone', () => {
    const r = checkFeedback(good())
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value).toEqual({ rating: 2, text: 'The glue gun was broken.', name: 'Dana Planner', email: 'kaden+review@ourhometownstudio.com', phone: '' })
  })
  it('stars are optional: none is a private note (0); given, they are 1 to 5 whole stars', () => {
    for (const rating of [6, 2.5, 'x', -1]) expect(checkFeedback(good({ rating }))).toMatchObject({ ok: false, field: 'form' })
    expect(checkFeedback(good({ rating: '5' })).ok).toBe(true)
    const none = checkFeedback(good({ rating: undefined }))
    expect(none).toMatchObject({ ok: true, value: { rating: 0 } })
  })
  it('names the missing field', () => {
    expect(checkFeedback(good({ text: '  ' }))).toMatchObject({ ok: false, field: 'text' })
    expect(checkFeedback(good({ name: '' }))).toMatchObject({ ok: false, field: 'name' })
    expect(checkFeedback(good({ email: 'dana@' }))).toMatchObject({ ok: false, field: 'email' })
  })
  it('a phone is optional but must be a real number when given', () => {
    expect(checkFeedback(good({ phone: '555' }))).toMatchObject({ ok: false, field: 'phone' })
    expect(checkFeedback(good({ phone: '(402) 980-2907' })).ok).toBe(true)
  })
  it('trims and caps long answers', () => {
    const r = checkFeedback(good({ text: 'x'.repeat(5000) }))
    expect(r.ok && r.value.text.length).toBe(3000)
  })
})

describe('person keys', () => {
  it('match the same email however it is typed', () => {
    expect(emailKeyOf('  Kaden+Review@OurHometownStudio.com ')).toBe('kaden+review@ourhometownstudio.com')
  })
  it('match the same phone however it is typed', () => {
    for (const p of ['(402) 980-2907', '402.980.2907', '+1 402 980 2907', '14029802907']) expect(phoneKeyOf(p)).toBe('4029802907')
    expect(phoneKeyOf('980-2907')).toBe('')
  })
})

describe('giftDecision', () => {
  const found = { found: true } as const
  it('4 and 5 stars never get a card', () => {
    expect(giftDecision({ rating: 4, alreadyHadCard: false, visit: found, sentToday: 0 })).toEqual({ action: 'none' })
    expect(giftDecision({ rating: 5, alreadyHadCard: false, visit: found, sentToday: 0 })).toEqual({ action: 'none' })
  })
  it('a private note with no stars (0) is treated like 1 to 3 stars', () => {
    expect(giftDecision({ rating: 0, alreadyHadCard: false, visit: found, sentToday: 0 })).toEqual({ action: 'mint' })
  })
  it('1 to 3 stars with a visit and room today get one', () => {
    for (const rating of [1, 2, 3]) expect(giftDecision({ rating, alreadyHadCard: false, visit: found, sentToday: 4 })).toEqual({ action: 'mint' })
  })
  it('one per person ever', () => {
    expect(giftDecision({ rating: 1, alreadyHadCard: true, visit: found, sentToday: 0 }).action).toBe('not_eligible')
  })
  it('holds without a paid visit, or when Square could not be asked', () => {
    expect(giftDecision({ rating: 2, alreadyHadCard: false, visit: { found: false, reason: 'no paid visit found in the last 60 days' }, sentToday: 0 }))
      .toEqual({ action: 'held', reason: 'no paid visit found in the last 60 days' })
    expect(giftDecision({ rating: 2, alreadyHadCard: false, visit: { error: 'timeout' }, sentToday: 0 }).action).toBe('held')
  })
  it('holds once five went out today', () => {
    expect(giftDecision({ rating: 2, alreadyHadCard: false, visit: found, sentToday: 5 })).toMatchObject({ action: 'held', reason: expect.stringContaining('5 automatic') })
  })
})
