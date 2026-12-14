/**
 * More › Free photo magnets (Kaden, 2026-12-14): one-use codes for free photo
 * magnets. Make one for someone and send them the link, or tap "Make them now"
 * to upload the photos yourself. The order lands on /staff › Orders like any
 * other, marked Free. Nothing is charged and nothing goes to Square.
 */
import { useEffect, useState } from 'react'
import type { FreeMagnetCode } from '@lib/free-magnet-codes'
import { api } from '../classes/api'
import { Failed, Seg, Skeleton } from '../shell/items'
import { SheetFrame } from '../shell/Sheet'
import { DIDNT_SAVE, useToast } from '../shell/Toast'

const ENDPOINT = '/api/admin/free-magnets.json'
const SETS = ['1', '2', '3', '4', '5'] as const
type SetsPick = (typeof SETS)[number]

const linkFor = (code: string) => `${typeof window === 'undefined' ? '' : window.location.origin}/shop?code=${code}`
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric' })

function stateText(c: FreeMagnetCode): string {
  if (c.used) return `Used by ${c.used.name} on ${dayOf(c.used.at)} · order ${c.used.orderId}`
  if (c.offAt) return `Turned off ${dayOf(c.offAt)}`
  return `Not used yet · made ${dayOf(c.createdAt)} by ${c.by.name}`
}

export function FreeMagnetsSheet() {
  /** Magnets per set, from the server (/admin code can't import the shop config). */
  const [SIX, setSix] = useState(6)
  const toast = useToast()
  const [codes, setCodes] = useState<FreeMagnetCode[] | null>(null)
  const [error, setError] = useState('')
  const [tries, setTries] = useState(0)
  const [sets, setSets] = useState<SetsPick>('1')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<FreeMagnetCode | null>(null)

  useEffect(() => {
    let live = true
    setError('')
    api<{ codes: FreeMagnetCode[]; setSize: number }>(ENDPOINT).then((r) => {
      if (!live) return
      if (r.ok && r.data) { setCodes(r.data.codes); setSix(r.data.setSize) }
      else setError(r.error ?? '')
    })
    return () => { live = false }
  }, [tries])

  async function make() {
    if (busy) return
    setBusy(true)
    const r = await api<{ code: FreeMagnetCode }>(ENDPOINT, { action: 'make', sets: Number(sets), note })
    setBusy(false)
    if (!r.ok || !r.data) { toast(r.error ?? DIDNT_SAVE); return }
    setMade(r.data.code)
    setCodes((cur) => [r.data!.code, ...(cur ?? [])])
    setNote('')
  }

  async function turnOff(code: string) {
    const r = await api<{ code: FreeMagnetCode }>(ENDPOINT, { action: 'off', code })
    const next = r.data?.code
    if (next) setCodes((cur) => (cur ?? []).map((c) => (c.code === code ? next : c)))
    if (made?.code === code) setMade(null)
    toast(r.ok ? `${code} is off. Nobody can use it now.` : r.error ?? DIDNT_SAVE)
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(linkFor(code))
      toast('Link copied. Paste it in a text or email.')
    } catch {
      toast(`Couldn’t copy. The link is ${linkFor(code)}`)
    }
  }

  const ready = (codes ?? []).filter((c) => !c.used && !c.offAt).length
  return (
    <SheetFrame tall title="Free photo magnets" subtitle={codes ? `${ready} not used yet · ${codes.length} in all` : 'Codes for free magnets'}>
      <p className="adm-note">
        Make a code for free photo magnets. Send the link to the person it’s for, or tap Make them now to upload the photos yourself.
        Each code works once and covers everything, shipping too. The order shows up in /staff › Orders marked Free.
      </p>
      <p className="adm-small">
        Just want to print some, with no code or order? <a href="/staff/magnets-make" target="_blank" rel="noopener">Make magnets</a> (signed in at /staff).
      </p>

      <div style={{ display: 'grid', gap: '0.75rem', margin: '0.5rem 0 1.25rem' }}>
        <div>
          <p className="adm-small" style={{ margin: '0 0 0.35rem' }}><b>How many magnets</b></p>
          <Seg label="How many magnets" value={sets} onChange={setSets} options={SETS.map((s) => [s, String(Number(s) * SIX)] as [SetsPick, string])} />
        </div>
        <label className="adm-fld">
          <span>Who it’s for (only you see this)</span>
          <input value={note} maxLength={120} placeholder="e.g. Sarah, giveaway winner" onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="adm-btn is-pri" disabled={busy} onClick={make}>{busy ? 'Making…' : `Make a code for ${Number(sets) * SIX} magnets`}</button>
      </div>

      {made && (
        <div role="status" style={{ border: '2px solid var(--color-primary, #7a4a2e)', borderRadius: 12, padding: '0.9rem 1rem', marginBottom: '1.25rem', display: 'grid', gap: '0.5rem' }}>
          <p style={{ margin: 0 }}>Code for {made.sets * SIX} magnets{made.note ? ` · ${made.note}` : ''}</p>
          <p style={{ margin: 0, fontSize: '1.8rem', fontWeight: 700, letterSpacing: '0.12em' }}>{made.code}</p>
          <p className="adm-small" style={{ margin: 0, wordBreak: 'break-all' }}>{linkFor(made.code)}</p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="adm-btn is-pri" onClick={() => copy(made.code)}>Copy link</button>
            <a className="adm-btn is-ghost" href={linkFor(made.code)} target="_blank" rel="noopener">Make them now</a>
          </div>
        </div>
      )}

      {error && <Failed message={error} onRetry={() => setTries((n) => n + 1)} />}
      {!error && !codes && <Skeleton rows={3} label="Loading the codes" />}
      {codes && codes.length === 0 && <p className="adm-empty">No codes yet.</p>}
      {codes && codes.length > 0 && (
        <ul className="adm-mlist" aria-label="Codes">
          {codes.map((c) => (
            <li key={c.code} style={{ padding: '0.7rem 0.9rem', display: 'grid', gap: '0.4rem' }}>
              <div style={{ display: 'grid', gap: '0.15rem' }}>
                <b>{c.code} · {c.sets * SIX} magnets{c.note ? ` · ${c.note}` : ''}</b>
                <small className="adm-muted">{stateText(c)}</small>
              </div>
              {!c.used && !c.offAt && (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button type="button" className="adm-btn is-ghost is-sm" onClick={() => copy(c.code)}>Copy link</button>
                  <a className="adm-btn is-ghost is-sm" href={linkFor(c.code)} target="_blank" rel="noopener">Make them now</a>
                  <button type="button" className="adm-btn is-danger is-sm" onClick={() => turnOff(c.code)}>Turn off</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </SheetFrame>
  )
}
