/**
 * "Did this person really visit?" for the /review make-it-right card. READ-ONLY
 * Square calls only:
 *
 *  1. Customers SearchCustomers, exact email, then exact phone (E.164), the
 *     same two searches the booking flows already use to find a returning
 *     customer (providers/square/customer.ts).
 *  2. Orders SearchOrders at the studio location, filtered to those customer
 *     ids, state COMPLETED, closed in the last N days.
 *  3. If no order matched: Payments ListPayments at the studio location since
 *     the start of the window, looking for a COMPLETED payment by one of those
 *     customers. Party bookings (source "Appointments") make orders with no
 *     customer, but their card payments carry it (live check, Nov 2026).
 *
 * A match is any completed order or payment. No match, or Square not connected (local
 * dev / mock mode), is "not found" with a plain reason; a Square error is
 * thrown so the caller can hold the card and say so.
 */
import { siteConfig, type SquareConfig } from '@config/site.config'
import { createSquareClient } from '@providers/square/client'
import { emailKeyOf, phoneKeyOf } from '@lib/review-feedback-rules'

export type VisitCheck = { found: true } | { found: false; reason: string }

/** The Square calls this needs, so tests can stand in for Square. */
export interface VisitSquare {
  customerIdsByEmail(email: string): Promise<string[]>
  customerIdsByPhone(e164: string): Promise<string[]>
  hasCompletedOrder(customerIds: string[], startIso: string, endIso: string): Promise<boolean>
  hasCompletedPayment(customerIds: string[], startIso: string, endIso: string): Promise<boolean>
}

export function squareVisitApi(config: SquareConfig): VisitSquare {
  const client = createSquareClient(config)
  const ids = (r: { customers?: { id?: string }[] }) => (r.customers ?? []).map((c) => c.id).filter((x): x is string => !!x)
  return {
    async customerIdsByEmail(email) {
      return ids(await client.customers.search({ query: { filter: { emailAddress: { exact: email } } } }))
    },
    async customerIdsByPhone(e164) {
      return ids(await client.customers.search({ query: { filter: { phoneNumber: { exact: e164 } } } }))
    },
    async hasCompletedOrder(customerIds, startAt, endAt) {
      const res = await client.orders.search({
        locationIds: [config.locationId],
        limit: 1,
        returnEntries: true,
        query: {
          filter: {
            customerFilter: { customerIds },
            stateFilter: { states: ['COMPLETED'] },
            dateTimeFilter: { closedAt: { startAt, endAt } },
          },
          sort: { sortField: 'CLOSED_AT', sortOrder: 'DESC' },
        },
      })
      return (res.orderEntries?.length ?? 0) > 0 || (res.orders?.length ?? 0) > 0
    },
    async hasCompletedPayment(customerIds, beginTime, endTime) {
      const wanted = new Set(customerIds)
      // sortField must be sent: SDK v44 otherwise sends a sort_field Square refuses (400 INVALID_ENUM_VALUE).
      const page = await client.payments.list({ beginTime, endTime, locationId: config.locationId, sortField: 'CREATED_AT' })
      for await (const p of page) {
        if (p.status === 'COMPLETED' && p.customerId && wanted.has(p.customerId)) return true
      }
      return false
    },
  }
}

function defaultSquare(): VisitSquare | null {
  const config = siteConfig.providers.customer.config as SquareConfig | undefined
  if (siteConfig.providers.customer.type !== 'square' || !config?.accessToken || !config.locationId) return null
  return squareVisitApi(config)
}

/** A paid, completed visit by this email or phone in the last `days` days. */
export async function checkRecentVisit(
  who: { email: string; phone?: string },
  { now = new Date(), days = 60, square = defaultSquare() }: { now?: Date; days?: number; square?: VisitSquare | null } = {},
): Promise<VisitCheck> {
  if (!square) return { found: false, reason: 'Square isn’t connected on this copy of the site, so no visit could be checked' }
  const email = emailKeyOf(who.email)
  const phone = phoneKeyOf(who.phone ?? '')
  const found = new Set<string>()
  if (email) for (const id of await square.customerIdsByEmail(email)) found.add(id)
  if (phone) for (const id of await square.customerIdsByPhone(`+1${phone}`)) found.add(id)
  if (found.size === 0) return { found: false, reason: 'no Square customer has this email or phone' }
  const start = new Date(now.getTime() - days * 24 * 60 * 60_000).toISOString()
  const ids = [...found].slice(0, 10)
  const paid = (await square.hasCompletedOrder(ids, start, now.toISOString()))
    || (await square.hasCompletedPayment(ids, start, now.toISOString()))
  return paid ? { found: true } : { found: false, reason: `no paid visit found in the last ${days} days` }
}
