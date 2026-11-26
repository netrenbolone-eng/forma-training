import { adminClient, jsonResponse, preflight, getBearerUser } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const user = await getBearerUser(req, admin)

    const { data: links, error } = await admin
      .from('access_links')
      .select('id, role, active, paid_until, device_limit')
      .eq('user_id', user.id)
      .eq('active', true)

    if (error || !links || links.length === 0) {
      return jsonResponse({ active: false, reason: 'no_link' })
    }

    const now = Date.now()
    const validLink = links.find((link) => {
      if (!link.paid_until) return true
      return new Date(link.paid_until).getTime() > now
    })

    if (!validLink) {
      return jsonResponse({ active: false, reason: 'expired' })
    }

    return jsonResponse({
      active: true,
      role: validLink.role,
      accessLinkId: validLink.id,
      paidUntil: validLink.paid_until,
    })
  } catch (error) {
    return jsonResponse({ active: false, reason: 'invalid_session' })
  }
})
