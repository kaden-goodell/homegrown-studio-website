import type { APIRoute } from 'astro'
import { shortLinkTarget } from '@config/short-links'

export const prerender = false

/** ourhometownstudio.com/candlelight, the short link in the Candlelight posts. Same as /go/candlelight. */
export const GET: APIRoute = () =>
  new Response(null, {
    status: 302,
    headers: { Location: shortLinkTarget('candlelight') ?? '/workshops', 'Cache-Control': 'no-store' },
  })
