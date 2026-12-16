import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// Every outside call is a mock: no real email, text, Square lookup or gift card.
const m = vi.hoisted(() => ({
  send: vi.fn(),
  alert: vi.fn(),
  mint: vi.fn(),
  saveCard: vi.fn(),
  visit: vi.fn(),
  report: vi.fn(),
}))
vi.mock('@lib/email', () => ({ sendEmail: (...a: any[]) => m.send(...a) }))
vi.mock('@lib/owner-alert', () => ({ alertOwners: (...a: any[]) => m.alert(...a) }))
vi.mock('@config/providers', () => ({ providers: { giftcard: { mint: (...a: any[]) => m.mint(...a) } } }))
vi.mock('@lib/review-visit-check', () => ({ checkRecentVisit: (...a: any[]) => m.visit(...a), defaultCameIn: async () => null }))
vi.mock('@lib/posthog-server', () => ({ reportServerEvent: (...a: any[]) => m.report(...a) }))
vi.mock('@lib/gift-cards', async (orig) => ({
  ...(await orig<typeof import('@lib/gift-cards')>()),
  saveMintedGiftCard: (...a: any[]) => m.saveCard(...a),
}))

import { POST } from '@pages/api/review/feedback.json'
import { GET as LIST, POST as DECIDE } from '@pages/api/admin/feedback.json'
import { adminCookie } from '@lib/admin-auth'
import { siteConfig } from '@config/site.config'

let n = 0
const good = (over: any = {}) => ({ rating: 2, text: 'The glue gun was broken.', name: 'Dana Planner', email: `kaden+api${++n}-${Date.now()}@ourhometownstudio.com`, phone: '', ...over })
let ip = 0
const call = (b: unknown, address = `198.51.100.${++ip}`) => POST({ clientAddress: address, request: new Request('https://ourhometownstudio.com/api/review/feedback.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }) } as any)

const customerMails = () => m.send.mock.calls.map((c) => c[0]).filter((x: any) => !siteConfig.ownerEmails.includes(x.to))
const ownerMails = () => m.send.mock.calls.map((c) => c[0]).filter((x: any) => siteConfig.ownerEmails.includes(x.to))

beforeEach(() => {
  vi.clearAllMocks()
  m.send.mockResolvedValue({ sent: true })
  m.alert.mockResolvedValue({ attempted: 2, sent: 2 })
  m.mint.mockResolvedValue({ id: 'gc-sq-1', gan: '7783000000000042', balanceCents: 2000, state: 'ACTIVE' })
  m.saveCard.mockResolvedValue(undefined)
  m.visit.mockResolvedValue({ found: true })
  m.report.mockResolvedValue(undefined)
})

describe('POST /api/review/feedback.json', () => {
  it('a 5-star note is saved, the owners get it, and no card logic runs', async () => {
    const res = await call(good({ rating: 5 }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ data: { ok: true } })
    expect(m.visit).not.toHaveBeenCalled()
    expect(m.mint).not.toHaveBeenCalled()
    expect(ownerMails()).toHaveLength(siteConfig.ownerEmails.length)
    expect(customerMails()).toHaveLength(0)
    expect(m.report).toHaveBeenCalledWith(expect.objectContaining({ event: 'feedback_saved', properties: { rating: 5, gift_status: 'none' } }))
  })

  it('a 2-star note with a paid visit: card made, customer emailed, owners emailed (Reply to the customer) and texted', async () => {
    const body = good({ rating: 2 })
    expect((await call(body)).status).toBe(200)
    expect(m.mint).toHaveBeenCalledWith({ amountCents: 2000, idempotencyKey: expect.stringMatching(/^gc_/) })
    expect(m.saveCard.mock.calls[0][0]).toMatchObject({ forWhom: 'Dana Planner', note: 'Review make-it-right', amountCents: 2000 })
    expect(customerMails()).toEqual([expect.objectContaining({ to: body.email, subject: 'We’d love another chance' })])
    const owner = ownerMails()[0]
    expect(owner.replyTo).toBe(body.email)
    expect(owner.subject).toBe('2-star note from Dana Planner')
    expect(owner.text).toContain('The glue gun was broken.')
    expect(owner.text).toContain('Card sent')
    expect(owner.text).toContain('https://ourhometownstudio.com/admin')
    expect(m.alert.mock.calls[0][0]).toContain('2-star note from Dana Planner')
    expect(m.report).toHaveBeenCalledWith(expect.objectContaining({ event: 'feedback_saved', properties: { rating: 2, gift_status: 'sent' } }))
  })

  it('never puts the name, email or words in analytics', async () => {
    await call(good({ rating: 1 }))
    const sent = JSON.stringify(m.report.mock.calls)
    expect(sent).not.toContain('Dana')
    expect(sent).not.toContain('kaden+api')
    expect(sent).not.toContain('glue')
  })

  it('no visit found: held, no card, owners told', async () => {
    m.visit.mockResolvedValue({ found: false, reason: 'no paid visit found in the last 60 days' })
    expect((await call(good({ rating: 3 }))).status).toBe(200)
    expect(m.mint).not.toHaveBeenCalled()
    expect(customerMails()).toHaveLength(0)
    expect(ownerMails()[0].text).toContain('no paid visit found in the last 60 days')
  })

  it('the answer is the same whether or not a card went out (nothing to game)', async () => {
    const a = await (await call(good({ rating: 1 }))).json()
    m.visit.mockResolvedValue({ found: false, reason: 'x' })
    const b = await (await call(good({ rating: 1 }))).json()
    expect(a).toEqual(b)
  })

  it('a refused answer names the field, and nothing is saved or sent', async () => {
    const res = await call(good({ text: '' }))
    expect(res.status).toBe(400)
    expect((await res.json()).field).toBe('text')
    expect(m.send).not.toHaveBeenCalled()
    expect(m.alert).not.toHaveBeenCalled()
  })

  it('a bot that fills the hidden field is told it worked, and nothing is kept or sent', async () => {
    expect((await call(good({ company: 'Spam' }))).status).toBe(200)
    expect(m.send).not.toHaveBeenCalled()
    expect(m.mint).not.toHaveBeenCalled()
  })

  it('slows down someone hammering it', async () => {
    const statuses = []
    for (let i = 0; i < 6; i++) statuses.push((await call(good({ rating: 5 }), '203.0.113.99')).status)
    expect(statuses[5]).toBe(429)
  })
})

describe('/api/admin/feedback.json', () => {
  beforeEach(() => vi.stubEnv('ADMIN_PASSCODE', 'owner-secret'))
  afterEach(() => vi.unstubAllEnvs())
  const req = (init: RequestInit & { cookie?: string } = {}) => new Request('https://x.test/api/admin/feedback.json', { ...init, headers: { 'Content-Type': 'application/json', ...(init.cookie ? { cookie: init.cookie } : {}) } })
  const heldNote = async (email: string) => {
    m.visit.mockResolvedValueOnce({ found: false, reason: 'no paid visit found in the last 60 days' })
    await call(good({ rating: 2, email }))
    const cookie = adminCookie().split(';')[0]
    const list = (await (await LIST({ request: req({ cookie }) } as any)).json()).data.feedback
    return { cookie, note: list.find((f: any) => f.email === email) }
  }

  it('refuses without the owner cookie', async () => {
    expect((await LIST({ request: req() } as any)).status).toBe(401)
    expect((await DECIDE({ request: req({ method: 'POST', body: '{}' }) } as any)).status).toBe(401)
  })

  it('Send $20 card on a held note mints, records and emails, then says approved', async () => {
    const email = `kaden+approve-${Date.now()}@ourhometownstudio.com`
    const { cookie, note } = await heldNote(email)
    expect(note.giftStatus).toBe('held')
    vi.clearAllMocks()
    m.send.mockResolvedValue({ sent: true })
    m.mint.mockResolvedValue({ id: 'gc-sq-2', gan: '7783000000000043', balanceCents: 2000, state: 'ACTIVE' })
    const res = await DECIDE({ request: req({ method: 'POST', cookie, body: JSON.stringify({ id: note.id, action: 'send-card' }) }) } as any)
    expect(res.status).toBe(200)
    expect((await res.json()).data.feedback).toMatchObject({ giftStatus: 'approved', gan: '7783000000000043' })
    expect(m.mint).toHaveBeenCalledTimes(1)
    expect(m.saveCard.mock.calls[0][0]).toMatchObject({ note: 'Review make-it-right', by: { id: 'admin' } })
    expect(customerMails()).toEqual([expect.objectContaining({ to: email, subject: 'We’d love another chance' })])
  })

  it('No card on a held note says declined and sends nothing', async () => {
    const { cookie, note } = await heldNote(`kaden+decline-${Date.now()}@ourhometownstudio.com`)
    vi.clearAllMocks()
    const res = await DECIDE({ request: req({ method: 'POST', cookie, body: JSON.stringify({ id: note.id, action: 'no-card' }) }) } as any)
    expect((await res.json()).data.feedback.giftStatus).toBe('declined')
    expect(m.mint).not.toHaveBeenCalled()
    expect(m.send).not.toHaveBeenCalled()
  })

  it('refuses an unknown action or note', async () => {
    const cookie = adminCookie().split(';')[0]
    expect((await DECIDE({ request: req({ method: 'POST', cookie, body: JSON.stringify({ id: 'x', action: 'refund' }) }) } as any)).status).toBe(400)
    expect((await DECIDE({ request: req({ method: 'POST', cookie, body: JSON.stringify({ id: '2026-01-01-00000000', action: 'no-card' }) }) } as any)).status).toBe(404)
  })
})
