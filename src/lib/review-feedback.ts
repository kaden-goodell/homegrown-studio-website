/**
 * Private feedback from /review (Nov 2026): stored, emailed and texted to the
 * owners, and listed on /admin → Feedback. A 1–3 star note may get a $20
 * make-it-right gift card on its own (see giftDecision); anything doubtful is
 * held for an owner to send or skip. The note itself is never thrown away.
 *
 * Netlify Blobs in prod, `.data/review-feedback/` on disk in dev.
 */
import { randomUUID } from 'node:crypto'
import { makeKvStore } from '@lib/blob-store'
import { sendEmail } from '@lib/email'
import { providers } from '@config/providers'
import { saveMintedGiftCard, newGiftCardRecordId, type MintedGiftCard } from '@lib/gift-cards'
import { emailOwnersCopy, type OwnerEmail } from '@lib/submissions'
import { studioDate } from '@lib/studio-time'
import { createLogger } from '@lib/logger'
import { checkRecentVisit, defaultCameIn, type VisitCheck } from '@lib/review-visit-check'
import { REVIEW_COPY } from '@config/review-content'
import type { GiftCard } from '@providers/interfaces/giftcard'
import type { By } from '@lib/staff-auth'
import {
  emailKeyOf, phoneKeyOf, giftDecision, GIFT_AMOUNT_CENTS, GIFT_STATUS_LABEL, VISIT_WINDOW_DAYS,
  type Feedback, type NewFeedback,
} from '@lib/review-feedback-rules'

export * from '@lib/review-feedback-rules'

const logger = createLogger('review-feedback')
const kv = makeKvStore('review-feedback', 'review-feedback')

/** Who made a card when no person pressed a button. */
export const REVIEW_ACTOR: By = { id: 'system-review', name: 'Review page (automatic)' }
/** An owner pressing "Send $20 card" on /admin (admin sign-in has no names). */
export const ADMIN_ACTOR: By = { id: 'admin', name: 'Owner (admin page)' }

const ID_RE = /^\d{4}-\d{2}-\d{2}-[0-9a-f]{8}$/
const recordKey = (id: string) => `fb-${id}`
const emailClaimKey = (email: string) => `gift-email-${encodeURIComponent(emailKeyOf(email))}`
const phoneClaimKey = (phoneDigits: string) => `gift-phone-${phoneDigits}`
const dayKey = (ymd: string) => `gift-day-${ymd}`

// ── Records ─────────────────────────────────────────────────────────────────

export async function saveFeedback(value: NewFeedback, now = new Date()): Promise<Feedback> {
  const record: Feedback = {
    ...value,
    id: `${now.toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`,
    createdAt: now.toISOString(),
    // A 1–3 star note starts held: if anything after this fails, an owner still sees it and decides.
    ...(value.rating <= 3 ? { giftStatus: 'held' as const, reason: 'still being checked' } : { giftStatus: 'none' as const }),
  }
  await kv.set(recordKey(record.id), JSON.stringify(record))
  logger.info('Feedback saved', { id: record.id, rating: record.rating })
  return record
}

export async function getFeedback(id: string): Promise<Feedback | null> {
  if (!ID_RE.test(id)) return null
  const raw = await kv.get(recordKey(id))
  return raw ? (JSON.parse(raw) as Feedback) : null
}

async function putFeedback(record: Feedback): Promise<Feedback> {
  await kv.set(recordKey(record.id), JSON.stringify(record))
  return record
}

/** Newest first. */
export async function listFeedback(): Promise<Feedback[]> {
  const keys = (await kv.list()).filter((k) => k.startsWith('fb-'))
  const all = await Promise.all(keys.map(async (k) => {
    const raw = await kv.get(k)
    return raw ? (JSON.parse(raw) as Feedback) : null
  }))
  return all.filter((x): x is Feedback => x !== null).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

// ── One card per person, ever ───────────────────────────────────────────────

interface Claim { feedbackId: string; state: 'claimed' | 'given' | 'released'; at: string }

function personKeys(email: string, phone: string): string[] {
  const p = phoneKeyOf(phone)
  return [emailClaimKey(email), ...(p ? [phoneClaimKey(p)] : [])]
}

async function readClaim(key: string): Promise<Claim | null> {
  const raw = await kv.get(key)
  return raw ? (JSON.parse(raw) as Claim) : null
}

/** The other note (if any) whose card this email or phone already got or is getting. */
export async function cardHolderFor(email: string, phone: string, exceptFeedbackId?: string): Promise<string | null> {
  for (const key of personKeys(email, phone)) {
    const c = await readClaim(key)
    if (c && c.state !== 'released' && c.feedbackId !== exceptFeedbackId) return c.feedbackId
  }
  return null
}

/**
 * Reserve this person (email and phone) for one note's card, safely against a
 * second note sent at the same moment. False when someone else holds either.
 */
async function claimPerson(email: string, phone: string, feedbackId: string, now: Date): Promise<boolean> {
  const taken: string[] = []
  for (const key of personKeys(email, phone)) {
    const { value, etag } = await kv.getWithMeta(key)
    const current = value ? (JSON.parse(value) as Claim) : null
    if (current && current.state !== 'released' && current.feedbackId !== feedbackId) {
      for (const k of taken) await setClaimState(k, feedbackId, 'released', now)
      return false
    }
    const won = await kv.setIfMatch(key, JSON.stringify({ feedbackId, state: 'claimed', at: now.toISOString() } satisfies Claim), etag, value !== null)
    if (!won) {
      for (const k of taken) await setClaimState(k, feedbackId, 'released', now)
      return false
    }
    taken.push(key)
  }
  return true
}

async function setClaimState(key: string, feedbackId: string, state: Claim['state'], now: Date): Promise<void> {
  const c = await readClaim(key)
  if (c && c.feedbackId !== feedbackId) return
  await kv.set(key, JSON.stringify({ feedbackId, state, at: now.toISOString() } satisfies Claim))
}

async function setPersonState(f: Feedback, state: Claim['state'], now: Date): Promise<void> {
  for (const key of personKeys(f.email, f.phone)) await setClaimState(key, f.id, state, now)
}

// ── Five automatic cards a day ──────────────────────────────────────────────

export async function autoCardsOn(ymd: string): Promise<number> {
  const raw = await kv.get(dayKey(ymd))
  return raw ? Number(JSON.parse(raw).count) || 0 : 0
}

/** Count one more automatic card today (compare-and-set, so two at once both count). */
async function countAutoCard(ymd: string): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const { value, etag } = await kv.getWithMeta(dayKey(ymd))
    const count = value ? Number(JSON.parse(value).count) || 0 : 0
    if (await kv.setIfMatch(dayKey(ymd), JSON.stringify({ count: count + 1 }), etag, value !== null)) return
  }
  logger.warn('Daily card count not updated after retries', { ymd })
}

// ── Making and sending the card ─────────────────────────────────────────────

export interface GiftDeps {
  mint: (p: { amountCents: number; idempotencyKey: string }) => Promise<GiftCard>
  saveCard: (r: MintedGiftCard) => Promise<void>
  send: typeof sendEmail
  checkVisit: (who: { email: string; phone?: string }, opts: { now: Date; days: number }) => Promise<VisitCheck>
  /** A preview with simulated payments: the card record is marked simulated, as /staff does. */
  simulated: boolean
  now: Date
}

export function defaultGiftDeps(over: Partial<GiftDeps> = {}): GiftDeps {
  return {
    mint: (p) => providers.giftcard.mint(p),
    saveCard: saveMintedGiftCard,
    send: sendEmail,
    checkVisit: (who, opts) => checkRecentVisit(who, { ...opts, cameIn: defaultCameIn }),
    simulated: false,
    now: new Date(),
    ...over,
  }
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** The customer's "another chance" email, text and HTML, from review-content. */
export function giftEmail(name: string, gan: string): { subject: string; text: string; html: string } {
  const paras = REVIEW_COPY.giftEmail.paragraphs(firstName(name), gan)
  const html = `<div style="font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;color:#3d3630;line-height:1.55;max-width:520px">
  ${paras.map((p, i) => (i === 1 ? `<p style="font-size:18px;font-weight:700;letter-spacing:1px;color:#3d3229">${esc(p)}</p>` : `<p>${esc(p)}</p>`)).join('\n  ')}
  <p style="font-size:12px;color:#6f635b">Hometown Studio &middot; 525 Hughes Rd, Suite F, Madison, AL 35758</p></div>`
  return { subject: REVIEW_COPY.giftEmail.subject, text: [...paras, 'Hometown Studio\n525 Hughes Rd, Suite F, Madison, AL 35758'].join('\n\n'), html }
}

type Delivered = { ok: true; record: Feedback } | { ok: false; record: Feedback }

/**
 * Make the card (or reuse one already made for this note), record it, and
 * email it. The person must already be claimed for this note. On failure the
 * note is left held with the reason.
 */
async function deliverCard(f: Feedback, by: By, doneStatus: 'sent' | 'approved', deps: GiftDeps): Promise<Delivered> {
  let { gan, giftCardRecordId } = f
  if (!gan || !giftCardRecordId) {
    const id = newGiftCardRecordId()
    let minted: GiftCard
    try {
      minted = await deps.mint({ amountCents: GIFT_AMOUNT_CENTS, idempotencyKey: id })
    } catch (err) {
      logger.error('Make-it-right card not made', { id: f.id, error: err instanceof Error ? err.message : String(err) })
      await setPersonState(f, 'released', deps.now)
      return { ok: false, record: await putFeedback({ ...f, giftStatus: 'held', reason: 'the gift card couldn’t be made in Square, try again', statusAt: deps.now.toISOString() }) }
    }
    gan = minted.gan
    giftCardRecordId = id
    const card: MintedGiftCard = {
      id, giftCardId: minted.id, gan: minted.gan, amountCents: GIFT_AMOUNT_CENTS,
      forWhom: f.name, note: 'Review make-it-right', by, at: deps.now.toISOString(),
      ...(deps.simulated ? { simulated: true as const } : {}),
    }
    try {
      await deps.saveCard(card)
    } catch (err) {
      // The card exists in Square either way; the note keeps its number.
      logger.error('Make-it-right card made but not recorded', { id: f.id, card: id, error: err instanceof Error ? err.message : String(err) })
    }
    // From here the card exists: the person has had their one card.
    await setPersonState(f, 'given', deps.now)
    f = await putFeedback({ ...f, gan, giftCardRecordId })
  }

  const mail = giftEmail(f.name, gan)
  const sent = await deps.send({ to: f.email, ...mail }).then((r) => r.sent).catch(() => false)
  if (!sent) {
    logger.error('Make-it-right card made but not emailed', { id: f.id })
    return { ok: false, record: await putFeedback({ ...f, giftStatus: 'held', reason: 'the card was made but the email didn’t go, press Send to try again or give them the number', statusAt: deps.now.toISOString() }) }
  }
  await setPersonState(f, 'given', deps.now)
  return { ok: true, record: await putFeedback({ ...f, giftStatus: doneStatus, reason: undefined, statusAt: deps.now.toISOString(), statusBy: by.name }) }
}

/**
 * Right after a note is saved: decide the card and act on it. Never throws;
 * whatever goes wrong leaves the note held with a reason.
 */
export async function processNewFeedback(f: Feedback, deps: GiftDeps = defaultGiftDeps()): Promise<Feedback> {
  if (f.rating > 3) return f
  try {
    const alreadyHadCard = (await cardHolderFor(f.email, f.phone, f.id)) !== null
    let visit: Parameters<typeof giftDecision>[0]['visit'] = { found: false, reason: '' }
    if (!alreadyHadCard) {
      visit = await deps.checkVisit({ email: f.email, phone: f.phone }, { now: deps.now, days: VISIT_WINDOW_DAYS })
        .catch((err) => ({ error: err instanceof Error ? err.message.slice(0, 120) : 'Square error' }))
    }
    const today = studioDate(deps.now.toISOString())
    const decision = giftDecision({ rating: f.rating, alreadyHadCard, visit, sentToday: alreadyHadCard ? 0 : await autoCardsOn(today) })
    const stamp = { statusAt: deps.now.toISOString(), statusBy: REVIEW_ACTOR.name }
    if (decision.action === 'none') return f
    if (decision.action === 'not_eligible') return putFeedback({ ...f, giftStatus: 'not_eligible', reason: decision.reason, ...stamp })
    if (decision.action === 'held') return putFeedback({ ...f, giftStatus: 'held', reason: decision.reason, ...stamp })

    if (!(await claimPerson(f.email, f.phone, f.id, deps.now))) {
      return putFeedback({ ...f, giftStatus: 'not_eligible', reason: 'this email or phone already got a make-it-right card', ...stamp })
    }
    await countAutoCard(today)
    return (await deliverCard(f, REVIEW_ACTOR, 'sent', deps)).record
  } catch (err) {
    logger.error('Make-it-right check failed', { id: f.id, error: err instanceof Error ? err.message : String(err) })
    try {
      return await putFeedback({ ...f, giftStatus: 'held', reason: 'something went wrong checking for a card', statusAt: deps.now.toISOString() })
    } catch {
      return { ...f, giftStatus: 'held', reason: 'something went wrong checking for a card' }
    }
  }
}

export type OwnerResult =
  | { ok: true; record: Feedback }
  | { ok: false; status: 404 | 409 | 502; error: string; record?: Feedback }

/** /admin "Send $20 card" on a held note. */
export async function approveFeedback(id: string, deps: GiftDeps = defaultGiftDeps()): Promise<OwnerResult> {
  const f = await getFeedback(id)
  if (!f) return { ok: false, status: 404, error: 'Note not found.' }
  if (f.giftStatus !== 'held') return { ok: false, status: 409, error: 'This one is already decided.', record: f }
  if (!(await claimPerson(f.email, f.phone, f.id, deps.now))) {
    return { ok: false, status: 409, error: 'This email or phone already got a card from another note.', record: f }
  }
  const done = await deliverCard(f, ADMIN_ACTOR, 'approved', deps)
  return done.ok ? { ok: true, record: done.record } : { ok: false, status: 502, error: `Card not sent: ${done.record.reason}.`, record: done.record }
}

/** /admin "No card" on a held note. A card already made for it stays with them (it can't be un-made here). */
export async function declineFeedback(id: string, now = new Date()): Promise<OwnerResult> {
  const f = await getFeedback(id)
  if (!f) return { ok: false, status: 404, error: 'Note not found.' }
  if (f.giftStatus !== 'held') return { ok: false, status: 409, error: 'This one is already decided.', record: f }
  if (!f.gan) await setPersonState(f, 'released', now)
  return { ok: true, record: await putFeedback({ ...f, giftStatus: 'declined', statusAt: now.toISOString(), statusBy: ADMIN_ACTOR.name }) }
}

// ── Telling the owners ──────────────────────────────────────────────────────

const stars = (n: number) => '★'.repeat(n) + '☆'.repeat(5 - n)
/** "3 of 5" for a star rating; a note sent without stars (rating 0) is a private note. */
const ratingWords = (n: number) => (n > 0 ? `${n} of 5` : 'No stars (private note)')

function giftLine(f: Feedback): string {
  const label = GIFT_STATUS_LABEL[f.giftStatus]
  return f.reason ? `${label} (${f.reason})` : label
}

export function ownerEmail(f: Feedback, adminUrl: string): OwnerEmail {
  return {
    kicker: 'Private feedback from /review',
    title: f.name,
    summary: f.rating > 0 ? `${stars(f.rating)} ${f.rating} of 5` : 'Private note',
    person: { name: f.name, email: f.email, phone: f.phone },
    sections: [
      { title: 'What they said', rows: [['Stars', ratingWords(f.rating)], ['What happened', f.text]] },
      ...(f.rating <= 3 ? [{ title: 'Gift card', rows: [['Status', giftLine(f)], ...(f.gan ? [['Card number', f.gan]] : [])] as [string, string][] }] : []),
    ],
    adminUrl,
    adminLabel: 'All feedback',
  }
}

export function emailOwners(f: Feedback, adminUrl: string): Promise<boolean> {
  return emailOwnersCopy({ subject: f.rating > 0 ? `${f.rating}-star note from ${f.name}` : `Private note from ${f.name}`, email: ownerEmail(f, adminUrl) }).catch(() => false)
}

/** "2-star note from Dana Planner: The glue gun was broken… Card waiting for you. Details at …/admin." */
export function ownerText(f: Feedback, adminUrl: string): string {
  const said = f.text.replace(/\s+/g, ' ').trim()
  const short = said.length > 80 ? `${said.slice(0, 77).trimEnd()}…` : said
  const card = f.rating <= 3 ? ` Gift card: ${GIFT_STATUS_LABEL[f.giftStatus].toLowerCase()}.` : ''
  return `${f.rating > 0 ? `${f.rating}-star note` : 'Private note'} from ${f.name}: ${short}${card} Details in your email and at ${adminUrl.replace(/^https?:\/\//, '')}.`
}
