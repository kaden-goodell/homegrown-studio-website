import type { APIRoute } from 'astro'
import { getStudioDays } from '@lib/studio-settings'
import { cafeWindowsOn } from '@config/hours'
import { isStudioOpenOn } from '@config/studio-days'
import { buildIcs } from '@lib/party-share'
import { localToUtcISO } from '@lib/parties/party-times'
import { inviteContent } from '@config/invite-content'

export const prerender = false

/**
 * "Add to calendar" for one Craft Café day, linked beside each day in the
 * newsletter (Kaden, 4 Dec 2026). Built from the owners' saved hours, so a
 * file added later still has the right times. One event per café window.
 *
 * GET /api/cafe-day.ics?date=YYYY-MM-DD
 */
export const GET: APIRoute = async ({ url }) => {
  const date = url.searchParams.get('date') ?? ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return new Response('Pick a date like 2026-12-05.', { status: 400 })

  const days = await getStudioDays()
  const windows = isStudioOpenOn(date, days) ? cafeWindowsOn(date, days.cafe) : []
  if (!windows.length) return new Response('Craft Café isn’t open that day.', { status: 404 })

  const ics = buildIcs(
    windows.map((w) => ({
      uid: `cafe-${date}-${w.opens.replace(':', '')}`,
      title: 'Craft Café at Hometown Studio',
      startIso: localToUtcISO(date, w.opens),
      endIso: localToUtcISO(date, w.closes),
      details: 'Just walk in. No booking, no studio fee. Pick a craft from the menu and pay for what you make.\n\nhttps://ourhometownstudio.com/craft-cafe',
      location: inviteContent.where,
    })),
  )

  return new Response(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="craft-cafe-${date}.ics"`,
      // Short cache: hours can change on /admin.
      'Cache-Control': 'public, max-age=300',
    },
  })
}
