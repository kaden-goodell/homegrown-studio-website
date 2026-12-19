// src/pages/api/gift-cards/fix.json.ts
/**
 * The buyer's "Wrong address? Fix it" link (src/lib/gift-card-fix.ts).
 * GET  ?t=<link>  → what the card is and who it goes to now.
 * POST {t, via, name, email|phone} → point it at the new person; already sent → send again.
 */
import type { APIRoute } from 'astro'
import { rateLimited } from '@lib/rate-limit'
import { getSale } from '@lib/gift-card-sales'
import { readGiftCardFixToken, readFixInput, fixRefusal, applyFix } from '@lib/gift-card-fix'
import { sendGiftCardOwnerUpdate } from '@lib/gift-card-emails'
import { reportServerEvent } from '@lib/posthog-server'
import { createLogger } from '@lib/logger'

export const prerender = false
const logger = createLogger('api:gift-cards:fix')

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
const fail = (status: number, code: string, detail: string) => json(status, { error: 'Unable to change the gift card', code, detail })

export const GET: APIRoute = async ({ url, clientAddress }) => {
  if (rateLimited(`gift-card-fix-get:${clientAddress}`, 20, 60_000)) return fail(429, 'rate_limited', 'Too many tries. Give it a minute.')
  const id = readGiftCardFixToken(url.searchParams.get('t'))
  if (!id) { logger.warn('fix link refused', { reason: 'bad_or_expired' }); return fail(404, 'expired', 'This link has expired.') }
  const sale = await getSale(id)
  if (!sale) { logger.warn('fix link: no sale', { id }); return fail(404, 'expired', 'This link has expired.') }
  logger.info('fix page opened', { id, status: sale.status, bounced: !!sale.bouncedTo, fixes: sale.fixes ?? 0 })
  await reportServerEvent({
    requestUrl: url.href.split('?')[0], event: 'gift_card_fix_opened', distinctId: sale.buyer.email,
    properties: { reference: sale.id, status: sale.status, bounced: !!sale.bouncedTo, fixes: sale.fixes ?? 0, refusal: fixRefusal(sale) ?? 'none' },
    simulated: !!sale.simulated,
  }).catch(() => undefined)
  return json(200, {
    data: {
      id: sale.id, amountCents: sale.amountCents, design: sale.design, status: sale.status, sendOn: sale.sendOn,
      recipient: { name: sale.recipient.name, via: sale.recipient.via, email: sale.recipient.email, phone: sale.recipient.phone },
      bouncedTo: sale.bouncedTo ?? null, refusal: fixRefusal(sale),
    },
  })
}

export const POST: APIRoute = async ({ request, clientAddress, url }) => {
  if (rateLimited(`gift-card-fix:${clientAddress}`, 6, 60_000)) return fail(429, 'rate_limited', 'Too many tries. Give it a minute.')
  const body = await request.json().catch(() => null)
  const id = readGiftCardFixToken(body?.t)
  if (!id) { logger.warn('fix refused', { reason: 'bad_or_expired' }); return fail(404, 'expired', 'This link has expired.') }
  const sale = await getSale(id)
  if (!sale) return fail(404, 'expired', 'This link has expired.')
  const refusal = fixRefusal(sale)
  if (refusal) { logger.warn('fix refused', { id, reason: refusal }); return fail(409, refusal, refusal) }
  const input = readFixInput(body)
  if (typeof input === 'string') return fail(400, 'invalid', input)

  const before = { via: sale.recipient.via, email: sale.recipient.email, phone: sale.recipient.phone }
  let after
  try {
    after = await applyFix(sale, input, url.origin)
  } catch (err) {
    logger.error('fix failed', { id, error: err instanceof Error ? err.message : String(err) })
    return fail(500, 'server', 'Something went wrong. Call or text us and we’ll fix it.')
  }
  const resent = sale.status === 'sent'
  logger.info('gift card address fixed', { id, from: before.via, to: input.via, resent, sendError: after.sendError ?? null, wasBounced: !!sale.bouncedTo, fixes: after.fixes })
  await Promise.all([
    sendGiftCardOwnerUpdate(after, resent
      ? (after.sendError ? `The buyer changed the address but sending it again failed (${after.sendError}). Send it by hand.` : 'The buyer fixed the address and we sent it again.')
      : 'The buyer changed who it goes to (not sent yet).').catch(() => undefined),
    reportServerEvent({
      requestUrl: request.url.split('?')[0], event: 'gift_card_address_fixed', distinctId: sale.buyer.email,
      properties: { reference: sale.id, from_via: before.via, to_via: input.via, resent, was_bounced: !!sale.bouncedTo, send_failed: !!after.sendError, fixes: after.fixes, amount: sale.amountCents / 100 },
      simulated: !!sale.simulated,
    }).catch(() => undefined),
  ])
  return json(200, { data: { resent, sent: !!after.sentAt && !after.sendError, sendOn: after.status === 'scheduled' ? after.sendOn : null, failed: !!after.sendError } })
}
