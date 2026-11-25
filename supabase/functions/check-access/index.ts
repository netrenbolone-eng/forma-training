import { adminClient, jsonResponse, preflight, requireAppSession } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    return jsonResponse({ active: true, role: session.role, accessLinkId: session.linkId, paidUntil: session.paidUntil, checkedAt: new Date().toISOString() })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ACCESS_CHECK_FAILED'
    const reason = message === 'ACCESS_EXPIRED' ? 'expired' : message === 'ACCESS_DISABLED' ? 'disabled' : 'invalid_session'
    return jsonResponse({ active: false, reason })
  }
})
