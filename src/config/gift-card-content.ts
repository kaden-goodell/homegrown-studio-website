/**
 * DRAFT customer copy for /gift-cards, its order steps, and the gift card
 * email and text — Kaden approves before prod (no colons, "Hometown Studio",
 * plain and short, "Merry Christmas" never "Happy Holidays").
 *
 * Cards are sold on our site and are real Square gift cards (gift-card-sales.ts):
 * they work at the register and in our online checkout. We send the email, not Square.
 */
export const GIFT_CARD_DESIGNS = ['cream', 'pink', 'brown', 'holiday'] as const
export type GiftCardDesign = (typeof GIFT_CARD_DESIGNS)[number]

export const giftCardRules = {
  presetsCents: [2500, 5000, 7500, 10000],
  minCents: 1000,
  maxCents: 50000,
  noteMax: 300,
  /** How far ahead a send date can be. */
  maxDaysAhead: 90,
} as const

export const giftCardContent = {
  pageEyebrow: 'Gift cards',
  pageTitle: 'Give them something to make',
  pageLead:
    'A Hometown Studio gift card is good for parties, Craft Café crafts and anything at the studio. Pick any amount and we email or text it to them right away or on the day you choose.',
  buyButton: 'Buy a gift card',
  balanceButton: 'Check a balance',
  stepsTitle: 'How it works',
  steps: [
    { title: 'Pick a card', body: 'Choose a design and an amount and add a little note.' },
    { title: 'We send it', body: 'By email or text, now or on a birthday or Christmas morning.' },
    { title: 'They come make something', body: 'They show the card at the register or use it when booking a party online.' },
  ],
  finePrint: 'Questions? Call or text us at (256) 464-1710.',
  designsAlt: {
    cream: 'Cream gift card with the Hometown Studio logo and colorful confetti',
    pink: 'Pink gift card with the Hometown Studio logo',
    brown: 'Brown gift card with the Hometown Studio logo in cream',
    holiday: 'Green Merry Christmas gift card with the Hometown Studio logo',
  } satisfies Record<GiftCardDesign, string>,

  balance: {
    title: 'Check a balance',
    label: 'Gift card number',
    button: 'Check',
    checking: 'Checking…',
    result: (amount: string) => `This card has ${amount} on it.`,
    notFound: 'We couldn’t find that card. Check the number and try again.',
    tooMany: 'Too many tries. Give it a minute.',
  },

  modal: {
    paying: 'Paying… this can take a few seconds. Please don’t close this or press Pay again.',
    title: 'Gift Card',
    stepCard: 'Your card',
    stepWho: 'Who it’s for',
    stepPay: 'Payment',
    designLabel: 'Pick a design',
    amountLabel: 'Amount',
    otherAmount: 'Other',
    otherHint: (min: string, max: string) => `Any amount from ${min} to ${max}.`,
    sendToLabel: 'How should we send it?',
    sendEmail: 'Email it to them',
    sendText: 'Text it to them',
    sendBoth: 'Email and text it to them',
    sendMe: 'Send it to me',
    sendMeHint: 'We email the card to you so you can print it or hand it over yourself.',
    toNameLabel: 'Their name',
    toEmailLabel: 'Their email',
    toPhoneLabel: 'Their phone number',
    noteLabel: 'Add a note (optional)',
    notePlaceholder: 'Merry Christmas! Let’s go make something together.',
    whenLabel: 'When should it arrive?',
    whenNow: 'Right away',
    whenLater: 'On a day I pick',
    whenLaterHint: 'It arrives that morning around 8.',
    fromLabel: 'Your details',
    nameLabel: 'Your name',
    emailLabel: 'Your email',
    phoneLabel: 'Your phone',
    itemsLine: (amount: string) => `${amount} gift card`,
    noTax: 'No tax on gift cards.',
    confirmedHeading: 'Your gift card is on its way',
    confirmedNow: (to: string) => `We sent it to ${to}.`,
    confirmedLater: (to: string, day: string) => `We’ll send it to ${to} on ${day}.`,
    confirmedMe: 'We emailed it to you.',
    leaveTitle: 'Leave without buying?',
    leaveBody: 'Your gift card isn’t bought yet.',
    keep: 'Keep going',
    leave: 'Leave',
    connectionLost: 'We lost the connection. Check your email for a receipt before trying again.',
  },

  /** The card itself, as the person getting it sees it (email and text). */
  delivery: {
    subject: (from: string) => `${from} sent you a Hometown Studio gift card`,
    subjectToBuyer: 'Your Hometown Studio gift card',
    preheader: (from: string, amount: string) => `${from} sent you ${amount} to come make something.`,
    eyebrow: 'A gift for you',
    headline: (from: string) => `${from} sent you something to make`,
    headlineMe: 'Your gift card is ready',
    hello: (to: string) => `Hi ${to},`,
    sentYou: (amount: string) => `A ${amount} Hometown Studio gift card, good for parties, Craft Café crafts and anything at the studio.`,
    forYou: (amount: string) => `Here is your ${amount} Hometown Studio gift card. Print it, forward it, or hand it over in person.`,
    noteFrom: (from: string) => `— ${from}`,
    numberLabel: 'Card number',
    amountLabel: 'Gift card',
    howTitle: 'How to use it',
    how: [
      { title: 'At the studio', body: 'Show this email or read the card number at the register.' },
      { title: 'Online', body: 'Pay with it when you book a party.' },
      { title: 'A little at a time', body: 'Whatever you don’t spend stays on the card.' },
    ],
    button: 'See what’s coming up',
    balanceLink: 'Check your balance',
    seeCard: 'See your card',
    text: (from: string, amount: string, gan: string, note: string, link: string) =>
      `${from} sent you a ${amount} Hometown Studio gift card!${note ? ` "${note}"` : ''} See your card: ${link} Card number ${gan}. Show it at the register or use it when you book online.`,
  },

  /** The "See your card" page the text and email link to (/gift-cards/c/…). */
  view: {
    pageTitle: 'Your Hometown Studio gift card',
    pageDescription: 'A Hometown Studio gift card, good for parties, Craft Café crafts and anything at the studio.',
    balanceLabel: 'Left on the card',
    balanceUnknown: 'We couldn’t check the balance just now. Ask us at the register.',
    used: 'This card has been used up. Thanks for coming to make something!',
    notFound: 'We couldn’t find that gift card. The link may be cut off. Try opening it again from the text or email.',
    showIt: 'Show this page at the register or read them the card number.',
  },

  /** The buyer's receipt. */
  /** The "Wrong address? Fix it" page, linked from the buyer's receipt and from a bounce email. */
  fix: {
    title: 'Who should get this gift card?',
    lead: (amount: string) => `Change where your ${amount} gift card goes. If it was already sent, we send it again to the new address.`,
    bounced: (to: string) => `We couldn’t deliver it to ${to}. That address may have a typo.`,
    now: (to: string) => `Right now it goes to ${to}.`,
    viaEmail: 'Email it',
    viaText: 'Text it',
    viaBoth: 'Email + text',
    nameLabel: 'Their name',
    emailLabel: 'Their email',
    phoneLabel: 'Their mobile number',
    save: 'Save and send',
    saveLater: 'Save',
    sentTo: (to: string) => `Done! We sent it to ${to}.`,
    willSend: (to: string, day: string) => `Done! We’ll send it to ${to} on the morning of ${day}.`,
    expired: 'This link has expired. Call or text us at (256) 464-1710 and we’ll fix it.',
    tooMany: 'This card has been changed a few times already. Call or text us at (256) 464-1710 and we’ll fix it.',
    notForMe: 'This card was sent to you. Call or text us at (256) 464-1710 if something’s wrong.',
    link: 'Wrong address? Fix it',
  },
  /** Sent to the buyer when the card email bounced. */
  bounce: {
    subject: 'Your gift card couldn’t be delivered',
    eyebrow: 'Quick fix needed',
    headline: 'We couldn’t deliver your gift card',
    lead: (to: string, name: string) => `The email to ${to} bounced, so ${name} hasn’t gotten the card yet. The card is safe and still has its full amount.`,
    button: 'Fix the address',
    help: (phone: string) => `Or call or text us at ${phone} and we’ll sort it out.`,
  },
  receipt: {
    subject: 'Thank you for your Hometown Studio gift card',
    eyebrow: 'Thank you',
    headlineNow: (to: string) => `Your gift is on its way to ${to}`,
    headlineLater: 'Your gift is all set',
    headlineMe: 'Your gift card is ready',
    hello: (name: string) => `Hi ${name},`,
    thanks: (amount: string) => `Thank you for buying a ${amount} Hometown Studio gift card.`,
    sentNow: (to: string) => `We sent it to ${to}.`,
    sentLater: (to: string, day: string) => `We’ll send it to ${to} on the morning of ${day}.`,
    sentMe: 'Your card is in a separate email so you can print it or forward it.',
    rows: { card: 'Gift card', for: 'For', arrives: 'Arrives', order: 'Order', paid: 'Total paid' },
    arrivesNow: 'Sent just now',
    arrivesLater: (day: string) => `Morning of ${day}`,
    noteLabel: 'Your note',
    paid: (amount: string) => `Total paid ${amount}.`,
    receipt: (url: string) => `Your receipt ${url}`,
    receiptButton: 'View your receipt',
    questions: (phone: string) => `Questions? Reply to this email or call ${phone}.`,
  },
} as const
