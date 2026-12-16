import { useId, useState, type FormEvent } from 'react'
import { Pair, TextField, TextArea, Honeypot, sendForm, FieldError } from '@components/forms/form-kit'
import { REVIEW_COPY as C, REVIEW_LINKS } from '@config/review-content'
import { trackReviewRating, trackReviewLinkClick, trackFeedbackSubmitted } from '@lib/analytics'

/**
 * /review: the table-card QR code (Nov 2026). Stars first. 4–5 stars → the
 * public review buttons, with a small link to a private note. 1–3 stars → a
 * private "make it right" note, with the public links still under it (every
 * rating can always reach Google and Facebook; hiding them from unhappy
 * guests would be review gating). Nothing here mentions a gift card.
 */
export default function ReviewApp() {
  const [rating, setRating] = useState(0)
  const [noteOpen, setNoteOpen] = useState(false)
  const [sent, setSent] = useState(false)

  function rate(n: number) {
    setRating(n)
    setNoteOpen(false)
    trackReviewRating(n)
  }

  if (sent) {
    return (
      <div role="status" className="glass rounded-2xl" style={{ padding: '2rem 1.5rem', textAlign: 'center' }}>
        <p className="font-heading" style={{ margin: 0, fontSize: '1.6rem', fontWeight: 700, color: 'var(--color-dark)' }}>{C.thanks.heading}</p>
        <p style={{ margin: '0.5rem 0 0', color: 'var(--color-text)' }}>{C.thanks.text}</p>
      </div>
    )
  }

  const happy = rating >= 4
  return (
    <div style={{ display: 'grid', gap: '1.25rem' }}>
      <div className="glass rounded-2xl" style={{ padding: '1.5rem 1rem', textAlign: 'center' }}>
        <h1 className="font-heading" style={{ margin: 0, fontSize: '2rem', fontWeight: 700, color: 'var(--color-dark)' }}>{C.heading}</h1>
        <Stars value={rating} onPick={rate} />
        <p style={{ margin: 0, fontSize: '0.95rem', color: 'var(--color-muted)' }}>{C.underStars}</p>
      </div>

      {rating > 0 && happy && (
        <div className="glass rounded-2xl" style={{ padding: '1.5rem 1.25rem', display: 'grid', gap: '0.9rem', textAlign: 'center' }}>
          <h2 className="font-heading" style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700, color: 'var(--color-dark)' }}>{C.happy.heading}</h2>
          <p style={{ margin: 0, color: 'var(--color-text)', textWrap: 'balance' }}>{C.happy.text}</p>
          <div style={{ display: 'grid', gap: '0.4rem' }}>
            <PublicLink site="google" rating={rating} big label={C.happy.google} />
            <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--color-muted)', textWrap: 'balance' }}>{C.happy.googleHint}</p>
          </div>
          <p style={{ margin: 0 }}><PublicLink site="facebook" rating={rating} label={C.happy.facebook} /></p>
          {!noteOpen && (
            <button type="button" onClick={() => setNoteOpen(true)} style={linkButton}>{C.happy.privateLink}</button>
          )}
        </div>
      )}

      {rating > 0 && happy && noteOpen && <NoteForm rating={rating} onSent={() => setSent(true)} />}

      {rating > 0 && !happy && (
        <>
          <div style={{ textAlign: 'center', padding: '0 0.5rem' }}>
            <h2 className="font-heading" style={{ margin: 0, fontSize: '1.5rem', fontWeight: 700, color: 'var(--color-dark)' }}>{C.unhappy.heading}</h2>
            <p style={{ margin: '0.5rem 0 0', color: 'var(--color-text)' }}>{C.unhappy.text}</p>
          </div>
          <NoteForm rating={rating} onSent={() => setSent(true)} />
          <div style={{ textAlign: 'center', display: 'grid', gap: '0.4rem', fontSize: '0.9rem', color: 'var(--color-muted)' }}>
            <p style={{ margin: 0 }}>{C.unhappy.publicLinks}</p>
            <p style={{ margin: 0, display: 'flex', gap: '1.25rem', justifyContent: 'center', flexWrap: 'wrap' }}>
              <PublicLink site="google" rating={rating} label="Google" />
              <PublicLink site="facebook" rating={rating} label="Facebook" />
            </p>
          </div>
        </>
      )}
    </div>
  )
}

const linkButton = {
  background: 'none', border: 0, padding: '0.5rem', font: 'inherit', fontSize: '0.95rem',
  color: 'var(--color-primary)', textDecoration: 'underline', cursor: 'pointer',
} as const

function Stars({ value, onPick }: { value: number; onPick: (n: number) => void }) {
  return (
    <div role="group" aria-label={C.heading} style={{ display: 'flex', justifyContent: 'center', gap: '0.25rem', margin: '1rem 0 0.75rem' }}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= value
        return (
          <button
            key={n}
            type="button"
            aria-label={C.starLabel(n)}
            aria-pressed={value === n}
            onClick={() => onPick(n)}
            style={{
              width: '3.4rem', height: '3.4rem', border: 0, background: 'none', cursor: 'pointer', padding: 0,
              fontSize: '2.8rem', lineHeight: 1, color: on ? 'var(--color-primary)' : 'var(--color-field-border)',
              transition: 'transform 120ms ease, color 120ms ease', transform: on ? 'scale(1.05)' : 'none',
            }}
          >
            <span aria-hidden="true">{on ? '★' : '☆'}</span>
          </button>
        )
      })}
    </div>
  )
}

function PublicLink({ site, rating, label, big }: { site: 'google' | 'facebook'; rating: number; label: string; big?: boolean }) {
  return (
    <a
      href={REVIEW_LINKS[site]}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackReviewLinkClick(site, rating)}
      className={big ? (site === 'google' ? 'btn btn-primary' : 'btn btn-secondary') : undefined}
      style={big
        ? { width: '100%', justifyContent: 'center', minHeight: '3.25rem', fontSize: '1.05rem' }
        : { color: 'var(--color-primary)', textDecoration: 'underline', padding: '0.4rem 0' }}
    >
      {label}
    </a>
  )
}

const EMPTY = { text: '', name: '', email: '', phone: '', company: '' }
type Values = typeof EMPTY

function NoteForm({ rating, onSent }: { rating: number; onSent: () => void }) {
  const id = useId()
  const [v, setV] = useState<Values>(EMPTY)
  const [problem, setProblem] = useState<{ field: string; error: string } | null>(null)
  const [sending, setSending] = useState(false)

  const errorFor = (field: string) => (problem?.field === field ? problem.error : '')
  const bind = (k: keyof Values) => ({ id: `${id}-${k}`, value: v[k], onChange: (val: string) => setV((x) => ({ ...x, [k]: val })), error: errorFor(k) })

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (sending) return
    setProblem(null)
    setSending(true)
    const result = await sendForm('/api/review/feedback.json', { ...v, rating })
    setSending(false)
    if (!result.ok) {
      setProblem({ field: result.field, error: result.error })
      document.getElementById(`${id}-${result.field}`)?.scrollIntoView?.({ block: 'center' })
      return
    }
    trackFeedbackSubmitted(rating)
    onSent()
  }

  const fields = (
    <>
      <TextArea {...bind('text')} label={C.form.whatHappened} required rows={5} />
      <TextField {...bind('name')} label={C.form.name} required autoComplete="name" />
      <Pair>
        <TextField {...bind('email')} label={C.form.email} required type="email" inputMode="email" autoComplete="email" />
        <TextField {...bind('phone')} label={C.form.phone} type="tel" inputMode="tel" autoComplete="tel" />
      </Pair>
    </>
  )
  return (
    <form onSubmit={submit} noValidate style={{ display: 'grid', gap: '1rem' }}>
      <section className="glass rounded-2xl" style={{ padding: '1.25rem', display: 'grid', gap: '1rem' }}>{fields}</section>
      <Honeypot value={v.company} onChange={(company) => setV((x) => ({ ...x, company }))} />
      <FieldError error={errorFor('form')} />
      <button type="submit" className="btn btn-primary" disabled={sending} style={{ width: '100%', minHeight: '3.25rem', fontSize: '1.05rem' }}>
        {sending ? C.form.sending : C.form.submit}
      </button>
    </form>
  )
}
