import { adminClient, jsonResponse, preflight, requireAppSession } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'DELETE' && req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    if (session.role !== 'owner') return jsonResponse({ error: 'ROLE_NOT_ALLOWED' }, 403)
    const body = await req.json()
    const userId = String(body.userId ?? '')
    if (!userId) return jsonResponse({ error: 'USER_ID_REQUIRED' }, 400)

    // Удалить все access_links этого пользователя
    await admin.from('access_links').delete().eq('user_id', userId)

    // Удалить пользователя из Supabase Auth
    const { error } = await admin.auth.admin.deleteUser(userId)
    if (error) throw error

    return jsonResponse({ success: true })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'DELETE_FAILED' }, 403)
  }
})
