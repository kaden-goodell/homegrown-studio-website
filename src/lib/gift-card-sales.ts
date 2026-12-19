// src/lib/gift-card-sales.ts
/**
 * Gift cards sold on our site (/gift-cards). Each sale is a Square order with
 * one GIFT_CARD line, paid on our checkout; a new DIGITAL card is then
 * ACTIVATED against that line, so Square books it as a gift card sale and the
 * card works at the register and online. We, not Square, send the card.
 *
 * Store `gift-card-sales` (Netlify Blobs; `.data/` on disk in dev):
 *   `sale-<ref>`        one sale
 *   `pending-<draftId>` paid-or-maybe-paid, sale not yet saved (as magnet-orders.ts)
 */
import { randomBytes } from 'node:crypto'
import { makeKvStore } from '@lib/blob-store'
import { createLogger } from '@lib/logger'
import { studioDate } from '@lib/studio-time'
import { GIFT_CARD_DESIGNS, giftCardRules, type GiftCardDesign } from '@config/gift-card-content'

const logger = createLogger('gift-card-sales')
const kv = () => makeKvStore('gift-card-sales', 'gift-card-sales')

/** 'both' = email AND text (Kaden 19 Dec 2026). */
export type SendVia = 'email' | 'text' | 'both' | 'me'
export const viaEmails = (v: SendVia) => v === 'email' || v === 'both'
export const viaTexts = (v: SendVia) => v === 'text' || v === 'both'
export type SaleStatus =
  /** Paid; the card isn't made or loaded yet (a retry or the daily job finishes it). */
  | 'needs_card'
  /** Card loaded; waiting for its send date. */
  | 'scheduled'
  /** Card loaded and sent (or sending failed: see `sendError`). */
  | 'sent'

export interface GiftCardSale {
  id: string
  createdAt: string
  draftId: string
  design: GiftCardDesign
  amountCents: number
  buyer: { name: string; email: string; phone: string }
  recipient: { name: string; via: SendVia; email: string | null; phone: string | null }
  note: string
  /** Studio-local YYYY-MM-DD to send on; null = right away. */
  sendOn: string | null
  squareOrderId: string
  lineUid: string
  paymentId: string
  receiptUrl: string | null
  giftCardId: string | null
  gan: string | null
  status: SaleStatus
  sentAt: string | null
  sendError?: string
  /** The card email bounced from this address (seen in the sending inbox); cleared when the buyer fixes it. */
  bouncedTo?: string
  bouncedAt?: string
  /** How many times the buyer has changed who it goes to (capped). */
  fixes?: number
  /** Made with payments bypassed (dev / preview): no Square card behind it. */
  simulated?: true
}

const REF_RE = /^G-[A-Z0-9]{6}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/

export const isDraftId = (v: unknown): v is string => typeof v === 'string' && UUID_RE.test(v)
export const isReference = (v: unknown): v is string => typeof v === 'string' && REF_RE.test(v)
export function newReference(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  return `G-${Array.from(randomBytes(6), (b) => abc[b % abc.length]).join('')}`
}

/** The Square line uid; carries the amount so the mock provider can load the card. */
export const giftCardLineUid = (amountCents: number) => `gift-card-${amountCents}`

export const isValidAmount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= giftCardRules.minCents && v <= giftCardRules.maxCents && v % 100 === 0

const digits = (s: string) => s.replace(/\D/g, '')
export const isPhone = (s: string) => { const d = digits(s); return d.length === 10 || (d.length === 11 && d.startsWith('1')) }

function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}
/** Today (studio time) through `maxDaysAhead`. Today itself means "right away". */
export function sendOnRange(now = new Date()): { min: string; max: string } {
  const today = studioDate(now.toISOString())
  return { min: today, max: addDays(today, giftCardRules.maxDaysAhead) }
}

export interface SaleInput {
  design: GiftCardDesign
  amountCents: number
  buyer: GiftCardSale['buyer']
  recipient: GiftCardSale['recipient']
  note: string
  sendOn: string | null
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** Checks what the page sent. A string is the message to show; nothing is charged. */
export function readSaleInput(body: any, now = new Date()): SaleInput | string {
  const design = GIFT_CARD_DESIGNS.find((d) => d === body?.design)
  if (!design) return 'Pick a design.'
  if (!isValidAmount(body?.amountCents)) return `Pick an amount from $${giftCardRules.minCents / 100} to $${giftCardRules.maxCents / 100}, in whole dollars.`
  const buyer = { name: str(body?.buyer?.name, 120), email: str(body?.buyer?.email, 200).toLowerCase(), phone: digits(str(body?.buyer?.phone, 40)) }
  if (!buyer.name) return 'Add your name.'
  if (!EMAIL_RE.test(buyer.email)) return 'Check your email address.'
  if (!isPhone(buyer.phone)) return 'Check your phone number.'
  const via: SendVia | undefined = (['email', 'text', 'both', 'me'] as const).find((v) => v === body?.recipient?.via)
  if (!via) return 'Choose how to send it.'
  const toName = str(body?.recipient?.name, 120)
  if (via !== 'me' && !toName) return 'Add their name.'
  const toEmail = viaEmails(via) ? str(body?.recipient?.email, 200).toLowerCase() : null
  const toPhone = viaTexts(via) ? digits(str(body?.recipient?.phone, 40)) : null
  if (viaEmails(via) && !EMAIL_RE.test(toEmail!)) return 'Check their email address.'
  if (viaTexts(via) && !isPhone(toPhone!)) return 'Check their phone number.'
  const note = str(body?.note, giftCardRules.noteMax)
  let sendOn: string | null = null
  if (via !== 'me' && body?.sendOn) {
    if (typeof body.sendOn !== 'string' || !YMD_RE.test(body.sendOn)) return 'Pick a day to send it.'
    const { min, max } = sendOnRange(now)
    if (body.sendOn < min || body.sendOn > max) return `Pick a day in the next ${giftCardRules.maxDaysAhead} days.`
    if (body.sendOn > min) sendOn = body.sendOn // today = right away
  }
  return { design, amountCents: body.amountCents, buyer, recipient: { name: toName || buyer.name, via, email: toEmail, phone: toPhone }, note, sendOn }
}

const parse = (raw: string | null, key: string): GiftCardSale | null => {
  if (!raw) return null
  try { return JSON.parse(raw) as GiftCardSale } catch { logger.error('corrupt gift card sale skipped', { key }); return null }
}

// --- pending markers ---
export interface Pending { attemptId: string; email: string; squareOrderId?: string; at: string }
export async function markPending(draftId: string, info: Omit<Pending, 'at'>, now = new Date()): Promise<void> {
  await kv().set(`pending-${draftId}`, JSON.stringify({ ...info, at: now.toISOString() }))
}
export async function getPending(draftId: string): Promise<Pending | null> {
  const raw = await kv().get(`pending-${draftId}`)
  return raw ? (JSON.parse(raw) as Pending) : null
}
export async function clearPending(draftId: string): Promise<void> {
  await kv().delete(`pending-${draftId}`)
}

// --- sales ---
export async function saveSale(sale: GiftCardSale): Promise<void> {
  await kv().set(`sale-${sale.id}`, JSON.stringify(sale))
}
export async function getSale(id: string): Promise<GiftCardSale | null> {
  return isReference(id) ? parse(await kv().get(`sale-${id}`), id) : null
}
export async function listSales({ includeSimulated = false } = {}): Promise<GiftCardSale[]> {
  const store = kv()
  const keys = await store.list('sale-')
  const all = await Promise.all(keys.map(async (k) => parse(await store.get(k), k)))
  return all
    .filter((s): s is GiftCardSale => !!s && (includeSimulated || !s.simulated))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}
export async function saleForDraft(draftId: string): Promise<GiftCardSale | null> {
  return (await listSales({ includeSimulated: true })).find((s) => s.draftId === draftId) ?? null
}

/** What the daily job picks up: unfinished cards, cards whose day has come, and a send-now cut short. */
export function isDue(sale: GiftCardSale, now = new Date()): boolean {
  if (sale.status === 'needs_card') return true
  if (sale.status === 'sent') return !sale.sentAt && !sale.sendError
  return sale.status === 'scheduled' && !!sale.sendOn && sale.sendOn <= studioDate(now.toISOString())
}
