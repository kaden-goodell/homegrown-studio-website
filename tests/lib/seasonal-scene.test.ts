import { describe, it, expect } from 'vitest'
import { seasonFor, breezeAt, createDrifters, stepDrifters, countFor } from '@lib/seasonal-scene'

describe('seasonFor', () => {
  it('fall keeps the glitter (leaves are preview-only for now)', () => {
    expect(seasonFor(new Date(2026, 8, 1))).toBe('glitter')
    expect(seasonFor(new Date(2026, 9, 16))).toBe('glitter')
    expect(seasonFor(new Date(2026, 10, 30))).toBe('glitter')
    expect(seasonFor(new Date(2026, 9, 16), 'fall')).toBe('fall')
  })
  it('snow is December and January', () => {
    expect(seasonFor(new Date(2026, 11, 1))).toBe('winter')
    expect(seasonFor(new Date(2027, 0, 31))).toBe('winter')
  })
  it('hearts all February, clovers all March', () => {
    expect(seasonFor(new Date(2027, 1, 1))).toBe('hearts')
    expect(seasonFor(new Date(2027, 1, 28))).toBe('hearts')
    expect(seasonFor(new Date(2027, 2, 1))).toBe('clover')
    expect(seasonFor(new Date(2027, 2, 31))).toBe('clover')
  })
  it('April on keeps the glitter; petals are preview-only', () => {
    expect(seasonFor(new Date(2027, 3, 1))).toBe('glitter')
    expect(seasonFor(new Date(2027, 6, 4))).toBe('glitter')
    expect(seasonFor(new Date(2027, 3, 1), 'petals')).toBe('petals')
  })
  it('hearts, clovers and petals fall and come back in at the top', () => {
    for (const season of ['hearts', 'clover', 'petals'] as const) {
      const ds = createDrifters(season, 1440, 900)
      expect(ds.length).toBeGreaterThan(8)
      for (let i = 0; i < 600; i++) stepDrifters(ds, season, i / 20, 0.05, 1440, 900)
      expect(ds.every((d) => d.y < 900 + 40)).toBe(true)
    }
  })
  it('a ?season= preview wins, junk is ignored', () => {
    expect(seasonFor(new Date(2027, 6, 4), 'winter')).toBe('winter')
    expect(seasonFor(new Date(2026, 9, 16), 'snow')).toBe('glitter')
  })
})

describe('the breeze', () => {
  it('blows both ways over time, and never storms', () => {
    let left = 0, right = 0
    for (let t = 0; t < 3600; t += 0.5) {
      const b = breezeAt(t)
      expect(Math.abs(b)).toBeLessThan(70)
      if (b < -5) left++
      if (b > 5) right++
    }
    // Over an hour it spends real time blowing each way.
    expect(left).toBeGreaterThan(1000)
    expect(right).toBeGreaterThan(1000)
  })
})

describe('drifters', () => {
  it('keeps the screen populated as leaves fall off the bottom', () => {
    const w = 1440, h = 900
    const ds = createDrifters('fall', w, h)
    expect(ds.length).toBe(countFor('fall', w, h))
    for (let i = 0; i < 6000; i++) stepDrifters(ds, 'fall', i / 60, 1 / 60, w, h)
    expect(ds.length).toBe(countFor('fall', w, h))
    for (const d of ds) {
      expect(d.y).toBeLessThanOrEqual(h + 40)
      expect(d.x).toBeGreaterThanOrEqual(-80)
      expect(d.x).toBeLessThanOrEqual(w + 80)
    }
  })
  it('gives a phone fewer leaves than a laptop, but never an empty sky', () => {
    expect(countFor('fall', 390, 844)).toBeLessThan(countFor('fall', 1440, 900))
    expect(countFor('fall', 300, 300)).toBeGreaterThanOrEqual(8)
  })
})
