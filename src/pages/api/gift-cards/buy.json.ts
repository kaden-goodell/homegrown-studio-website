// src/pages/api/gift-cards/buy.json.ts
/**
 * Buy a gift card on our site. Order (one GIFT_CARD line, no tax) → charge →
 * save the paid sale → make + load the card from the order → send it (or wait
 * for its day) → receipt. The charge-safety steps are the magnet order's
 * (src/pages/api/shop/magnet-order.json.ts): attempt ids, a pending marker, and
 * a look for an earlier payment before charging again.
 */
import type { APIRoute } from 'astro'
import { watchBooking } from '@lib/booking-watch'
import { providers } from '@config/providers'
import { siteConfig } from '@config/site.config'
import { rateLimited } from '@lib/rate-limit'
import { paymentBypassEnabled } from '@lib/dev-flags'
import { isAttemptId, attemptKey, chargeOutcomeOf, type CheckoutErrorCode } from '@lib/checkout-attempt'
import { readSaleInput, isDraftId, newReference, saveSale, saleForDraft, getPending, markPending, clearPending, giftCardLineUid, type GiftCardSale } from '@lib/gift-card-sales'
import { finishSale } from '@lib/gift-card-fulfil'
import { sendGiftCardReceipt, sendGiftCardOwnerNotice } from '@lib/gift-card-emails'
import { reportBooking } from '@lib/posthog-server'
import { cleanAttribution } from '@lib/attribution'
import { createLogger } from '@lib/logger'

export const prerender = false
const logger = createLogger('api:gift-cards:buy')
const ITEM_NAME = 'Gift Card'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, detail: string, code?: CheckoutErrorCode) =>
  json(status, { error: 'Unable to buy gift card', code: code ?? (status === 400 ? 'invalid' : status === 402 ? 'card_declined' : 'unavailable'), detail })
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const done = (s: GiftCardSale) => json(200, { data: { reference: s.id, amountCents: s.amountCents, receiptUrl: s.receiptUrl, sendOn: s.status === 'scheduled' ? s.sendOn : null, sent: !!s.sentAt, delayed: s.status === 'needs_card' } })

const handle: APIRoute = async ({ request, clientAddress }) => {
  if (rateLimited(`gift-card-buy:${clientAddress}`, 5, 60_000)) return fail(429, 'Too many tries. Give it a minute.')
  const body = await request.json().catch(() => null)
  if (!body) return fail(400, 'Invalid request.')
  if (!isDraftId(body.draftId) || !isAttemptId(body.attemptId)) return fail(400, 'Your order expired. Close it and start again.')
  const input = readSaleInput(body)
  if (typeof input === 'string') { logger.warn('gift card refused', { reason: input }); return fail(400, input) }

  const existing = await saleForDraft(body.draftId)
  if (existing) { logger.info('gift card already bought for this draft: answered done, not charged again', { id: existing.id }); return done(existing) }
  logger.info('gift card purchase started', { amountCents: input.amountCents, design: input.design, via: input.recipient.via, later: !!input.sendOn, hasNote: !!input.note })

  const origin = new URL(request.url).origin
  const id = newReference()
  const lineUid = giftCardLineUid(input.amountCents)
  const record = (over: Pick<GiftCardSale, 'squareOrderId' | 'paymentId' | 'receiptUrl'> & { simulated?: true }): GiftCardSale => ({
    id, createdAt: new Date().toISOString(), draftId: body.draftId, ...input, lineUid,
    giftCardId: null, gan: null, status: 'needs_card', sentAt: null, ...over,
  })

  /** Paid: save it first (the money is real), then make, load and send the card. */
  const complete = async (squareOrderId: string, payment: { id: string; receiptUrl?: string | null }, simulated?: true) => {
    let sale = record({ squareOrderId, paymentId: payment.id, receiptUrl: payment.receiptUrl ?? null, ...(simulated ? { simulated } : {}) })
    let ok = false
    for (let i = 0; i < 2 && !ok; i++) { try { await saveSale(sale); ok = true } catch { /* retry once */ } }
    if (!ok) {
      logger.error('ORPHANED PAID GIFT CARD', { id, draftId: body.draftId, squareOrderId, paymentId: payment.id, email: input.buyer.email })
      return fail(500, `Your card was charged but we could not save your gift card. Call ${siteConfig.contactPhone} with order ${id} and keep your receipt.`)
    }
    await clearPending(body.draftId).catch(() => undefined)
    try {
      sale = await finishSale(sale, origin)
    } catch (err) {
      // Paid, card not loaded yet. The daily job finishes it; tell Kaden now.
      logger.error('GIFT CARD PAID BUT NOT LOADED', { id, squareOrderId, error: msg(err) })
      await sendGiftCardOwnerNotice(sale, `Paid but the card isn't loaded yet: ${msg(err).slice(0, 200)}. The daily job retries it.`).catch(() => undefined)
      await sendGiftCardReceipt(sale, origin).catch(() => undefined)
      // The money and the sale are safe: say so plainly, not as an error.
      return json(200, { data: { reference: sale.id, amountCents: sale.amountCents, receiptUrl: sale.receiptUrl, sendOn: null, sent: false, delayed: true } })
    }
    // The receipt, the owners' note and the sale report go out together, so the buyer isn't left waiting on each in turn.
    await Promise.all([
      sendGiftCardReceipt(sale, origin).catch(() => undefined),
      sendGiftCardOwnerNotice(sale, sale.sendError ? `Card loaded but sending it failed (${sale.sendError}). Send it by hand.` : undefined).catch(() => undefined),
      simulated ? undefined : reportBooking({
        requestUrl: request.url, kind: 'shop', bookingId: id, amountCents: input.amountCents, email: input.buyer.email,
        firstName: input.buyer.name.split(/\s+/)[0], lastName: input.buyer.name.split(/\s+/).slice(1).join(' '),
        items: [{ item_id: 'gift-card', item_name: ITEM_NAME, item_category: 'gift-card', price: input.amountCents / 100, quantity: 1 }],
        attribution: cleanAttribution(body.attribution), posthogId: body.posthogId, extra: { product: 'gift-card', via: input.recipient.via, scheduled: !!input.sendOn },
      }).catch(() => undefined),
    ])
    logger.info('gift card purchase finished', { id: sale.id, status: sale.status, sent: !!sale.sentAt, sendError: sale.sendError ?? null, simulated: !!simulated })
    return done(sale)
  }

  // --- Preview / dev: no card charged, no Square card made ---
  if (paymentBypassEnabled(request)) return complete(`dev_${Date.now().toString(36)}`, { id: 'dev_pay', receiptUrl: null }, true)
  if (!body.paymentToken) return fail(400, 'Missing payment information.')

  // An earlier try (different attempt id) may have charged the card but lost the answer.
  const pending = await getPending(body.draftId)
  if (pending?.squareOrderId && pending.attemptId !== body.attemptId) {
    let earlier: Awaited<ReturnType<typeof providers.payment.findOrderPayment>>
    try { earlier = await providers.payment.findOrderPayment(pending.squareOrderId) } catch (err) {
      logger.error('earlier gift card payment lookup failed', { draftId: body.draftId, orderId: pending.squareOrderId, error: msg(err) })
      return fail(502, `We are still checking an earlier payment. Check your email for a receipt, or try again in a minute. Questions? ${siteConfig.contactPhone}`, 'unknown_outcome')
    }
    if (earlier) return complete(pending.squareOrderId, earlier)
  }

  const locationId = siteConfig.providers.payment.config.locationId
  let order: Awaited<ReturnType<typeof providers.payment.createOrder>>
  try {
    const [givenName, ...rest] = input.buyer.name.split(/\s+/)
    const customer = await providers.customer.findOrCreate({ email: input.buyer.email, givenName, familyName: rest.join(' ') || undefined, phone: input.buyer.phone })
    order = await providers.payment.createOrder({
      locationId, customerId: customer.id, idempotencyKey: attemptKey(body.attemptId, 'order'), referenceId: id,
      lineItems: [{ name: ITEM_NAME, quantity: 1, pricePerUnit: input.amountCents, itemType: 'GIFT_CARD', uid: lineUid, note: input.recipient.via === 'me' ? undefined : `For ${input.recipient.name}` }],
    })
  } catch (err) {
    logger.error('gift card order create failed', { error: msg(err) })
    return fail(502, 'We could not start your order. Your card was not charged. Try again.')
  }
  const cancel = async () => {
    try { await providers.payment.cancelOrder({ orderId: order.id, version: order.version, locationId }) }
    catch (err) { logger.error('ORPHANED ORDER — cancel failed', { orderId: order.id, error: msg(err) }) }
  }
  if (order.totalAmount !== input.amountCents) {
    logger.error('gift card price mismatch', { expected: input.amountCents, square: order.totalAmount })
    await cancel()
    return fail(500, `Something did not add up on our side. Your card was not charged. Call ${siteConfig.contactPhone} and we will sort it out.`)
  }

  let payment = await providers.payment.findOrderPayment(order.id).catch(() => null)
  if (!payment) {
    await markPending(body.draftId, { attemptId: body.attemptId, email: input.buyer.email, squareOrderId: order.id })
    try {
      payment = await providers.payment.processPayment({ orderId: order.id, paymentToken: body.paymentToken, amount: order.totalAmount, currency: 'USD', buyerEmailAddress: input.buyer.email, idempotencyKey: attemptKey(body.attemptId, 'pay'), ...(body.verificationToken ? { verificationToken: body.verificationToken } : {}) })
    } catch (err) {
      if (chargeOutcomeOf(err) === 'not_charged') {
        await clearPending(body.draftId)
        logger.warn('gift card charge refused', { orderId: order.id, error: msg(err) })
        return fail(402, 'Your card was not charged. Check the details or try another card.')
      }
      logger.error('gift card payment outcome unknown', { draftId: body.draftId, orderId: order.id, error: msg(err) })
      return fail(502, `We are not sure your payment went through. Check your email for a receipt before trying again, or call ${siteConfig.contactPhone}.`, 'unknown_outcome')
    }
    if (payment.status === 'failed') { logger.warn('gift card card declined', { orderId: order.id }); await cancel(); await clearPending(body.draftId); return fail(402, 'Your card was declined. Nothing was charged. Try another card.') }
  }
  return complete(order.id, payment)
}

/** A failure on our side texts Kaden (src/lib/booking-watch.ts). */
export const POST: APIRoute = watchBooking('shop', handle, (body) => ({
  who: String(body?.buyer?.name ?? '').slice(0, 60),
  phone: body?.buyer?.phone ? String(body.buyer.phone) : undefined,
  what: `gift card${body?.amountCents ? ` $${Math.round(Number(body.amountCents) / 100)}` : ''}`,
}))
