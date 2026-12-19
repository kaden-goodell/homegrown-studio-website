import type { APIRoute } from 'astro'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { SITE_URL } from '@config/site-url'
import { WATCHDOG_EVERY_MINUTES } from '@config/alerts'
import { sweepIncidents } from '@lib/booking-alarms'
import { liveChecks, runWatchdog } from '@lib/watchdog'
import { refreshWorkshopSnapshot } from '@lib/workshop-snapshot'
import { checkGiftCardBounces } from '@lib/gift-card-bounces'
import { createLogger } from '@lib/logger'

export const prerender = false
const logger = createLogger('api:jobs:alerts-tick')
/** Square's class list can take 8+ seconds; the tick waits up to this long for it. */
const REFRESH_TIMEOUT_MS = 25_000

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

function env(name: string): string {
  const meta: any = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {}
  return meta[name] || (typeof process !== 'undefined' ? process.env[name] : '') || ''
}

export function alertsTickJobKey(secret: string): string {
  return createHmac('sha256', secret).update('job:alerts-tick').digest('hex')
}

function allowed(request: Request): boolean {
  const secret = env('LOOKUP_SIGNING_SECRET')
  if (!secret) return false
  const given = Buffer.from(request.headers.get('x-job-key') ?? '')
  const wanted = Buffer.from(alertsTickJobKey(secret))
  return given.length === wanted.length && timingSafeEqual(given, wanted)
}

/** The 5-minute tick lands on the robot customer's run every WATCHDOG_EVERY_MINUTES. */
export function watchdogDue(now: Date, every = WATCHDOG_EVERY_MINUTES): boolean {
  const minuteOfDay = now.getUTCHours() * 60 + now.getUTCMinutes()
  return minuteOfDay % every < 5
}

/**
 * Run every 5 minutes by netlify/functions/alerts-tick.ts (live site only):
 * repeats unanswered alert texts, saves a fresh copy of Square's class list
 * (src/lib/workshop-snapshot.ts), and on its turn runs the robot customer.
 */
export const POST: APIRoute = async ({ request }) => {
  if (!allowed(request)) return json({ error: 'Unauthorized' }, 401)
  // Square's class list is saved first, so the robot customer (and every visitor) reads the copy.
  // Every other tick (10 minutes) to keep Netlify compute down; the copy counts as fresh for 25 minutes.
  // Gift card bounces ride the same 10-minute marks (read-only look at the sending inbox; never throws).
  const tenMinuteMark = snapshotDue(new Date())
  const [swept, snapshot, giftCardBounces] = await Promise.all([
    sweepIncidents(),
    tenMinuteMark ? refreshSnapshot() : Promise.resolve(null),
    tenMinuteMark ? checkGiftCardBounces(SITE_URL) : Promise.resolve(null),
  ])
  const watchdog = watchdogDue(new Date()) ? await runWatchdog(liveChecks(SITE_URL)) : null
  return json({ data: { swept, snapshot, watchdog, giftCardBounces } }, 200)
}

/** Refresh on the 10-minute marks (the tick runs every 5). */
export function snapshotDue(now: Date): boolean {
  return Math.floor(now.getUTCMinutes() / 5) % 2 === 0
}

/** Never throws: a failed refresh keeps the saved copy and never fails the tick. */
async function refreshSnapshot(): Promise<{ saved: boolean; count?: number; error?: string }> {
  try {
    return await refreshWorkshopSnapshot(REFRESH_TIMEOUT_MS)
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    logger.error('Class list refresh threw', { error })
    return { saved: false, error }
  }
}
