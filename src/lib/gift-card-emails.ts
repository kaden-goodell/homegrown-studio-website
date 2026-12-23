// src/lib/gift-card-emails.ts
/** The gift card itself (email or text), the buyer's receipt, and the owners' heads-up. All from us, never Square. */
import { sendEmail } from '@lib/email'
import { sendQuoText } from '@lib/quo'
import { formatMoney } from '@lib/money'
import { formatCalendarDay } from '@lib/studio-time'
import { siteConfig } from '@config/site.config'
import { createLogger } from '@lib/logger'
import { giftCardContent } from '@config/gift-card-content'
import { SITE_URL } from '@config/site-url'
import type { GiftCardSale } from '@lib/gift-card-sales'
import { giftCardFixUrl } from '@lib/gift-card-fix'
import { giftCardViewUrl } from '@lib/gift-card-view'

const logger = createLogger('gift-card-emails')
const D = giftCardContent.delivery
const R = giftCardContent.receipt
const FX = giftCardContent.fix
const BN = giftCardContent.bounce
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const first = (name: string) => name.trim().split(/\s+/)[0] || 'there'
/** "7783 3286 4440 0171" */
export const groupGan = (gan: string) => gan.replace(/\D/g, '').replace(/(\d{4})(?=\d)/g, '$1 ')
const where = () => `${siteConfig.name} · ${siteConfig.address.street}, ${siteConfig.address.city}, ${siteConfig.address.state} · ${siteConfig.contactPhone}`
const P = (t: string, style = '') => `<p style="margin:0 0 14px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#4a403a;${style}">${t}</p>`

/** Email pictures must come from a public address: a local run borrows the dev preview's. */
const PREVIEW_ORIGIN = 'https://dev--iridescent-croissant-494fc3.netlify.app'
export const imageOrigin = (origin: string) => (/localhost|127\.0\.0\.1/.test(origin) ? PREVIEW_ORIGIN : origin.replace(/\/$/, ''))
const home = () => SITE_URL.replace(/\/$/, '')

// The site's own palette and type (src/styles/global.css).
const C = {
  paper: '#faf8f5', sand: '#f3ede6', white: '#ffffff', line: 'rgba(122,74,46,0.16)',
  brown: '#7a4a2e', dark: '#3d3229', text: '#4a403a', muted: '#6f635b', onDark: '#faf8f5', onDarkMuted: '#d9cfc4',
  pink: '#e8638c', pinkInk: '#9b2c55', pinkSoft: '#fce8ee',
  marigoldInk: '#7a5200', marigoldSoft: '#fbf0d6', greenInk: '#35603f', greenSoft: '#e6f0e8',
}
const SANS = "font-family:Inter,'Helvetica Neue',Helvetica,Arial,sans-serif"
const SERIF = "font-family:'Playfair Display',Georgia,'Times New Roman',serif"
/** The "How it works" number colours on the site, in order. */
const STEP = [
  { ink: C.pinkInk, soft: C.pinkSoft },
  { ink: C.marigoldInk, soft: C.marigoldSoft },
  { ink: C.greenInk, soft: C.greenSoft },
]

const eyebrow = (label: string) => `<p style="margin:0 0 12px;${SANS};font-size:12px;font-weight:700;letter-spacing:2.5px;text-transform:uppercase;color:${C.pinkInk}"><span style="color:${C.pink};font-size:14px">&#9679;</span>&nbsp; ${esc(label)}</p>`
const h1 = (t: string) => `<h1 style="margin:0;${SERIF};font-size:34px;line-height:1.15;font-weight:700;color:${C.dark}">${esc(t)}</h1>`
const lead = (t: string) => `<p style="margin:14px 0 0;${SANS};font-size:16px;line-height:1.6;color:${C.text}">${esc(t)}</p>`
const btn = (href: string, label: string) => `<a href="${esc(href)}" style="display:inline-block;background:${C.brown};border:2px solid ${C.brown};color:#ffffff;${SANS};font-size:16px;font-weight:600;text-decoration:none;padding:13px 26px;border-radius:10px;margin:5px">${esc(label)}</a>`
const btnOutline = (href: string, label: string) => `<a href="${esc(href)}" style="display:inline-block;background:transparent;border:2px solid ${C.brown};color:${C.brown};${SANS};font-size:16px;font-weight:600;text-decoration:none;padding:13px 26px;border-radius:10px;margin:5px">${esc(label)}</a>`

/** The frame every gift card email shares: paper background, the sprig logo up top, the site's dark footer. */
function shell(site: string, title: string, preheader: string, rows: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,600;0,700;1,500&family=Inter:wght@400;600;700&display=swap" rel="stylesheet">
<style>:root{color-scheme:light only}@media (max-width:520px){.px{padding-left:22px!important;padding-right:22px!important}.h1 h1{font-size:28px!important}.stack{display:block!important;width:100%!important;border-right:0!important}.stack-gap{padding-top:10px!important}.gan{font-size:19px!important}}</style>
</head>
<body style="margin:0;padding:0;background:#ffffff">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all">${esc(preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff"><tr><td align="center" style="padding:16px 8px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:${C.paper};border:1px solid ${C.line};border-radius:24px;overflow:hidden">
<tr><td align="center" style="padding:30px 20px 4px">
<a href="${esc(home())}"><img src="${esc(site)}/images/email/logo-vines-dark.png" width="128" alt="Hometown Studio" style="display:block;width:128px;height:auto;border:0"></a>
</td></tr>
${rows}
<tr><td align="center" style="background:${C.dark};padding:30px 24px 28px">
<img src="${esc(site)}/images/email/logo-vines-white.png" width="92" alt="Hometown Studio" style="display:block;width:92px;height:auto;border:0;margin:0 auto 14px">
<p style="margin:0;${SANS};font-size:13px;line-height:1.7;color:${C.onDarkMuted}">${esc(`${siteConfig.address.street}, ${siteConfig.address.city}, ${siteConfig.address.state}`)}<br>${esc(siteConfig.contactPhone)}</p>
<p style="margin:10px 0 0;${SANS};font-size:13px;color:${C.onDarkMuted}"><a href="${esc(home())}" style="color:${C.onDark};text-decoration:none;font-weight:600">ourhometownstudio.com</a></p>
</td></tr>
</table></td></tr></table></body></html>`
}

const cardPicture = (site: string, sale: GiftCardSale, pad = '26px 34px 0') => `<tr><td class="px" style="padding:${pad}">
<img src="${esc(site)}/images/gift-cards/${sale.design}.jpg" width="532" alt="${esc(giftCardContent.designsAlt[sale.design])}" style="display:block;width:100%;max-width:532px;height:auto;border:0;border-radius:18px;box-shadow:0 22px 40px -18px rgba(61,50,41,0.55)">
</td></tr>`

/** The card as an email: logo, eyebrow + big headline like the site's heroes, the card, their note, the number, how to use it. */
export function giftCardEmail(sale: GiftCardSale, origin: string): { subject: string; text: string; html: string } {
  const amount = formatMoney(sale.amountCents)
  const toMe = sale.recipient.via === 'me'
  const from = sale.buyer.name
  const gan = groupGan(sale.gan ?? '')
  const site = imageOrigin(origin)
  const intro = toMe ? D.forYou(amount) : D.sentYou(amount)
  const viewUrl = giftCardViewUrl(origin, sale.id)
  const subject = toMe ? D.subjectToBuyer : D.subject(from)
  const text = [
    D.hello(first(sale.recipient.name)), toMe ? intro : `${D.headline(from)}. ${intro}`,
    sale.note ? `"${sale.note}"` + (toMe ? '' : ` ${D.noteFrom(from)}`) : '',
    `${D.numberLabel} ${gan}`, `${D.amountLabel} ${amount}`, `${D.seeCard}: ${viewUrl}`,
    `${D.howTitle}\n${D.how.map((h) => `• ${h.title}: ${h.body}`).join('\n')}`,
    `${D.button} ${home()}/calendar`, where(),
  ].filter(Boolean).join('\n\n')

  const rows = `<tr><td class="px h1" align="center" style="padding:26px 40px 0">
${eyebrow(toMe ? D.headlineMe : D.eyebrow)}
${h1(toMe ? D.headlineMe : D.headline(from))}
${lead(intro)}
</td></tr>
${cardPicture(site, sale, '30px 34px 0')}
${sale.note ? `<tr><td class="px" style="padding:30px 34px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.white};border:1px solid ${C.line};border-radius:18px"><tr><td align="center" style="padding:26px 28px">
<p style="margin:0;${SERIF};font-style:italic;font-weight:500;font-size:21px;line-height:1.5;color:${C.dark}">&ldquo;${esc(sale.note)}&rdquo;</p>
${toMe ? '' : `<p style="margin:12px 0 0;${SANS};font-size:14px;font-weight:600;color:${C.pinkInk}">${esc(D.noteFrom(from))}</p>`}
</td></tr></table></td></tr>` : ''}
<tr><td class="px" style="padding:18px 34px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.white};border:1px solid ${C.line};border-radius:18px"><tr>
<td class="stack" width="34%" align="center" valign="middle" style="padding:22px 12px;border-right:2px dashed ${C.line}">
<div style="${SANS};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.muted}">${esc(D.amountLabel)}</div>
<div style="${SERIF};font-size:40px;line-height:1.1;font-weight:700;color:${C.brown};padding-top:4px">${esc(amount)}</div>
</td>
<td class="stack stack-gap" align="center" valign="middle" style="padding:22px 12px">
<div style="${SANS};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.muted}">${esc(D.numberLabel)}</div>
<div class="gan" style="font-family:'SF Mono',Menlo,Consolas,'Courier New',monospace;font-size:21px;font-weight:700;letter-spacing:1px;color:${C.dark};padding-top:8px">${gan.split(' ').reduce<string[]>((acc, g, i) => (i % 2 ? (acc[acc.length - 1] += `&nbsp;${esc(g)}`, acc) : [...acc, esc(g)]), []).map((half) => `<span style="white-space:nowrap">${half}</span>`).join(' ')}</div>
</td></tr></table>
</td></tr>
<tr><td class="px" align="center" style="padding:40px 34px 0">
<h2 style="margin:0 0 18px;${SERIF};font-size:26px;font-weight:700;color:${C.dark}">${esc(D.howTitle)}</h2>
${D.how.map((h, i) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 10px;background:${STEP[i].soft};border-radius:16px"><tr>
<td width="62" valign="top" style="padding:18px 0 18px 18px"><div style="width:36px;height:36px;border-radius:36px;background:${STEP[i].ink};color:#ffffff;${SANS};font-size:15px;font-weight:700;line-height:36px;text-align:center">${i + 1}</div></td>
<td valign="middle" align="left" style="padding:16px 20px 16px 4px"><div style="${SERIF};font-size:18px;font-weight:700;color:${C.dark}">${esc(h.title)}</div><div style="${SANS};font-size:15px;line-height:1.5;color:${C.text};padding-top:2px">${esc(h.body)}</div></td>
</tr></table>`).join('')}
</td></tr>
<tr><td class="px" align="center" style="padding:24px 34px 40px">
${btn(`${home()}/calendar`, D.button)}${btnOutline(viewUrl, D.seeCard)}
</td></tr>`
  return { subject, text, html: shell(site, subject, toMe ? D.forYou(amount) : D.preheader(from, amount), rows) }
}

/**
 * Send the card to the person it's for (or to the buyer for "send it to me").
 * "Email + text" sends both; it counts as sent when either one went (the other's failure is logged).
 * False when nothing went; throws when the only way failed with an error.
 */
export async function sendGiftCard(sale: GiftCardSale, origin: string): Promise<boolean> {
  if (!sale.gan) throw new Error('No card number yet')
  const v = sale.recipient.via
  const text = async () => {
    await sendQuoText({ to: sale.recipient.phone!, content: D.text(first(sale.buyer.name), formatMoney(sale.amountCents), groupGan(sale.gan!), sale.note, giftCardViewUrl(origin, sale.id)) })
    logger.info('gift card texted', { id: sale.id })
    return true
  }
  const email = async () => {
    const to = v === 'me' ? sale.buyer.email : sale.recipient.email!
    const { sent } = await sendEmail({ to, ...giftCardEmail(sale, origin), replyTo: siteConfig.email.fromAddress })
    logger.info(sent ? 'gift card emailed' : 'gift card email not sent', { id: sale.id, toBuyer: v === 'me' })
    return sent
  }
  if (v === 'text') return text()
  if (v !== 'both') return email()
  const [e, t] = await Promise.allSettled([email(), text()])
  if (e.status === 'rejected') logger.error('gift card email failed (both)', { id: sale.id, error: String(e.reason) })
  if (t.status === 'rejected') logger.error('gift card text failed (both)', { id: sale.id, error: String(t.reason) })
  const any = (e.status === 'fulfilled' && e.value) || (t.status === 'fulfilled' && t.value)
  if (!any && e.status === 'rejected') throw e.reason
  return !!any
}

const dest = (s: GiftCardSale) => (s.recipient.via === 'text' ? `${s.recipient.name} by text` : s.recipient.via === 'both' ? `${s.recipient.name} at ${s.recipient.email} and by text` : `${s.recipient.name} at ${s.recipient.email}`)

/** The buyer's receipt, in the same frame as the card. Never carries the card number (a "send it to me" card comes separately). */
export function giftCardReceiptEmail(sale: GiftCardSale, origin: string): { subject: string; text: string; html: string } {
  const amount = formatMoney(sale.amountCents)
  const toMe = sale.recipient.via === 'me'
  const later = !toMe && !!sale.sendOn && !sale.sentAt
  const sentLine = toMe ? R.sentMe : later ? R.sentLater(dest(sale), formatCalendarDay(sale.sendOn!)) : R.sentNow(dest(sale))
  const fixUrl = giftCardFixUrl(origin, sale.id)
  const text = [
    R.hello(first(sale.buyer.name)), R.thanks(amount), sentLine,
    sale.note ? `${R.noteLabel} "${sale.note}"` : '',
    toMe ? '' : `${FX.link}: ${fixUrl}`,
    R.paid(amount), sale.receiptUrl ? R.receipt(sale.receiptUrl) : '', `${R.rows.order} ${sale.id}`,
    R.questions(siteConfig.contactPhone),
  ].filter(Boolean).join('\n\n')
  const site = imageOrigin(origin)
  const headline = toMe ? R.headlineMe : later ? R.headlineLater : R.headlineNow(first(sale.recipient.name))
  const row = (k: string, v: string, last = false) => `<tr><td style="padding:13px 0;${last ? '' : `border-bottom:1px solid ${C.line};`}${SANS};font-size:15px;color:${C.muted}">${esc(k)}</td><td align="right" style="padding:13px 0;${last ? '' : `border-bottom:1px solid ${C.line};`}${SANS};font-size:15px;font-weight:600;color:${C.dark}">${esc(v)}</td></tr>`
  const rows = `<tr><td class="px h1" align="center" style="padding:26px 40px 0">
${eyebrow(R.eyebrow)}
${h1(headline)}
${lead(`${R.thanks(amount)} ${sentLine}`)}
</td></tr>
${cardPicture(site, sale, '28px 90px 0')}
<tr><td class="px" style="padding:28px 34px 0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.white};border:1px solid ${C.line};border-radius:18px"><tr><td style="padding:6px 24px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">
${row(R.rows.card, amount)}
${toMe ? '' : row(R.rows.for, sale.recipient.name)}
${toMe ? '' : row(R.rows.arrives, later ? R.arrivesLater(formatCalendarDay(sale.sendOn!)) : R.arrivesNow)}
${row(R.rows.order, sale.id)}
${row(R.rows.paid, amount, true)}
</table></td></tr></table>
</td></tr>
${toMe ? '' : `<tr><td class="px" align="center" style="padding:14px 34px 0"><a href="${esc(fixUrl)}" style="${SANS};font-size:14px;font-weight:600;color:${C.brown}">${esc(FX.link)}</a></td></tr>`}
${sale.note ? `<tr><td class="px" align="center" style="padding:22px 40px 0">
<p style="margin:0;${SANS};font-size:11px;font-weight:700;letter-spacing:2px;text-transform:uppercase;color:${C.muted}">${esc(R.noteLabel)}</p>
<p style="margin:8px 0 0;${SERIF};font-style:italic;font-weight:500;font-size:19px;line-height:1.5;color:${C.dark}">&ldquo;${esc(sale.note)}&rdquo;</p>
</td></tr>` : ''}
<tr><td class="px" align="center" style="padding:30px 34px 0">
${sale.receiptUrl ? btnOutline(sale.receiptUrl, R.receiptButton) : ''}
</td></tr>
<tr><td class="px" align="center" style="padding:22px 40px 40px">
<p style="margin:0;${SANS};font-size:14px;line-height:1.6;color:${C.muted}">${esc(R.questions(siteConfig.contactPhone))}</p>
</td></tr>`
  return { subject: R.subject, text, html: shell(site, R.subject, `${R.thanks(amount)} ${sentLine}`, rows) }
}

export function sendGiftCardReceipt(sale: GiftCardSale, origin: string) {
  return sendEmail({ to: sale.buyer.email, ...giftCardReceiptEmail(sale, origin), replyTo: siteConfig.email.fromAddress })
}

/** Owners: one line per sale, like the magnet orders. */
export async function sendGiftCardOwnerNotice(sale: GiftCardSale, problem?: string): Promise<{ sent: boolean }> {
  const lines = [
    problem ? `⚠️ ${problem}` : `New gift card ${sale.id}`,
    `${formatMoney(sale.amountCents)} from ${sale.buyer.name} (${sale.buyer.email}, ${sale.buyer.phone})`,
    sale.recipient.via === 'me' ? 'Sent to the buyer' : `For ${dest(sale)}${sale.sendOn ? `, sending ${formatCalendarDay(sale.sendOn)}` : ''}`,
    `Square order ${sale.squareOrderId}${sale.gan ? ` · card ending ${sale.gan.slice(-4)}` : ''}`,
  ]
  const subject = problem ? `Gift card needs a look (${sale.id})` : `New gift card ${formatMoney(sale.amountCents)} (${sale.id})`
  // A problem is an alert: Kaden only (alerts never go to Catherine).
  const to_ = problem ? siteConfig.ownerEmails.filter((e) => e.startsWith('kaden@')) : siteConfig.ownerEmails
  const results = await Promise.all(to_.map((to) => sendEmail({ to, subject, text: lines.join('\n'), html: lines.map((l) => P(esc(l))).join('') })))
  return { sent: results.some((r) => r.sent) }
}

/** To the buyer when the card email bounced: the card is safe, here's the fix-it link. */
export function giftCardBounceEmail(sale: GiftCardSale, origin: string): { subject: string; text: string; html: string } {
  const to = sale.bouncedTo ?? sale.recipient.email ?? ''
  const name = first(sale.recipient.name)
  const fixUrl = giftCardFixUrl(origin, sale.id)
  const text = [R.hello(first(sale.buyer.name)), BN.lead(to, name), `${BN.button}: ${fixUrl}`, BN.help(siteConfig.contactPhone), `${R.rows.order} ${sale.id}`].join('\n\n')
  const site = imageOrigin(origin)
  const rows = `<tr><td class="px h1" align="center" style="padding:26px 40px 0">
${eyebrow(BN.eyebrow)}
${h1(BN.headline)}
${lead(BN.lead(to, name))}
</td></tr>
${cardPicture(site, sale, '28px 90px 0')}
<tr><td class="px" align="center" style="padding:30px 34px 0">${btn(fixUrl, BN.button)}</td></tr>
<tr><td class="px" align="center" style="padding:22px 40px 40px">
<p style="margin:0;${SANS};font-size:14px;line-height:1.6;color:${C.muted}">${esc(BN.help(siteConfig.contactPhone))}</p>
</td></tr>`
  return { subject: BN.subject, text, html: shell(site, BN.subject, BN.lead(to, name), rows) }
}

export function sendGiftCardBounceNotice(sale: GiftCardSale, origin: string) {
  return sendEmail({ to: sale.buyer.email, ...giftCardBounceEmail(sale, origin), replyTo: siteConfig.email.fromAddress })
}

/** A quiet heads-up to Kaden (no ⚠️, never Catherine): a bounce caught, an address fixed. */
export async function sendGiftCardOwnerUpdate(sale: GiftCardSale, what: string): Promise<{ sent: boolean }> {
  const lines = [what, `${formatMoney(sale.amountCents)} from ${sale.buyer.name} (${sale.buyer.email}, ${sale.buyer.phone})`, `Now for ${dest(sale)}`, `Order ${sale.id}${sale.gan ? ` · card ending ${sale.gan.slice(-4)}` : ''}`]
  const to = siteConfig.ownerEmails.filter((e) => e.startsWith('kaden@'))
  const results = await Promise.all(to.map((t) => sendEmail({ to: t, subject: `Gift card ${sale.id}: ${what}`, text: lines.join('\n'), html: lines.map((l) => P(esc(l))).join('') })))
  return { sent: results.some((r) => r.sent) }
}
