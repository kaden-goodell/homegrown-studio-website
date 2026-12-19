/**
 * DRAFT customer copy for /gift-cards — Kaden approves before prod (no colons,
 * "Hometown Studio", plain and short).
 *
 * The cards are Square eGift Cards: Square's own page takes the payment and
 * emails the card, so a card bought here works at the register and in our
 * online checkout like any other Square gift card.
 */
const SQUARE_GIFT = 'https://app.squareup.com/gift/MLHP5HQ83YDWH'

export const giftCardContent = {
  buyUrl: `${SQUARE_GIFT}/order`,
  balanceUrl: `${SQUARE_GIFT}/check-balance`,
  pageEyebrow: 'Gift cards',
  pageTitle: 'Give them something to make',
  pageLead:
    'A Hometown Studio gift card is good for parties, Craft Café crafts and anything at the studio. Pick any amount and we email it to them right away or on the day you choose.',
  buyButton: 'Buy a gift card',
  balanceButton: 'Check a balance',
  stepsTitle: 'How it works',
  steps: [
    { title: 'Pick an amount', body: 'Choose a design, an amount and add a little note.' },
    { title: 'We email it', body: 'It lands in their inbox now, or on a birthday or holiday you pick.' },
    { title: 'They come make something', body: 'They show the card at the register or use it when booking a party online.' },
  ],
  finePrint: 'Gift cards never expire. Questions? Call or text us at (256) 464-1710.',
  designsAlt: {
    cream: 'Cream gift card with the Hometown Studio logo and colorful confetti',
    pink: 'Pink gift card with the Hometown Studio logo',
    brown: 'Brown gift card with the Hometown Studio logo in cream',
    holiday: 'Green Merry Christmas gift card with the Hometown Studio logo',
  },
} as const
