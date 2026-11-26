import { adminClient, jsonResponse, preflight, requireAppSession, logAdminAction } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    if (session.role !== 'owner') return jsonResponse({ error: 'ROLE_NOT_ALLOWED' }, 403)

    const url = new URL(req.url)
    const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? '50'), 1), 200)
    const offset = Math.max(Number(url.searchParams.get('offset') ?? '0'), 0)

    const { data, error, count } = await admin
      .from('admin_audit_log')
      .select('id, action, target_user_id, target_link_id, details, ip_address, user_agent, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1)

    if (error) throw error

    await logAdminAction(admin, session.userId, 'AUDIT_READ', null, { limit, offset, count })

    return jsonResponse({ audit: data ?? [], count: count ?? 0, limit, offset })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'AUDIT_READ_FAILED' }, 403)
  }
})
