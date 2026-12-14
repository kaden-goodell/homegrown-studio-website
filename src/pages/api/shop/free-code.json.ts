import type { APIRoute } from 'astro'
import { rateLimited } from '@lib/rate-limit'
import { freeCodeState, getFreeCode, normalizeFreeCode } from '@lib/free-magnet-codes'
import { shopConfig } from '@config/shop.config'

export const prerender = false
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/** GET ?code=XXXXXX: does this free magnet code work, and for how many magnets. The order endpoint checks again. */
export const GET: APIRoute = async ({ request, clientAddress }) => {
  if (rateLimited(`free-code:${clientAddress}`, 10, 60_000)) return json(429, { error: 'Too many tries. Give it a minute.' })
  const code = normalizeFreeCode(new URL(request.url).searchParams.get('code'))
  const fc = code ? await getFreeCode(code) : null
  if (!fc || freeCodeState(fc) === 'off') return json(404, { error: 'That code doesn’t work. Check it and try again.' })
  if (freeCodeState(fc) === 'used') return json(410, { error: 'That code was already used.' })
  return json(200, { data: { code: fc.code, sets: fc.sets, magnets: fc.sets * shopConfig.magnets.setSize } })
}
