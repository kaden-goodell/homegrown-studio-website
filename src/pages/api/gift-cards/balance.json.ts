// src/pages/api/gift-cards/balance.json.ts
/** "Check a balance" on /gift-cards: a Square gift card's balance by its number. Rate limited (numbers are guessable in bulk). */
import type { APIRoute } from 'astro'
import { providers } from '@config/providers'
import { rateLimited } from '@lib/rate-limit'
import { createLogger } from '@lib/logger'

export const prerender = false
const logger = createLogger('api:gift-cards:balance')
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (rateLimited(`gift-card-balance:${clientAddress}`, 8, 60_000)) return json(429, { error: 'too_many' })
  const body = await request.json().catch(() => null)
  const gan = typeof body?.gan === 'string' ? body.gan.replace(/\D/g, '') : ''
  if (!/^\d{16}$/.test(gan)) return json(404, { error: 'not_found' })
  try {
    const card = await providers.giftcard.fromGan(gan)
    if (!card || card.state !== 'ACTIVE') { logger.info('balance check: no active card', { last4: gan.slice(-4), state: card?.state ?? 'none' }); return json(404, { error: 'not_found' }) }
    logger.info('balance check', { last4: gan.slice(-4), balanceCents: card.balanceCents })
    return json(200, { data: { balanceCents: card.balanceCents } })
  } catch (err) {
    logger.error('balance lookup failed', { error: err instanceof Error ? err.message : String(err) })
    return json(502, { error: 'unavailable' })
  }
}
