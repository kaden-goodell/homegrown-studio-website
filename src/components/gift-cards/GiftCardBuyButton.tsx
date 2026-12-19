// src/components/gift-cards/GiftCardBuyButton.tsx
import { lazy, Suspense, useEffect, useState } from 'react'
import { GIFT_CARD_DESIGNS, giftCardContent, type GiftCardDesign } from '@config/gift-card-content'
import { trackCtaClick } from '@lib/analytics'
const GiftCardModal = lazy(() => import('@components/gift-cards/GiftCardModal'))

/** The Buy button. Anything on the page with `data-gift-card-open="<design>"` (the card pictures) opens it on that design. */
export default function GiftCardBuyButton({ className = 'btn btn-primary btn-lg' }: { className?: string }) {
  const [open, setOpen] = useState<GiftCardDesign | null>(null)
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-gift-card-open]')
      if (!el) return
      e.preventDefault()
      const d = GIFT_CARD_DESIGNS.find((x) => x === el.dataset.giftCardOpen) ?? 'cream'
      trackCtaClick(`card picture: ${d}`, 'gift-cards')
      setOpen(d)
    }
    const onKey = (e: KeyboardEvent) => { if ((e.key === 'Enter' || e.key === ' ') && (e.target as HTMLElement | null)?.closest('[data-gift-card-open]')) onClick(e as unknown as MouseEvent) }
    document.addEventListener('click', onClick)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('click', onClick); document.removeEventListener('keydown', onKey) }
  }, [])
  return (
    <>
      <button type="button" className={className} onClick={() => { trackCtaClick(giftCardContent.buyButton, 'gift-cards'); setOpen('cream') }}>{giftCardContent.buyButton}</button>
      {open && <Suspense fallback={null}><GiftCardModal initialDesign={open} onClose={() => setOpen(null)} /></Suspense>}
    </>
  )
}
