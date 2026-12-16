import type { APIRoute } from 'astro'
import { adminActor, adminAuthorized } from '@lib/admin-auth'
import { recordAudit } from '@lib/audit'
import { paymentBypassEnabled } from '@lib/dev-flags'
import { listFeedback, approveFeedback, declineFeedback, defaultGiftDeps } from '@lib/review-feedback'

export const prerender = false
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * GET: every /review note, newest first. POST { id, action: 'send-card' | 'no-card' }
 * on a held note: send the $20 card (minted and emailed exactly as the
 * automatic one) or decide no card. Owners only.
 */
export const GET: APIRoute = async ({ request }) => {
  if (!(await adminAuthorized(request))) return json(401, { error: 'Sign in first.' })
  return json(200, { data: { feedback: await listFeedback() } })
}

export const POST: APIRoute = async ({ request }) => {
  if (!(await adminAuthorized(request))) return json(401, { error: 'Sign in first.' })
  const body = await request.json().catch(() => ({}))
  const id = String(body?.id ?? '')
  const result = body?.action === 'send-card'
    ? await approveFeedback(id, defaultGiftDeps({ simulated: paymentBypassEnabled(request), now: new Date() }))
    : body?.action === 'no-card'
      ? await declineFeedback(id)
      : null
  if (!result) return json(400, { error: 'Unknown action.' })
  if (!result.ok) return json(result.status, { error: result.error, ...(result.record ? { data: { feedback: result.record } } : {}) })
  const by = await adminActor(request)
  await recordAudit({ by: { ...by, role: 'owner' }, action: body.action === 'send-card' ? 'feedback.send-card' : 'feedback.no-card', target: { kind: 'feedback', id, label: result.record.name || 'Review note' } }).catch(() => undefined)
  return json(200, { data: { feedback: result.record } })
}
