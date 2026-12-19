/**
 * Transactional email via Gmail SMTP. Gated on GMAIL_USER + GMAIL_APP_PASSWORD
 * (Google account → Security → 2-Step Verification → App passwords). When
 * unset, sends are skipped and callers get { sent: false } — the UI must not
 * promise an email it can't verify was attempted.
 */
import { messagesMuted, outboundEnv, previewEmail, recordMuted } from '@lib/preview-outbound'
import { emailFailureKind, noteFailure, noteOk } from '@lib/outbound-health'
import { storedKey, storedKeyKnown } from '@lib/outbound-keys'
import { createLogger } from '@lib/logger'
import { siteConfig } from '@config/site.config'
import { partyInviteMailto, partyInviteIcsUrl } from '@lib/party-share'
import { buildAgreementCopy, buildDropOffDetails, type BuildAgreementCopyInput, type BuildDropOffDetailsInput } from '@lib/agreement-email'
import { withUtm } from '@lib/utm'
import { formatWhen } from '@lib/studio-time'
import { formatMoney } from '@lib/money'
import { keepConfirmationCopy, type BookingKind, type ConfirmationMessage } from '@lib/confirmation-copies'

const logger = createLogger('email')

function envCreds(): { user: string; pass: string } {
  const env: any = (typeof import.meta !== 'undefined' && (import.meta as any).env) || {}
  return { user: env.GMAIL_USER || process.env.GMAIL_USER || '', pass: env.GMAIL_APP_PASSWORD || process.env.GMAIL_APP_PASSWORD || '' }
}

/** The sending account stays the site setup's GMAIL_USER; the password pasted in /admin wins over the setup's (outbound-keys.ts). */
async function creds(): Promise<{ user: string; pass: string } | null> {
  const { user, pass } = envCreds()
  if (!user) return null
  const stored = await storedKey('gmail')
  const p = stored ?? pass
  return p ? { user, pass: p } : null
}

/** The Gmail login the site sends with; the bounce check reads that inbox with it. Null when not set. */
export const gmailLogin = creds

/** The sending Google account (GMAIL_USER), '' when not set. Not a secret. */
export function gmailUser(): string {
  return envCreds().user
}

/**
 * Whether email is set up (sync, for quick checks): the site setup's, or a
 * password pasted in /admin that this server has already read.
 * emailReadyNow() always reads the store.
 */
export function emailReady(): boolean {
  const { user, pass } = envCreds()
  return !!user && (!!pass || storedKeyKnown('gmail'))
}

/** Whether email can be sent at all, counting a password pasted in /admin. The scheduled sign-up emails check this before promising anything. */
export async function emailReadyNow(): Promise<boolean> {
  return (await creds()) !== null
}

/** A one-off Gmail connection (the "Test it" of a pasted password): never the shared one. */
export async function gmailTransport(user: string, pass: string): Promise<any> {
  const nm = await import('nodemailer')
  return (nm.default ?? nm).createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } })
}

/** From = the public contact address (see sendEmail). */
export const fromHeader = () => `"${siteConfig.email.fromName}" <${siteConfig.email.fromAddress}>`

let _transport: any = null
/** The password the shared connection was made with: a newly pasted one gets a fresh connection. */
let _transportPass = ''

export async function sendEmail(input: {
  to: string; subject: string; html: string; text: string
  /** Where a reply goes: the person who filled in a form, so the owners can just hit Reply. */
  replyTo?: string
  /** `encoding: 'base64'` tells nodemailer to decode `content` before
   *  sending — needed for binary attachments (e.g. the HOM-217 archive zip),
   *  where `content` is a base64 string rather than plain text like the
   *  .ics attachments below. Omitted (utf8) by every other caller. */
  attachments?: { filename: string; content: string; contentType: string; encoding?: string }[]
}): Promise<{ sent: boolean }> {
  // The sandbox preview sends no email at all: it is listed and logged, and the caller
  // is told it went (preview-outbound.ts). Production is unchanged.
  const outEnv = outboundEnv()
  if (messagesMuted(outEnv)) {
    await recordMuted({ kind: 'email', to: input.to, subject: input.subject, body: input.text })
    return { sent: true }
  }
  // A preview with PREVIEW_MESSAGES=on emails Kaden only.
  input = previewEmail(input, outEnv)
  const c = await creds()
  if (!c) {
    logger.warn('Email not configured — skipping send', { subject: input.subject })
    return { sent: false }
  }
  try {
    if (!_transport || _transportPass !== c.pass) {
      _transport = await gmailTransport(c.user, c.pass)
      _transportPass = c.pass
    }
    await _transport.sendMail({
      // From = the public contact address. Gmail honors it only if it's a verified
      // "Send mail as" alias of GMAIL_USER; otherwise Gmail rewrites From to GMAIL_USER.
      from: fromHeader(),
      to: input.to, subject: input.subject, html: input.html, text: input.text,
      ...(input.replyTo ? { replyTo: input.replyTo } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    })
    await noteOk('email')
    return { sent: true }
  } catch (err) {
    logger.error('Email send failed', { error: err instanceof Error ? err.message : String(err) })
    // Home warns when emails stop (G2); a new password needs a fresh connection, so drop this one.
    _transport = null
    // Only a refused login or Gmail being unreachable counts; one rejected recipient doesn't (H1).
    const kind = emailFailureKind(err)
    if (kind) await noteFailure('email', kind)
    return { sent: false }
  }
}

/** What every booking confirmation can also take: a second address, and a booking id to keep a copy under. */
export interface ConfirmationExtras {
  /**
   * Also send it here, separately: the email on their Square record when it is
   * a letter or two off what they typed — we can't tell which is the typo.
   */
  alsoTo?: string
  /** Keep a copy (confirmation-copies.ts) so a mistyped address can be fixed later. */
  bookingId?: string
}

async function sendConfirmation(
  input: { to: string } & ConfirmationExtras,
  kind: BookingKind,
  message: ConfirmationMessage,
): Promise<{ sent: boolean }> {
  const first = await sendEmail({ to: input.to, ...message })
  const extra = input.alsoTo && input.alsoTo.toLowerCase() !== input.to.toLowerCase()
    ? await sendEmail({ to: input.alsoTo, ...message })
    : null
  if (input.bookingId) {
    const sentTo = [first.sent ? input.to : null, extra?.sent ? input.alsoTo! : null].filter((x): x is string => !!x)
    await keepConfirmationCopy(kind, input.bookingId, message, sentTo)
  }
  return first
}

/**
 * The signer's retained copy of the agreement — HOM-216. Thin wrapper: assembly lives in `buildAgreementCopy` (testable
 * without SMTP); this just sends what it builds.
 */
export async function sendAgreementCopyEmail(input: BuildAgreementCopyInput): Promise<{ sent: boolean }> {
  const { subject, html, text } = buildAgreementCopy(input)
  return sendEmail({ to: input.record.adult.email, subject, html, text })
}

/** "Drop-off details for {event}" — after any RSVP to a drop-off event. */
export async function sendDropOffDetailsEmail(input: BuildDropOffDetailsInput): Promise<{ sent: boolean }> {
  const { subject, html, text } = buildDropOffDetails(input)
  return sendEmail({ to: input.record.adult.email, subject, html, text })
}

/**
 * The re-sent party confirmation ("Email Stefanie the new details").
 * `costNote`: what is paid or still due; `pay`: the payment link, always with
 * a still-to-pay note (never one without the other); `moved`: the time the
 * host was last told and the new one, both "Sat, Feb 13 at 2:00 PM".
 */
export interface PartyDetailsUpdate {
  costNote: string
  pay?: { url: string; label: string }
  moved?: { from: string; to: string }
  /** the start is the same, the end changed (extra time): Google keeps the old event, so say to delete it */
  endChanged?: true
}

export async function sendPartyConfirmationEmail(input: ConfirmationExtras & {
  to: string; hostName: string; craftName: string; craftDescription?: string; craftImageUrl?: string; slotLabel: string
  /** Per-person craft price in cents; max set when the craft has a price range. */
  perHeadCents?: number; perHeadMaxCents?: number
  /**
   * The host's private party page. Null when it could not be set up: the email
   * then says so and gives the number to text. It never links somewhere else
   * in its place.
   */
  hostPageUrl: string | null
  inviteUrl: string; totalChargedCents: number; receiptUrl: string | null
  /** The studio fee part of today's charge (final review I8): equal → "for the studio fee"; less (extras in) → just "You paid $X today". */
  feeCents?: number
  /** A themed table booked with it, said on its own line (never glued onto the date). */
  themeName?: string
  /** Add-to-calendar: a Google Calendar link for the body + ICS content attached for Apple/Outlook. */
  googleCalendarUrl?: string; icsContent?: string
  /** Booking id — shown as a footer reference (also keeps repeated test emails from Gmail-trimming). */
  bookingRef?: string
  /** "Participation agreement on file — signed {date}, valid through {date}."
   *  Precomputed by the caller (a `lookupHouseholdEntry` hit) — omitted when
   *  no signature is on file for this contact (HOM-216). */
  agreementLine?: string
  /** What a host needs to turn up. All from config, none typed here. */
  arriveEarlyMinutes?: number
  minGuests?: number
  /** One sentence on refunds for THIS date (see refund-lines.ts). */
  refundLine?: string
  directionsUrl?: string
  /**
   * An owner re-sending it after a move or an edit: titled "Your party
   * details" (or "Your party has a new time" when it `moved`), says to use
   * the new calendar invite, and `costNote` (what is paid or still due)
   * replaces "Studio fee paid today".
   */
  updated?: PartyDetailsUpdate
  /** A weeknight party: what was paid is a craft credit, not a studio fee, and crafts have this minimum. */
  craftCredit?: { minimumCents: number }
  /**
   * A private event from a quote: what was paid is its deposit, the package
   * (its `lines`) includes the crafts, and `stillDueCents` of `totalCents`
   * is left. `address`: held at the host's place, not the studio.
   */
  privateEvent?: { guests: number; perPersonCents?: number; totalCents: number; stillDueCents: number; lines: string[]; address?: string }
}): Promise<{ sent: boolean }> {
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`
  const fee = dollars(input.totalChargedCents)
  const updated = input.updated ?? null
  const feeOnly = input.feeCents === undefined || input.feeCents >= input.totalChargedCents
  const feeSentence = updated ? updated.costNote : feeOnly ? `You paid ${fee} today for the studio fee.` : `You paid ${fee} today.`
  const themeLine = input.themeName ? `With the ${input.themeName}.` : ''
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  // "$25" or "$30–$40" per person, matching the booking panel's label.
  const perPerson = input.perHeadCents
    ? input.perHeadMaxCents && input.perHeadMaxCents > input.perHeadCents
      ? `${dollars(input.perHeadCents)}–${dollars(input.perHeadMaxCents)}`
      : dollars(input.perHeadCents)
    : ''
  // Craft description: keep the guest's paragraph breaks, drop stray CRs.
  const description = (input.craftDescription ?? '').replace(/\r/g, '').trim()
  const minimum = input.craftCredit ? dollars(input.craftCredit.minimumCents) : ''
  // Weeknight: no studio fee. What they paid counts toward the crafts.
  const creditLead = `You paid ${fee} today as a craft credit. It counts toward your crafts, and there’s no studio fee on weeknights.`
  const creditRest = perPerson
    ? `${input.craftName} is ${perPerson} per person for whoever crafts, with a ${minimum} minimum. Anything over ${fee} is paid at the studio.`
    : `Crafts have a ${minimum} minimum. Anything over ${fee} is paid at the studio.`
  // A re-send after a move or an edit keeps its own cost note (what is paid or still due).
  const credit = input.craftCredit && !updated
  const pe = input.privateEvent ?? null
  const peCost = pe
    ? updated
      ? updated.costNote
      : `You paid ${formatMoney(input.totalChargedCents)} today as your deposit. Your private event is for ${pe.guests} guests${pe.perPersonCents ? ` at ${formatMoney(pe.perPersonCents)} per person` : ''}, ${formatMoney(pe.totalCents)} in all. ${pe.stillDueCents > 0 ? `${formatMoney(pe.stillDueCents)} is still due.` : 'Nothing else is due.'}`
    : ''
  const peIncluded = pe && pe.lines.length ? pe.lines : []
  const peAway = pe?.address ? pe.address : null
  const costLine = pe
    ? peCost
    : credit
    ? `${creditLead} ${creditRest}`
    : perPerson
      ? `${feeSentence} ${input.craftName} is ${perPerson} per person, paid at the studio for whoever crafts.`.trim()
      : `${feeSentence} Crafts are paid at the studio for whoever comes.`.trim()
  const moved = updated?.moved ?? null
  const pay = updated?.pay && updated.costNote ? updated.pay : null
  const updatedLine = moved
    ? `Your party moved from ${moved.from} to ${moved.to}. If you added it to your calendar, delete the old one and add this new invite.`
    : updated?.endChanged
      ? 'Your party’s end time changed. If you added it to your calendar, delete the old one and add this new invite.'
      : 'If you added the party to your calendar before, use the new invite in this email.'
  const heading = moved ? 'Your party has a new time' : 'Your party details'
  const arriveLine = input.arriveEarlyMinutes ? `Arrive up to ${input.arriveEarlyMinutes} minutes early to set up.` : ''
  // Final review I6: nothing sends a headcount text, so the email promises none; the host tells us.
  const headcountLine = pe
    ? `Your price is for ${pe.guests} guests. If your headcount changes, text us.`
    : input.craftCredit
    ? `Know your headcount closer to the day? Text us so we can prep. You pay for who comes, and your ${fee} credit counts toward it.`
    : `Know your headcount closer to the day? Text us so we can prep. You pay for who comes${input.minGuests ? `, with a minimum of ${input.minGuests}` : ''}.`
  // Final review I4 (request-only): how to ask to move or cancel, with the policy for this date.
  const changeLine = `${input.refundLine ? `${input.refundLine} ` : ''}${input.hostPageUrl ? 'Ask from your party page, or text us, and we’ll sort it out with you.' : `Text us${phone ? ` at ${phone}` : ''} and we’ll sort it out with you.`}`
  const noPageLine = `Your party page is being set up. ${phone ? `Text us at ${phone} and we'll send you the link.` : "We'll send you the link."}`

  const text = [
    updated ? `${heading}. ${input.craftName} · ${input.slotLabel}` : `You're booked! ${input.craftName} · ${input.slotLabel}`,
    ...(updated ? [``, updatedLine] : []),
    ``,
    ...(peAway
      ? [`Where ${peAway}`]
      : [
          `We're at Hometown Studio, ${address}`,
          ...(input.directionsUrl ? [`Get directions ${input.directionsUrl}`] : []),
          ...(arriveLine ? [arriveLine] : []),
        ]),
    ``,
    ...(description ? [`About your craft`, ...description.split('\n'), ``] : []),
    ...(peIncluded.length ? [`What's included`, ...peIncluded, ``] : []),
    ...(themeLine ? [themeLine] : []),
    costLine,
    ...(pay ? [`${pay.label} here`, pay.url] : []),
    ``,
    ...(input.hostPageUrl
      ? [`Your party page. See who's coming and manage the details. Keep this link.`, input.hostPageUrl]
      : [noPageLine]),
    ``,
    `Share this invitation link with your guests`,
    input.inviteUrl,
    ``,
    headcountLine,
    ``,
    `Need to move or cancel? ${changeLine}`,
    ...(input.googleCalendarUrl ? [``, `Add it to Google Calendar ${input.googleCalendarUrl}`, `On Apple or Outlook, open the attached invite (.ics).`] : []),
    ...(input.receiptUrl ? [``, `See your receipt ${input.receiptUrl}`] : []),
    ...(input.agreementLine ? [``, input.agreementLine] : []),
    ...(phone ? [``, `Questions? Text us at ${phone}.`] : []),
    ``,
    `Hometown Studio · ${address}`,
  ].join('\n')
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

  // Structured HTML with explicit inline margins — email clients give bare <p>
  // tags fat default margins, so a line-by-line conversion reads double-spaced.
  // Brand primary #7a4a2e; email-safe (no CSS vars, no external styles).
  const P = 'margin:0 0 6px;font-size:14px;color:#3d3630;line-height:1.5'
  const MUTED = 'margin:0 0 6px;font-size:13px;color:#6f635b;line-height:1.5'
  const LABEL = 'margin:0 0 4px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a4a2e;font-weight:700;'
  const LINK = 'color:#7a4a2e;font-weight:600;'
  const descriptionHtml = description
    ? description
        .split(/\n{2,}/)
        .map((para) => `<p style="${P}">${esc(para.replace(/\n/g, ' '))}</p>`)
        .join('')
    : ''
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 2px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <h1 style="margin:0 0 2px;font-size:22px;color:#3d3630;">${updated ? esc(heading) : 'You&rsquo;re booked!'}</h1>
  <p style="margin:0 0 16px;font-size:15px;font-weight:600;color:#3d3630;">${esc(input.craftName)} &middot; ${esc(input.slotLabel)}</p>
  ${updated ? `<p style="${P}margin-bottom:14px;">${esc(updatedLine)}</p>` : ''}
  ${input.craftImageUrl ? `<img src="${esc(input.craftImageUrl)}" alt="${esc(input.craftName)}" width="552" style="display:block;width:100%;max-width:552px;border-radius:12px;margin:0 0 14px;" />` : ''}
  <p style="${LABEL}">Where</p>
  ${peAway ? `<p style="${P}">${esc(peAway)}</p>` : `<p style="${P}">Hometown Studio, ${esc(address)}${input.directionsUrl ? `<br /><a href="${esc(input.directionsUrl)}" style="${LINK}font-size:13px;">Get directions</a>` : ''}</p>
  ${arriveLine ? `<p style="${P}">${esc(arriveLine)}</p>` : ''}`}
  <div style="height:10px;"></div>
  ${descriptionHtml ? `<p style="${LABEL}">About your craft</p>${descriptionHtml}<div style="height:10px;"></div>` : ''}${peIncluded.length ? `<p style="${LABEL}">What&rsquo;s included</p>${peIncluded.map((l) => `<p style="${P}">${esc(l)}</p>`).join('')}<div style="height:10px;"></div>` : ''}
  ${themeLine ? `<p style="${P}">${esc(themeLine)}</p>` : ''}
  ${
    pe
      ? `<p style="${P}">${esc(peCost)}</p>`
      : credit
      ? `<p style="${P}"><strong>${esc(creditLead)}</strong> ${esc(creditRest)}</p>`
      : `<p style="${P}">${feeSentence ? `<strong>${esc(feeSentence)}</strong>` : ''}${perPerson ? ` ${esc(input.craftName)} is <strong>${esc(perPerson)} per person</strong>, paid at the studio for whoever crafts.` : ' Crafts are paid at the studio for whoever comes.'}</p>`
  }
  ${pay ? `<div style="margin:10px 0 6px;"><a href="${esc(pay.url)}" style="display:inline-block;padding:11px 22px;background:#7a4a2e;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">${esc(pay.label)}</a></div>` : ''}
  ${
    input.hostPageUrl
      ? `<div style="margin:18px 0 6px;">
    <a href="${esc(input.hostPageUrl)}" style="display:inline-block;padding:11px 22px;background:#7a4a2e;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Your party page &rarr;</a>
  </div>
  <p style="${MUTED}">See who&rsquo;s coming and manage the details. Keep this link.</p>`
      : `<p style="${P}margin-top:14px;">${esc(noPageLine)}</p>`
  }
  <p style="margin:14px 0 2px;font-size:14px;color:#3d3630;">Share this invitation link with your guests</p>
  <p style="margin:0 0 6px;"><a href="${esc(input.inviteUrl)}" style="color:#7a4a2e;font-size:13px;word-break:break-all;">${esc(input.inviteUrl)}</a></p>
  <p style="margin:6px 0 2px;"><a href="${esc(partyInviteMailto({ craftName: input.craftName, slotLabel: input.slotLabel, inviteUrl: input.inviteUrl, icsUrl: input.bookingRef ? partyInviteIcsUrl(input.bookingRef, new URL(input.inviteUrl).origin) : undefined }))}" style="${LINK}font-size:14px;">Email your guests</a></p>
  <p style="${MUTED}">Opens a ready-to-send invitation. Just add addresses.</p>
  <p style="${LABEL}margin-top:14px;">Before the party</p>
  <p style="${P}">${esc(headcountLine)}</p>
  <p style="${LABEL}margin-top:10px;">Need to move or cancel?</p><p style="${P}">${esc(changeLine)}</p>
  ${input.googleCalendarUrl ? `<p style="margin:14px 0 2px;"><a href="${esc(input.googleCalendarUrl)}" style="${LINK}font-size:14px;">Add to Google Calendar</a></p><p style="${MUTED}">On Apple or Outlook, open the attached invite.</p>` : ''}
  ${input.receiptUrl ? `<p style="margin:10px 0 0;"><a href="${esc(input.receiptUrl)}" style="color:#7a4a2e;font-size:13px;">View your receipt</a></p>` : ''}
  ${input.agreementLine ? `<p style="${MUTED}">${esc(input.agreementLine)}</p>` : ''}
  ${phone ? `<p style="${P}margin-top:14px;">Questions? Text us at <strong>${esc(phone)}</strong>.</p>` : ''}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}${input.bookingRef ? ` &middot; Booking ref ${esc(input.bookingRef)}` : ''}</p>
</div>`
  const safeCraftName = input.craftName.replace(/[\r\n]+/g, ' ')
  // Slot in the subject: more useful at a glance, and unique subjects keep
  // Gmail from threading multiple bookings and trimming "repeated" content.
  return sendConfirmation(input, 'party', {
    subject: `${updated ? heading : "You're booked"} — ${safeCraftName}, ${input.slotLabel}`,
    html,
    text,
    attachments: input.icsContent
      ? [{ filename: 'hometown-party.ics', content: input.icsContent, contentType: 'text/calendar; method=PUBLISH' }]
      : [],
  })
}

/**
 * Confirms a "tell me when…" sign-up, straight away. It says what they will
 * hear about and nothing else: no offers, no mailing list.
 *
 * Every word of it is ours. Nothing the visitor typed is repeated in it, so
 * the form can't be used to send someone else a message.
 */
export async function sendSignupConfirmationEmail(input: {
  to: string
  /** Completes "We'll email you …" (see signup-promise.ts). */
  when: string
  also?: string
  /** "Friday, October 16", while the studio has yet to open. */
  opensOn?: string
}): Promise<{ sent: boolean }> {
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  const promise = `We'll email you ${input.when}. That's the only email this sign-up will send you.`
  const opening = input.opensOn ? `Hometown Studio opens ${input.opensOn} at ${address}.` : `You'll find us at ${address}.`
  const mistake = "Didn't sign up? Someone may have typed your address by mistake, and you can ignore this email."

  const text = [
    `You're on the list.`,
    ``,
    promise,
    ...(input.also ? [input.also] : []),
    ``,
    opening,
    ...(phone ? [`Questions? Text us at ${phone}.`] : []),
    ``,
    mistake,
    ``,
    `Hometown Studio · ${address}`,
  ].join('\n')

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 10px;font-size:15px;color:#3d3630;line-height:1.55'
  const MUTED = 'margin:0 0 6px;font-size:13px;color:#6f635b;line-height:1.5'
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 2px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <h1 style="margin:0 0 14px;font-size:22px;color:#3d3630;">You&rsquo;re on the list</h1>
  <p style="${P}">${esc(promise)}</p>
  ${input.also ? `<p style="${P}">${esc(input.also)}</p>` : ''}
  <p style="${P}">${esc(opening)}</p>
  ${phone ? `<p style="${P}">Questions? Text us at <strong>${esc(phone)}</strong>.</p>` : ''}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="${MUTED}">${esc(mistake)}</p>
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}</p>
</div>`
  return sendEmail({ to: input.to, subject: `You're on the list at Hometown Studio`, html, text })
}

/**
 * The email a sign-up was promised: the thing they asked about has happened.
 * One email covers everything that came due for them at once. Each item has
 * its own button, which goes straight to what they signed up for.
 */
export async function sendSignupNewsEmail(input: {
  to: string
  items: { headline: string; lines: string[]; path: string; linkLabel: string }[]
  /** "https://ourhometownstudio.com" */
  siteUrl: string
}): Promise<{ sent: boolean }> {
  if (input.items.length === 0) return { sent: false }
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  const url = (path: string) => withUtm(`${input.siteUrl.replace(/\/$/, '')}${path}`, { source: 'email', medium: 'email', campaign: 'signup_news' })
  const one = input.items.length === 1
  const opener = one ? 'You asked us to tell you when this happened. It has.' : 'You asked us to tell you about these. Here they are.'
  const why = 'You are getting this because you left your email at ourhometownstudio.com and asked to be told. We will not email you about this again.'

  const text = [
    opener,
    ``,
    ...input.items.flatMap((item) => [item.headline, ...item.lines, `${item.linkLabel}: ${url(item.path)}`, ``]),
    ...(phone ? [`Questions? Text us at ${phone}.`, ``] : []),
    why,
    ``,
    `Hometown Studio · ${address}`,
  ].join('\n')

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 10px;font-size:15px;color:#3d3630;line-height:1.55'
  const MUTED = 'margin:0 0 6px;font-size:13px;color:#6f635b;line-height:1.5'
  const BUTTON =
    'display:inline-block;margin:6px 0 0;padding:12px 22px;border-radius:9999px;background:#7a4a2e;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none'
  const blocks = input.items
    .map(
      (item) => `
  <div style="margin:0 0 22px;">
    <h1 style="margin:0 0 8px;font-size:22px;color:#3d3630;">${esc(item.headline)}</h1>
    ${item.lines.map((line) => `<p style="${P}">${esc(line)}</p>`).join('\n    ')}
    <a href="${esc(url(item.path))}" style="${BUTTON}">${esc(item.linkLabel)}</a>
  </div>`,
    )
    .join('')
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 2px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <p style="${MUTED};margin-bottom:14px;">${esc(opener)}</p>${blocks}
  ${phone ? `<p style="${P}">Questions? Text us at <strong>${esc(phone)}</strong>.</p>` : ''}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="${MUTED}">${esc(why)}</p>
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}</p>
</div>`
  const subject = one ? `${input.items[0].headline} at Hometown Studio` : 'What you asked about is open at Hometown Studio'
  return sendEmail({ to: input.to, subject, html, text })
}

/**
 * Workshop seat confirmation. Ours, not Square's: it carries what the customer
 * needs to turn up (when, where, the agreement to sign) in the studio's voice.
 */
export async function sendWorkshopConfirmationEmail(input: ConfirmationExtras & {
  to: string
  firstName: string
  workshopName: string
  /** First paragraph of the workshop's description, already plain text. */
  summary?: string
  imageUrl?: string
  /** "Fri, Oct 16 · 7:00 PM CT" */
  whenLabel: string
  /** "7:00 – 9:00 PM" */
  timeRange: string
  seats: number
  /** "1 Adult, 2 Kids" on a class with ticket types; "2 seats" otherwise. */
  seatsLabel?: string
  totalChargedCents: number
  /** A giveaway seat: say "comped" instead of an amount paid. */
  comped?: boolean
  /** D3: a booking that came to $0 (a code or a $0 early-bird): say "free" instead of "$0 paid". */
  free?: boolean
  /** Seats added at the door, paid at the register: say what's due instead of "paid". */
  dueAtStudioCents?: number
  receiptUrl: string | null
  /** The booker's own participation agreement link, carrying the booking id. */
  waiverUrl: string
  /**
   * 2+ seats: the page a guest signs on (guest-links.ts), tying her agreement
   * to this booking's seats. The friend box shows only with it, never with the
   * booker's own link (a guest signing there reads as the booker signed).
   */
  guestWaiverUrl?: string
  /** Link back to this workshop, for bringing a friend. */
  workshopUrl: string
  directionsUrl: string
  /** One-line refund terms, from policy-content. */
  policyLine: string
  policyUrl: string
  googleCalendarUrl?: string
  icsContent?: string
  bookingRef?: string
  /** "Seat 1 · Pumpkin color: Lavender", one per pick. Absent for a class with no questions. */
  pickLines?: string[]
  /** Shown under the picks: PICKS_FINAL_LINE. */
  picksFinalLine?: string
  /** Every date of a class that meets more than once ("Sat, Oct 17 · 1–3 PM"). */
  sessionLines?: string[]
  /** Stage 4: a first sentence under the heading (the waitlist's "A spot opened and you're in!"). */
  lead?: string
  /** D2: the booking's own "Can't make it?" page (cancel and refund 48+ hours ahead, or send a note). */
  cancelUrl?: string
}): Promise<{ sent: boolean }> {
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`
  const paid = dollars(input.totalChargedCents)
  const seatWord = input.seatsLabel ?? (input.seats === 1 ? '1 seat' : `${input.seats} seats`)
  const paidWords = input.comped
    ? 'comped'
    : input.free
      ? 'free'
    : input.dueAtStudioCents !== undefined
      ? `${dollars(input.dueAtStudioCents)} to pay at the studio`
      : `${paid} paid`
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  const summary = (input.summary ?? '').replace(/\r/g, '').trim()

  const several = !!input.sessionLines && input.sessionLines.length > 1
  // Final review I9: friends get a guest-safe note to pass on (when, where, the sign link), never this
  // email itself, which carries the booking's cancel link and receipt.
  const guestUrl = input.seats > 1 ? input.guestWaiverUrl : undefined
  const FRIEND_HEADING = 'Bringing someone? Send them this link to sign their waiver.'
  const friendNote = [
    `${input.workshopName}, ${several ? input.sessionLines!.join(', ') : `${input.whenLabel} (${input.timeRange})`}`,
    `Hometown Studio, ${address}`,
    `Please sign the participation agreement before you come ${guestUrl ?? ''}`,
  ]
  // A class on several dates: Google's link holds one date only, so the attached invite (every date) is the way (I21).
  const calendarText = input.googleCalendarUrl
    ? [``, `Add it to Google Calendar ${input.googleCalendarUrl}`, `On Apple or Outlook, open the attached invite (.ics).`]
    : input.icsContent ? [``, `Open the attached invite (.ics) to add every date to your calendar.`] : []

  const text = [
    `You're booked, ${input.firstName}! ${input.workshopName}`,
    ``,
    ...(input.lead ? [input.lead, ``] : []),
    `${input.whenLabel} (${input.timeRange})`,
    ...(several ? [`Your dates`, ...input.sessionLines!.map((l) => `  ${l}`)] : []),
    `Hometown Studio, ${address}`,
    `Get directions ${input.directionsUrl}`,
    `${seatWord}, ${paidWords}`,
    ...(input.pickLines?.length
      ? [``, `Your picks`, ...input.pickLines.map((l) => `  ${l}`), ...(input.picksFinalLine ? [input.picksFinalLine] : [])]
      : []),
    ``,
    ...(summary ? [summary, ``] : []),
    `Please sign the participation agreement before you come. It takes a minute.`,
    input.waiverUrl,
    ...(guestUrl ? [``, FRIEND_HEADING, ...friendNote.map((l) => `  ${l}`)] : []),
    ``,
    `Everything you need is here when you arrive. Just bring yourself.`,
    ...calendarText,
    ``,
    `Know someone who'd love this? ${input.workshopUrl}`,
    ``,
    `Changing plans? ${input.policyLine}. Full policy ${input.policyUrl}`,
    ...(input.cancelUrl ? [`Can’t make it? Cancel your booking here ${input.cancelUrl}`] : []),
    ...(input.receiptUrl ? [``, `View your receipt ${input.receiptUrl}`] : []),
    ``,
    `Questions? Text us at ${phone}.`,
    `Hometown Studio · ${address}`,
  ].join('\n')

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 6px;font-size:14px;color:#3d3630;line-height:1.5'
  const MUTED = 'margin:0 0 6px;font-size:13px;color:#6f635b;line-height:1.5'
  const LABEL = 'margin:0 0 2px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a4a2e;font-weight:700;'
  const LINK = 'color:#7a4a2e;font-size:14px;font-weight:600;'
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 2px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <h1 style="margin:0 0 2px;font-size:22px;color:#3d3630;">You&rsquo;re booked, ${esc(input.firstName)}!</h1>
  <p style="margin:0 0 16px;font-size:15px;font-weight:600;color:#3d3630;">${esc(input.workshopName)}</p>
  ${input.lead ? `<p style="${P}margin:0 0 14px;font-size:15px;">${esc(input.lead)}</p>` : ''}
  ${input.imageUrl ? `<img src="${esc(input.imageUrl)}" alt="${esc(input.workshopName)}" width="552" style="display:block;width:100%;max-width:552px;border-radius:12px;margin:0 0 14px;" />` : ''}
  <p style="${LABEL}">When</p>
  <p style="${P}"><strong>${esc(input.whenLabel)}</strong> &middot; ${esc(input.timeRange)}</p>
  ${input.sessionLines && input.sessionLines.length > 1 ? `<p style="${LABEL}margin-top:10px;">Your dates</p>${input.sessionLines.map((l) => `<p style="${P}margin:0 0 2px;">${esc(l)}</p>`).join('')}` : ''}
  <p style="${LABEL}margin-top:10px;">Where</p>
  <p style="${P}">Hometown Studio, ${esc(address)}<br /><a href="${esc(input.directionsUrl)}" style="${LINK}font-size:13px;">Get directions</a></p>
  <p style="${LABEL}margin-top:10px;">Your booking</p>
  <p style="${P}">${esc(seatWord)} &middot; <strong>${esc(paidWords)}</strong></p>
  ${input.pickLines?.length
    ? `<p style="${LABEL}margin-top:10px;">Your picks</p>${input.pickLines.map((l) => `<p style="${P}margin:0 0 2px;">${esc(l)}</p>`).join('')}${input.picksFinalLine ? `<p style="${MUTED}margin-top:4px;">${esc(input.picksFinalLine)}</p>` : ''}`
    : ''}
  ${summary ? `<p style="${MUTED}margin-top:10px;">${esc(summary)}</p>` : ''}
  <div style="margin:18px 0 6px;">
    <a href="${esc(input.waiverUrl)}" style="display:inline-block;padding:11px 22px;background:#7a4a2e;color:#ffffff;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Sign the participation agreement &rarr;</a>
  </div>
  <p style="${MUTED}">It takes a minute, and saves you doing it at the door.</p>
  ${guestUrl ? `<div style="margin:12px 0 6px;padding:10px 12px;border:1px solid #e8e0d8;border-radius:8px;"><p style="${P}margin:0 0 4px;font-weight:600;">${esc(FRIEND_HEADING)}</p>${friendNote.slice(0, 2).map((l) => `<p style="${MUTED}margin:0 0 2px;">${esc(l)}</p>`).join('')}<p style="${MUTED}margin:0;">Please sign the participation agreement before you come <a href="${esc(guestUrl)}" style="color:#7a4a2e;word-break:break-all;">${esc(guestUrl)}</a></p></div>` : ''}
  <p style="${P}margin-top:12px;">Everything you need is here when you arrive. Just bring yourself.</p>
  ${input.googleCalendarUrl ? `<p style="margin:14px 0 2px;"><a href="${esc(input.googleCalendarUrl)}" style="${LINK}">Add to Google Calendar</a></p><p style="${MUTED}">On Apple or Outlook, open the attached invite.</p>` : input.icsContent ? `<p style="${MUTED}margin-top:14px;">Open the attached invite to add every date to your calendar.</p>` : ''}
  <p style="margin:14px 0 2px;font-size:14px;color:#3d3630;">Know someone who&rsquo;d love this?</p>
  <p style="margin:0 0 6px;"><a href="${esc(input.workshopUrl)}" style="color:#7a4a2e;font-size:13px;word-break:break-all;">${esc(input.workshopUrl)}</a></p>
  <p style="${MUTED}margin-top:14px;"><strong>Changing plans?</strong> ${esc(input.policyLine)}. <a href="${esc(input.policyUrl)}" style="color:#7a4a2e;">Full policy</a></p>
  ${input.cancelUrl ? `<p style="margin:4px 0 0;"><a href="${esc(input.cancelUrl)}" style="${LINK}font-size:13px;">Can&rsquo;t make it? Cancel your booking</a></p>` : ''}
  ${input.receiptUrl ? `<p style="margin:10px 0 0;"><a href="${esc(input.receiptUrl)}" style="color:#7a4a2e;font-size:13px;">View your receipt</a></p>` : ''}
  <p style="${P}margin-top:14px;">Questions? Text us at <strong>${esc(phone)}</strong>.</p>
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}${input.bookingRef ? ` &middot; Booking ref ${esc(input.bookingRef)}` : ''}</p>
</div>`
  const safeName = input.workshopName.replace(/[\r\n]+/g, ' ')
  return sendConfirmation(input, 'workshop', {
    subject: `You're booked — ${safeName}, ${input.whenLabel}`,
    html,
    text,
    attachments: input.icsContent
      ? [{ filename: 'hometown-workshop.ics', content: input.icsContent, contentType: 'text/calendar; method=PUBLISH' }]
      : [],
  })
}

export async function sendKitConfirmationEmail(input: {
  to: string; hostName: string; reference: string
  crafts: { name: string; qty: number }[]
  themeName?: string
  /** What the customer keeps vs. rental pieces that come home to us. */
  keeps?: string[]; returns?: string[]
  /** The three dates, pre-formatted for display (party day, pickup Thursday, return-by Wednesday). */
  partyDate: string; pickupDate: string; returnBy: string; returnWindow: string
  earlyDropLine: string
  /** Refundable rental deposit, if a themed package was ordered. */
  depositCents?: number; totalChargedCents: number
  /** Due on the POS at pickup (deposit-only booking model). */
  balanceDueCents?: number; receiptUrl: string | null
  /** "Participation agreement on file — signed {date}, valid through {date}."
   *  Precomputed by the caller (a `lookupHouseholdEntry` hit) — omitted when
   *  no signature is on file for this contact (HOM-216). */
  agreementLine?: string
}): Promise<{ sent: boolean }> {
  const dollars = (cents: number) => `$${(cents / 100).toFixed(2).replace(/\.00$/, '')}`
  const total = dollars(input.totalChargedCents)
  const balanceLine = input.balanceDueCents
    ? `The remaining ${dollars(input.balanceDueCents)} is due when you pick up Thursday — card or cash at the studio.`
    : ''
  const craftLines = input.crafts.map((c) => `${c.name} × ${c.qty}`)
  const keeps = input.keeps ?? []
  const returns = input.returns ?? []
  const depositLine = input.depositCents
    ? `Your ${dollars(input.depositCents)} deposit is fully refunded when the rental pieces come home clean by Wednesday.`
    : ''

  const text = [
    `Your kit is booked, ${input.hostName}!`,
    `${craftLines.join(', ')}${input.themeName ? ` · ${input.themeName}` : ''}`,
    ``,
    `The three dates to remember:`,
    `Party: ${input.partyDate}`,
    `Pick up: Thursday ${input.pickupDate}`,
    `Return by: Wednesday ${input.returnBy}, ${input.returnWindow}`,
    ``,
    ...(keeps.length ? [`Yours to keep:`, ...keeps.map((k) => `  • ${k}`), ``] : []),
    ...(returns.length ? [`Comes home to us (rental pieces):`, ...returns.map((r) => `  • ${r}`), ``] : []),
    ...(depositLine ? [depositLine, ``] : []),
    `Drop the rental pieces back Wednesday, ${input.returnWindow}.`,
    input.earlyDropLine,
    ``,
    `Paid today: ${total}.`,
    ...(balanceLine ? [balanceLine] : []),
    ...(input.receiptUrl ? [``, `Receipt: ${input.receiptUrl}`] : []),
    ...(input.agreementLine ? [``, input.agreementLine] : []),
    ``,
    `Hometown Studio · 525 Hughes Rd Ste F, Madison, AL · Booking ref ${input.reference}`,
  ].join('\n')

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // Brand primary ≈ #7a4a2e; email-safe inline styles matching the party email.
  const P = 'margin:0 0 6px;font-size:14px;color:#3d3630;line-height:1.5'
  const MUTED = 'margin:0 0 6px;font-size:13px;color:#8a7f75;line-height:1.5'
  const listHtml = (items: string[]) =>
    `<ul style="margin:0 0 10px;padding:0 0 0 18px;font-size:14px;color:#3d3630;line-height:1.6;">${items
      .map((i) => `<li>${esc(i)}</li>`)
      .join('')}</ul>`
  // The three dates as a bold, scannable block — the thing hosts forget.
  const dateRow = (label: string, value: string) =>
    `<tr><td style="padding:4px 12px 4px 0;font-size:13px;color:#8a7f75;white-space:nowrap;">${esc(label)}</td><td style="padding:4px 0;font-size:15px;font-weight:700;color:#3d3630;">${esc(value)}</td></tr>`
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 2px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <h1 style="margin:0 0 2px;font-size:22px;color:#3d3630;">Your kit is booked!</h1>
  <p style="margin:0 0 16px;font-size:15px;font-weight:600;color:#3d3630;">${esc(craftLines.join(', '))}${input.themeName ? ` &middot; ${esc(input.themeName)}` : ''}</p>
  <p style="margin:0 0 4px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">The three dates</p>
  <table style="border-collapse:collapse;margin:0 0 16px;">${dateRow('Party', input.partyDate)}${dateRow('Pick up', `Thursday ${input.pickupDate}`)}${dateRow('Return by', `Wednesday ${input.returnBy}, ${input.returnWindow}`)}</table>
  ${keeps.length ? `<p style="margin:0 0 4px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Yours to keep</p>${listHtml(keeps)}` : ''}
  ${returns.length ? `<p style="margin:0 0 4px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Comes home to us</p>${listHtml(returns)}` : ''}
  ${depositLine ? `<p style="${P}"><strong>${esc(depositLine)}</strong></p>` : ''}
  <p style="${P}">Drop the rental pieces back Wednesday, ${esc(input.returnWindow)}.</p>
  <p style="${MUTED}">${esc(input.earlyDropLine)}</p>
  <p style="${P}"><strong>Paid today: ${esc(total)}.</strong></p>
  ${balanceLine ? `<p style="${P}">${esc(balanceLine)}</p>` : ''}
  ${input.receiptUrl ? `<p style="margin:10px 0 0;"><a href="${esc(input.receiptUrl)}" style="color:#7a4a2e;font-size:13px;">View your receipt</a></p>` : ''}
  ${input.agreementLine ? `<p style="${MUTED}">${esc(input.agreementLine)}</p>` : ''}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#8a7f75;">Hometown Studio &middot; 525 Hughes Rd Ste F, Madison, AL &middot; Booking ref ${esc(input.reference)}</p>
</div>`

  // Unique subject with the pickup date + reference (house rule): keeps Gmail
  // from threading repeat bookings and trimming "duplicate" content.
  return sendEmail({
    to: input.to,
    subject: `Your kit is booked — pickup Thursday ${input.pickupDate} (${input.reference})`,
    html,
    text,
  })
}

const NOTIFIED_LABEL: Record<'phone' | 'in-person' | 'text' | 'not-yet', string> = {
  phone: 'By phone', 'in-person': 'In person', text: 'By text', 'not-yet': 'Not yet',
}

/**
 * Immediate copy to the owners of every incident report (HOM-215) — sent to
 * every address in `siteConfig.ownerEmails` on one email (comma-joined `to`).
 * Non-fatal on failure: the caller (`incident.json.ts`) logs it and reports
 * `emailed: false` rather than blocking the save.
 */
export async function sendIncidentEmail(input: {
  to: string[]
  who: string[] // names, for the subject line
  eventLabel: string // event title, or 'Craft Café'
  at: string // ISO — when it happened
  reportedAt: string // ISO — when the report was filed
  by: { name: string } // reporter
  what: string
  firstAid: string
  witnesses: string
  parentNotified: { at: string | null; by: string; how: 'phone' | 'in-person' | 'text' | 'not-yet' }
  followUp: string
}): Promise<{ sent: boolean }> {
  const whoLabel = input.who.length > 0 ? input.who.join(', ') : 'Unnamed'
  const whenLabel = formatWhen(input.at)
  const notifiedLine = input.parentNotified.how === 'not-yet'
    ? 'Parent not yet notified.'
    : `Parent notified ${NOTIFIED_LABEL[input.parentNotified.how].toLowerCase()}${input.parentNotified.at ? ` at ${formatWhen(input.parentNotified.at)}` : ''} by ${input.parentNotified.by}.`

  const text = [
    `Incident report — ${whoLabel}`,
    `${input.eventLabel} · ${whenLabel}`,
    `Filed by ${input.by.name}`,
    ``,
    `What happened:`,
    input.what,
    ``,
    `First aid given:`,
    input.firstAid || '(none noted)',
    ``,
    `Witnesses: ${input.witnesses || '(none noted)'}`,
    notifiedLine,
    ...(input.followUp ? [``, `Follow-up needed:`, input.followUp] : []),
    ``,
    `Hometown Studio · 525 Hughes Rd Ste F, Madison, AL`,
  ].join('\n')

  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 10px;font-size:14px;color:#3d3630;line-height:1.5;white-space:pre-wrap'
  const LABEL = 'margin:0 0 2px;font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#7a4a2e;font-weight:700'
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 2px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <h1 style="margin:0 0 2px;font-size:22px;color:#3d3630;">🚑 Incident report</h1>
  <p style="margin:0 0 4px;font-size:15px;font-weight:600;color:#3d3630;">${esc(whoLabel)}</p>
  <p style="margin:0 0 16px;font-size:13px;color:#8a7f75;">${esc(input.eventLabel)} &middot; ${esc(whenLabel)} &middot; filed by ${esc(input.by.name)}</p>
  <p style="${LABEL}">What happened</p>
  <p style="${P}">${esc(input.what)}</p>
  <p style="${LABEL}">First aid given</p>
  <p style="${P}">${esc(input.firstAid || '(none noted)')}</p>
  <p style="${LABEL}">Witnesses</p>
  <p style="${P}">${esc(input.witnesses || '(none noted)')}</p>
  <p style="${LABEL}">Parent notified</p>
  <p style="${P}">${esc(notifiedLine)}</p>
  ${input.followUp ? `<p style="${LABEL}">Follow-up needed</p><p style="${P}">${esc(input.followUp)}</p>` : ''}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#8a7f75;">Hometown Studio &middot; 525 Hughes Rd Ste F, Madison, AL</p>
</div>`

  return sendEmail({
    to: input.to.join(', '),
    subject: `Incident report — ${whoLabel} — ${input.eventLabel} — ${whenLabel}`,
    html,
    text,
  })
}

/**
 * Tells a customer we refunded (all or part of) a class booking. Plain and
 * friendly, no colons, no promises about when the bank shows it.
 */
/**
 * Final review I13: a customer's own cancel that couldn't be finished (Square
 * showed no refund and an owner kept their booking). They were told they'd
 * hear once the refund went through; this says it didn't, and what to do.
 */
export async function sendCancelNotFinishedEmail(input: { to: string; givenName: string; className: string; whenLabel: string }): Promise<{ sent: boolean }> {
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  const hi = input.givenName ? `Hi ${input.givenName},` : 'Hi,'
  const lines = [
    `Your cancel for ${input.className}${input.whenLabel ? ` (${input.whenLabel})` : ''} didn’t go through, so nothing was refunded and you’re still booked.`,
    phone ? `If you still can’t make it, text us at ${phone} and we’ll sort it out with you.` : 'If you still can’t make it, reply to this email and we’ll sort it out with you.',
  ]
  const text = [hi, ``, ...lines.flatMap((l) => [l, ``]), `Hometown Studio · ${address}`].join('\n')
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 10px;font-size:15px;color:#3d3630;line-height:1.55'
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 12px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <p style="${P}">${esc(hi)}</p>
  ${lines.map((l) => `<p style="${P}">${esc(l)}</p>`).join('\n  ')}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}</p>
</div>`
  return sendEmail({ to: input.to, subject: 'About your cancel at Hometown Studio', html, text })
}

/**
 * Final concurrency review I-5, controller decision (merge of the final fixes): a customer whose payment landed
 * just after an owner cancelled their class gets this instead of the normal confirmation. The owners refund them
 * from /admin › To decide › Paid just as the class was cancelled (nothing refunds by itself).
 */
export async function sendClassCancelledAsBookedEmail(input: { to: string; givenName: string; className: string; whenLabel: string; cents: number }): Promise<{ sent: boolean }> {
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  const hi = input.givenName ? `Hi ${input.givenName},` : 'Hi,'
  const lines = [
    `We’re sorry. ${input.className}${input.whenLabel ? ` (${input.whenLabel})` : ''} was cancelled just as you booked it, so it isn’t going ahead.`,
    `We’ll refund the full ${formatMoney(input.cents)} to the card you paid with. You don’t need to do anything.`,
    phone ? `Questions? Text us at ${phone}.` : 'Questions? Reply to this email.',
  ]
  const text = [hi, ``, ...lines.flatMap((l) => [l, ``]), `Hometown Studio · ${address}`].join('\n')
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 10px;font-size:15px;color:#3d3630;line-height:1.55'
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 12px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <p style="${P}">${esc(hi)}</p>
  ${lines.map((l) => `<p style="${P}">${esc(l)}</p>`).join('\n  ')}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}</p>
</div>`
  return sendEmail({ to: input.to, subject: `${input.className} was cancelled, and you’ll be refunded`, html, text })
}

/** "Your 1 seat is" / "Your other 2 seats are". */
function seatCount(n: number, lead: string): string {
  return `${lead} ${n === 1 ? '1 seat is' : `${n} seats are`}`
}

export async function sendRefundEmail(input: {
  to: string
  givenName: string
  className: string
  cents: number
  /** the card's last four digits when we know them */
  last4?: string
  /** true when the refund left them booked */
  keptSeat: boolean
  /** A class cancel (final review I10): how many seats this cancelled, and how many of the booking are still booked. */
  seats?: { cancelled: number; stillBooked: number }
  /**
   * A party refund: the host's own wording ("for your party on Saturday,
   * November 14"), never the surname label used on /admin. `className` is
   * then unused. `startIso` null → "for your party."
   */
  party?: { startIso: string | null }
  /**
   * A refund of a duplicate payment, never worded as a cancellation:
   * 'changed-party' (an earlier checkout they changed and started again), 'unmatched-party'
   * (a party payment we couldn't match to a booking), 'class-twice' (charged
   * twice for a class booking that stays as it is), 'class-no-seats' (a class
   * payment that came through after its last seats were taken: not booked).
   */
  duplicate?: 'changed-party' | 'unmatched-party' | 'class-twice' | 'class-no-seats'
}): Promise<{ sent: boolean }> {
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  const amount = formatMoney(input.cents)
  const card = input.last4 ? `the card ending in ${input.last4}` : 'your card'
  const hi = input.givenName ? `Hi ${input.givenName},` : 'Hi,'
  const partyDay = input.party?.startIso && !Number.isNaN(Date.parse(input.party.startIso))
    ? new Date(input.party.startIso).toLocaleDateString('en-US', { timeZone: 'America/Chicago', weekday: 'long', month: 'long', day: 'numeric' })
    : null
  const ask = phone ? [`Questions? Text us at ${phone}.`] : []
  const lines = input.duplicate === 'changed-party'
    ? [`We refunded ${amount} to ${card} for an earlier party checkout you changed and started again.`, 'If you finished booking after that, your party is still booked.', ...ask]
    : input.duplicate === 'unmatched-party'
      ? [`We refunded ${amount} to ${card} for a party payment we couldn’t match to a booking.`, ...ask]
      : input.duplicate === 'class-twice'
        ? [`You were charged twice for ${input.className}. We refunded the extra ${amount} to ${card}.`, 'Your booking hasn’t changed.', ...ask]
        : input.duplicate === 'class-no-seats'
          ? [`Your payment for ${input.className} came through after its last seats were taken, so you aren’t booked. We refunded the full ${amount} to ${card}.`, 'We hope to see you at another class soon.', ...ask]
        : input.party
    ? [
      `We refunded ${amount} to ${card} for your party${partyDay ? ` on ${partyDay}` : ''}.`,
      input.keptSeat ? 'Your party is still booked, so we will see you then.' : 'We hope to craft with you again soon.',
      ...(phone ? [`Questions? Text us at ${phone}.`] : []),
    ]
    : [
      `We refunded ${amount} to ${card} for ${input.className}.`,
      ...(input.seats && input.seats.cancelled > 0
        ? [input.seats.stillBooked > 0
          ? `${seatCount(input.seats.cancelled, 'Your')} cancelled. ${seatCount(input.seats.stillBooked, 'Your other')} still booked, so we’ll see you there.`
          : `${seatCount(input.seats.cancelled, 'Your')} cancelled. We hope to see you at another class soon.`]
        : [input.keptSeat ? 'You’re still booked, so we’ll see you there.' : 'We hope to see you at another class soon.']),
      ...(phone ? [`Questions? Text us at ${phone}.`] : []),
    ]
  const text = [hi, ``, ...lines.flatMap((l) => [l, ``]), `Hometown Studio · ${address}`].join('\n')
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 10px;font-size:15px;color:#3d3630;line-height:1.55'
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 12px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <p style="${P}">${esc(hi)}</p>
  ${lines.map((l) => `<p style="${P}">${esc(l)}</p>`).join('\n  ')}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}</p>
</div>`
  return sendEmail({ to: input.to, subject: `Your refund from Hometown Studio`, html, text })
}

/** The plain, short shell the party payment emails share (no colons, no timelines). */
function partyMoneyEmail(input: {
  to: string; subject: string; givenName: string; lines: string[]
  button?: { label: string; url: string }; link?: { label: string; url: string }
  /** closing lines; default "Questions? Text us at …" (customers) */
  tail?: string[]
}): Promise<{ sent: boolean }> {
  const address = '525 Hughes Rd, Suite F, Madison, AL 35758'
  const phone = siteConfig.contactPhone
  const hi = input.givenName ? `Hi ${input.givenName},` : 'Hi,'
  const tail = input.tail ?? (phone ? [`Questions? Text us at ${phone}.`] : [])
  const text = [
    hi, ``,
    ...input.lines.flatMap((l) => [l, ``]),
    ...(input.button ? [`${input.button.label}  ${input.button.url}`, ``] : []),
    ...(input.link ? [`${input.link.label}  ${input.link.url}`, ``] : []),
    ...tail.flatMap((l) => [l, ``]),
    `Hometown Studio · ${address}`,
  ].join('\n')
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const P = 'margin:0 0 10px;font-size:15px;color:#3d3630;line-height:1.55'
  const html = `
<div style="max-width:560px;margin:0 auto;padding:8px 4px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <p style="margin:0 0 12px;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#7a4a2e;font-weight:700;">Hometown Studio</p>
  <p style="${P}">${esc(hi)}</p>
  ${input.lines.map((l) => `<p style="${P}">${esc(l)}</p>`).join('\n  ')}
  ${input.button ? `<p style="margin:18px 0;"><a href="${esc(input.button.url)}" style="display:inline-block;background:#7a4a2e;color:#fff;text-decoration:none;font-weight:700;font-size:16px;padding:12px 22px;border-radius:999px;">${esc(input.button.label)}</a></p>` : ''}
  ${input.link ? `<p style="${P}"><a href="${esc(input.link.url)}" style="color:#7a4a2e;">${esc(input.link.label)}</a></p>` : ''}
  ${tail.map((l) => `<p style="${P}">${esc(l)}</p>`).join('\n  ')}
  <hr style="border:none;border-top:1px solid #e8e0d8;margin:20px 0 10px;" />
  <p style="margin:0;font-size:12px;color:#6f635b;">Hometown Studio &middot; ${esc(address)}</p>
</div>`
  return sendEmail({ to: input.to, subject: input.subject, html, text })
}

/**
 * The payment link for a party an owner booked (or extras added later).
 * DRAFT copy for Kaden. `whenLabel` reads like "Sat, Nov 8 at 1:30 PM".
 */
export async function sendPartyPaymentLinkEmail(input: {
  to: string; givenName: string; whenLabel: string; dueCents: number; payUrl: string
  /** the party is already paid for and only extras added since are due */
  extrasOnly?: boolean
  /** what the money is for: "the studio fee", "the studio fee and Goodie bags", "Goodie bags" (never crafts, D1) */
  what?: string
  /** a private event from a quote: its time is booked and its crafts are in the package */
  privateEvent?: boolean
}): Promise<{ sent: boolean }> {
  const amount = formatMoney(input.dueCents)
  const what = input.what || (input.extrasOnly ? 'the extras' : 'the studio fee')
  if (input.privateEvent) {
    return partyMoneyEmail({
      to: input.to,
      subject: 'Pay for your private event',
      givenName: input.givenName,
      lines: [`Your private event on ${input.whenLabel} has ${amount} still due.`, `Pay ${amount} here.`],
      button: { label: `Pay ${amount}`, url: input.payUrl },
    })
  }
  return partyMoneyEmail({
    to: input.to,
    subject: input.extrasOnly ? 'Pay for the extras on your party' : 'Pay the studio fee for your party',
    givenName: input.givenName,
    lines: input.extrasOnly
      ? [
          `We added ${what} to your party on ${input.whenLabel}.`,
          `Pay ${amount} here for ${what}.`,
          'Crafts are paid at the studio for whoever comes.',
        ]
      : [
          `Your party on ${input.whenLabel} is held for you.`,
          `Pay ${amount} for ${what} here to finish booking.`,
          'Crafts are paid at the studio for whoever comes.',
        ],
    button: { label: `Pay ${amount}`, url: input.payUrl },
  })
}

/** Thanks for a payment from the link (extras, or anything after the confirmation). DRAFT copy for Kaden. */
export async function sendPartyPaidEmail(input: {
  to: string; givenName: string; whenLabel: string; paidCents: number; receiptUrl: string | null; stillDueCents?: number
  /** what it paid for: "the studio fee", "Goodie bags" (never crafts, D1) */
  what?: string
  /** a private event from a quote: crafts are in the package, so no crafts line */
  privateEvent?: boolean
}): Promise<{ sent: boolean }> {
  const lines = input.privateEvent ? [
    `Thank you! We got your ${formatMoney(input.paidCents)} payment. Your private event is on ${input.whenLabel}.`,
    input.stillDueCents && input.stillDueCents > 0
      ? `There is still ${formatMoney(input.stillDueCents)} to pay.`
      : 'Nothing else is due before your event.',
  ] : [
    `Thank you! We got your ${formatMoney(input.paidCents)} payment${input.what ? ` for ${input.what}` : ''}. Your party is on ${input.whenLabel}.`,
    input.stillDueCents && input.stillDueCents > 0
      ? `There is still ${formatMoney(input.stillDueCents)} to pay for extras added since.`
      : 'Nothing else is due before your party.',
    'Crafts are paid at the studio for whoever comes.',
  ]
  return partyMoneyEmail({
    to: input.to,
    subject: 'We got your payment',
    givenName: input.givenName,
    lines,
    ...(input.receiptUrl ? { link: { label: 'See your receipt', url: input.receiptUrl } } : {}),
  })
}

/**
 * Tells a team member an owner put them on a class or party, or took them
 * off (stage 3, OWNER-2). DRAFT copy for Kaden. The lines come ready-made
 * from src/lib/staffing/notify.ts so the email and the text say the same.
 */
export async function sendShiftEmail(input: {
  to: string; givenName: string; subject: string; lines: string[]; shiftsUrl: string
}): Promise<{ sent: boolean }> {
  return partyMoneyEmail({
    to: input.to,
    subject: input.subject,
    givenName: input.givenName,
    lines: input.lines,
    button: { label: 'See my shifts', url: input.shiftsUrl },
    tail: [],
  })
}

// ── Stage 4: the class waitlist (DRAFT copy for Kaden) ────────────────────────

/** "You're on the waitlist": what happens next, and the link to leave. */
export async function sendWaitlistJoinedEmail(input: {
  to: string; givenName: string; className: string; whenLabel: string; seatsLabel: string; maxCents: number; last4: string; leaveUrl: string; closesLabel: string
}): Promise<{ sent: boolean }> {
  return partyMoneyEmail({
    to: input.to,
    subject: `You're on the waitlist for ${input.className.replace(/[\r\n]+/g, ' ')}`,
    givenName: input.givenName,
    lines: [
      `You’re on the waitlist for ${input.className} on ${input.whenLabel}, ${input.seatsLabel}.`,
      `We’ll add you and charge your card ending ${input.last4} if a spot opens before ${input.closesLabel}. It’s never more than ${formatMoney(input.maxCents)}. We’ll text and email you when it happens.`,
      'If no spot opens, nothing is charged and your card comes off.',
    ],
    link: { label: 'Leave the waitlist', url: input.leaveUrl },
  })
}

/**
 * The money line every waitlist goodbye ends with. I6: it says the card is no
 * longer saved only once Square has taken it off file.
 */
export function waitlistCardLine(cardOff: boolean): string {
  return cardOff ? 'Nothing was charged, and your card is no longer saved with us.' : 'Nothing was charged, and we’re taking your card off file.'
}

/** "You're off the waitlist": they left, or an owner took them off. */
export async function sendWaitlistOffEmail(input: {
  to: string; givenName: string; className: string; whenLabel: string; byStudio: boolean; cardOff?: boolean
}): Promise<{ sent: boolean }> {
  return partyMoneyEmail({
    to: input.to,
    subject: 'You’re off the waitlist',
    givenName: input.givenName,
    lines: [
      input.byStudio
        ? `We took you off the waitlist for ${input.className} on ${input.whenLabel}.`
        : `You’re off the waitlist for ${input.className} on ${input.whenLabel}.`,
      waitlistCardLine(input.cardOff !== false),
      'We hope to see you at another class soon.',
    ],
  })
}

/**
 * The waitlist couldn't add them: the card didn't go through (`declined`), the
 * waitlist closed before a spot opened (`closed`), the price went up past
 * what they agreed to (`price`), or what they picked isn't sold any more
 * (`gone`, M1). Nothing was charged; the card comes off file.
 */
export async function sendWaitlistMissedEmail(input: {
  to: string; givenName: string; className: string; whenLabel: string; why: 'declined' | 'closed' | 'closed-open' | 'price' | 'gone'; last4: string; classUrl: string; cardOff?: boolean
}): Promise<{ sent: boolean }> {
  const first = input.why === 'closed-open'
    // N6: a spot WAS free when the waitlist closed (overnight, when no card is charged, or online booking paused).
    ? `A spot opened in ${input.className} on ${input.whenLabel}, but we couldn’t add you before the waitlist closed, so nothing was charged. The spot may still be open, and you can book it on our site.`
    : input.why === 'declined'
    ? `A spot opened in ${input.className} on ${input.whenLabel}, but your card ending ${input.last4} didn’t go through, so it went to the next person.`
    : input.why === 'price'
      ? `A spot opened in ${input.className} on ${input.whenLabel}, but the price is now higher than when you joined, so we didn’t charge you.`
      : input.why === 'gone'
        ? `A spot opened in ${input.className} on ${input.whenLabel}, but what you picked isn’t offered any more, so we didn’t charge you.`
        : `No spot opened in ${input.className} on ${input.whenLabel} before the waitlist closed.`
  return partyMoneyEmail({
    to: input.to,
    subject: input.why === 'closed' || input.why === 'closed-open' ? 'The waitlist has closed' : 'We couldn’t add you to the class',
    givenName: input.givenName,
    lines: [
      first,
      waitlistCardLine(input.cardOff !== false),
      input.why === 'closed' ? 'We hope to see you at another class soon.' : input.why === 'closed-open' ? 'We hope to see you there.' : 'You can book or join the waitlist again on our site.',
    ],
    link: { label: input.why === 'closed' ? 'See our classes' : 'Open the class', url: input.classUrl },
  })
}
