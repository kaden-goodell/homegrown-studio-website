import { useState } from 'react'
import { GIFT_STATUS_LABEL, type Feedback } from '@lib/review-feedback-rules'

export type FeedbackAction = 'send-card' | 'no-card'

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' })
const big = { minHeight: '3rem', fontSize: '1rem', padding: '0.6rem 1.1rem' } as const

/**
 * One /review note on /admin. A held 1–3 star note gets two big buttons, each
 * asking "Are you sure?" in place before it does anything (no pop-ups).
 */
export function FeedbackCard({ feedback: f, onAction }: { feedback: Feedback; onAction: (id: string, action: FeedbackAction) => Promise<string | null> }) {
  const [asking, setAsking] = useState<FeedbackAction | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const first = f.name.split(/\s+/)[0]

  async function go(action: FeedbackAction) {
    setBusy(true)
    setError('')
    const problem = await onAction(f.id, action)
    setBusy(false)
    setAsking(null)
    if (problem) setError(problem)
  }

  return (
    <article className="glass rounded-2xl" style={{ padding: '1.25rem', display: 'grid', gap: '0.7rem', fontSize: '1rem', color: 'var(--color-text)' }}>
      <div>
        {f.rating > 0 ? (
        <p aria-label={`${f.rating} of 5 stars`} style={{ margin: 0, fontSize: '1.5rem', letterSpacing: '0.1em', color: 'var(--color-primary)' }}>
          {'★'.repeat(f.rating)}<span style={{ color: 'var(--color-field-border)' }}>{'☆'.repeat(5 - f.rating)}</span>
        </p>
        ) : (
        <p style={{ margin: 0, fontSize: '0.95rem', fontWeight: 600, color: 'var(--color-primary)' }}>Private note</p>
        )}
        <h2 className="font-heading" style={{ margin: '0.2rem 0 0', fontSize: '1.25rem', color: 'var(--color-dark)' }}>{f.name}</h2>
        <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--color-muted)' }}>{when(f.createdAt)}</p>
      </div>
      <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{f.text}</p>
      <p style={{ margin: 0, display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
        <a href={`mailto:${f.email}`} className="btn btn-secondary" style={big}>Reply by email</a>
        {f.phone && <a href={`tel:${f.phone.replace(/[^\d+]/g, '')}`} className="btn btn-secondary" style={big}>Call {f.phone}</a>}
      </p>
      <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--color-muted)', wordBreak: 'break-word' }}>{f.email}</p>

      {f.rating <= 3 && (
        <div style={{ padding: '0.9rem 1rem', borderRadius: '0.75rem', background: f.giftStatus === 'held' ? 'var(--color-surface)' : 'transparent', border: '1px solid var(--color-field-border)', display: 'grid', gap: '0.6rem' }}>
          <p style={{ margin: 0 }}>
            <strong style={{ color: 'var(--color-dark)' }}>$20 card · {GIFT_STATUS_LABEL[f.giftStatus]}</strong>
            {f.reason && <span style={{ display: 'block', fontSize: '0.9rem', color: 'var(--color-muted)' }}>Why: {f.reason}</span>}
            {f.gan && <span style={{ display: 'block', fontSize: '0.9rem', color: 'var(--color-muted)' }}>Card number {f.gan}</span>}
          </p>
          {f.giftStatus === 'held' && !asking && (
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary" style={big} onClick={() => setAsking('send-card')}>Send $20 card</button>
              <button type="button" className="btn btn-secondary" style={big} onClick={() => setAsking('no-card')}>No card</button>
            </div>
          )}
          {f.giftStatus === 'held' && asking && (
            <div role="group" aria-label="Are you sure?" style={{ display: 'grid', gap: '0.5rem' }}>
              <p style={{ margin: 0, fontWeight: 600, color: 'var(--color-dark)' }}>
                {asking === 'send-card' ? `Are you sure? This emails ${first} a $20 gift card.` : `Are you sure? ${first} won’t get a card.`}
              </p>
              <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-primary" style={big} disabled={busy} onClick={() => go(asking)}>
                  {busy ? 'Working…' : asking === 'send-card' ? 'Yes, send it' : 'Yes, no card'}
                </button>
                <button type="button" className="btn btn-secondary" style={big} disabled={busy} onClick={() => setAsking(null)}>Cancel</button>
              </div>
            </div>
          )}
          {error && <p role="alert" className="field-error" style={{ margin: 0 }}>{error}</p>}
        </div>
      )}
    </article>
  )
}
