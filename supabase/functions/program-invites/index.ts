import { z } from 'https://esm.sh/zod@3.25.76'
import { adminClient, jsonResponse, preflight, requireAppSession, requireRole, randomToken, sha256, logAdminAction } from '../_shared/auth.ts'

const CreateInviteSchema = z.object({
  programId: z.string().uuid(),
  clientLinkId: z.string().uuid().optional(),
  email: z.string().email().optional().nullable(),
  expiresInDays: z.number().int().min(1).max(365).default(30),
}).strict().refine((data) => data.clientLinkId || data.email, {
  message: 'clientLinkId or email required',
})

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  const admin = adminClient()
  try {
    const session = await requireRole(req, ['owner', 'user'], admin)

    if (req.method === 'GET') {
      const q = new URL(req.url).searchParams
      const limit = Math.min(Math.max(Number(q.get('limit') ?? '20'), 1), 100)
      const offset = Math.max(Number(q.get('offset') ?? '0'), 0)
      const { data, error, count } = await admin
        .from('program_invites')
        .select('id, program_id, trainer_link_id, client_link_id, email, expires_at, revoked_at, used, used_at, created_at', { count: 'exact' })
        .eq('trainer_link_id', session.linkId)
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1)
      if (error) throw error
      return jsonResponse({ invites: data ?? [], count: count ?? 0, limit, offset })
    }

    if (req.method === 'POST') {
      const body = CreateInviteSchema.parse(await req.json())
      const { data: program, error: progError } = await admin
        .from('programs').select('id, client_link_id, trainer_link_id, title').eq('id', body.programId).single()
      if (progError || !program) return jsonResponse({ error: 'PROGRAM_NOT_FOUND' }, 404)
      if (program.trainer_link_id !== session.linkId) return jsonResponse({ error: 'FORBIDDEN' }, 403)

      const clientLinkId = body.clientLinkId ?? null
      if (clientLinkId) {
        const { data: client } = await admin.from('access_links').select('id, role, owner_id').eq('id', clientLinkId).single()
        if (!client || client.role !== 'client' || client.owner_id !== session.linkId) return jsonResponse({ error: 'CLIENT_NOT_FOUND' }, 404)
      }

      const expiresAt = new Date(Date.now() + body.expiresInDays * 86400000).toISOString()
      const token = randomToken(32)
      const tokenHash = await sha256(token)

      const { data: invite, error } = await admin.from('program_invites').insert({
        token_hash: tokenHash,
        program_id: body.programId,
        trainer_link_id: session.linkId,
        client_link_id: clientLinkId,
        email: body.email ?? null,
        expires_at: expiresAt,
      }).select('id, expires_at').single()
      if (error || !invite) return jsonResponse({ error: 'INVITE_CREATE_FAILED' }, 500)

      const { data: clientUser } = clientLinkId
        ? await admin.from('access_links').select('user_id').eq('id', clientLinkId).maybeSingle()
        : { data: null }
      await logAdminAction(admin, session.userId, 'PROGRAM_INVITE_CREATE', clientUser?.user_id ?? null, {
        invite_id: invite.id,
        program_id: body.programId,
        email: body.email ?? null,
      })

      const baseUrl = Deno.env.get('APP_BASE_URL') ?? req.headers.get('origin') ?? ''
      const url = `${baseUrl.replace(/\/$/, '')}/j/${token}`
      return jsonResponse({ id: invite.id, token, url, expiresAt })
    }

    if (req.method === 'DELETE') {
      const body = await req.json()
      const inviteId = String(body.id ?? '')
      if (!inviteId) return jsonResponse({ error: 'INVITE_ID_REQUIRED' }, 400)
      const { data: invite } = await admin.from('program_invites').select('id, trainer_link_id, used').eq('id', inviteId).single()
      if (!invite) return jsonResponse({ error: 'INVITE_NOT_FOUND' }, 404)
      if (invite.trainer_link_id !== session.linkId) return jsonResponse({ error: 'FORBIDDEN' }, 403)
      if (invite.used) return jsonResponse({ error: 'INVITE_ALREADY_USED' }, 403)
      const { error } = await admin.from('program_invites').update({ revoked_at: new Date().toISOString() }).eq('id', inviteId)
      if (error) throw error
      await logAdminAction(admin, session.userId, 'PROGRAM_INVITE_REVOKE', null, { invite_id: inviteId })
      return jsonResponse({ ok: true })
    }

    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'INVITE_FAILED'
    if (message === 'ROLE_NOT_ALLOWED') return jsonResponse({ error: message }, 403)
    if (message.startsWith('AUTH')) return jsonResponse({ error: message }, 401)
    return jsonResponse({ error: message }, 400)
  }
})
