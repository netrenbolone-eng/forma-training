import { adminClient, jsonResponse, preflight, requireRole, logAdminAction } from '../_shared/auth.ts'
import { z } from 'https://esm.sh/zod@3.25.76'

const PublishSchema = z.object({
  programId: z.string().uuid(),
  title: z.string().min(1).max(200),
  description: z.string().optional(),
  days: z.array(z.object({
    dayIndex: z.number().int().min(0),
    title: z.string().min(1),
    items: z.array(z.object({
      exerciseId: z.string().min(1).max(100),
      sets: z.number().int().min(1).max(100),
      repsFrom: z.number().int().min(1).max(1000).optional(),
      repsTo: z.number().int().min(1).max(1000).optional(),
      targetWeightKg: z.number().min(0).max(1000).optional(),
      restSeconds: z.number().int().min(0).max(3600).default(90),
      tempo: z.string().optional(),
      rpe: z.number().min(1).max(10).optional(),
      rir: z.number().int().min(0).max(30).optional(),
      instruction: z.string().optional(),
      videoUrl: z.string().optional(),
      sortOrder: z.number().int().min(0),
    })),
  })),
}).strict()

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  const admin = adminClient()
  try {
    const session = await requireRole(req, ['user', 'owner'], admin)

    if (req.method === 'POST') {
      const body = PublishSchema.parse(await req.json())
      const { data: program, error: progError } = await admin
        .from('programs')
        .select('id, title, version, client_link_id, trainer_link_id, program_type, source_program_id')
        .eq('id', body.programId)
        .single()
      if (progError || !program) return jsonResponse({ error: 'PROGRAM_NOT_FOUND' }, 404)
      if (program.trainer_link_id !== session.linkId && program.client_link_id !== session.linkId) return jsonResponse({ error: 'FORBIDDEN' }, 403)

      const { data: latestVersion, error: latestError } = await admin
        .from('program_versions')
        .select('version_number')
        .eq('program_id', body.programId)
        .order('version_number', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (latestError) throw latestError
      const nextVersion = (latestVersion?.version_number ?? 0) + 1

      // Create new version row (program_version table is the snapshot)
      const { data: version, error: verError } = await admin.from('program_versions').insert({
        program_id: body.programId,
        version_number: nextVersion,
        title: body.title,
        description: body.description ?? null,
        created_by_link_id: session.linkId,
        is_published: true,
        published_at: new Date().toISOString(),
      }).select('id, version_number').single()
      if (verError || !version) return jsonResponse({ error: 'VERSION_CREATE_FAILED' }, 500)

      // Insert days and items
      for (const day of body.days) {
        const { data: dayRow, error: dayErr } = await admin.from('program_version_days').insert({
          program_version_id: version.id,
          day_index: day.dayIndex,
          title: day.title,
          sort_order: day.dayIndex,
        }).select('id').single()
        if (dayErr) throw dayErr
        const items = day.items.map((it, idx) => ({
          program_version_day_id: dayRow.id,
          exercise_id: it.exerciseId,
          sets: it.sets,
          reps_from: it.repsFrom ?? null,
          reps_to: it.repsTo ?? null,
          target_weight_kg: it.targetWeightKg ?? null,
          rest_seconds: it.restSeconds,
          tempo: it.tempo ?? null,
          rpe: it.rpe ?? null,
          rir: it.rir ?? null,
          instruction: it.instruction ?? null,
          video_url: it.videoUrl ?? null,
          sort_order: it.sortOrder ?? idx,
        }))
        if (items.length) {
          const { error: ierr } = await admin.from('program_version_items').insert(items)
          if (ierr) throw ierr
        }
      }

      // Bump program version and mark previous as not latest
      const { error: updError } = await admin.from('programs').update({
        version: nextVersion,
        program_type: 'coach',
        updated_at: new Date().toISOString(),
      }).eq('id', body.programId)
      if (updError) throw updError

      await logAdminAction(admin, session.userId, 'PROGRAM_VERSION_PUBLISH', null, {
        program_id: body.programId,
        version_id: version.id,
        version_number: nextVersion,
      })

      return jsonResponse({ ok: true, version_id: version.id, version_number: nextVersion })
    }

    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PUBLISH_FAILED'
    if (message === 'ROLE_NOT_ALLOWED') return jsonResponse({ error: message }, 403)
    if (message.startsWith('AUTH')) return jsonResponse({ error: message }, 401)
    return jsonResponse({ error: message }, 400)
  }
})
