import { adminClient, failureResponse, jsonResponse, preflight, requireAppSession, sha256 } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const user = await requireAppSession(req, admin)
    const body = await req.json()
    const token = String(body.token ?? '')
    const deviceToken = String(body.deviceToken ?? '')
    if (!/^[a-f0-9]{64,128}$/i.test(token) || !/^[a-f0-9]{64}$/i.test(deviceToken)) return jsonResponse({ error: 'INVALID_INPUT' }, 400)

    const { data, error } = await admin.rpc('redeem_program_invite', { p_user_id: user.userId, p_token: token, p_device_hash: deviceToken })
    if (error) {
      const message = error.message || 'REDEEM_FAILED'
      if (message.includes('INVITE_NOT_FOUND') || message.includes('INVITE_ALREADY_USED') || message.includes('INVITE_REVOKED') || message.includes('INVITE_EXPIRED')) return jsonResponse({ error: message }, 410)
      if (message.includes('DEVICE_LIMIT_REACHED')) return jsonResponse({ error: message, deviceLimit: 0 }, 403)
      if (message.includes('INVITE_INVALID')) return jsonResponse({ error: 'INVITE_INVALID' }, 410)
      if (/^(ACCESS_DISABLED|ACCESS_EXPIRED|TRAINER_LINK_INVALID|OWNER_CHAIN_INVALID)/.test(message)) return jsonResponse({ error: message.split(/\s/)[0] }, 403)
      return jsonResponse({ error: 'REDEEM_FAILED' }, 403)
    }
    return jsonResponse(data)
  } catch (error) {
    return failureResponse(error, 'REDEEM_FAILED')
  }
})
