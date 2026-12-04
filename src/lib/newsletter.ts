/**
 * Newsletter unsubscribes (Kaden, 4 Dec 2026: we send the newsletter ourselves
 * instead of through Square Marketing, and honor every opt-out).
 *
 * Square's own "unsubscribed" flag is read-only through its API, so opt-outs
 * live here (store `newsletter-unsubscribes`, keyed by a hash of the email),
 * and the person is also added to the Square customer group "Unsubscribed
 * from newsletter" so the owners can see it in Square. The send script skips
 * anyone in this store AND anyone Square already marks unsubscribed.
 *
 * Unsubscribe links carry a signature, so nobody can unsubscribe someone else
 * by guessing an address.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { makeKvStore } from '@lib/blob-store'
import { createLogger } from '@lib/logger'
import { siteConfig } from '@config/site.config'
import { createSquareClient } from '../providers/square/client'
import type { SquareConfig } from '@config/site.config'

const logger = createLogger('newsletter')
const store = () => makeKvStore('newsletter-unsubscribes', 'newsletter-unsubscribes')
export const UNSUBSCRIBED_GROUP = 'Unsubscribed from newsletter'

function env(key: string): string {
  const meta: any = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {}
  return (typeof process !== 'undefined' ? process.env[key] : undefined) ?? meta[key] ?? ''
}
const secret = () => env('LOOKUP_SIGNING_SECRET') || 'dev-only-newsletter-secret'

export const normEmail = (email: string) => email.trim().toLowerCase()
export const emailKey = (email: string) => createHash('sha256').update(normEmail(email)).digest('hex')

/** The signature on an unsubscribe link for this address. */
export function unsubscribeToken(email: string, key: string = secret()): string {
  return createHmac('sha256', key).update(`newsletter-unsub:${normEmail(email)}`).digest('hex').slice(0, 32)
}

export function tokenValid(email: string, token: string, key: string = secret()): boolean {
  if (!email || !/^[0-9a-f]{32}$/.test(token)) return false
  const want = Buffer.from(unsubscribeToken(email, key))
  const got = Buffer.from(token)
  return want.length === got.length && timingSafeEqual(want, got)
}

/** The link a newsletter puts in its footer and List-Unsubscribe header. */
export function unsubscribeUrl(email: string, origin = 'https://ourhometownstudio.com', key: string = secret()): string {
  const q = new URLSearchParams({ e: normEmail(email), t: unsubscribeToken(email, key) })
  return `${origin}/unsubscribe?${q.toString()}`
}

export async function isUnsubscribed(email: string): Promise<boolean> {
  return (await store().get(emailKey(email))) !== null
}

/** Record the opt-out (the part that matters), then tag them in Square (best effort). */
export async function unsubscribe(email: string, source: 'link' | 'one-click'): Promise<void> {
  await store().set(emailKey(email), JSON.stringify({ email: normEmail(email), at: new Date().toISOString(), source }))
  logger.info('Newsletter unsubscribe', { source })
  try {
    await tagInSquare(email)
  } catch (err) {
    logger.warn('Could not tag the unsubscribe in Square', { error: err instanceof Error ? err.message : String(err) })
  }
}

/** Signing up again on the website undoes an earlier unsubscribe. */
export async function resubscribe(email: string): Promise<void> {
  await store().delete(emailKey(email))
}

async function tagInSquare(email: string): Promise<void> {
  const client = createSquareClient(siteConfig.providers.customer.config as SquareConfig)
  const found = await client.customers.search({ query: { filter: { emailAddress: { exact: normEmail(email) } } } })
  const customers = found.customers ?? []
  if (!customers.length) return
  let groupId: string | undefined
  for await (const g of (await client.customers.groups.list({})) as any) {
    if (g.name === UNSUBSCRIBED_GROUP) { groupId = g.id; break }
  }
  if (!groupId) {
    const made = await client.customers.groups.create({ group: { name: UNSUBSCRIBED_GROUP } })
    groupId = made.group?.id
  }
  if (!groupId) return
  for (const c of customers) {
    if (c.id) await client.customers.groups.add({ customerId: c.id, groupId })
  }
}
