// src/lib/gift-card-fix.ts
/**
 * "Wrong address? Fix it" for a gift card (Kaden, 19 Dec 2026, after a real
 * card bounced off a mistyped address). The buyer's receipt and the bounce
 * email carry a signed link naming the sale; only the buyer gets it. The fix
 * changes who the card goes to and, if it already went out, sends it again.
 */
import { issueSignedToken, readSignedToken } from '@lib/reuse-token'
import { EMAIL_RE, isPhone, isReference, saveSale, type GiftCardSale } from '@lib/gift-card-sales'

/** Long enough to cover a card sent up to 90 days out, plus time to notice it never arrived. */
const LINK_MS = 180 * 24 * 60 * 60 * 1000
export const MAX_FIXES = 5

export function giftCardFixToken(saleId: string, now = Date.now()): string {
  return issueSignedToken({ k: 'gc-fix', id: saleId }, LINK_MS, now)
}
export function giftCardFixUrl(origin: string, saleId: string, now = Date.now()): string {
  return `${origin.replace(/\/$/, '')}/gift-cards/fix?t=${encodeURIComponent(giftCardFixToken(saleId, now))}`
}
export function readGiftCardFixToken(token: unknown, now = Date.now()): string | null {
  const t = readSignedToken<{ k: string; id: string }>(token, now)
  return t && t.k === 'gc-fix' && isReference(t.id) ? t.id : null
}

export interface FixInput { via: 'email' | 'text' | 'both'; name: string; email: string | null; phone: string | null }

export function readFixInput(body: any): FixInput | string {
  const via = body?.via
  if (via !== 'email' && via !== 'text' && via !== 'both') return 'Choose email, text, or both.'
  const name = String(body?.name ?? '').trim().slice(0, 80)
  if (!name) return 'Add their name.'
  const email = via === 'text' ? null : String(body?.email ?? '').trim().toLowerCase().slice(0, 200)
  const phone = via === 'email' ? null : String(body?.phone ?? '').replace(/\D/g, '').slice(0, 15)
  if (email !== null && !EMAIL_RE.test(email)) return 'Check the email address.'
  if (phone !== null && !isPhone(phone)) return 'Check the mobile number.'
  return { via, name, email, phone }
}

/** What the buyer may still change: not a "send it to me" card, and not past the cap. */
export function fixRefusal(sale: GiftCardSale): 'not_for_me' | 'too_many' | null {
  if (sale.recipient.via === 'me') return 'not_for_me'
  if ((sale.fixes ?? 0) >= MAX_FIXES) return 'too_many'
  return null
}

/**
 * Point the card at the new person. Already sent (or bounced) → send it again now.
 * Still waiting for its day, or not loaded yet → just save; the daily job sends it.
 */
export async function applyFix(sale: GiftCardSale, input: FixInput, origin: string, now = new Date()): Promise<GiftCardSale> {
  const next: GiftCardSale = {
    ...sale,
    recipient: { name: input.name, via: input.via, email: input.email, phone: input.phone },
    fixes: (sale.fixes ?? 0) + 1,
    bouncedTo: undefined,
    bouncedAt: undefined,
  }
  if (sale.status !== 'sent') {
    await saveSale(next)
    return next
  }
  // Loaded here, not at the top: the emails module imports this file for the link.
  const { deliver } = await import('@lib/gift-card-fulfil')
  return deliver({ ...next, sentAt: null, sendError: undefined }, origin, now)
}
