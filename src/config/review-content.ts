/**
 * Every word a customer sees on /review and in the "another chance" email, in
 * one place so the wording can be swapped without touching the page.
 *
 * DRAFT, pending owner approval (Nov 2026). House rules: no colons, no
 * timelines, and nothing on screen mentions a gift card (it must never feel
 * like a reward for a low rating).
 *
 * Client-safe: no server imports.
 */

export const REVIEW_LINKS = {
  google: 'https://g.page/r/CQbNLwb1jxxwEAI/review',
  facebook: 'https://www.facebook.com/hometowncreativestudio/reviews',
} as const

export const REVIEW_COPY = {
  heading: 'How was your visit?',
  underStars: 'Tap a star. It only takes a few seconds.',
  /** aria-label for each star: "3 stars". */
  starLabel: (n: number) => `${n} star${n === 1 ? '' : 's'}`,

  happy: {
    heading: 'That makes our day!',
    text: 'Would you say that on Google? It takes about 20 seconds, and it’s the #1 way people in town find\u00a0us.',
    google: 'Leave a Google review',
    googleHint: 'Opens our Google page. Just tap the stars and write a line or two.',
    facebook: 'Or recommend us on Facebook',
    privateLink: 'Rather tell us privately? Send a note',
  },

  unhappy: {
    heading: 'We’re sorry it wasn’t great.',
    text: 'Tell us what happened. Catherine reads every note herself and will get back to you.',
    publicLinks: 'You can also leave a public review on Google or Facebook.',
  },

  form: {
    whatHappened: 'What happened?',
    name: 'Your name',
    email: 'Email',
    phone: 'Phone',
    submit: 'Send to Catherine',
    sending: 'Sending…',
  },

  thanks: {
    heading: 'Thank you for telling us.',
    text: 'Catherine will be in touch soon.',
  },

  /** The email that carries a make-it-right gift card. {first name} and {GAN} are filled in. */
  giftEmail: {
    subject: 'We’d love another chance',
    paragraphs: (firstName: string, gan: string) => [
      `Hi ${firstName}, thank you for telling us how your visit went. We’re sorry it wasn’t what you hoped for. Here’s a $20 gift card toward your next visit to Hometown Studio.`,
      `Gift card number ${gan}`,
      'Show this email at the counter. It works for Craft Café, parties and anything we ring up in the studio.',
      '— Catherine & Kaden, Hometown Studio',
    ],
  },
} as const
