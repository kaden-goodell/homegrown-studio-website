// tests/api/shop-free-magnet-code.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

vi.mock('@lib/dev-flags', () => ({ paymentBypassEnabled: () => false }))
const { confirm, notice } = vi.hoisted(() => ({ confirm: vi.fn(), notice: vi.fn() }))
vi.mock('@lib/magnet-emails', () => ({ sendMagnetConfirmation: confirm, sendMagnetOwnerNotice: notice }))
vi.mock('@lib/posthog-server', () => ({ reportBooking: vi.fn().mockResolvedValue(undefined) }))
const createOrder = vi.fn(); const processPayment = vi.fn(); const findOrCreate = vi.fn()
vi.mock('@config/providers', () => ({
  providers: {
    payment: { createOrder: (...a: any[]) => createOrder(...a), processPayment: (...a: any[]) => processPayment(...a), cancelOrder: vi.fn(), findOrderPayment: vi.fn() },
    customer: { findOrCreate: (...a: any[]) => findOrCreate(...a) },
  },
}))

import { POST } from '../../src/pages/api/shop/magnet-order.json'
import { GET as CHECK } from '../../src/pages/api/shop/free-code.json'
import { savePhoto, listOrders } from '@lib/magnet-orders'
import { makeFreeCode, getFreeCode, turnOffFreeCode, claimFreeCode, normalizeFreeCode } from '@lib/free-magnet-codes'

const DRAFT = '0f8fad5b-d9cb-469f-a165-70867728950e'
const DRAFT2 = '1f8fad5b-d9cb-469f-a165-70867728950e'
const ATTEMPT = '9b2f6a52-7c1e-4d7a-9a51-1f1f1f1f1f1f'
const BY = { id: 'owner-kaden', name: 'Kaden' }
let ip = 0
const call = (body: unknown) => POST({
  clientAddress: `198.51.100.${++ip}`,
  request: new Request('https://ourhometownstudio.com/api/shop/magnet-order.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
} as any)
const check = (code: string) => CHECK({ clientAddress: `198.51.100.${++ip}`, request: new Request(`https://ourhometownstudio.com/api/shop/free-code.json?code=${code}`) } as any)

let photo: string
beforeEach(async () => {
  process.env.BLOB_STORE_FS_DIR = mkdtempSync(join(tmpdir(), 'free-code-'))
  vi.clearAllMocks()
  confirm.mockResolvedValue({ sent: true }); notice.mockResolvedValue({ sent: true })
  photo = await savePhoto(DRAFT, Buffer.from([0xff, 0xd8, 0xff, 1]))
})

const order = (code: string, sets: number, over: Record<string, unknown> = {}) => ({
  draftId: DRAFT, attemptId: ATTEMPT, sets, magnets: Array(sets * 6).fill(photo), delivery: 'ship', address: '123 Main St, Madison AL',
  contact: { name: 'Test Person', email: 'kaden+free@ourhometownstudio.com', phone: '(402) 980-2907' }, freeCode: code, ...over,
})

describe('free photo magnet codes', () => {
  it('places a free order with no card and nothing sent to Square, shipping included', async () => {
    const fc = await makeFreeCode(2, 'Giveaway', BY)
    const res = await call(order(fc.code.toLowerCase(), 2))
    expect(res.status).toBe(200)
    expect(createOrder).not.toHaveBeenCalled()
    expect(processPayment).not.toHaveBeenCalled()
    expect(findOrCreate).not.toHaveBeenCalled()
    const [saved] = await listOrders()
    expect(saved).toMatchObject({ freeCode: fc.code, sets: 2, delivery: 'ship', amounts: { subtotalCents: 0, taxCents: 0, shippingCents: 0, totalCents: 0 } })
    expect(saved.magnets).toHaveLength(12)
    expect((await getFreeCode(fc.code))!.used).toMatchObject({ orderId: saved.id, name: 'Test Person' })
  })

  it('works once: a second order with the same code is refused', async () => {
    const fc = await makeFreeCode(1, '', BY)
    expect((await call(order(fc.code, 1))).status).toBe(200)
    const photo2 = await savePhoto(DRAFT2, Buffer.from([0xff, 0xd8, 0xff, 2]))
    const second = await call(order(fc.code, 1, { draftId: DRAFT2, magnets: Array(6).fill(photo2) }))
    expect(second.status).toBe(400)
    expect((await second.json()).detail).toMatch(/already used/)
    expect(await listOrders()).toHaveLength(1)
  })

  it('refuses a different number of magnets than the code covers', async () => {
    const fc = await makeFreeCode(2, '', BY)
    const res = await call(order(fc.code, 1))
    expect(res.status).toBe(400)
    expect((await res.json()).detail).toMatch(/12 magnets/)
    expect((await getFreeCode(fc.code))!.used).toBeNull()
  })

  it('refuses a made-up code, a turned-off code, and a code on silhouettes', async () => {
    expect((await call(order('ZZZZZZ', 1))).status).toBe(400)
    const off = await makeFreeCode(1, '', BY)
    await turnOffFreeCode(off.code)
    expect((await call(order(off.code, 1))).status).toBe(400)
    const fc = await makeFreeCode(1, '', BY)
    expect((await call(order(fc.code, 1, { product: 'silhouettes' }))).status).toBe(400)
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('the check says how many magnets, and says used / not working', async () => {
    const fc = await makeFreeCode(3, '', BY)
    const ok = await check(fc.code)
    expect(ok.status).toBe(200)
    expect((await ok.json()).data).toEqual({ code: fc.code, sets: 3, magnets: 18 })
    await claimFreeCode(fc.code, { orderId: 'M-AAAAAA', name: 'X' })
    expect((await check(fc.code)).status).toBe(410)
    expect((await check('nope')).status).toBe(404)
  })

  it('a code can only be claimed once', async () => {
    const fc = await makeFreeCode(1, '', BY)
    expect(await claimFreeCode(fc.code, { orderId: 'M-AAAAAA', name: 'A' })).not.toBe('taken')
    expect(await claimFreeCode(fc.code, { orderId: 'M-BBBBBB', name: 'B' })).toBe('taken')
    expect(normalizeFreeCode(' ab-c 2d3 ')).toBe('ABC2D3')
  })
})
