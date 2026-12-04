/**
 * Send a newsletter ourselves (Kaden, 4 Dec 2026), not through Square Marketing.
 *
 *   npx tsx scripts/send-newsletter.ts --html scripts/newsletters/2026-12.html --subject "…"            # dry run: who would get it
 *   npx tsx scripts/send-newsletter.ts --html … --subject "…" --to you@example.com --send             # one test copy
 *   npx tsx scripts/send-newsletter.ts --html … --subject "…" --all --send                            # everyone
 *
 * Who gets it: every Square customer with an email, minus anyone Square marks
 * unsubscribed and anyone in our `newsletter-unsubscribes` store (the
 * unsubscribe page writes there). Each copy gets its own signed unsubscribe
 * link ({{UNSUBSCRIBE_URL}} in the HTML) and the List-Unsubscribe headers that
 * give Gmail and Apple Mail their one-click "Unsubscribe" button.
 *
 * Sends from contact@ourhometownstudio.com through the Workspace account in
 * .env (GMAIL_USER / GMAIL_APP_PASSWORD), one every 1.5 seconds. The signing
 * secret is read from Netlify (production), never printed.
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
const htmlPath = arg('--html')
const subject = arg('--subject')
if (!htmlPath || !subject) throw new Error('Pass --html and --subject')
if (SEND && !TO && !ALL) throw new Error('With --send, pass --to <address> for a test or --all for everyone')

const env = Object.fromEntries(readFileSync('.env', 'utf8').split('\n').filter((l) => l.includes('=') && !l.startsWith('#'))
  .map((l) => { const i = l.indexOf('='); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')] }))

const ORIGIN = 'https://ourhometownstudio.com'
const FROM = '"Hometown Studio" <contact@ourhometownstudio.com>'
const secret = execFileSync('netlify', ['env:get', 'LOOKUP_SIGNING_SECRET', '--context', 'production'], { encoding: 'utf8' }).trim()
if (secret.length < 32) throw new Error('Could not read the signing secret from Netlify')

const template = readFileSync(htmlPath, 'utf8')
if (!template.includes('{{UNSUBSCRIBE_URL}}')) throw new Error('The HTML has no {{UNSUBSCRIBE_URL}} link')

async function recipients(): Promise<string[]> {
  const square = new SquareClient({ token: env.SQUARE_ACCESS_TOKEN, environment: env.SQUARE_ENVIRONMENT === 'production' ? SquareEnvironment.Production : SquareEnvironment.Sandbox })
  const emails = new Set<string>()
  let squareOptOut = 0
  // customers.list sends an empty sort_field Square refuses (SDK quirk): page through search instead.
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

const list = TO ? [normEmail(TO)] : await recipients()
if (!SEND) {
  console.log('Dry run, nothing sent. Recipients:', list.length)
  process.exit(0)
}

const transport = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: env.GMAIL_USER, pass: env.GMAIL_APP_PASSWORD } })
const log = `scripts/newsletters/sent-${new Date().toISOString().slice(0, 10)}.log`
let sent = 0
for (const to of list) {
  const unsub = unsubscribeUrl(to, ORIGIN, secret)
  const oneClick = `${ORIGIN}/api/newsletter/unsubscribe?${new URL(unsub).searchParams.toString()}`
  const html = template.replaceAll('{{UNSUBSCRIBE_URL}}', unsub)
  try {
    await transport.sendMail({
      from: FROM, to, subject, html,
      text: `${subject}\n\nOpen this email in an app that shows pictures to see it.\n\nUnsubscribe: ${unsub}`,
      headers: { 'List-Unsubscribe': `<${oneClick}>, <mailto:contact@ourhometownstudio.com?subject=unsubscribe>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    })
    sent++
    appendFileSync(log, `${new Date().toISOString()} sent ${emailKey(to).slice(0, 12)}\n`)
  } catch (err) {
    console.error('Failed for one address:', err instanceof Error ? err.message : String(err))
    appendFileSync(log, `${new Date().toISOString()} FAILED ${emailKey(to).slice(0, 12)}\n`)
  }
  if (list.length > 1) await new Promise((r) => setTimeout(r, 1500))
}
console.log(`Sent ${sent} of ${list.length}.`)
