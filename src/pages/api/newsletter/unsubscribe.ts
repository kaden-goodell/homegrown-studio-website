import type { APIRoute } from 'astro'
import { tokenValid, unsubscribe } from '@lib/newsletter'

export const prerender = false

/**
 * One-click unsubscribe (RFC 8058): the "Unsubscribe" button Gmail and Apple
 * Mail show at the top of a newsletter POSTs here with the address and its
 * signature in the URL. A POST only, so link scanners that open links never
 * unsubscribe anyone by accident.
 */
export const POST: APIRoute = async ({ url }) => {
  const email = url.searchParams.get('e') ?? ''
  const token = url.searchParams.get('t') ?? ''
  if (!tokenValid(email, token)) return new Response('Invalid link', { status: 400 })
  await unsubscribe(email, 'one-click')
  return new Response('Unsubscribed', { status: 200 })
}
