import { describe, it, expect, vi, beforeEach } from 'vitest'

describe('meta pixel', () => {
  beforeEach(() => { vi.resetModules(); vi.unstubAllEnvs() })

  it('runs only on the live site, never on waiver or staff pages', async () => {
    vi.stubEnv('PUBLIC_META_PIXEL_ID', '123456789012345')
    const { metaPixelAllowed } = await import('@lib/meta-pixel')
    expect(metaPixelAllowed('ourhometownstudio.com', '/')).toBe(true)
    expect(metaPixelAllowed('www.ourhometownstudio.com', '/workshops')).toBe(true)
    expect(metaPixelAllowed('dev--iridescent-croissant-494fc3.netlify.app', '/')).toBe(false)
    expect(metaPixelAllowed('localhost', '/')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/waiver')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/waiver/abc')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/staff')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/staffing-news')).toBe(true)
    expect(metaPixelAllowed('ourhometownstudio.com', '/party/pty_1')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/party/pay/pty_1')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/parties')).toBe(true)
    // I2: the waitlist Leave link and /admin are private too.
    expect(metaPixelAllowed('ourhometownstudio.com', '/classes/waitlist/cls_1.wle_2.secret')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/classes/cancel/tok')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/admin')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/classes/cls_1')).toBe(true)
  })

  it('stays off with no pixel id', async () => {
    vi.stubEnv('PUBLIC_META_PIXEL_ID', '')
    const { metaPixelAllowed } = await import('@lib/meta-pixel')
    expect(metaPixelAllowed('ourhometownstudio.com', '/')).toBe(false)
  })

  it('maps our events to Meta standard events', async () => {
    const { toMetaEvent } = await import('@lib/meta-pixel')
    expect(toMetaEvent('view_item', { value: 40, items: [] })).toEqual(['ViewContent', { value: 40, currency: 'USD' }])
    expect(toMetaEvent('begin_checkout', { value: 80 })).toEqual(['InitiateCheckout', { value: 80, currency: 'USD' }])
    expect(toMetaEvent('notify_me_signup', { interest: 'x' })).toEqual(['Lead', {}])
    expect(toMetaEvent('inquiry_submitted', { event_type: 'private_event' })).toEqual(['Lead', { content_name: 'private_event' }])
    expect(toMetaEvent('nav_click', {})).toBeNull()
  })
})

describe('party host pages stay private', () => {
  it('the pixel never runs on a party host page (its address carries the host key)', async () => {
    vi.resetModules()
    vi.stubEnv('PUBLIC_META_PIXEL_ID', '123456789012345')
    const { metaPixelAllowed } = await import('@lib/meta-pixel')
    expect(metaPixelAllowed('ourhometownstudio.com', '/parties')).toBe(true)
    expect(metaPixelAllowed('ourhometownstudio.com', '/party/abc123')).toBe(false)
  })

  it('the party host page turns analytics off and the layout honours it', async () => {
    const { readFileSync } = await import('node:fs')
    const page = readFileSync('src/pages/party/[id].astro', 'utf8')
    const layout = readFileSync('src/layouts/Layout.astro', 'utf8')
    expect(page).toMatch(/<Layout[^>]*\bnoAnalytics\b/)
    expect(layout).toContain('{!noAnalytics && <PostHog')
    expect(layout).toContain('!noAnalytics && <Analytics />')
    expect(layout).toContain('<meta name="referrer" content="same-origin" />')
  })

  it('F1: the class cancel link (token in the path) sends nothing to GA4, PostHog or Meta, and no referrer', async () => {
    vi.resetModules()
    vi.stubEnv('PUBLIC_META_PIXEL_ID', '123456789012345')
    const { metaPixelAllowed } = await import('@lib/meta-pixel')
    expect(metaPixelAllowed('ourhometownstudio.com', '/classes/cancel/tok.abc.def')).toBe(false)
    expect(metaPixelAllowed('ourhometownstudio.com', '/classes/clay-camp')).toBe(true)
    const { readFileSync } = await import('node:fs')
    const page = readFileSync('src/pages/classes/cancel/[token].astro', 'utf8')
    const layout = readFileSync('src/layouts/Layout.astro', 'utf8')
    expect(page).toMatch(/<Layout[^>]*\bnoAnalytics\b/)
    expect(page).toMatch(/<Layout[^>]*\bnoReferrer\b/)
    expect(layout).toContain('{noReferrer ? <meta name="referrer" content="no-referrer" />')
  })

  it('I2: the waitlist Leave link (token in the path) is the same: no GA4, PostHog or Meta, no referrer', async () => {
    const { readFileSync } = await import('node:fs')
    const page = readFileSync('src/pages/classes/waitlist/[token].astro', 'utf8')
    expect(page).toMatch(/<Layout[^>]*\bnoAnalytics\b/)
    expect(page).toMatch(/<Layout[^>]*\bnoReferrer\b/)
  })
})

describe('links that carry a party host key', () => {
  it('are never recorded by PostHog click capture', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('src/components/party/PartyModal.tsx', 'utf8')).toContain('<a href={hostPageUrl} className="btn btn-primary ph-no-capture">')
    expect(readFileSync('src/components/party/RecentPartyBanner.tsx', 'utf8')).toMatch(/href=\{hostPartyUrl\([^)]*\)\}\s*className="ph-no-capture"/)
  })
})
