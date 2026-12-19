// src/components/gift-cards/GiftCardBalance.tsx
import { useState } from 'react'
import { giftCardContent } from '@config/gift-card-content'
import { inputStyle } from '@components/shop/shop-checkout'
import { formatMoney } from '@lib/money'
import { trackGiftCardBalance } from '@lib/analytics'

const B = giftCardContent.balance

/** "Check a balance": type the card number, see what's on it. */
export default function GiftCardBalance() {
  const [gan, setGan] = useState('')
  const [busy, setBusy] = useState(false)
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null)
  const digits = gan.replace(/\D/g, '')
  async function check(e: React.FormEvent) {
    e.preventDefault()
    if (busy || digits.length !== 16) return
    setBusy(true); setAnswer(null)
    try {
      const res = await fetch('/api/gift-cards/balance.json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gan: digits }) })
      const body = await res.json().catch(() => ({}))
      if (res.ok) { setAnswer({ ok: true, text: B.result(formatMoney(body.data.balanceCents)) }); trackGiftCardBalance('found') }
      else { setAnswer({ ok: false, text: res.status === 429 ? B.tooMany : B.notFound }); trackGiftCardBalance(res.status === 429 ? 'rate_limited' : 'not_found') }
    } catch { setAnswer({ ok: false, text: B.notFound }); trackGiftCardBalance('error') } finally { setBusy(false) }
  }
  return (
    <form onSubmit={check} style={{ display: 'grid', gap: '0.6rem' }}>
      <label style={{ display: 'grid', gap: '0.3rem', fontWeight: 600 }}>{B.label}
        <input style={{ ...inputStyle, fontFamily: 'ui-monospace, monospace', letterSpacing: '0.08em' }} inputMode="numeric" autoComplete="off"
          placeholder="0000 0000 0000 0000" value={gan}
          onChange={(e) => setGan(e.target.value.replace(/\D/g, '').slice(0, 16).replace(/(\d{4})(?=\d)/g, '$1 '))} />
      </label>
      <div><button type="submit" className="btn btn-secondary" disabled={busy || digits.length !== 16}>{busy ? B.checking : B.button}</button></div>
      {answer && <p role="status" style={{ margin: 0, fontWeight: answer.ok ? 600 : 400, color: answer.ok ? 'var(--color-dark)' : '#9a3412' }}>{answer.text}</p>}
    </form>
  )
}
