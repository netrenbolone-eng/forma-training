import { adminClient, jsonResponse, preflight, requireAppSession } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    if (session.role === 'client') return jsonResponse({ links: [] })
    let rows: Array<Record<string, unknown>> = []
    if (session.role === 'user') {
      const { data, error } = await admin.from('access_links').select('id,role,active,paid_until,device_limit,created_at,owner_id,user_id').eq('owner_id', session.linkId).eq('role', 'client').order('created_at', { ascending: false })
      if (error) throw error
      rows = data ?? []
    } else {
      const { data: users, error: usersError } = await admin.from('access_links').select('id,role,active,paid_until,device_limit,created_at,owner_id,user_id').eq('owner_id', session.linkId).eq('role', 'user').order('created_at', { ascending: false })
      if (usersError) throw usersError
      const userIds = (users ?? []).map((row) => row.id)
      let childClients: Array<Record<string, unknown>> = []
      if (userIds.length) {
        const { data, error } = await admin.from('access_links').select('id,role,active,paid_until,device_limit,created_at,owner_id,user_id').in('owner_id', userIds).eq('role', 'client')
        if (error) throw error
        childClients = data ?? []
      }
      rows = [...(users ?? []), ...childClients]
    }
    // Подтянуть email из auth.users
    const userIdRows = rows.filter((row) => row.user_id).map((row) => row.user_id)
    let emails: Record<string, string> = {}
    if (userIdRows.length) {
      const users = await Promise.all([...new Set(userIdRows)].map((id) => admin.auth.admin.getUserById(String(id))))
      emails = Object.fromEntries(users.flatMap(({ data, error }) => data.user && !error ? [[data.user.id, data.user.email ?? '']] : []))
    }
    const enriched = rows.map((row) => ({ ...row, email: emails[String(row.user_id)] ?? '' }))
    return jsonResponse({ links: await withDeviceInfo(admin, enriched) })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'LIST_FAILED' }, 403)
  }
})

async function withDeviceInfo(admin: ReturnType<typeof adminClient>, rows: Array<Record<string, unknown>>) {
  const ids = rows.map((row) => String(row.id))
  if (!ids.length) return []
  const recentSince = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const [{ data: devices }, { data: recentSets }, { data: sessions }] = await Promise.all([
    admin.from('devices').select('id,access_link_id,created_at,last_seen_at').in('access_link_id', ids),
    admin.from('set_logs').select('client_link_id,exercise_id,performed_at').in('client_link_id', ids).gte('performed_at', recentSince),
    admin.from('workout_sessions').select('client_link_id,started_at').in('client_link_id', ids),
  ])
  return rows.map((row) => {
    const ownedDevices = (devices ?? []).filter((device) => device.access_link_id === row.id)
    const latestDevice = ownedDevices.map((device) => device.last_seen_at).sort().at(-1) ?? null
    const ownedSets = (recentSets ?? []).filter((set) => set.client_link_id === row.id)
    const ownedSessions = (sessions ?? []).filter((session) => session.client_link_id === row.id)
    const lastSession = ownedSessions.map((session) => session.started_at).sort().at(-1) ?? null
    return {
      ...row,
      devices_count: ownedDevices.length,
      last_seen: latestDevice,
      today_sets: ownedSets.length,
      today_exercises: new Set(ownedSets.map((set) => set.exercise_id)).size,
      workouts_count: ownedSessions.length,
      last_workout_at: lastSession,
      devices: ownedDevices.map((device) => ({ id: device.id, created_at: device.created_at, last_seen_at: device.last_seen_at })),
    }
  })
}