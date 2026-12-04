import { adminClient, jsonResponse, preflight, requireAppSession, logAdminAction, verifyTurnstile } from '../_shared/auth.ts'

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
    if (!await verifyTurnstile(String(body.turnstileToken ?? ''))) return jsonResponse({ error: 'TURNSTILE_FAILED' }, 403)

    // Все access_links пользователя
    const { data: links, error: linksError } = await admin.from('access_links').select('id, role, user_id').eq('user_id', userId)
    if (linksError) throw linksError
    const linkIds = (links ?? []).map((l) => l.id)

    // Каскадное удаление связанных данных тренировок
    if (linkIds.length > 0) {
      const { error: logsError } = await admin.from('set_logs').delete().in('client_link_id', linkIds)
      if (logsError) throw logsError
      const { error: sessionsError } = await admin.from('workout_sessions').delete().in('client_link_id', linkIds)
      if (sessionsError) throw sessionsError
      const { data: programs, error: programsError } = await admin.from('programs').select('id').or(`client_link_id.in.(${linkIds.join(',')}),trainer_link_id.in.(${linkIds.join(',')})`)
      if (programsError) throw programsError
      if (programs?.length) {
        const programIds = programs.map((program) => program.id)
        const { data: days, error: daysError } = await admin.from('program_days').select('id').in('program_id', programIds)
        if (daysError) throw daysError
        if (days?.length) {
          const { error: itemsError } = await admin.from('program_items').delete().in('program_day_id', days.map((day) => day.id))
          if (itemsError) throw itemsError
        }
        const { error: daysDeleteError } = await admin.from('program_days').delete().in('program_id', programIds)
        if (daysDeleteError) throw daysDeleteError
        const { error: programsDeleteError } = await admin.from('programs').delete().in('id', programIds)
        if (programsDeleteError) throw programsDeleteError
      }
      const { error: devicesError } = await admin.from('devices').delete().in('access_link_id', linkIds)
      if (devicesError) throw devicesError
      const { error: appSessionsError } = await admin.from('app_sessions').delete().in('access_link_id', linkIds)
      if (appSessionsError) throw appSessionsError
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
