import { describe, it, expect } from 'vitest'
import { unsubscribeToken, tokenValid, unsubscribeUrl, emailKey } from '../../src/lib/newsletter'

describe('newsletter unsubscribe links', () => {
  it('accepts its own signature, ignoring case and spaces in the address', () => {
    const t = unsubscribeToken('Ann@Example.com', 'k')
    expect(tokenValid(' ann@example.com ', t, 'k')).toBe(true)
  })
  it('refuses a signature for another address, another key, or a malformed one', () => {
    const t = unsubscribeToken('ann@example.com', 'k')
    expect(tokenValid('bob@example.com', t, 'k')).toBe(false)
    expect(tokenValid('ann@example.com', t, 'other')).toBe(false)
    expect(tokenValid('ann@example.com', 'abc', 'k')).toBe(false)
  })
  it('builds a link to the unsubscribe page with the address and signature', () => {
    const u = new URL(unsubscribeUrl('Ann@Example.com', 'https://x.test', 'k'))
    expect(u.pathname).toBe('/unsubscribe')
    expect(u.searchParams.get('e')).toBe('ann@example.com')
    expect(tokenValid('ann@example.com', u.searchParams.get('t')!, 'k')).toBe(true)
  })
  it('keys the store by a hash, never the address itself', () => {
    expect(emailKey('Ann@Example.com')).toBe(emailKey('ann@example.com'))
    expect(emailKey('ann@example.com')).not.toContain('ann')
  })
})
