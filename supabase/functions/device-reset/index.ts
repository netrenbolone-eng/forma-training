import { adminClient, jsonResponse, preflight, requireAppSession, verifyTurnstile, logAdminAction } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    if (session.role !== 'owner') return jsonResponse({ error: 'ROLE_NOT_ALLOWED' }, 403)

    const body = await req.json()
    const userId = String(body.userId ?? '')
    const turnstileToken = String(body.turnstileToken ?? '')
    if (!userId) return jsonResponse({ error: 'USER_ID_REQUIRED' }, 400)

    // Verify Turnstile token
    const turnstileValid = await verifyTurnstile(turnstileToken)
    if (!turnstileValid) return jsonResponse({ error: 'TURNSTILE_FAILED' }, 400)

    // Get all access_links for this user
    const { data: links, error: linksError } = await admin
      .from('access_links')
      .select('id')
      .eq('user_id', userId)
    if (linksError) throw linksError

    // Delete all devices for these links
    const linkIds = (links ?? []).map((l) => l.id)
    let deviceCount = 0
    if (linkIds.length > 0) {
      const { data: devices } = await admin
        .from('devices')
        .select('id')
        .in('access_link_id', linkIds)
      deviceCount = (devices ?? []).length
      if (deviceCount > 0) {
        await admin.from('devices').delete().in('access_link_id', linkIds)
      }
    }

    // Delete app_sessions for these links
    await admin.from('app_sessions').delete().in('access_link_id', linkIds)

    // Log admin action
    await logAdminAction(admin, session.userId, 'DEVICE_RESET', userId, {
      link_count: linkIds.length,
      device_count: deviceCount,
      turnstile_verified: true,
    })

    return jsonResponse({ success: true, devicesRemoved: deviceCount, linksAffected: linkIds.length })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'DEVICE_RESET_FAILED' }, 403)
  }
})