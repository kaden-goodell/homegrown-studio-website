import { describe, it, expect, vi } from 'vitest'

vi.mock('@lib/studio-settings', async () => {
  const { CONFIG_STUDIO_DAYS } = await import('@config/studio-days')
  return {
    getStudioDays: async () => ({
      ...CONFIG_STUDIO_DAYS,
      cafe: { weekly: [], special: [{ date: '2026-12-05', opens: '09:00', closes: '18:00', name: 'Craft Café' }] },
      closures: [],
    }),
  }
})

const { GET } = await import('../../src/pages/api/cafe-day.ics')
const call = (date: string) => GET({ url: new URL(`https://x.test/api/cafe-day.ics?date=${date}`) } as any) as Promise<Response>

describe('GET /api/cafe-day.ics', () => {
  it('gives a calendar file for a café day, at that day\'s hours in studio time', async () => {
    const res = await call('2026-12-05')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/calendar')
    const body = await res.text()
    expect(body).toContain('SUMMARY:Craft Café at Hometown Studio')
    expect(body).toContain('DTSTART:20261205T150000Z') // 9 AM CST
    expect(body).toContain('DTEND:20261206T000000Z') // 6 PM CST
  })
  it('says so when the café is not open that day', async () => {
    expect((await call('2026-12-06')).status).toBe(404)
  })
  it('refuses a malformed date', async () => {
    expect((await call('dec-5')).status).toBe(400)
  })
})
