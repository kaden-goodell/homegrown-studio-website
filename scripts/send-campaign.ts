/**
 * Send a marketing email with tracking that can't be forgotten (Dec 2026).
 *
 *   npx tsx scripts/send-campaign.ts --html scripts/campaigns/review-ask-2026-12.html --subject "…" --campaign review-ask-2026-12               # dry run
 *   npx tsx scripts/send-campaign.ts … --to you@example.com --send     # one test copy
 *   npx tsx scripts/send-campaign.ts … --all --send                    # everyone (same list as send-newsletter.ts)
 *   npx tsx scripts/send-campaign.ts … --list people.txt --send        # one address per line (keep it outside the repo)
 *
 * Refuses to send unless every ourhometownstudio.com link carries
 * utm_campaign=<campaign>, and the HTML has {{OPEN_PIXEL_URL}} (filled per
 * person with /api/newsletter/open.gif?c=<campaign>&r=<12-hex id>; never the
 * address) and {{UNSUBSCRIBE_URL}}. Each copy gets its own unsubscribe link
 * and one-click headers. Sends from contact@ through the Workspace account in
 * .env, one every 1.5 seconds; a log of who got it (12-hex ids) is kept so a
 * paused send resumes with --skip-sent <log>.
 */
import { readFileSync, appendFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { SquareClient, SquareEnvironment } from 'square'
import nodemailer from 'nodemailer'
import { unsubscribeUrl, emailKey, normEmail } from '../src/lib/newsletter'

const args = process.argv.slice(2)
const arg = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const SEND = args.includes('--send')
const ALL = args.includes('--all')
const TO = arg('--to')
const LIST = arg('--list')
const htmlPath = arg('--html')
const subject = arg('--subject')
const campaign = arg('--campaign')
if (!htmlPath || !subject || !campaign) throw new Error('Pass --html, --subject and --campaign')
if (!/^[a-z0-9-]{1,40}$/.test(campaign)) throw new Error('--campaign: lowercase letters, digits and dashes')
if (SEND && !TO && !ALL && !LIST) throw new Error('With --send, pass --to <address> for a test, --list <file>, or --all for everyone')

const ORIGIN = 'https://ourhometownstudio.com'
const FROM = '"Hometown Studio" <contact@ourhometownstudio.com>'
const template = readFileSync(htmlPath, 'utf8')

// Tracking check: before anything else, even a dry run.
const problems: string[] = []
if (!template.includes('{{UNSUBSCRIBE_URL}}')) problems.push('no {{UNSUBSCRIBE_URL}} link')
if (!template.includes('{{OPEN_PIXEL_URL}}')) problems.push('no {{OPEN_PIXEL_URL}} open pixel')
const links = [...template.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll('&amp;', '&'))
for (const href of links) {
  if (href.startsWith('{{') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('sms:')) continue
  const u = new URL(href)
  if (u.hostname !== 'ourhometownstudio.com') { problems.push(`link off our site (no tracking possible): ${href}`); continue }
  if (u.searchParams.get('utm_campaign') !== campaign || !u.searchParams.get('utm_source') || !u.searchParams.get('utm_medium') || !u.searchParams.get('utm_content')) problems.push(`untagged link: ${href}`)
}
if (problems.length) { console.error('NOT SENDING. Tracking problems:\n  ' + problems.join('\n  ')); process.exit(1) }
console.log(`Tracking OK: ${links.filter((h) => !h.startsWith('{{')).length} links tagged utm_campaign=${campaign}, open pixel in, unsubscribe in.`)

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))
const secret = execFileSync('netlify', ['env:get', 'LOOKUP_SIGNING_SECRET', '--context', 'production'], { encoding: 'utf8' }).trim()
if (secret.length < 32) throw new Error('Could not read the signing secret from Netlify')

async function recipients(): Promise<string[]> {
  const square = new SquareClient({ token: env.SQUARE_ACCESS_TOKEN, environment: env.SQUARE_ENVIRONMENT === 'production' ? SquareEnvironment.Production : SquareEnvironment.Sandbox })
  const emails = new Set<string>()
  let squareOptOut = 0
  let cursor: string | undefined
  do {
    const page: any = await square.customers.search({ limit: BigInt(100), ...(cursor ? { cursor } : {}) })
    for (const c of page.customers ?? []) {
      if (!c.emailAddress) continue
      if (c.preferences?.emailUnsubscribed) { squareOptOut++; continue }
      emails.add(normEmail(c.emailAddress))
    }
    cursor = page.cursor
  } while (cursor)
  const listed = JSON.parse(execFileSync('netlify', ['blobs:list', 'newsletter-unsubscribes', '--json'], { encoding: 'utf8' }))
  const optedOut = new Set<string>((listed.blobs ?? []).map((b: any) => b.key))
  const out = [...emails].filter((e) => !optedOut.has(emailKey(e))).sort()
  console.log(`Square emails: ${emails.size + squareOptOut} · unsubscribed in Square: ${squareOptOut} · unsubscribed here: ${emails.size - out.length} · will send: ${out.length}`)
  return out
}

const skipLog = arg('--skip-sent')
const alreadySent = new Set<string>(skipLog ? readFileSync(skipLog, 'utf8').split('\n').filter((l) => l.includes(' sent ')).map((l) => l.trim().split(' ').pop()!) : [])
async function fromFile(path: string): Promise<string[]> {
  const listed = JSON.parse(execFileSync('netlify', ['blobs:list', 'newsletter-unsubscribes', '--json'], { encoding: 'utf8' }))
  const optedOut = new Set<string>((listed.blobs ?? []).map((b: any) => b.key))
  const all = [...new Set(readFileSync(path, 'utf8').split('\n').map((l) => normEmail(l)).filter((e) => e.includes('@')))]
  const out = all.filter((e) => !optedOut.has(emailKey(e)))
  console.log(`In the file: ${all.length} · unsubscribed: ${all.length - out.length} · will send: ${out.length}`)
  return out
}

const list = (TO ? [normEmail(TO)] : LIST ? await fromFile(LIST) : await recipients()).filter((e) => !alreadySent.has(emailKey(e).slice(0, 12)))
if (!SEND) { console.log('Dry run, nothing sent. Recipients:', list.length); process.exit(0) }

const transport = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } })
const log = `scripts/campaigns/sent-${campaign}${TO ? '-test' : ''}.log`
let sent = 0
for (const to of list) {
  const id = emailKey(to).slice(0, 12)
  const unsub = unsubscribeUrl(to, ORIGIN, secret)
  const oneClick = `${ORIGIN}/api/newsletter/unsubscribe?${new URL(unsub).searchParams.toString()}`
  const pixel = `${ORIGIN}/api/newsletter/open.gif?c=${campaign}&r=${id}`
  const html = template.replaceAll('{{UNSUBSCRIBE_URL}}', unsub).replaceAll('{{OPEN_PIXEL_URL}}', pixel)
  try {
    await transport.sendMail({
      from: FROM, to, subject, html,
      text: `${subject}\n\nOpen this email in an app that shows pictures to see it.\n\nUnsubscribe: ${unsub}`,
      headers: { 'List-Unsubscribe': `<${oneClick}>, <mailto:contact@ourhometownstudio.com?subject=unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    })
    sent++
    appendFileSync(log, `${new Date().toISOString()} sent ${id}\n`)
  } catch (err) {
    console.error('Failed for one address:', err instanceof Error ? err.message : String(err))
    appendFileSync(log, `${new Date().toISOString()} FAILED ${id}\n`)
  }
  if (list.length > 1) await new Promise((r) => setTimeout(r, 1500))
}
console.log(`Sent ${sent} of ${list.length}.`)
