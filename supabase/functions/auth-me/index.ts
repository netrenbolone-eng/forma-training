import { adminClient, jsonResponse, preflight, requireAppSession, requireRole } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    const body = await req.json()
    const action = String(body.action ?? 'me')

    if (action === 'me') {
      const { data: profile } = await admin.from('profiles').select('full_name,email,avatar_url,preferred_role,created_at').eq('id', session.userId).maybeSingle()
      const { data: links } = await admin
        .from('access_links')
        .select('id,role,active,paid_until,device_limit,owner_id,user_id')
        .eq('user_id', session.userId)
        .order('created_at', { ascending: false })
      return jsonResponse({
        userId: session.userId,
        role: session.role,
        linkId: session.linkId,
        paidUntil: session.paidUntil,
        profile,
        links: links ?? [],
      })
    }

    if (action === 'switch') {
      const linkId = String(body.linkId ?? '')
      if (!linkId) return jsonResponse({ error: 'LINK_ID_REQUIRED' }, 400)
      const { error } = await admin.rpc('app_switch_role', { p_user_id: session.userId, p_link_id: linkId })
      if (error) {
        const known = /LINK_NOT_FOUND|LINK_NOT_AVAILABLE|ACCESS_DISABLED/.exec(error.message ?? '')
        return jsonResponse({ error: known ? known[0] : 'SWITCH_FAILED' }, 403)
      }
      return jsonResponse({ ok: true })
    }

    return jsonResponse({ error: 'UNKNOWN_ACTION' }, 400)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'AUTH_ME_FAILED'
    const status = message.startsWith('AUTH') ? 401 : (message === 'ROLE_NOT_ALLOWED' || message.includes('LINK') ? 403 : 400)
    return jsonResponse({ error: message }, status)
  }
})
