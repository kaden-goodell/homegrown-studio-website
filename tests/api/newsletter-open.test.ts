import { describe, it, expect, vi, beforeEach } from 'vitest'

const report = vi.fn()
vi.mock('@lib/posthog-server', () => ({ reportServerEvent: (...a: any[]) => report(...a) }))
import { GET } from '../../src/pages/api/newsletter/open.gif'

const call = (q: string) => {
  const u = new URL(`https://ourhometownstudio.com/api/newsletter/open.gif?${q}`)
  return GET({ url: u, request: new Request(u) } as any)
}

beforeEach(() => report.mockReset())

describe('GET /api/newsletter/open.gif', () => {
  it('records an open by campaign and scrambled id, and answers with an uncached picture', async () => {
    const res = await call('c=review-ask-2026-12&r=0123456789ab')
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toBe('image/gif')
    expect(res.headers.get('Cache-Control')).toMatch(/no-store/)
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ event: 'email_opened', posthogId: 'email-0123456789ab', properties: { campaign: 'review-ask-2026-12', recipient: '0123456789ab' } }))
  })

  it('never records an email address or junk, but still answers with the picture', async () => {
    for (const q of ['c=x&r=someone@example.com', 'c=Bad Name&r=0123456789ab', '']) {
      const res = await call(q)
      expect(res.status).toBe(200)
    }
    expect(report).not.toHaveBeenCalled()
  })
})
