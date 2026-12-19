// src/lib/gift-card-bounces.ts
/**
 * Catching a gift card email that bounced (Kaden, 19 Dec 2026: a real card went
 * to an address that doesn't exist and nobody knew). Gift card emails go out
 * from the site's Gmail account, so Gmail's "Delivery Status Notification
 * (Failure)" lands in that same inbox. Every 10 minutes the alerts tick reads
 * the last few days of those (read-only: nothing is marked, moved or deleted),
 * matches the failed address to a gift card sent shortly before, and:
 *   - marks the sale as bounced,
 *   - emails the buyer the "Fix the address" link,
 *   - sends Kaden a quiet note.
 * Each bounce is handled once (its Message-ID is remembered).
 */
import { makeKvStore } from '@lib/blob-store'
import { gmailLogin } from '@lib/email'
import { listSales, saveSale, type GiftCardSale } from '@lib/gift-card-sales'
import { sendGiftCardBounceNotice, sendGiftCardOwnerUpdate } from '@lib/gift-card-emails'
import { reportServerEvent } from '@lib/posthog-server'
import { createLogger } from '@lib/logger'

const logger = createLogger('gift-card-bounces')
const kv = () => makeKvStore('gift-card-sales', 'gift-card-sales')
const SEEN_KEY = 'bounces-seen'
const LOOK_BACK_MS = 3 * 24 * 60 * 60 * 1000
/** A bounce belongs to a card sent at most this long before it. */
const MATCH_WINDOW_MS = 2 * 24 * 60 * 60 * 1000

export interface Bounce { messageId: string; date: string; failed: string[] }

/** The failed addresses in a bounce: Gmail's X-Failed-Recipients header, else the "wasn't delivered to" line. */
export function failedRecipients(headers: string, body = ''): string[] {
  const h = /^x-failed-recipients:\s*(.+(?:\r?\n[ \t].+)*)/im.exec(headers)
  const raw = h ? h[1] : (/wasn['’]t delivered to\s+<?([^\s<>,;]+@[^\s<>,;]+?)>?(?=[.,;]?(?:\s|$))/i.exec(body)?.[1] ?? '')
  return raw.split(/[,\s]+/).map((a) => a.trim().toLowerCase().replace(/^<|>$/g, '')).filter((a) => a.includes('@'))
}

/** Which sale a bounce is about: an emailed card (or a "send it to me") to that address, sent shortly before. */
export function matchBounce(sales: GiftCardSale[], b: Bounce): { sale: GiftCardSale; address: string } | null {
  const at = Date.parse(b.date)
  for (const address of b.failed) {
    const sale = sales.find((s) => {
      if (!s.sentAt || s.bouncedTo) return false
      const to = s.recipient.via === 'email' || s.recipient.via === 'both' ? s.recipient.email : s.recipient.via === 'me' ? s.buyer.email : null
      if (!to || to.trim().toLowerCase() !== address) return false
      const sent = Date.parse(s.sentAt)
      return at >= sent - 60_000 && at - sent <= MATCH_WINDOW_MS
    })
    if (sale) return { sale, address }
  }
  return null
}

/** Bounces from the last few days, read-only. */
async function readBounces(now: Date): Promise<Bounce[]> {
  const login = await gmailLogin()
  if (!login) return []
  const { ImapFlow } = await import('imapflow')
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: login, logger: false })
  await client.connect()
  const out: Bounce[] = []
  try {
    const lock = await client.getMailboxLock('INBOX', { readOnly: true })
    try {
      const uids = await client.search({ from: 'mailer-daemon', since: new Date(now.getTime() - LOOK_BACK_MS) }, { uid: true })
      if (uids && uids.length) {
        for await (const m of client.fetch(uids, { envelope: true, headers: ['x-failed-recipients'], bodyParts: ['TEXT'] }, { uid: true })) {
          const body = m.bodyParts?.get('TEXT')?.toString('utf8').slice(0, 4000) ?? ''
          const failed = failedRecipients(m.headers?.toString() ?? '', body)
          if (failed.length) out.push({ messageId: m.envelope?.messageId ?? `uid-${m.uid}`, date: (m.envelope?.date ?? now).toISOString(), failed })
        }
      }
    } finally { lock.release() }
  } finally { await client.logout().catch(() => undefined) }
  return out
}

/** Never throws. Returns how many bounces were new and how many matched a gift card. */
export async function checkGiftCardBounces(origin: string, now = new Date(), read: (now: Date) => Promise<Bounce[]> = readBounces): Promise<{ seen: number; matched: number; error?: string }> {
  try {
    const bounces = await read(now)
    const store = kv()
    const seen: string[] = JSON.parse((await store.get(SEEN_KEY)) || '[]')
    const fresh = bounces.filter((b) => !seen.includes(b.messageId))
    if (!fresh.length) return { seen: 0, matched: 0 }
    const sales = await listSales()
    let matched = 0
    for (const b of fresh) {
      const hit = matchBounce(sales, b)
      if (hit) {
        matched++
        const sale: GiftCardSale = { ...hit.sale, bouncedTo: hit.address, bouncedAt: b.date }
        await saveSale(sale)
        Object.assign(hit.sale, sale) // a second bounce for the same card in this run is skipped
        const toBuyer = sale.recipient.via !== 'me'
        if (toBuyer) await sendGiftCardBounceNotice(sale, origin).catch((err) => logger.error('bounce notice failed', { id: sale.id, error: String(err) }))
        await sendGiftCardOwnerUpdate(sale, toBuyer
          ? `Card email bounced (${hit.address}). The buyer was emailed a link to fix it.`
          : `Card email bounced (${hit.address}): that's the buyer's own email. Call them at ${sale.buyer.phone}.`).catch(() => undefined)
        logger.info('gift card bounce handled', { id: sale.id, toBuyer, via: sale.recipient.via })
        await reportServerEvent({ requestUrl: origin, event: 'gift_card_bounced', distinctId: sale.buyer.email, properties: { reference: sale.id, via: sale.recipient.via, buyer_told: toBuyer, amount: sale.amountCents / 100 }, simulated: !!sale.simulated }).catch(() => undefined)
      }
      seen.push(b.messageId)
    }
    await store.set(SEEN_KEY, JSON.stringify(seen.slice(-300)))
    logger.info('gift card bounce check', { newBounces: fresh.length, matched })
    return { seen: fresh.length, matched }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    logger.error('gift card bounce check failed', { error })
    return { seen: 0, matched: 0, error }
  }
}
