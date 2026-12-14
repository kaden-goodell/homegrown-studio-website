/**
 * Make magnets, no order (Kaden, 14 Dec 2026: "what if we just want to make
 * some, no code?"). Pick photos, crop each one with the shop's cropper, print
 * the same sheet orders print on. Nothing is saved, charged or emailed: the
 * photos live only in this tab and are gone when it closes.
 */
import { useEffect, useRef, useState } from 'react'
import MagnetCropper from '@components/shop/MagnetCropper'
import { framePolygon, layoutSheets, PHOTO_BLEED, SHEET } from '@lib/magnet-sheet'
import type { Size } from '@lib/magnet-crop'

interface Magnet { id: number; jpeg: string; quality: 'good' | 'low' }

const poly = framePolygon().map(([x, y]) => `${x},${y}`).join(' ')
const btn = { fontSize: 17, padding: '10px 20px', borderRadius: 10, border: 0, background: '#7a4a2e', color: '#fff', cursor: 'pointer' } as const
const ghost = { ...btn, background: '#fff', color: '#7a4a2e', border: '1px solid #c9b3a3', fontSize: 14, padding: '6px 10px' } as const

export default function MagnetMaker() {
  const [magnets, setMagnets] = useState<Magnet[]>([])
  const [queue, setQueue] = useState<{ src: string; size: Size }[]>([])
  const [error, setError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const nextId = useRef(1)
  const editing = queue[0] ?? null

  async function onFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    await addFiles(files)
  }

  /** Every paste adds its pictures to the line; they come up to crop one at a time. */
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.items ?? [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile()).filter((f): f is File => !!f)
      if (!files.length) { setError('Nothing to paste. Copy a photo first, then paste.'); return }
      e.preventDefault()
      void addFiles(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [])

  async function addFiles(files: File[]) {
    setError('')
    const loaded: { src: string; size: Size }[] = []
    for (const f of files) {
      const src = URL.createObjectURL(f)
      try {
        const img = new Image()
        img.src = src
        await img.decode()
        loaded.push({ src, size: { w: img.naturalWidth, h: img.naturalHeight } })
      } catch {
        URL.revokeObjectURL(src)
        setError('One of those photos won’t open here. Try a different one.')
      }
    }
    setQueue((q) => [...q, ...loaded])
  }
  const nextPhoto = () => setQueue((q) => { if (q[0]) URL.revokeObjectURL(q[0].src); return q.slice(1) })

  const pages = layoutSheets(magnets)
  const cells = magnets.length
  const blanks = cells % SHEET.perPage ? SHEET.perPage - (cells % SHEET.perPage) : 0

  return (
    <div>
      <style>{`
        @page { size: letter; margin: 0; }
        body { margin: 0; font-family: system-ui, sans-serif; background: #eee; }
        .mm-bar { padding: 14px 16px; background: #fff; border-bottom: 1px solid #ddd; display: grid; gap: 10px; }
        .mm-sheet { position: relative; width: ${SHEET.pageW}in; height: ${SHEET.pageH - 0.01}in; margin: 16px auto; background: #fff; overflow: hidden; break-after: page; }
        .mm-sheet:last-of-type { break-after: auto; }
        .mm-cell { position: absolute; width: ${SHEET.frame}in; height: ${SHEET.frame}in; }
        .mm-cell svg { position: absolute; inset: 0; width: 100%; height: 100%; }
        .mm-cell img { position: absolute; left: ${SHEET.photoInset - PHOTO_BLEED}in; top: ${SHEET.photoInset - PHOTO_BLEED}in; width: ${SHEET.photo + 2 * PHOTO_BLEED}in; height: ${SHEET.photo + 2 * PHOTO_BLEED}in; object-fit: cover; }
        .mm-x { position: absolute; top: 0.3in; right: 0.3in; z-index: 1; }
        .mm-modal { position: fixed; inset: 0; background: rgba(0,0,0,0.45); display: grid; place-items: center; z-index: 10; padding: 12px; }
        .mm-modal > div { background: #fff; border-radius: 16px; padding: 16px; max-width: 360px; width: 100%; }
        .mm-modal .btn { font-size: 16px; padding: 10px 18px; border-radius: 10px; cursor: pointer; }
        .mm-modal .btn-primary { background: #7a4a2e; color: #fff; border: 0; }
        .mm-modal .btn-secondary { background: #fff; color: #7a4a2e; border: 1px solid #c9b3a3; }
        @media print { body { background: #fff; } .mm-bar, .mm-x, .mm-modal { display: none !important; } .mm-sheet { margin: 0; } }
      `}</style>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={onFiles} />
      <div className="mm-bar">
        <h1 style={{ margin: 0, fontSize: 22 }}>Make magnets</h1>
        <p style={{ margin: 0, fontSize: 14, color: '#555' }}>
          For magnets with no order: samples, the display, a walk-in. Add or paste photos (paste as many times as you like), crop each one, then Print. Nothing is saved, so print before you close this page.
        </p>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" style={btn} onClick={() => fileRef.current?.click()}>+ Add photos</button>
          <div
            contentEditable
            suppressContentEditableWarning
            aria-label="Paste photos here"
            onInput={(e) => { (e.target as HTMLElement).textContent = '' }}
            style={{ minWidth: 180, padding: '10px 14px', borderRadius: 10, border: '2px dashed #c9b3a3', color: '#7a4a2e', fontSize: 15, caretColor: 'transparent', cursor: 'text' }}
          >Paste photos here</div>
          <button type="button" style={{ ...btn, opacity: cells ? 1 : 0.5 }} disabled={!cells} onClick={() => window.print()}>
            Print {cells || ''} magnet{cells === 1 ? '' : 's'}
          </button>
          {cells > 0 && <span style={{ fontSize: 14 }}>{pages.length} page{pages.length === 1 ? '' : 's'}{blanks ? ` · room for ${blanks} more on the last page` : ''}. Print at Actual size (100%).</span>}
        </div>
        {error && <p role="alert" style={{ margin: 0, color: '#9a3412' }}>{error}</p>}
      </div>

      {pages.map((page, p) => (
        <section className="mm-sheet" key={p}>
          {page.map((c) => (
            <div className="mm-cell" key={c.item.id} style={{ left: `${c.left}in`, top: `${c.top}in` }}>
              <svg viewBox={`0 0 ${SHEET.frame} ${SHEET.frame}`}><polygon points={poly} fill="none" stroke="#333" strokeWidth="0.008" /></svg>
              <img src={c.item.jpeg} alt="" />
              <span className="mm-x" style={{ display: 'flex', gap: 4 }}>
                {c.item.quality === 'low' && <span title="Small photo, may print a little blurry" style={{ ...ghost, color: '#9a3412', cursor: 'default' }}>!</span>}
                <button type="button" style={ghost} aria-label="Make another of this one" onClick={() => setMagnets((m) => [...m, { ...c.item, id: nextId.current++ }])}>+1</button>
                <button type="button" style={ghost} aria-label="Remove this magnet" onClick={() => setMagnets((m) => m.filter((x) => x.id !== c.item.id))}>×</button>
              </span>
            </div>
          ))}
        </section>
      ))}

      {editing && (
        <div className="mm-modal" role="dialog" aria-label="Crop the photo">
          <div>
            {queue.length > 1 && (
              <div style={{ margin: '0 0 8px' }}>
                <p style={{ margin: '0 0 6px', fontSize: 14 }}>Photo 1 of {queue.length} to place</p>
                <div style={{ display: 'flex', gap: 4, overflowX: 'auto' }}>
                  {queue.slice(1).map((q) => <img key={q.src} src={q.src} alt="" style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 4, flex: 'none' }} />)}
                </div>
              </div>
            )}
            <MagnetCropper
              key={editing.src}
              src={editing.src}
              size={editing.size}
              onDone={(jpeg, _crop, quality) => { setMagnets((m) => [...m, { id: nextId.current++, jpeg, quality }]); nextPhoto() }}
              onCancel={nextPhoto}
            />
          </div>
        </div>
      )}
    </div>
  )
}
