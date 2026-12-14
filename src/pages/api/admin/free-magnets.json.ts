import type { APIRoute } from 'astro'
import { adminActor, adminAuthorized } from '@lib/admin-auth'
import { recordAudit } from '@lib/audit'
import { createLogger } from '@lib/logger'
import { shopConfig } from '@config/shop.config'
import { isValidCodeSets, listFreeCodes, makeFreeCode, normalizeFreeCode, turnOffFreeCode } from '@lib/free-magnet-codes'

export const prerender = false
const logger = createLogger('api:admin:free-magnets')
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

/**
 * More › Free photo magnets, owners only.
 * GET: every code, newest first.
 * POST { action: 'make', sets, note }: a new one-use code. { action: 'off', code }: turn an unused one off.
 * Both are in the audit log.
 */
export const GET: APIRoute = async ({ request }) => {
  if (!(await adminAuthorized(request))) return json(401, { error: 'Sign in first.' })
  try {
    return json(200, { data: { codes: await listFreeCodes(), setSize: shopConfig.magnets.setSize } })
  } catch (e) {
    logger.error('Free codes read failed', { error: e instanceof Error ? e.message : String(e) })
    return json(503, { error: 'The codes couldn’t be loaded. Try again.' })
  }
}

export const POST: APIRoute = async ({ request }) => {
  if (!(await adminAuthorized(request))) return json(401, { error: 'Sign in first.' })
  const body = await request.json().catch(() => null)
  const by = await adminActor(request)
  try {
    if (body?.action === 'make') {
      if (!isValidCodeSets(body.sets)) return json(400, { error: 'Pick how many magnets.' })
      const made = await makeFreeCode(body.sets, typeof body.note === 'string' ? body.note : '', by)
      await recordAudit({ by: { ...by, role: 'owner' }, action: 'free-magnets.make', target: { kind: 'free-magnet-code', id: made.code, label: made.note || `Code ${made.code}` }, details: { sets: made.sets } })
      return json(200, { data: { code: made } })
    }
    if (body?.action === 'off') {
      const code = normalizeFreeCode(body.code)
      const cur = code ? await turnOffFreeCode(code) : null
      if (!cur) return json(404, { error: 'That code is gone. Reload the list.' })
      if (cur.used) return json(409, { error: 'That code was already used.', data: { code: cur } })
      await recordAudit({ by: { ...by, role: 'owner' }, action: 'free-magnets.off', target: { kind: 'free-magnet-code', id: cur.code, label: cur.note || `Code ${cur.code}` }, details: {} })
      return json(200, { data: { code: cur } })
    }
    return json(400, { error: 'Reload the page and try again.' })
  } catch (e) {
    logger.error('Free code save failed', { error: e instanceof Error ? e.message : String(e) })
    return json(503, { error: 'Didn’t save. Try again.' })
  }
}
