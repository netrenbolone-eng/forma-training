import { adminClient, jsonResponse, logAdminAction, preflight, randomToken, requireRole, sha256 } from '../_shared/auth.ts'

// Creates and revokes public program links. Only the trainer who owns the program may do so.
// The raw token is returned exactly once; only its SHA-256 hash is stored.

const DEFAULT_EXPIRES_DAYS = 30
const MAX_EXPIRES_DAYS = 365
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Session = { userId: string; linkId: string }

export async function handlePublicLinkRequest(
  req: Request,
  admin: ReturnType<typeof adminClient>,
  session: Session,
  baseUrl: string
): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)

  let body: { action?: unknown; programId?: unknown; linkId?: unknown; expiresInDays?: unknown }
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: 'INVALID_JSON' }, 400)
  }

  if (body.action === 'create') {
    const programId = typeof body.programId === 'string' ? body.programId : ''
    if (!UUID_RE.test(programId)) return jsonResponse({ error: 'INVALID_PROGRAM_ID' }, 400)
    const days = body.expiresInDays === undefined ? DEFAULT_EXPIRES_DAYS : Number(body.expiresInDays)
    if (!Number.isInteger(days) || days < 1 || days > MAX_EXPIRES_DAYS) {
      return jsonResponse({ error: 'INVALID_EXPIRES_IN_DAYS' }, 400)
    }

    const { data: program, error: programError } = await admin
      .from('programs')
      .select('id, trainer_link_id')
      .eq('id', programId)
      .maybeSingle()
    if (programError) return jsonResponse({ error: 'PUBLIC_LINK_FAILED' }, 500)
    if (!program) return jsonResponse({ error: 'PROGRAM_NOT_FOUND' }, 404)
    if (program.trainer_link_id !== session.linkId) return jsonResponse({ error: 'FORBIDDEN' }, 403)

    const token = randomToken(32)
    const expiresAt = new Date(Date.now() + days * 86_400_000).toISOString()
    const { data: link, error: insertError } = await admin
      .from('public_program_links')
      .insert({ program_id: programId, token_hash: await sha256(token), expires_at: expiresAt })
      .select('id, expires_at')
      .single()
    if (insertError || !link) return jsonResponse({ error: 'PUBLIC_LINK_FAILED' }, 500)

    await logAdminAction(admin, session.userId, 'PUBLIC_LINK_CREATE', null, { link_id: link.id, program_id: programId })
    return jsonResponse({
      id: link.id,
      expiresAt: link.expires_at,
      url: `${baseUrl.replace(/\/$/, '')}/p/${token}`,
    })
  }

  if (body.action === 'revoke') {
    const linkId = typeof body.linkId === 'string' ? body.linkId : ''
    if (!UUID_RE.test(linkId)) return jsonResponse({ error: 'INVALID_LINK_ID' }, 400)

    const { data: link, error: linkError } = await admin
      .from('public_program_links')
      .select('id, program_id, revoked_at')
      .eq('id', linkId)
      .maybeSingle()
    if (linkError) return jsonResponse({ error: 'PUBLIC_LINK_FAILED' }, 500)
    if (!link) return jsonResponse({ error: 'PUBLIC_LINK_NOT_FOUND' }, 404)

    const { data: program } = await admin
      .from('programs')
      .select('trainer_link_id')
      .eq('id', link.program_id)
      .maybeSingle()
    if (!program || program.trainer_link_id !== session.linkId) return jsonResponse({ error: 'FORBIDDEN' }, 403)

    if (!link.revoked_at) {
      const { error: updateError } = await admin
        .from('public_program_links')
        .update({ revoked_at: new Date().toISOString() })
        .eq('id', linkId)
      if (updateError) return jsonResponse({ error: 'PUBLIC_LINK_FAILED' }, 500)
      await logAdminAction(admin, session.userId, 'PUBLIC_LINK_REVOKE', null, { link_id: linkId, program_id: link.program_id })
    }
    return jsonResponse({ id: linkId, revoked: true })
  }

  return jsonResponse({ error: 'INVALID_ACTION' }, 400)
}

if (typeof Deno !== 'undefined') {
  Deno.serve(async (req: Request) => {
    const options = preflight(req)
    if (options) return options
    try {
      const admin = adminClient()
      const session = await requireRole(req, ['owner', 'user'], admin)
      const baseUrl = Deno.env.get('APP_BASE_URL') ?? req.headers.get('origin') ?? ''
      return await handlePublicLinkRequest(req, admin, session, baseUrl)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message.startsWith('AUTH')) return jsonResponse({ error: 'AUTH_REQUIRED' }, 401)
      return jsonResponse({ error: 'FORBIDDEN' }, 403)
    }
  })
}
