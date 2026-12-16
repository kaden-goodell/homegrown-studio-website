import type { APIRoute } from 'astro'
import { reportServerEvent } from '@lib/posthog-server'

export const prerender = false

/** A 1×1 clear GIF. */
const GIF = Uint8Array.from(atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'), (c) => c.charCodeAt(0))
const CAMPAIGN = /^[a-z0-9-]{1,40}$/
const RECIPIENT = /^[a-f0-9]{12}$/

/**
 * Email open tracking (Dec 2026): every marketing email carries
 * <img src="/api/newsletter/open.gif?c=<campaign>&r=<id>">. The id is the
 * first 12 hex of the address's sha256 (the send log's id), never the
 * address. Each open goes to PostHog as `email_opened`. Always answers with
 * the picture, whatever happens.
 */
export const GET: APIRoute = async ({ url, request }) => {
  const c = url.searchParams.get('c') ?? ''
  const r = url.searchParams.get('r') ?? ''
  if (CAMPAIGN.test(c) && RECIPIENT.test(r)) {
    await reportServerEvent({ requestUrl: request.url, event: 'email_opened', posthogId: `email-${r}`, properties: { campaign: c, recipient: r } })
  }
  return new Response(GIF, { status: 200, headers: { 'Content-Type': 'image/gif', 'Cache-Control': 'no-store, no-cache, must-revalidate, private' } })
}
