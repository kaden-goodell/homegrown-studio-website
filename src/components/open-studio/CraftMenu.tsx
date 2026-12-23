import { useEffect, useState } from 'react'
import { trackCraftMenu, trackViewItem, trackViewItemList } from '@lib/analytics'
import BookingPanel from '@components/shared/BookingPanel'

interface Craft {
  id: string
  name: string
  perHeadCents: number
  perHeadMaxCents: number
  description?: string
  imageUrl?: string
  popular?: boolean
  /** Tagged "Parties Only" in Square: bookable for parties, not on the café menu. */
  partyOnly?: boolean
}

export default function CraftMenu() {
  const [crafts, setCrafts] = useState<Craft[] | null>(null)
  const [error, setError] = useState(false)
  /** The craft open in the pop-up (Kaden, 22 Dec 2026: the card's "…" had no way to read the rest). */
  const [open, setOpen] = useState<Craft | null>(null)
  const openCraft = (c: Craft) => {
    setOpen(c)
    trackViewItem({ item_id: c.id, item_name: c.name, item_category: 'cafe' })
  }

  useEffect(() => {
    let cancelled = false
    setError(false)
    // NOTE: this endpoint wraps its payload as { data: { crafts, ... } } —
    // unwrap exactly like PartyLanding/PartyModal do (json.data ?? json).
    fetch('/api/party/service-info.json?menu=cafe')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`service-info ${r.status}`))))
      .then((json: { data?: { crafts?: Craft[] }; crafts?: Craft[] }) => {
        if (cancelled) return
        const data = json.data ?? json
        // Crafts tagged "Parties Only" in Square stay off the café menu.
        const menu = Array.isArray(data?.crafts) ? data.crafts.filter((c) => !c.partyOnly) : []
        setCrafts(menu)
        if (menu.length) trackViewItemList('cafe_menu', menu.map((c, i) => ({ item_id: c.id, item_name: c.name, item_category: 'cafe', index: i })))
      })
      .catch((err) => {
        // Distinct from an empty catalog: a transient API blip must not read
        // as "we have no menu".
        console.error('service-info fetch failed:', err)
        if (!cancelled) {
          trackCraftMenu('load_failed')
          setError(true)
          setCrafts([])
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (crafts === null) {
    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(16rem, 1fr))', gap: '1.5rem' }}>
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="animate-pulse glass" style={{ borderRadius: '1rem', height: '18rem' }} />
        ))}
      </div>
    )
  }

  if (error) {
    return (
      <p style={{ textAlign: 'center', color: 'var(--color-muted)' }}>
        The menu is being slow to load —{' '}
        <button
          onClick={() => { trackCraftMenu('retry'); window.location.reload() }}
          style={{ color: 'var(--color-primary)', textDecoration: 'underline', background: 'none', border: 'none', cursor: 'pointer', font: 'inherit' }}
        >
          give it another try
        </button>
        , or come see today&rsquo;s crafts in person.
      </p>
    )
  }

  if (crafts.length === 0) {
    return (
      <p style={{ textAlign: 'center', color: 'var(--color-muted)' }}>
        Craft menu coming soon — follow us for the latest.
      </p>
    )
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(16rem, 1fr))', gap: '1.5rem' }}>
      {crafts.map((c) => (
        <div
          key={c.id}
          role="button"
          tabIndex={0}
          onClick={() => openCraft(c)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCraft(c) } }}
          aria-haspopup="dialog"
          aria-label={`${c.name}: read more`}
          className="glass hover-card"
          style={{ borderRadius: '1rem', overflow: 'hidden', cursor: 'pointer' }}
        >
          {c.imageUrl && (
            <img src={c.imageUrl} alt={c.name} loading="lazy" style={{ width: '100%', aspectRatio: '4 / 3', objectFit: 'cover' }} />
          )}
          <div style={{ padding: '1.25rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '0.5rem' }}>
              <h3 className="font-heading" style={{ fontSize: '1.125rem', fontWeight: 700, color: 'var(--color-dark)', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', lineHeight: 1.3, minHeight: '2.6em' }}>{c.name}</h3>
            </div>
            {c.description && (
              <p
                style={{
                  marginTop: '0.5rem',
                  fontSize: '0.875rem',
                  lineHeight: 1.6,
                  color: 'var(--color-muted)',
                  display: '-webkit-box',
                  WebkitLineClamp: 4,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {c.description}
              </p>
            )}
            {c.description && (
              <span style={{ display: 'inline-block', marginTop: '0.5rem', fontSize: '0.875rem', fontWeight: 600, color: 'var(--color-primary)' }}>
                Read more
              </span>
            )}
          </div>
        </div>
      ))}
      {open && (
        <BookingPanel title={open.name} onRequestClose={() => setOpen(null)} stepKey={open.id} width="narrow">
          {open.imageUrl && (
            <img src={open.imageUrl} alt={open.name} style={{ display: 'block', width: '100%', aspectRatio: '4 / 3', objectFit: 'cover', borderRadius: '0.75rem' }} />
          )}
          {open.description && (
            <p style={{ marginTop: '1rem', fontSize: '1rem', lineHeight: 1.65, color: 'var(--color-text)', whiteSpace: 'pre-line' }}>{open.description}</p>
          )}
        </BookingPanel>
      )}
    </div>
  )
}
