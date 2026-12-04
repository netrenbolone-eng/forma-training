import { adminClient, jsonResponse, preflight, randomToken, requireAppSession, sha256, logAdminAction, verifyTurnstile } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    const body = await req.json()
    if (!await verifyTurnstile(String(body.turnstileToken ?? ''))) return jsonResponse({ error: 'TURNSTILE_FAILED' }, 403)
    const role = String(body.role ?? '')
    const allowed = (session.role === 'owner' && (role === 'user' || role === 'client')) || (session.role === 'user' && role === 'client')
    if (!allowed) return jsonResponse({ error: 'ROLE_NOT_ALLOWED' }, 403)

    const trialDays = Number(body.trialDays ?? 0)
    if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 30) return jsonResponse({ error: 'INVALID_TRIAL_LENGTH' }, 400)
    const paidText = String(body.paidUntil ?? '')
    const paidUntil = trialDays > 0
      ? null
      : paidText ? new Date(`${paidText.slice(0, 10)}T23:59:59.000Z`) : null
    if (!trialDays && (!paidUntil || Number.isNaN(paidUntil.getTime()) || paidUntil.getTime() < Date.now())) return jsonResponse({ error: 'INVALID_PAID_UNTIL' }, 400)

    const requestedLimit = Number(body.deviceLimit ?? 2)
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1 || requestedLimit > 20) return jsonResponse({ error: 'INVALID_DEVICE_LIMIT' }, 400)

    const userId = body.userId ?? null
    const token = randomToken(32)
    const tokenHash = await sha256(token)

    const { data: link, error } = await admin.from('access_links').insert({
      token_hash: tokenHash,
      role,
      owner_id: session.linkId,
      user_id: userId,
      paid_until: paidUntil?.toISOString() ?? null,
      trial_days: trialDays || null,
      device_limit: requestedLimit,
      active: true,
    }).select('id,role,paid_until,device_limit,user_id').single()

    if (error || !link) return jsonResponse({ error: 'LINK_CREATE_FAILED' }, 500)

    await logAdminAction(admin, session.userId, 'LINK_CREATE', link.user_id, {
      link_id: link.id,
      role: link.role,
      paid_until: link.paid_until,
      device_limit: link.device_limit,
    })

    const baseUrl = Deno.env.get('APP_BASE_URL') ?? req.headers.get('origin') ?? ''
    const url = `${baseUrl.replace(/\/$/, '')}/?token=${token}&type=j`
    return jsonResponse({ id: link.id, role: link.role, paidUntil: link.paid_until, deviceLimit: link.device_limit, userId: link.user_id, url })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CREATE_LINK_FAILED'
    return jsonResponse({ error: message }, 403)
  }
})