// src/lib/gift-card-fulfil.ts
/**
 * After a gift card sale is paid: make the card and load it from the order
 * (once, ever), then send it — now, or on its day (the daily job,
 * netlify/functions/gift-card-sends.ts). Each step is saved before the next,
 * and every Square call is keyed by the order, so running this again after a
 * crash finishes the same card and never makes a second one.
 */
import { randomInt } from 'node:crypto'
import { providers } from '@config/providers'
import { createLogger } from '@lib/logger'
import { studioDate } from '@lib/studio-time'
import { saveSale, type GiftCardSale } from '@lib/gift-card-sales'
import { sendGiftCard } from '@lib/gift-card-emails'

const logger = createLogger('gift-card-fulfil')
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** Make and load the card. Returns the saved sale (status no longer `needs_card`), or throws. */
export async function loadCard(sale: GiftCardSale, now = new Date()): Promise<GiftCardSale> {
  if (sale.status !== 'needs_card') return sale
  let s = sale
  if (s.simulated) {
    s = { ...s, giftCardId: 'simulated', gan: `7783${Array.from({ length: 12 }, () => randomInt(10)).join('')}` }
  } else {
    if (!s.giftCardId) {
      const card = await providers.giftcard.createDigital({ idempotencyKey: `${s.squareOrderId}:gc` })
      s = { ...s, giftCardId: card.id, gan: card.gan }
      await saveSale(s) // a crash after this finds the same card next time
    }
    const loaded = await providers.giftcard.activateFromOrder({ giftCardId: s.giftCardId!, orderId: s.squareOrderId, lineItemUid: s.lineUid, idempotencyKey: `${s.squareOrderId}:gca` })
    if (loaded === 'unpaid') throw new Error(`Square says order ${s.squareOrderId} is not paid`)
    let card = loaded
    if (loaded === 'line_used') {
      // Loaded on an earlier run whose answer was lost — fine if it was THIS card.
      const mine = await providers.giftcard.get(s.giftCardId!)
      if (!mine || mine.state !== 'ACTIVE') throw new Error(`Order ${s.squareOrderId} already loaded a different gift card than ${s.giftCardId}`)
      card = mine
    }
    if (typeof card === 'string' || card.state !== 'ACTIVE') throw new Error(`Gift card ${s.giftCardId} is not active after loading`)
    s = { ...s, gan: card.gan || s.gan }
  }
  const later = !!s.sendOn && s.sendOn > studioDate(now.toISOString())
  s = { ...s, status: later ? 'scheduled' : 'sent' }
  // 'sent' here means "send now": deliver() fills sentAt (or sendError).
  if (!later) s = { ...s, sentAt: null }
  await saveSale(s)
  logger.info('gift card loaded', { id: s.id, orderId: s.squareOrderId, later })
  return s
}

/** Send the card to whoever it's for. Never throws; the result is saved on the sale. */
export async function deliver(sale: GiftCardSale, origin: string, now = new Date()): Promise<GiftCardSale> {
  let s: GiftCardSale
  try {
    const ok = await sendGiftCard(sale, origin)
    s = ok ? { ...sale, status: 'sent', sentAt: now.toISOString(), sendError: undefined } : { ...sale, status: 'sent', sendError: 'not sent' }
  } catch (err) {
    logger.error('gift card send failed', { id: sale.id, via: sale.recipient.via, error: msg(err) })
    s = { ...sale, status: 'sent', sendError: msg(err).slice(0, 200) }
  }
  await saveSale(s)
  return s
}

/** Load the card if needed, then send it if its day has come. */
export async function finishSale(sale: GiftCardSale, origin: string, now = new Date()): Promise<GiftCardSale> {
  let s = await loadCard(sale, now)
  const due = s.status === 'sent' ? !s.sentAt : s.status === 'scheduled' && !!s.sendOn && s.sendOn <= studioDate(now.toISOString())
  if (due && !s.sentAt) s = await deliver(s, origin, now)
  return s
}
