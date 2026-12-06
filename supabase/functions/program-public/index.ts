import { adminClient, jsonResponse, preflight, sha256 } from '../_shared/auth.ts'

// The web client calls functions.invoke('program-public', { body: { token } }), which is a POST.
// GET ?token= is kept for direct links/backward compatibility. POST keeps the token out of URLs and logs.
async function readToken(req: Request): Promise<string | null> {
  if (req.method === 'GET') return new URL(req.url).searchParams.get('token') ?? ''
  if (req.method === 'POST') {
    try {
      const body = await req.json()
      return typeof body?.token === 'string' ? body.token : ''
    } catch {
      return null
    }
  }
  return null
}

export async function handlePublicProgramRequest(
  req: Request,
  admin: ReturnType<typeof adminClient>
): Promise<Response> {
  if (req.method !== 'GET' && req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)

  try {
    const token = await readToken(req)
    if (token === null) return jsonResponse({ error: 'INVALID_JSON' }, 400)
    if (!token) return jsonResponse({ error: 'TOKEN_REQUIRED' }, 400)
    if (token.length < 8 || token.length > 128) {
      return jsonResponse({ error: 'INVALID_TOKEN' }, 400)
    }

    const tokenHash = await sha256(token)
    const { data: link, error: linkError } = await admin
      .from('public_program_links')
      .select('id, program_id, revoked_at, expires_at')
      .eq('token_hash', tokenHash)
      .maybeSingle()
    if (linkError || !link) return jsonResponse({ error: 'PUBLIC_LINK_NOT_FOUND' }, 404)
    if (link.revoked_at) return jsonResponse({ error: 'PUBLIC_LINK_REVOKED' }, 410)
    if (link.expires_at && new Date(link.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: 'PUBLIC_LINK_EXPIRED' }, 410)
    }

    const { data: program, error: progError } = await admin
      .from('programs')
      .select('id, title, description, version, created_at')
      .eq('id', link.program_id)
      .maybeSingle()
    if (progError || !program) return jsonResponse({ error: 'PROGRAM_NOT_FOUND' }, 404)

    const { data: days, error: daysError } = await admin
      .from('program_days')
      .select('id, day_index, title')
      .eq('program_id', link.program_id)
      .order('day_index', { ascending: true })
    if (daysError) throw daysError

    const dayIds = (days ?? []).map((d) => d.id)
    const { data: items, error: itemsError } = dayIds.length
      ? await admin
          .from('program_items')
          .select('id, program_day_id, exercise_id, sets, reps_from, reps_to, target_weight_kg, rest_seconds, tempo, rpe, rir, instruction, video_url, comment, sort_order')
          .in('program_day_id', dayIds)
          .order('sort_order', { ascending: true })
      : { data: [], error: null }
    if (itemsError) throw itemsError

    const exerciseIds = [...new Set((items ?? []).map((i) => i.exercise_id))]
    const { data: exercises, error: exError } = exerciseIds.length
      ? await admin
          .from('exercises')
          .select('id, name_ru, name_latin, primary_muscles, synergists, antagonists, view, category, media_type, video_url')
          .in('id', exerciseIds)
      : { data: [], error: null }
    if (exError) throw exError

    const { data: comments, error: commentsError } = await admin
      .from('public_comments')
      .select('id, author_name, text, created_at')
      .eq('program_id', link.program_id)
      .order('created_at', { ascending: true })
    if (commentsError) throw commentsError

    const exerciseMap = new Map((exercises ?? []).map((e) => [e.id, e]))
    const daysWithItems = (days ?? []).map((day) => ({
      id: day.id,
      dayIndex: day.day_index,
      title: day.title,
      items: (items ?? [])
        .filter((item) => item.program_day_id === day.id)
        .map((item) => ({
          id: item.id,
          exerciseId: item.exercise_id,
          exercise: exerciseMap.get(item.exercise_id) ?? null,
          sets: item.sets,
          repsFrom: item.reps_from,
          repsTo: item.reps_to,
          weight: item.target_weight_kg,
          restSeconds: item.rest_seconds,
          tempo: item.tempo,
          rpe: item.rpe,
          rir: item.rir,
          instruction: item.instruction,
          videoUrl: item.video_url,
          comment: item.comment,
          sortOrder: item.sort_order,
        }))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    }))

    return jsonResponse({
      program: {
        title: program.title,
        description: program.description ?? null,
        version: program.version,
        createdAt: program.created_at,
      },
      days: daysWithItems,
      comments: (comments ?? []).map((c) => ({
        id: c.id,
        authorName: c.author_name,
        text: c.text,
        createdAt: c.created_at,
      })),
    })
  } catch {
    return jsonResponse({ error: 'PUBLIC_PROGRAM_FAILED' }, 500)
  }
}

if (typeof Deno !== 'undefined') {
  Deno.serve(async (req: Request) => {
    const options = preflight(req)
    if (options) return options
    return handlePublicProgramRequest(req, adminClient())
  })
}
