// src/components/gift-cards/GiftCardFix.tsx
import { useEffect, useState } from 'react'
import { giftCardContent } from '@config/gift-card-content'
import { inputStyle } from '@components/shop/shop-checkout'
import { formatMoney } from '@lib/money'
import { formatCalendarDay } from '@lib/studio-time'

const FX = giftCardContent.fix
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phoneOk = (p: string) => /^1?\d{10}$/.test(p.replace(/\D/g, ''))
type Via = 'email' | 'text' | 'both'
interface Card {
  id: string; amountCents: number; design: string; status: string; sendOn: string | null
  recipient: { name: string; via: string; email: string | null; phone: string | null }
  bouncedTo: string | null; refusal: 'not_for_me' | 'too_many' | null
}

/** "Wrong address? Fix it": from the buyer's receipt or the bounce email. */
export default function GiftCardFix() {
  const [token] = useState(() => (typeof window === 'undefined' ? '' : new URLSearchParams(window.location.search).get('t') ?? ''))
  const [card, setCard] = useState<Card | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'expired' | 'saving' | 'done'>('loading')
  const [via, setVia] = useState<Via>('email')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [doneText, setDoneText] = useState('')

  useEffect(() => {
    if (!token) { setState('expired'); return }
    fetch(`/api/gift-cards/fix.json?t=${encodeURIComponent(token)}`)
      .then(async (r) => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
      .then(({ ok, body }) => {
        if (!ok) { setState('expired'); return }
        const c: Card = body.data
        setCard(c)
        setName(c.recipient.name)
        setVia(c.recipient.via === 'text' || c.recipient.via === 'both' ? c.recipient.via : 'email')
        setEmail(c.recipient.email ?? '')
        setPhone(c.recipient.phone ?? '')
        setState('ready')
      })
      .catch(() => setState('expired'))
  }, [token])

  const wantsEmail = via !== 'text'
  const wantsText = via !== 'email'
  const ok = !!name.trim() && (!wantsEmail || EMAIL_RE.test(email.trim())) && (!wantsText || phoneOk(phone))
  const later = card?.status === 'scheduled'
  // The form folds away when it's saved (or refused): bring the answer into view.
  useEffect(() => { if (state === 'done' || state === 'expired') window.scrollTo({ top: 0, behavior: 'smooth' }) }, [state])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!ok || state === 'saving') return
    setState('saving'); setError(null)
    try {
      const res = await fetch('/api/gift-cards/fix.json', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ t: token, via, name, email: wantsEmail ? email : null, phone: wantsText ? phone : null }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setState('ready')
        setError(body?.code === 'too_many' ? FX.tooMany : body?.code === 'expired' ? FX.expired : body?.detail ?? 'Something went wrong. Try again.')
        return
      }
      const to = via === 'text' ? `${name} by text` : via === 'both' ? `${name} at ${email} and by text` : `${name} at ${email}`
      setDoneText(body.data.sendOn ? FX.willSend(to, formatCalendarDay(body.data.sendOn)) : body.data.failed ? `Saved, but it didn’t send. We’ve been told and will send it by hand.` : FX.sentTo(to))
      setState('done')
    } catch {
      setState('ready'); setError('Something went wrong. Check your connection and try again.')
    }
  }

  const label = { display: 'grid', gap: '0.3rem', fontWeight: 600 } as const
  if (state === 'loading') return <p>Loading…</p>
  if (state === 'expired' || !card) return <p role="status">{FX.expired}</p>
  if (state === 'done') return <p role="status" style={{ fontWeight: 600, fontSize: '1.1rem', color: 'var(--color-dark)' }}>{doneText}</p>
  if (card.refusal) return <p role="status">{card.refusal === 'too_many' ? FX.tooMany : FX.notForMe}</p>
  const r = card.recipient
  const now = r.via === 'text' ? `${r.name} by text (${r.phone})` : r.via === 'both' ? `${r.name} at ${r.email} and by text (${r.phone})` : `${r.name} at ${r.email}`
  return (
    <form onSubmit={save} style={{ display: 'grid', gap: '1rem', textAlign: 'left' }}>
      <img src={`/images/gift-cards/${card.design}.jpg`} alt="" width={1280} height={800} style={{ width: '100%', height: 'auto', borderRadius: 14, boxShadow: '0 18px 36px -18px rgba(61,50,41,0.5)' }} />
      <p style={{ margin: 0 }}>{FX.lead(formatMoney(card.amountCents))}</p>
      {card.bouncedTo
        ? <p style={{ margin: 0, padding: '0.8rem 1rem', borderRadius: 12, background: 'var(--craft-pink-soft)', color: 'var(--craft-pink-ink)', fontWeight: 600 }}>{FX.bounced(card.bouncedTo)}</p>
        : <p style={{ margin: 0, color: 'var(--color-muted)' }}>{FX.now(now)}</p>}
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', gap: '1.2rem', flexWrap: 'wrap' }}>
        {([['email', FX.viaEmail], ['text', FX.viaText], ['both', FX.viaBoth]] as const).map(([v, t]) => (
          <label key={v} style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', fontWeight: 600 }}>
            <input type="radio" name="gc-fix-via" checked={via === v} onChange={() => setVia(v)} />{t}
          </label>
        ))}
      </fieldset>
      <label style={label}>{FX.nameLabel}<input style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" /></label>
      {wantsEmail && <label style={label}>{FX.emailLabel}<input style={inputStyle} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></label>}
      {wantsText && <label style={label}>{FX.phoneLabel}<input style={inputStyle} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" /></label>}
      {state === 'saving' && <p role="status" style={{ margin: 0, padding: '0.8rem 1rem', borderRadius: 12, background: 'var(--craft-marigold-soft)', color: 'var(--craft-marigold-ink)', fontWeight: 600 }}>Saving and sending… this can take a few seconds.</p>}
      {error && <p role="alert" style={{ margin: 0, color: '#9a3412' }}>{error}</p>}
      <button type="submit" className="btn btn-primary btn-lg" disabled={!ok || state === 'saving'} style={{ width: '100%', justifyContent: 'center' }}>
        {state === 'saving' ? 'Saving…' : later ? FX.saveLater : FX.save}
      </button>
    </form>
  )
}
