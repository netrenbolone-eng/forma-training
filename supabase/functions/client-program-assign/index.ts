import { adminClient, jsonResponse, preflight, requireRole, logAdminAction } from '../_shared/auth.ts'
import { z } from 'https://esm.sh/zod@3.25.76'

const AssignSchema = z.object({
  programId: z.string().uuid(),
  programVersionId: z.string().uuid().optional(),
  clientLinkId: z.string().uuid(),
}).strict()

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  const admin = adminClient()
  try {
    const session = await requireRole(req, ['user', 'owner'], admin)

    if (req.method === 'POST') {
      const body = AssignSchema.parse(await req.json())
      const { data: program, error: progError } = await admin
        .from('programs')
        .select('id, title, trainer_link_id, program_type, client_link_id, source_program_id')
        .eq('id', body.programId)
        .single()
      if (progError || !program) return jsonResponse({ error: 'PROGRAM_NOT_FOUND' }, 404)
      if (program.trainer_link_id !== session.linkId) return jsonResponse({ error: 'FORBIDDEN' }, 403)

      // Validate client belongs to this trainer
      const { data: clientLink } = await admin
        .from('access_links')
        .select('id, role, owner_id')
        .eq('id', body.clientLinkId)
        .single()
      if (!clientLink || clientLink.role !== 'client' || clientLink.owner_id !== session.linkId) {
        return jsonResponse({ error: 'CLIENT_NOT_FOUND' }, 404)
      }

      let versionId = body.programVersionId
      if (!versionId) {
        // Use the latest published version of this program
        const { data: ver } = await admin
          .from('program_versions')
          .select('id')
          .eq('program_id', body.programId)
          .eq('is_published', true)
          .order('version_number', { ascending: false })
          .limit(1)
          .maybeSingle()
        versionId = ver?.id ?? null
      }
      if (!versionId) return jsonResponse({ error: 'PROGRAM_VERSION_NOT_PUBLISHED' }, 409)

      const { data: version, error: versionError } = await admin
        .from('program_versions')
        .select('id')
        .eq('id', versionId)
        .eq('program_id', body.programId)
        .eq('is_published', true)
        .maybeSingle()
      if (versionError) throw versionError
      if (!version) return jsonResponse({ error: 'PROGRAM_VERSION_NOT_FOUND' }, 404)

      const { data: assignment, error } = await admin.from('client_program_assignments').upsert({
        client_link_id: body.clientLinkId,
        program_id: body.programId,
        program_version_id: versionId,
        trainer_link_id: session.linkId,
        active: true,
        assigned_at: new Date().toISOString(),
      }, { onConflict: 'client_link_id, program_id' }).select('id').single()
      if (error) throw error

      // Mark program as coach type and link to client
      const { error: programUpdateError } = await admin.from('programs').update({
        program_type: 'coach',
        source_program_id: program.source_program_id ?? body.programId,
        client_link_id: body.clientLinkId,
        updated_at: new Date().toISOString(),
      }).eq('id', body.programId)
      if (programUpdateError) throw programUpdateError

      await logAdminAction(admin, session.userId, 'CLIENT_PROGRAM_ASSIGN', clientLink.user_id ?? null, {
        assignment_id: assignment.id,
        program_id: body.programId,
        program_version_id: versionId,
        client_link_id: body.clientLinkId,
      })

      return jsonResponse({ ok: true, assignment_id: assignment.id, program_version_id: versionId })
    }

    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'ASSIGN_FAILED'
    if (message === 'ROLE_NOT_ALLOWED') return jsonResponse({ error: message }, 403)
    if (message.startsWith('AUTH')) return jsonResponse({ error: message }, 401)
    return jsonResponse({ error: message }, 400)
  }
})
