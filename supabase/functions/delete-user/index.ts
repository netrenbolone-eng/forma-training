import { adminClient, jsonResponse, preflight, requireAppSession, logAdminAction } from '../_shared/auth.ts'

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

    // Все access_links пользователя
    const { data: links, error: linksError } = await admin.from('access_links').select('id, role, user_id').eq('user_id', userId)
    if (linksError) throw linksError
    const linkIds = (links ?? []).map((l) => l.id)

    // Каскадное удаление связанных данных тренировок
    if (linkIds.length > 0) {
      await admin.from('set_logs').delete().in('client_link_id', linkIds)
      await admin.from('workout_sessions').delete().in('client_link_id', linkIds)
      const { data: programs } = await admin.from('programs').select('id').in('client_link_id', linkIds)
      if (programs?.length) {
        await admin.from('program_items').delete().in('program_id', programs.map((p) => p.id))
        await admin.from('program_days').delete().in('program_id', programs.map((p) => p.id))
        await admin.from('programs').delete().in('client_link_id', linkIds)
      }
      await admin.from('devices').delete().in('access_link_id', linkIds)
      await admin.from('app_sessions').delete().in('access_link_id', linkIds)
    }

    // Удалить ссылки доступа
    if (linkIds.length > 0) {
      await admin.from('access_links').delete().in('id', linkIds)
    }

    // Удалить пользователя из Supabase Auth
    const { error: deleteError } = await admin.auth.admin.deleteUser(userId)
    if (deleteError) throw deleteError

    await logAdminAction(admin, session.userId, 'USER_DELETE', userId, {
      link_count: linkIds.length,
    })

    return jsonResponse({ success: true, linksRemoved: linkIds.length })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'DELETE_FAILED' }, 403)
  }
})
