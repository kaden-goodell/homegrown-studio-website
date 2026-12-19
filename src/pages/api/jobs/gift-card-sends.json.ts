// src/pages/api/jobs/gift-card-sends.json.ts
import type { APIRoute } from 'astro'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { listSales, isDue } from '@lib/gift-card-sales'
import { finishSale } from '@lib/gift-card-fulfil'
import { sendGiftCardOwnerNotice } from '@lib/gift-card-emails'
import { SITE_URL } from '@config/site-url'
import { reportServerEvent } from '@lib/posthog-server'
import { createLogger } from '@lib/logger'

export const prerender = false
const logger = createLogger('api:jobs:gift-card-sends')
const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

export function giftCardSendsJobKey(secret: string): string {
  return createHmac('sha256', secret).update('job:gift-card-sends').digest('hex')
}

function allowed(request: Request): boolean {
  const secret = process.env.LOOKUP_SIGNING_SECRET || (import.meta as any).env?.LOOKUP_SIGNING_SECRET || ''
  if (!secret) return false
  const given = Buffer.from(request.headers.get('x-job-key') ?? '')
  const wanted = Buffer.from(giftCardSendsJobKey(secret))
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}

/** Every morning: send the gift cards dated today, and finish any paid card that didn't load at checkout. */
export const POST: APIRoute = async ({ request }) => {
  if (!allowed(request)) return json({ error: 'Forbidden' }, 403)
  const now = new Date()
  const due = (await listSales({ includeSimulated: true })).filter((s) => isDue(s, now))
  const result = { due: due.length, sent: 0, failed: [] as string[] }
  for (const sale of due) {
    try {
      const after = await finishSale(sale, SITE_URL, now)
      if (after.sentAt && !sale.sentAt) {
        result.sent++
        logger.info('scheduled gift card sent', { id: sale.id, via: sale.recipient.via, sendOn: sale.sendOn })
        await reportServerEvent({ requestUrl: SITE_URL, event: 'gift_card_sent_on_day', distinctId: sale.buyer.email, properties: { reference: sale.id, via: sale.recipient.via, amount: sale.amountCents / 100, send_on: sale.sendOn }, simulated: !!sale.simulated }).catch(() => undefined)
      }
      if (after.sendError) {
        result.failed.push(sale.id)
        await sendGiftCardOwnerNotice(after, `Sending the card failed (${after.sendError}). Send it by hand.`).catch(() => undefined)
      }
    } catch (err) {
      result.failed.push(sale.id)
      logger.error('gift card still not loaded', { id: sale.id, error: err instanceof Error ? err.message : String(err) })
      await sendGiftCardOwnerNotice(sale, `Still not loaded: ${err instanceof Error ? err.message : String(err)}`.slice(0, 240)).catch(() => undefined)
    }
  }
  logger.info('gift card sends', result)
  return json({ data: result }, 200)
}
