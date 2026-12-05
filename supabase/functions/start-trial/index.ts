import { adminClient, getBearerUser, jsonResponse, preflight, randomToken, sha256 } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)

  try {
    const admin = adminClient()
    const user = await getBearerUser(req, admin)
    if (user.is_anonymous) {
      return jsonResponse({ error: 'ANONYMOUS_TRIAL_NOT_ALLOWED' }, 403)
    }
    const body = await req.json()
    const deviceToken = String(body.deviceToken ?? '')
    if (!/^[a-f0-9]{64}$/i.test(deviceToken)) return jsonResponse({ error: 'INVALID_DEVICE_TOKEN' }, 400)

    let ownerId = Deno.env.get('TRIAL_OWNER_LINK_ID') ?? ''
    if (!ownerId) {
      const { data: rootOwner, error: ownerError } = await admin.from('access_links')
        .select('id')
        .eq('role', 'owner')
        .is('owner_id', null)
        .maybeSingle()
      if (ownerError) throw ownerError
      ownerId = rootOwner?.id ?? ''
    }
    if (!/^[0-9a-f-]{36}$/i.test(ownerId)) return jsonResponse({ error: 'TRIAL_NOT_CONFIGURED' }, 503)

    const trialToken = randomToken(32)
    const { data: trialRows, error: trialError } = await admin.rpc('start_user_trial', {
      p_user_id: user.id,
      p_owner_id: ownerId,
      p_token_hash: await sha256(trialToken),
      p_trial_days: 10,
    })
    if (trialError) throw trialError
    const trial = Array.isArray(trialRows) ? trialRows[0] : trialRows
    if (!trial?.access_link_id || !trial?.trial_until) throw new Error('TRIAL_CREATE_FAILED')
    if (new Date(trial.trial_until).getTime() <= Date.now()) {
      return jsonResponse({ error: 'TRIAL_EXPIRED', trialUntil: trial.trial_until }, 403)
    }

    const { data: registered, error: deviceError } = await admin.rpc('register_access_device', {
      p_link_id: trial.access_link_id,
      p_user_id: user.id,
      p_device_hash: await sha256(deviceToken),
    })
    if (deviceError) throw deviceError
    const deviceId = Array.isArray(registered) ? registered[0]?.device_id : registered?.device_id
    if (!deviceId) throw new Error('DEVICE_REGISTER_FAILED')

    const { error: deactivateError } = await admin.from('app_sessions').update({ is_active: false }).eq('user_id', user.id)
    if (deactivateError) throw deactivateError
    const { error: sessionError } = await admin.from('app_sessions').insert({
      user_id: user.id,
      access_link_id: trial.access_link_id,
      device_id: deviceId,
      last_seen_at: new Date().toISOString(),
      role: 'user',
      is_active: true,
    })
    if (sessionError) throw sessionError

    return jsonResponse({
      role: 'user',
      accessLinkId: trial.access_link_id,
      trialUntil: trial.trial_until,
      trialDays: 10,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'TRIAL_START_FAILED'
    if (message.includes('DEVICE_LIMIT_REACHED')) return jsonResponse({ error: 'DEVICE_LIMIT_REACHED' }, 403)
    if (message.includes('TRIAL_OWNER_UNAVAILABLE')) return jsonResponse({ error: 'TRIAL_NOT_CONFIGURED' }, 503)
    return jsonResponse({ error: message }, 400)
  }
})
