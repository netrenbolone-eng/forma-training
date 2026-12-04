import { adminClient, jsonResponse, preflight, requireAppSession, logAdminAction } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    if (!['owner', 'user'].includes(session.role)) return jsonResponse({ error: 'ROLE_NOT_ALLOWED' }, 403)
    const body = await req.json()
    const linkId = String(body.linkId ?? '')
    if (!linkId) return jsonResponse({ error: 'LINK_ID_REQUIRED' }, 400)
    const { data: target, error: targetError } = await admin.from('access_links').select('id,role,owner_id,user_id,active').eq('id', linkId).single()
    if (targetError || !target) return jsonResponse({ error: 'LINK_NOT_FOUND' }, 404)

    let manageable = target.owner_id === session.linkId
    if (session.role === 'owner' && !manageable && target.owner_id) {
      const { data: parent } = await admin.from('access_links').select('owner_id,role').eq('id', target.owner_id).maybeSingle()
      manageable = parent?.owner_id === session.linkId && parent?.role === 'user'
    }
    if (!manageable || (session.role === 'user' && target.role !== 'client')) return jsonResponse({ error: 'FORBIDDEN' }, 403)

    const update: Record<string, unknown> = {}
    const details: Record<string, unknown> = {}
    if (typeof body.active === 'boolean') {
      update.active = body.active
      details.active = body.active
    }
    if (body.paidUntil) {
      const date = new Date(`${String(body.paidUntil).slice(0, 10)}T23:59:59.000Z`)
      if (Number.isNaN(date.getTime())) return jsonResponse({ error: 'INVALID_DATE' }, 400)
      update.paid_until = date.toISOString()
      details.paid_until = date.toISOString()
    }
    if (body.deviceLimit !== undefined) {
      const requestedLimit = Number(body.deviceLimit)
      if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 20) return jsonResponse({ error: 'INVALID_DEVICE_LIMIT' }, 400)
      update.device_limit = requestedLimit
      details.device_limit = requestedLimit
    }
    if (!Object.keys(update).length) return jsonResponse({ error: 'NOTHING_TO_UPDATE' }, 400)
    const { error } = await admin.from('access_links').update(update).eq('id', linkId)
    if (error) throw error

    await logAdminAction(admin, session.userId, 'LINK_STATUS_UPDATE', target.user_id ?? null, {
      link_id: linkId,
      role: target.role,
      ...details,
    })

    return jsonResponse({ ok: true })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'UPDATE_FAILED' }, 403)
  }
})