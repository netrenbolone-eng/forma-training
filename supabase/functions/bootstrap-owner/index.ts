// bootstrap-owner: creates the single root owner link
import { adminClient, jsonResponse, preflight, randomToken, sha256 } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  const expected = Deno.env.get('OWNER_BOOTSTRAP_SECRET')
  if (!expected || req.headers.get('x-bootstrap-secret') !== expected) return jsonResponse({ error: 'BOOTSTRAP_FORBIDDEN' }, 403)
  try {
    const admin = adminClient()
    const { count, error: countError } = await admin.from('access_links').select('id', { count: 'exact', head: true }).eq('role', 'owner')
    if (countError) throw countError
    if ((count ?? 0) > 0) return jsonResponse({ error: 'OWNER_ALREADY_CREATED' }, 409)
    const token = randomToken(32)
    const { error } = await admin.from('access_links').insert({ token_hash: await sha256(token), role: 'owner', owner_id: null, paid_until: null, active: true, device_limit: 2 })
    if (error) {
      if (error.code === '23505') return jsonResponse({ error: 'OWNER_ALREADY_CREATED' }, 409)
      throw error
    }
    const baseUrl = Deno.env.get('APP_BASE_URL') ?? req.headers.get('origin') ?? ''
    return jsonResponse({ url: `${baseUrl.replace(/\/$/, '')}/?token=${token}&type=owner`, note: 'Покажите эту ссылку один раз и сохраните её в защищённом месте.' })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'BOOTSTRAP_FAILED' }, 500)
  }
})