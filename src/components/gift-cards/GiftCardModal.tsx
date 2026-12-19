// src/components/gift-cards/GiftCardModal.tsx
/**
 * Buy a gift card on our site: 1 the card (design + amount), 2 who it's for and
 * when, 3 your details + payment. The server prices it (the amount is the price;
 * no tax) and makes a real Square gift card (src/pages/api/gift-cards/buy.json.ts).
 */
import { useEffect, useRef, useState } from 'react'
import BookingPanel from '@components/shared/BookingPanel'
import BookingConfirmed from '@components/shared/BookingConfirmed'
import PaymentForm, { type PaymentFormRef } from '@components/checkout/PaymentForm'
import { inputStyle } from '@components/shop/shop-checkout'
import { GIFT_CARD_DESIGNS, giftCardContent, giftCardRules, type GiftCardDesign } from '@config/gift-card-content'
import { formatMoney } from '@lib/money'
import { formatCalendarDay } from '@lib/studio-time'
import { newAttemptId } from '@lib/checkout-attempt'
import { readAttribution } from '@lib/attribution'
import { isForeignFailure, reportBookingTrouble } from '@lib/booking-trouble'
import { posthogId, identifyBooker, trackAddPaymentInfo, trackBeginCheckout, trackBookingAbandoned, trackBookingChoice, trackBookingProblem, trackGiftCardStep, trackPaymentCompleted, trackPaymentFailed, trackViewItem, type AnalyticsItem } from '@lib/analytics'

const C = giftCardContent.modal
type Step = 'card' | 'who' | 'pay'
type Via = 'email' | 'text' | 'both' | 'me'
const STEP_NAMES: Record<Step, string> = { card: C.stepCard, who: C.stepWho, pay: C.stepPay }
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phoneOk = (p: string) => /^1?\d{10}$/.test(p.replace(/\D/g, ''))

/** Today and the last day a send date may be, studio time, as YYYY-MM-DD. */
function dayRange(now = new Date()) {
  const ymd = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  return { min: ymd(now), max: ymd(new Date(now.getTime() + giftCardRules.maxDaysAhead * 86_400_000)) }
}
const item = (cents: number): AnalyticsItem => ({ item_id: 'gift-card', item_name: 'Gift Card', item_category: 'gift-card', price: cents / 100 })
const label: React.CSSProperties = { display: 'grid', gap: '0.3rem', fontWeight: 600, fontSize: '0.95rem' }
const choice = (on: boolean): React.CSSProperties => ({
  padding: '0.65rem 0.9rem', borderRadius: 12, cursor: 'pointer', fontWeight: 600, fontSize: '1rem',
  border: on ? '2px solid var(--color-primary)' : '1px solid rgba(122,74,46,0.25)',
  background: on ? 'rgba(122,74,46,0.08)' : '#fff', color: 'var(--color-dark)',
})

export default function GiftCardModal({ onClose, initialDesign = 'cream' }: { onClose: () => void; initialDesign?: GiftCardDesign }) {
  const [draftId] = useState(newAttemptId)
  const [attemptId, setAttemptId] = useState(newAttemptId)
  const [step, setStep] = useState<Step>('card')
  const [design, setDesign] = useState<GiftCardDesign>(initialDesign)
  const [amountCents, setAmountCents] = useState<number>(giftCardRules.presetsCents[1])
  const [other, setOther] = useState('')
  const [via, setVia] = useState<Via>('email')
  const [toName, setToName] = useState('')
  const [toEmail, setToEmail] = useState('')
  const [toPhone, setToPhone] = useState('')
  const [note, setNote] = useState('')
  const [later, setLater] = useState(false)
  const [sendOn, setSendOn] = useState('')
  const [buyer, setBuyer] = useState({ name: '', email: '', phone: '' })
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [unknownOutcome, setUnknownOutcome] = useState(false)
  const [paymentReady, setPaymentReady] = useState(false)
  const [done, setDone] = useState<{ reference: string; sendOn: string | null; delayed: boolean } | null>(null)
  const [askToLeave, setAskToLeave] = useState(false)
  const payRef = useRef<PaymentFormRef>(null)
  const range = dayRange()

  const otherCents = Math.round(Number(other) * 100)
  const usingOther = !giftCardRules.presetsCents.includes(amountCents as any) || other !== ''
  const amountOk = amountCents >= giftCardRules.minCents && amountCents <= giftCardRules.maxCents && amountCents % 100 === 0
  const wantsEmail = via === 'email' || via === 'both'
  const wantsText = via === 'text' || via === 'both'
  const whoOk = via === 'me' || (!!toName.trim() && (!wantsEmail || EMAIL_RE.test(toEmail.trim())) && (!wantsText || phoneOk(toPhone)) && (!later || (sendOn >= range.min && sendOn <= range.max)))
  const buyerOk = !!buyer.name.trim() && EMAIL_RE.test(buyer.email.trim()) && phoneOk(buyer.phone)
  // Anything that changes the order is a new attempt — unless an earlier charge's outcome is still unknown.
  useEffect(() => { if (!unknownOutcome) setAttemptId(newAttemptId()) }, [amountCents, design, via, toEmail, toPhone, sendOn, later]) // eslint-disable-line react-hooks/exhaustive-deps
  const go = (next: Step) => { setError(null); setStep(next) }

  // Analytics: every step and choice goes to PostHog + GA4; view / checkout / payment / purchase also to Meta.
  const firstRender = useRef(true)
  useEffect(() => { trackViewItem(item(amountCents)); trackGiftCardStep('opened', { design: initialDesign }) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!firstRender.current) trackBookingChoice('shop', 'gift_card_design', design) }, [design])
  useEffect(() => { if (!firstRender.current) trackBookingChoice('shop', 'gift_card_via', via) }, [via])
  useEffect(() => { if (!firstRender.current) trackBookingChoice('shop', 'gift_card_when', later ? 'later' : 'now') }, [later])
  useEffect(() => { firstRender.current = false }, [])
  const leave = () => { trackBookingAbandoned('shop', step, { product: 'gift-card', amount: amountCents / 100, via }); onClose() }

  async function pay(e?: React.FormEvent, walletToken?: string) {
    e?.preventDefault()
    if (processing) return
    if (!buyerOk) { setError('Add your name, email and phone.'); return }
    setProcessing(true); setError(null)
    trackAddPaymentInfo('shop', amountCents / 100, walletToken ? 'wallet' : 'card')
    let token: string
    try { token = walletToken ?? (await payRef.current!.tokenize()).token } catch {
      setError('Check your card details and try again.'); setProcessing(false); trackBookingProblem('shop', 'gift_card_card_details'); return
    }
    try {
      const res = await fetch('/api/gift-cards/buy.json', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftId, attemptId, design, amountCents, note, paymentToken: token,
          buyer, recipient: { via, name: toName, email: toEmail, phone: toPhone },
          sendOn: via !== 'me' && later ? sendOn : null, attribution: readAttribution(), posthogId: posthogId(),
        }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (isForeignFailure(res.status, body)) reportBookingTrouble('shop', 'booking_bad_answer', `HTTP ${res.status}`)
        setError(body?.detail ?? 'Something went wrong. Try again.')
        trackPaymentFailed(body?.code ?? `http_${res.status}`)
        trackBookingProblem('shop', `gift_card_${body?.code ?? `http_${res.status}`}`, body?.detail)
        if (body?.code === 'unknown_outcome') { setUnknownOutcome(true); return } // keep the attempt id
        setUnknownOutcome(false); setAttemptId(newAttemptId())
        return
      }
      setUnknownOutcome(false)
      identifyBooker(buyer.email, buyer.name.split(/\s+/)[0] ?? '', buyer.name.split(/\s+/).slice(1).join(' '))
      trackGiftCardStep('paid', { design, amount: amountCents / 100, via, later: !!body.data.sendOn, delayed: !!body.data.delayed })
      trackPaymentCompleted(amountCents / 100, { kind: 'shop', transactionId: body.data.reference, items: [item(amountCents)], extra: { product: 'gift-card', via } })
      setDone({ reference: body.data.reference, sendOn: body.data.sendOn ?? null, delayed: !!body.data.delayed })
    } catch (err) {
      reportBookingTrouble('shop', 'booking_network', err)
      trackBookingProblem('shop', 'gift_card_network')
      setUnknownOutcome(true); setError(C.connectionLost)
    } finally { setProcessing(false) }
  }

  const amountLabel = formatMoney(amountCents)
  const toLine = via === 'text' ? `${toName} by text` : via === 'both' ? `${toName} at ${toEmail} and by text` : `${toName} at ${toEmail}`
  const footer = done ? (
    <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
  ) : step === 'card' ? (
    <button type="button" className="btn btn-primary" disabled={!amountOk} onClick={() => { trackGiftCardStep('card_done', { design, amount: amountCents / 100, other_amount: usingOther }); go('who') }}>Continue</button>
  ) : step === 'who' ? (
    <button type="button" className="btn btn-primary" disabled={!whoOk} onClick={() => { trackGiftCardStep('who_done', { via, later, has_note: !!note.trim() }); trackBeginCheckout('shop', amountCents / 100, [item(amountCents)], { product: 'gift-card' }); go('pay') }}>Continue</button>
  ) : (
    <button type="submit" form="gift-card-pay" className="btn btn-primary" disabled={processing || !paymentReady || !buyerOk}>{processing ? 'Processing…' : `Pay ${amountLabel}`}</button>
  )

  return (
    <BookingPanel
      troubleKind="shop"
      title={C.title}
      onRequestClose={done ? onClose : () => { if (!processing) setAskToLeave(true) }}
      stepKey={done ? 'confirmed' : step}
      stepName={done ? undefined : STEP_NAMES[step]}
      stepNumber={done ? undefined : step === 'card' ? 1 : step === 'who' ? 2 : 3}
      stepCount={done ? undefined : 3}
      summary={done ? undefined : <p style={{ margin: 0 }}>{C.itemsLine(amountLabel)}</p>}
      onBack={!done && step !== 'card' && !processing && !unknownOutcome ? () => go(step === 'pay' ? 'who' : 'card') : undefined}
      footer={footer}
      leavePrompt={askToLeave && !done ? { title: C.leaveTitle, body: C.leaveBody, keepLabel: C.keep, leaveLabel: C.leave, onKeep: () => setAskToLeave(false), onLeave: leave } : null}
    >
      {error && <p role="alert" style={{ color: '#9a3412', margin: '0 0 0.75rem' }}>{error}</p>}
      {done ? (
        <BookingConfirmed heading={C.confirmedHeading} what={<>{C.itemsLine(amountLabel)} · order {done.reference}</>} email={buyer.email} emailSent>
          <p>{via === 'me' ? C.confirmedMe : done.sendOn ? C.confirmedLater(toLine, formatCalendarDay(done.sendOn)) : done.delayed ? 'Your card is almost ready. We’ll send it within a day.' : C.confirmedNow(toLine)}</p>
        </BookingConfirmed>
      ) : step === 'card' ? (
        <div style={{ display: 'grid', gap: '1.1rem' }}>
          <img src={`/images/gift-cards/${design}.jpg`} alt={giftCardContent.designsAlt[design]} style={{ width: '100%', borderRadius: 14, boxShadow: '0 12px 30px -14px rgba(61,50,41,0.45)' }} />
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600, marginBottom: '0.5rem' }}>{C.designLabel}</legend>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.5rem' }}>
              {GIFT_CARD_DESIGNS.map((d) => (
                <button key={d} type="button" aria-pressed={design === d} aria-label={giftCardContent.designsAlt[d]} onClick={() => setDesign(d)}
                  style={{ padding: 0, border: design === d ? '3px solid var(--color-primary)' : '3px solid transparent', borderRadius: 10, background: 'none', cursor: 'pointer' }}>
                  <img src={`/images/gift-cards/${d}.jpg`} alt="" style={{ width: '100%', display: 'block', borderRadius: 7 }} />
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 600, marginBottom: '0.5rem' }}>{C.amountLabel}</legend>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
              {giftCardRules.presetsCents.map((c) => (
                <button key={c} type="button" aria-pressed={!usingOther && amountCents === c} style={choice(!usingOther && amountCents === c)} onClick={() => { setOther(''); setAmountCents(c) }}>{formatMoney(c)}</button>
              ))}
              <button type="button" aria-pressed={usingOther} style={choice(usingOther)} onClick={() => { setOther(other || ''); setAmountCents(otherCents || 0) }}>{C.otherAmount}</button>
            </div>
            {usingOther && (
              <label style={{ ...label, marginTop: '0.75rem' }}>
                <span style={{ fontWeight: 400, fontSize: '0.9rem' }}>{C.otherHint(formatMoney(giftCardRules.minCents), formatMoney(giftCardRules.maxCents))}</span>
                <input style={inputStyle} inputMode="numeric" placeholder="$" value={other} autoFocus
                  onChange={(e) => { const v = e.target.value.replace(/[^\d]/g, '').slice(0, 4); setOther(v); setAmountCents(Number(v) * 100) }} />
              </label>
            )}
          </fieldset>
        </div>
      ) : step === 'who' ? (
        <div style={{ display: 'grid', gap: '1rem' }}>
          <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: '0.5rem' }}>
            <legend style={{ fontWeight: 600, marginBottom: '0.5rem' }}>{C.sendToLabel}</legend>
            {([['email', C.sendEmail], ['text', C.sendText], ['both', C.sendBoth], ['me', C.sendMe]] as const).map(([v, t]) => (
              <label key={v} style={{ display: 'flex', gap: '0.6rem', alignItems: 'flex-start' }}>
                <input type="radio" name="gc-via" checked={via === v} onChange={() => setVia(v)} />
                <span><strong>{t}</strong>{v === 'me' && <><br /><small>{C.sendMeHint}</small></>}</span>
              </label>
            ))}
          </fieldset>
          {via !== 'me' && <label style={label}>{C.toNameLabel}<input style={inputStyle} value={toName} onChange={(e) => setToName(e.target.value)} /></label>}
          {wantsEmail && <label style={label}>{C.toEmailLabel}<input style={inputStyle} type="email" value={toEmail} onChange={(e) => setToEmail(e.target.value)} /></label>}
          {wantsText && <label style={label}>{C.toPhoneLabel}<input style={inputStyle} type="tel" value={toPhone} onChange={(e) => setToPhone(e.target.value)} /></label>}
          <label style={label}>{C.noteLabel}<textarea style={{ ...inputStyle, minHeight: 80, fontFamily: 'inherit' }} maxLength={giftCardRules.noteMax} placeholder={C.notePlaceholder} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          {via !== 'me' && (
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: '0.5rem' }}>
              <legend style={{ fontWeight: 600, marginBottom: '0.5rem' }}>{C.whenLabel}</legend>
              <label style={{ display: 'flex', gap: '0.6rem' }}><input type="radio" name="gc-when" checked={!later} onChange={() => setLater(false)} /><strong>{C.whenNow}</strong></label>
              <label style={{ display: 'flex', gap: '0.6rem' }}><input type="radio" name="gc-when" checked={later} onChange={() => setLater(true)} /><strong>{C.whenLater}</strong></label>
              {later && (
                <label style={label}>
                  <input style={inputStyle} type="date" min={range.min} max={range.max} value={sendOn} onChange={(e) => setSendOn(e.target.value)} />
                  <small style={{ fontWeight: 400 }}>{C.whenLaterHint}</small>
                </label>
              )}
            </fieldset>
          )}
        </div>
      ) : (
        <form id="gift-card-pay" onSubmit={pay} aria-busy={processing} style={{ display: 'grid', gap: '0.8rem' }}>
          {processing && (
            <div role="status" style={{ padding: '0.85rem 1rem', borderRadius: 12, background: 'var(--craft-marigold-soft)', color: 'var(--craft-marigold-ink)', fontWeight: 600 }}>
              {C.paying}
            </div>
          )}
          <strong>{C.fromLabel}</strong>
          <label style={label}>{C.nameLabel}<input style={inputStyle} value={buyer.name} onChange={(e) => setBuyer({ ...buyer, name: e.target.value })} autoComplete="name" /></label>
          <label style={label}>{C.emailLabel}<input style={inputStyle} type="email" value={buyer.email} onChange={(e) => setBuyer({ ...buyer, email: e.target.value })} autoComplete="email" /></label>
          <label style={label}>{C.phoneLabel}<input style={inputStyle} type="tel" value={buyer.phone} onChange={(e) => setBuyer({ ...buyer, phone: e.target.value })} autoComplete="tel" /></label>
          <dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '0.25rem 1rem', margin: '0.5rem 0 0' }}>
            <dt>{C.itemsLine(amountLabel)}</dt><dd style={{ margin: 0 }}>{amountLabel}</dd>
            <dt><strong>Total</strong></dt><dd style={{ margin: 0 }}><strong>{amountLabel}</strong></dd>
          </dl>
          <small style={{ color: 'var(--color-muted)' }}>{C.noTax}</small>
          <PaymentForm ref={payRef} bookingKind="shop" giftCards="none" onReadyChange={setPaymentReady}
            wallet={{ amount: (amountCents / 100).toFixed(2), label: 'Hometown Studio Gift Card' }}
            onWalletToken={(t) => pay(undefined, t)}
            canPayWithWallet={() => (processing ? 'Paying…' : !buyerOk ? 'Add your name, email and phone first.' : null)} />
        </form>
      )}
    </BookingPanel>
  )
}
