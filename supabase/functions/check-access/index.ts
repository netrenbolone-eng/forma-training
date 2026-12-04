import { adminClient, getBearerUser, jsonResponse, preflight, requireAppSession } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const user = await getBearerUser(req, admin)
    const session = await requireAppSession(req, admin)
    const { data: link, error: linkError } = await admin.from('access_links').select('trial_until').eq('id', session.linkId).maybeSingle()
    if (linkError) throw linkError
    return jsonResponse({
      active: true,
      role: session.role,
      accessLinkId: session.linkId,
      paidUntil: session.paidUntil,
      trialUntil: link?.trial_until && new Date(link.trial_until).getTime() > Date.now() ? link.trial_until : null,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'invalid_session'
    if (message === 'ACCESS_EXPIRED') {
      try {
        const admin = adminClient()
        const user = await getBearerUser(req, admin)
        const { data: activeSession } = await admin.from('app_sessions').select('access_link_id').eq('user_id', user.id).eq('is_active', true).order('last_seen_at', { ascending: false }).limit(1).maybeSingle()
        if (activeSession?.access_link_id) {
          const { data: link } = await admin.from('access_links').select('trial_until').eq('id', activeSession.access_link_id).maybeSingle()
          if (link?.trial_until) return jsonResponse({ active: false, reason: 'trial_expired', trialUntil: link.trial_until })
        }
      } catch {
        // The access error remains the authoritative response.
      }
      return jsonResponse({ active: false, reason: 'expired' })
    }
    if (message === 'ACCESS_DISABLED') return jsonResponse({ active: false, reason: 'disabled' })
    return jsonResponse({ active: false, reason: 'invalid_session', error: message })
  }
})