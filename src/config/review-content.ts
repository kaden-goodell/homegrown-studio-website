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
  /** No stars on the page (Kaden, 17 Dec 2026): people took tapping a star for the review itself. */
  heading: 'Thanks for making something with us!',
  text: 'Would you leave us a Google review? It’s how most people find\u00a0us.',
  google: 'Leave a Google review',
  googleHint: 'Opens our Google page. Tap the stars and write a line or two.',
  facebook: 'Or recommend us on Facebook',
  privateLink: 'Something not right? Tell us privately',

  private: {
    heading: 'Tell us what happened.',
    text: 'Catherine reads every note herself and will get back to you.',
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
