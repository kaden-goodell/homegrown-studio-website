// netlify/functions/gift-card-sends.ts
import type { Config, Context } from '@netlify/functions'
import { createHmac } from 'node:crypto'

/** 8 AM Central (14:00 UTC in winter, 7 AM in summer): gift cards dated today go out. */
export const config: Config = { schedule: '0 14 * * *' }

export default async (_req: Request, context: Context) => {
  const site = (context?.site?.url ?? process.env.URL ?? '').replace(/\/$/, '')
  const secret = process.env.LOOKUP_SIGNING_SECRET
  if (!site || !secret) return new Response('not configured', { status: 500 })
  const key = createHmac('sha256', secret).update('job:gift-card-sends').digest('hex')
  const res = await fetch(`${site}/api/jobs/gift-card-sends.json`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-job-key': key }, body: '{}' })
  return new Response(await res.text(), { status: res.status })
}
