/**
 * The pure rules behind /review private feedback: what a note looks like, how
 * it is checked, how a person is recognised (email / phone keys), and when a
 * make-it-right gift card goes out on its own. No storage, no Square.
 */

export type GiftStatus = 'none' | 'sent' | 'held' | 'approved' | 'declined' | 'not_eligible'
export const GIFT_STATUSES: readonly GiftStatus[] = ['none', 'sent', 'held', 'approved', 'declined', 'not_eligible']

/** Plain words for the owner's screen. */
export const GIFT_STATUS_LABEL: Record<GiftStatus, string> = {
  none: 'No card (4 or 5 stars)',
  sent: 'Card sent',
  held: 'Waiting for you',
  approved: 'Card sent by you',
  declined: 'No card',
  not_eligible: 'Already had a card',
}

export interface Feedback {
  id: string
  rating: number
  text: string
  name: string
  email: string
  phone: string
  createdAt: string
  giftStatus: GiftStatus
  /** Why it is held (or why a card could not go out). */
  reason?: string
  /** Our gift-card record (gift-cards store) once a card exists. */
  giftCardRecordId?: string
  /** The card number, so a held card that was made but not emailed can be handed out. */
  gan?: string
  /** When the gift status last changed, and who changed it. */
  statusAt?: string
  statusBy?: string
}

export type NewFeedback = Pick<Feedback, 'rating' | 'text' | 'name' | 'email' | 'phone'>

/** The dollar amount of a make-it-right card. */
export const GIFT_AMOUNT_CENTS = 2000
/** At most this many cards go out on their own per studio day; the rest wait for an owner. */
export const DAILY_AUTO_CAP = 5
/** A paid visit within this many days counts. */
/** A year: anyone who came since we opened (Kaden, 16 Dec 2026). */
export const VISIT_WINDOW_DAYS = 365

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export type Checked = { ok: true; value: NewFeedback } | { ok: false; field: string; error: string }

/**
 * What happened, name and email are required; phone is optional but must be a
 * real number when given. Stars 1–5 come from older pages; the page without
 * stars (Kaden, 17 Dec 2026) sends none, saved as 0 = a private note, which
 * counts as unhappy (card rules apply, like 1–3 stars).
 */
export function checkFeedback(body: any): Checked {
  const rating = body?.rating === undefined || body?.rating === null ? 0 : Number(body.rating)
  const value: NewFeedback = {
    rating,
    text: str(body?.text, 3000),
    name: str(body?.name, 80),
    email: str(body?.email, 160),
    phone: str(body?.phone, 30),
  }
  if (!Number.isInteger(rating) || rating < 0 || rating > 5) return { ok: false, field: 'form', error: 'Something went wrong. Please try again.' }
  if (!value.text) return { ok: false, field: 'text', error: 'Tell us what happened.' }
  if (!value.name) return { ok: false, field: 'name', error: 'Add your name.' }
  if (!EMAIL_RE.test(value.email)) return { ok: false, field: 'email', error: 'That email doesn’t look right. Check for typos.' }
  if (value.phone && !phoneKeyOf(value.phone)) return { ok: false, field: 'phone', error: 'Add a 10-digit phone number, or leave it blank.' }
  return { ok: true, value }
}

/** "  Dana@Example.COM " → "dana@example.com"; "" when blank. */
export function emailKeyOf(email: string): string {
  return email.trim().toLowerCase()
}

/** Any US phone → its 10 digits ("(256) 555-0142", "+1 256 555 0142" → "2565550142"); "" when it isn't one. */
export function phoneKeyOf(phone: string): string {
  const d = phone.replace(/\D/g, '')
  if (d.length === 10) return d
  if (d.length === 11 && d.startsWith('1')) return d.slice(1)
  return ''
}

export type GiftDecision =
  | { action: 'none' }
  | { action: 'not_eligible'; reason: string }
  | { action: 'held'; reason: string }
  | { action: 'mint' }

/**
 * Whether a card goes out on its own. In order: only 1–3 stars; one card per
 * person ever (email OR phone); a paid visit in the window; today's cap.
 */
export function giftDecision(input: {
  rating: number
  alreadyHadCard: boolean
  visit: { found: true } | { found: false; reason: string } | { error: string }
  sentToday: number
  cap?: number
}): GiftDecision {
  if (input.rating > 3) return { action: 'none' }
  if (input.alreadyHadCard) return { action: 'not_eligible', reason: 'this email or phone already got a make-it-right card' }
  if ('error' in input.visit) return { action: 'held', reason: `couldn’t check Square for a visit (${input.visit.error})` }
  if (!input.visit.found) return { action: 'held', reason: input.visit.reason }
  if (input.sentToday >= (input.cap ?? DAILY_AUTO_CAP)) return { action: 'held', reason: `today’s ${input.cap ?? DAILY_AUTO_CAP} automatic cards already went out` }
  return { action: 'mint' }
}
