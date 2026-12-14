/**
 * Free photo magnet codes (Kaden, 2026-12-14). An owner makes a one-use code in
 * /admin › More › Free photo magnets for a number of sets (6 magnets each). The
 * customer (or the owner themselves) opens /shop?code=XXXXXX, picks the photos
 * and places the order with no card: magnets, tax and shipping are all covered.
 *
 * Store `shop-free-codes`, key `code-<CODE>`. Nothing goes to Square: a free
 * order is only a row on /staff › Orders, marked with its code.
 */
import { randomBytes } from 'node:crypto'
import { makeKvStore } from '@lib/blob-store'
import { shopConfig } from '@config/shop.config'
import type { By } from '@lib/staff-auth'

export interface FreeMagnetCode {
  code: string
  /** Sets of 6 the code covers. */
  sets: number
  /** Who it's for, the owner's own note. Never shown to the customer. */
  note: string
  createdAt: string
  by: By
  /** Turned off before anyone used it. */
  offAt: string | null
  used: { orderId: string; at: string; name: string } | null
}

const kv = () => makeKvStore('shop-free-codes', 'shop-free-codes')
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_RE = /^[A-Z0-9]{6}$/
const key = (code: string) => `code-${code}`

/** Upper case, spaces and dashes dropped; null when it can't be a code. */
export function normalizeFreeCode(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const c = v.toUpperCase().replace(/[\s-]/g, '')
  return CODE_RE.test(c) ? c : null
}

export const isValidCodeSets = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= shopConfig.magnets.maxSets

export async function getFreeCode(code: string): Promise<FreeMagnetCode | null> {
  const raw = await kv().get(key(code))
  if (!raw) return null
  try { return JSON.parse(raw) as FreeMagnetCode } catch { return null }
}

export type FreeCodeState = 'ready' | 'used' | 'off'
export const freeCodeState = (c: FreeMagnetCode): FreeCodeState => (c.used ? 'used' : c.offAt ? 'off' : 'ready')

export async function listFreeCodes(): Promise<FreeMagnetCode[]> {
  const store = kv()
  const keys = (await store.list('code-')).filter((k) => k.startsWith('code-'))
  const all = await Promise.all(keys.map(async (k) => { try { return JSON.parse((await store.get(k)) ?? 'null') as FreeMagnetCode | null } catch { return null } }))
  return all.filter((c): c is FreeMagnetCode => !!c).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function makeFreeCode(sets: number, note: string, by: By, now = new Date()): Promise<FreeMagnetCode> {
  const store = kv()
  for (let i = 0; i < 5; i++) {
    const code = Array.from(randomBytes(6), (b) => ABC[b % ABC.length]).join('')
    const made: FreeMagnetCode = { code, sets, note: note.trim().slice(0, 120), createdAt: now.toISOString(), by, offAt: null, used: null }
    if (await store.setIfMatch(key(code), JSON.stringify(made), null, false)) return made
  }
  throw new Error('Could not make a new code')
}

/** Turn an unused code off. Null when it's gone; the code unchanged when it was already used. */
export async function turnOffFreeCode(code: string, now = new Date()): Promise<FreeMagnetCode | null> {
  const store = kv()
  const { value, etag } = await store.getWithMeta(key(code))
  if (!value) return null
  const cur = JSON.parse(value) as FreeMagnetCode
  if (cur.used || cur.offAt) return cur
  const next = { ...cur, offAt: now.toISOString() }
  return (await store.setIfMatch(key(code), JSON.stringify(next), etag, true)) ? next : getFreeCode(code)
}

/**
 * Take the code for one order. 'taken' when someone else used it first (or it
 * was turned off), so one code never makes two free orders.
 */
export async function claimFreeCode(code: string, use: { orderId: string; name: string }, now = new Date()): Promise<FreeMagnetCode | 'missing' | 'taken'> {
  const store = kv()
  const { value, etag } = await store.getWithMeta(key(code))
  if (!value) return 'missing'
  const cur = JSON.parse(value) as FreeMagnetCode
  if (freeCodeState(cur) !== 'ready') return 'taken'
  const next: FreeMagnetCode = { ...cur, used: { orderId: use.orderId, at: now.toISOString(), name: use.name.slice(0, 120) } }
  return (await store.setIfMatch(key(code), JSON.stringify(next), etag, true)) ? next : 'taken'
}

/** The order didn't save after the claim: let the code work again. */
export async function releaseFreeCode(code: string, orderId: string): Promise<void> {
  const cur = await getFreeCode(code)
  if (cur?.used?.orderId === orderId) await kv().set(key(code), JSON.stringify({ ...cur, used: null }))
}
