export interface GiftCard {
  id: string
  /** The 16-digit gift card number */
  gan: string
  balanceCents: number
  state: 'ACTIVE' | 'DEACTIVATED' | 'PENDING' | 'NOT_ACTIVE'
}

export interface GiftCardProvider {
  /** Create a DIGITAL card and ACTIVATE it with the giveaway amount (payment instrument "complimentary"). No money moves. */
  mint(params: { amountCents: number; idempotencyKey: string }): Promise<GiftCard>
  /** Card by id (balance is live). */
  get(id: string): Promise<GiftCard | null>
  /** Card behind a Web Payments token (cnon:...). Null when the token is not a gift card. */
  fromNonce(nonce: string): Promise<GiftCard | null>
  /**
   * Selling a card (gift-card-sales.ts), step 1: a new DIGITAL card, not yet loaded (PENDING).
   * The same key gives back the same card.
   */
  createDigital(params: { idempotencyKey: string }): Promise<GiftCard>
  /**
   * Step 2: ACTIVATE the card with a PAID order's GIFT_CARD line. The amount is the line's;
   * Square records it as a gift card sale. Square refuses a second card on the same line
   * ('line_used') and an unpaid order ('unpaid') — proven in the sandbox 2026-12-19.
   */
  activateFromOrder(params: { giftCardId: string; orderId: string; lineItemUid: string; idempotencyKey: string }): Promise<GiftCard | 'line_used' | 'unpaid'>
  /** Card by its 16-digit number. Null when unknown. */
  fromGan(gan: string): Promise<GiftCard | null>
}
