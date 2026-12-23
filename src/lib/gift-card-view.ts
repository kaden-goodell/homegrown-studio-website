// src/lib/gift-card-view.ts
/**
 * "See your card": the link in the gift card text and email (Kaden, 22 Dec 2026).
 * The link names the sale plus a short signature, never the card number, so the
 * number stays out of URLs, analytics and link previews. It never expires: a gift
 * card doesn't either. 96 bits of signature, so it can't be guessed.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { signingSecret } from '@lib/reuse-token'
import { isReference } from '@lib/gift-card-sales'

const mac = (saleId: string) => createHmac('sha256', signingSecret()).update(`gc-view.${saleId}`).digest('base64url').slice(0, 16)

export function giftCardViewToken(saleId: string): string {
  return `${saleId}.${mac(saleId)}`
}
export function giftCardViewUrl(origin: string, saleId: string): string {
  return `${origin.replace(/\/$/, '')}/gift-cards/c/${giftCardViewToken(saleId)}`
}
/** The sale id the link names, or null when it was changed or made up. */
export function readGiftCardViewToken(token: unknown): string | null {
  if (typeof token !== 'string' || token.length > 64) return null
  const i = token.lastIndexOf('.')
  const id = token.slice(0, i)
  const got = token.slice(i + 1)
  if (i < 1 || !isReference(id)) return null
  const a = Buffer.from(got)
  const b = Buffer.from(mac(id))
  return a.length === b.length && timingSafeEqual(a, b) ? id : null
}
