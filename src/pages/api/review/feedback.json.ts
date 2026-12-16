import type { APIRoute } from 'astro'
import { rateLimited } from '@lib/rate-limit'
import { checkFeedback, saveFeedback, processNewFeedback, defaultGiftDeps, emailOwners, ownerText } from '@lib/review-feedback'
import { alertOwners } from '@lib/owner-alert'
import { paymentBypassEnabled } from '@lib/dev-flags'
import { reportServerEvent } from '@lib/posthog-server'
import { createLogger } from '@lib/logger'

export const prerender = false
const logger = createLogger('api:review:feedback')

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * A private note from /review. Saved first; then, for 1–3 stars, the
 * make-it-right card is decided (sent, held for an owner, or not eligible);
 * then the owners get an email (Reply goes to the customer) and a short text.
 * The answer never says anything about a card. A hidden field ("company")
 * catches bots.
 */
export const POST: APIRoute = async ({ request, clientAddress }) => {
  if (rateLimited(`review:${clientAddress}`, 5, 60 * 60_000)) {
    return json(429, { error: 'That’s a lot of tries in a row. Give it a few minutes, then try again.' })
  }
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return json(400, { error: 'We couldn’t read that. Please try again.' })
  if (typeof body.company === 'string' && body.company.trim()) return json(200, { data: { ok: true } })

  const checked = checkFeedback(body)
  if (!checked.ok) return json(400, { error: checked.error, field: checked.field })

  let saved
  try {
    saved = await saveFeedback(checked.value)
  } catch (err) {
    logger.error('Feedback not saved', { error: err instanceof Error ? err.message : String(err) })
    return json(502, { error: 'We couldn’t send that just now. Please try again in a minute.' })
  }

  const simulated = paymentBypassEnabled(request)
  const final = await processNewFeedback(saved, defaultGiftDeps({ simulated, now: new Date() }))

  const adminUrl = `${new URL(request.url).origin}/admin`
  const [owners] = await Promise.all([
    emailOwners(final, adminUrl),
    alertOwners(ownerText(final, adminUrl)).catch(() => undefined),
    // No names, emails or words in analytics: only the stars and what happened to the card.
    reportServerEvent({ requestUrl: request.url, event: 'feedback_saved', properties: { rating: final.rating, gift_status: final.giftStatus }, simulated }),
  ])
  logger.info('Feedback received', { id: final.id, rating: final.rating, giftStatus: final.giftStatus, ownersEmailed: owners })
  return json(200, { data: { ok: true } })
}
