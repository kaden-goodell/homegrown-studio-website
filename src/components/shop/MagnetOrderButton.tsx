import { lazy, Suspense, useEffect, useState } from 'react'
import { shopContent } from '@config/shop-content'
import type { FreeCode } from '@components/shop/MagnetOrderModal'
const MagnetOrderModal = lazy(() => import('@components/shop/MagnetOrderModal'))

/** /shop?code=XXXXXX (a free magnet code from /admin) opens the order straight away with the code applied. */
export default function MagnetOrderButton() {
  const [open, setOpen] = useState(false)
  const [free, setFree] = useState<FreeCode | null>(null)
  const [codeError, setCodeError] = useState('')
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('code')
    if (!code) return
    let live = true
    import('@components/shop/MagnetOrderModal').then((m) => m.checkFreeCode(code)).then((r) => {
      if (!live) return
      if (r.ok) { setFree(r.free); setOpen(true) } else setCodeError(r.error)
    })
    return () => { live = false }
  }, [])
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => setOpen(true)}>{shopContent.magnets.button}</button>
      {codeError && <p role="alert" style={{ color: '#9a3412', margin: '0.5rem 0 0' }}>{codeError}</p>}
      {open && <Suspense fallback={null}><MagnetOrderModal freeCode={free} onClose={() => { setOpen(false); setFree(null) }} /></Suspense>}
    </>
  )
}
