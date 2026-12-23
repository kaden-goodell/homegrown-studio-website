import { describe, it, expect } from 'vitest'
import { siteConfig } from '@config/site.config'
import { buildNav, flatNav, navHoldsPath } from '@lib/nav'

const labels = (items: { label: string }[]) => items.map((i) => i.label)

describe('the site menu (Kaden picked option A, 17 Oct 2026)', () => {
  const nav = buildNav(siteConfig, { kitsVisible: false, shopVisible: true })

  it('six items across the top: two groups and four pages', () => {
    expect(labels(nav)).toEqual(['Parties & Events', 'Workshops', 'Craft Café', 'Shop', 'Calendar', 'About'])
  })

  it('Parties & Events holds Parties and Private Events, each with its line', () => {
    const group = nav[0]
    expect(group.href).toBeUndefined()
    expect(group.children).toEqual([
      { label: 'Parties', href: '/book', note: 'Our weekend times. Book online in minutes.' },
      { label: 'Private Events', href: '/private-events', note: 'Your day and time, at the studio or your place.' },
    ])
  })

  it('Take Home Kits joins Parties & Events only while kits are showing', () => {
    expect(flatNav(nav).some((i) => i.href === '/kits')).toBe(false)
    const withKits = buildNav(siteConfig, { kitsVisible: true })
    expect(labels(withKits[0].children!)).toEqual(['Parties', 'Private Events', 'Take Home Kits'])
  })

  it('About holds Our Story, Teach a Class and Contact', () => {
    expect(nav[5].children).toEqual([{ label: 'Our Story', href: '/about' }, { label: 'Teach a Class', href: '/teach' }, { label: 'Contact', href: '/contact' }])
  })

  it('Shop holds Photo Magnets and Gift Cards', () => {
    expect(nav[3].href).toBeUndefined()
    expect(nav[3].children).toEqual([{ label: 'Photo Magnets', href: '/shop' }, { label: 'Gift Cards', href: '/gift-cards' }])
    expect(navHoldsPath(nav[3], '/gift-cards/')).toBe(true)
  })

  it('the footer gets every page, in order, groups opened up', () => {
    expect(flatNav(nav).map((i) => i.href)).toEqual(['/book', '/private-events', '/workshops', '/craft-cafe', '/shop', '/gift-cards', '/calendar', '/about', '/teach', '/contact'])
  })

  it('a group holds the page you are on when any of its pages is it', () => {
    expect(navHoldsPath(nav[0], '/private-events/')).toBe(true)
    expect(navHoldsPath(nav[0], '/workshops')).toBe(false)
    expect(navHoldsPath(nav[5], '/teach')).toBe(true)
    expect(navHoldsPath(nav[1], '/workshops')).toBe(true)
  })

  it('a group left empty is dropped', () => {
    const cfg = { ...siteConfig, nav: [{ label: 'Kits only', children: [{ label: 'Kits', href: '/kits' }] }, { label: 'Calendar', href: '/calendar' }] }
    expect(labels(buildNav(cfg, { kitsVisible: false }))).toEqual(['Calendar'])
  })

  it('without a configured menu, falls back to the feature list', () => {
    const cfg = { ...siteConfig, nav: [] }
    expect(labels(buildNav(cfg, { kitsVisible: false }))).toContain('Home')
  })
})

describe('shop in the menu', () => {
  it('stays hidden until the shop is live', () => {
    const hrefs = (n: ReturnType<typeof buildNav>) => flatNav(n).map((i) => i.href)
    expect(hrefs(buildNav(siteConfig, { kitsVisible: false, shopVisible: false }))).not.toContain('/shop')
    expect(hrefs(buildNav(siteConfig, { kitsVisible: false, shopVisible: false }))).toContain('/gift-cards')
    expect(hrefs(buildNav(siteConfig, { kitsVisible: false, shopVisible: true }))).toContain('/shop')
  })
})
