import { adminClient, getBearerUser, jsonResponse, preflight, sha256 } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  const admin = adminClient()
  try {
    const user = await getBearerUser(req, admin)
    const body = await req.json()
    const token = String(body.token ?? '')
    const deviceToken = String(body.deviceToken ?? '')
    if (!/^[a-f0-9]{64,128}$/i.test(token) || !/^[a-f0-9]{64}$/i.test(deviceToken)) return jsonResponse({ error: 'INVALID_INPUT' }, 400)

    const tokenHash = await sha256(token)
    const { data: link, error } = await admin.from('access_links').select('id,role,owner_id,active,paid_until,device_limit').eq('token_hash', tokenHash).maybeSingle()
    if (error || !link) return jsonResponse({ error: 'LINK_NOT_FOUND' }, 404)

    let current = link
    let depth = 0
    const now = Date.now()
    while (current && depth < 8) {
      if (!current.active) return jsonResponse({ error: 'ACCESS_DISABLED' }, 403)
      if (current.paid_until && new Date(current.paid_until).getTime() <= now) return jsonResponse({ error: 'ACCESS_EXPIRED' }, 403)
      if (!current.owner_id) break
      const { data: parent, error: parentError } = await admin.from('access_links').select('id,role,owner_id,active,paid_until,device_limit').eq('id', current.owner_id).single()
      if (parentError || !parent) return jsonResponse({ error: 'PARENT_LINK_MISSING' }, 403)
      current = parent
      depth += 1
    }
    if (!current || current.role !== 'owner' || depth >= 8) return jsonResponse({ error: 'INVALID_LINK_HIERARCHY' }, 403)

    const deviceHash = await sha256(deviceToken)
    const { data: registeredDevice, error: registerError } = await admin.rpc('register_access_device', {
      p_link_id: link.id,
      p_user_id: user.id,
      p_device_hash: deviceHash,
    })
    if (registerError) {
      if (registerError.message.includes('DEVICE_LIMIT_REACHED')) return jsonResponse({ error: 'DEVICE_LIMIT_REACHED', deviceLimit: link.device_limit }, 403)
      return jsonResponse({ error: 'DEVICE_REGISTER_FAILED' }, 500)
    }
    const deviceId = Array.isArray(registeredDevice) ? registeredDevice[0]?.device_id : registeredDevice?.device_id
    if (!deviceId) return jsonResponse({ error: 'DEVICE_REGISTER_FAILED' }, 500)

    const { error: sessionError } = await admin.from('app_sessions').upsert({ user_id: user.id, access_link_id: link.id, device_id: deviceId, last_seen_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (sessionError) return jsonResponse({ error: 'SESSION_REGISTER_FAILED' }, 500)
    return jsonResponse({ role: link.role, accessLinkId: link.id, paidUntil: link.paid_until })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'REDEEM_FAILED' }, 401)
  }
})
