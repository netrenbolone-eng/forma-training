import { addOutbox, getStoredActiveWorkoutSession, listOutbox, removeOutbox, saveActiveWorkoutSession, type OutboxRecord } from './idb'
import { supabase } from './supabase'

export interface SetLogInput {
  exerciseId: string
  weight: number
  reps: number
  note?: string
  rpe?: number
  rir?: number
  programVersionId?: string
  plannedWeightKg?: number
  plannedReps?: number
  plannedSets?: number
  workoutSessionId?: string
  source?: 'manual' | 'voice' | 'offline-sync'
}

export interface WorkoutSessionContext {
  programType?: 'own' | 'coach'
  programVersionId?: string
}

export async function enqueueSet(input: SetLogInput): Promise<string> {
  const eventId = crypto.randomUUID()
  const workoutSessionId = input.workoutSessionId ?? await getActiveWorkoutSession()
  await addOutbox({
    id: crypto.randomUUID(),
    kind: 'set-log',
    created_at: new Date().toISOString(),
    payload: {
      event_id: eventId,
      exercise_id: input.exerciseId,
      weight_kg: input.weight,
      reps: input.reps,
      performed_at: new Date().toISOString(),
      session_id: workoutSessionId,
      source: input.source ?? 'manual',
      ...(input.note ? { note: input.note } : {}),
      ...(input.rpe !== undefined ? { rpe: input.rpe } : {}),
      ...(input.rir !== undefined ? { rir: input.rir } : {}),
      ...(input.programVersionId ? { program_version_id: input.programVersionId } : {}),
      ...(input.plannedWeightKg !== undefined ? { planned_weight_kg: input.plannedWeightKg } : {}),
      ...(input.plannedReps !== undefined ? { planned_reps: input.plannedReps } : {}),
      ...(input.plannedSets !== undefined ? { planned_sets: input.plannedSets } : {}),
    },
  })
  return eventId
}

export async function startWorkoutSession(programId?: string, context: WorkoutSessionContext = {}): Promise<string> {
  const sessionId = crypto.randomUUID()
  const startedAt = new Date().toISOString()
  const record: OutboxRecord = {
    id: crypto.randomUUID(),
    kind: 'workout-start',
    created_at: startedAt,
    payload: {
      session_id: sessionId,
      ...(programId ? { program_id: programId } : {}),
      ...(context.programType ? { program_type: context.programType } : {}),
      ...(context.programVersionId ? { program_version_id: context.programVersionId } : {}),
      started_at: startedAt,
    },
  }

  if (!supabase || !navigator.onLine) {
    await addOutbox(record)
    await saveActiveWorkoutSession(sessionId, startedAt)
    return sessionId
  }

  try {
    const { data: auth } = await supabase.auth.getSession()
    if (!auth.session) throw new Error('Для начала тренировки необходимо войти по ссылке или начать пробный период.')
    const { data: linkId, error: linkError } = await supabase.rpc('app_current_link_id')
    if (linkError) throw linkError
    if (typeof linkId !== 'string') throw new Error('Не найдена активная ссылка доступа.')
    const { error } = await supabase.from('workout_sessions').insert({
      id: sessionId,
      client_link_id: linkId,
      program_id: programId ?? null,
      program_type: context.programType,
      program_version_id: context.programVersionId,
      started_at: startedAt,
    })
    if (error) throw error
  } catch (error) {
    if (!isNetworkError(error)) throw error
    await addOutbox(record)
  }
  await saveActiveWorkoutSession(sessionId, startedAt)
  return sessionId
}

export async function finishWorkoutSession(sessionId: string): Promise<void> {
  const finishedAt = new Date().toISOString()
  if (!supabase || !navigator.onLine) {
    await addFinishRecord(sessionId, finishedAt)
    await saveActiveWorkoutSession(null)
    return
  }

  const { error } = await supabase
    .from('workout_sessions')
    .update({ finished_at: finishedAt })
    .eq('id', sessionId)
  if (error) {
    if (!isNetworkError(error)) throw error
    await addFinishRecord(sessionId, finishedAt)
  }
  await saveActiveWorkoutSession(null)
}

export async function getActiveWorkoutSession(): Promise<string | undefined> {
  const localSession = await getStoredActiveWorkoutSession()
  if (localSession) return localSession.id
  if (!supabase || !navigator.onLine) return undefined

  const { data: linkId, error: linkError } = await supabase.rpc('app_current_link_id')
  if (linkError || !linkId) return undefined
  const { data, error } = await supabase
    .from('workout_sessions')
    .select('id,started_at')
    .eq('client_link_id', linkId)
    .is('finished_at', null)
    .order('started_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    if (isNetworkError(error)) return undefined
    throw error
  }
  if (data?.id) await saveActiveWorkoutSession(data.id, data.started_at)
  return data?.id
}

export async function getActiveWorkoutDetails() {
  const sessionId = await getActiveWorkoutSession()
  if (!sessionId) return null
  const stored = await getStoredActiveWorkoutSession()
  return stored?.id === sessionId ? stored : null
}

export async function syncOutbox(): Promise<{ synced: number; pending: number }> {
  const records = (await listOutbox()).sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
  if (!supabase || !navigator.onLine || records.length === 0) {
    return { synced: 0, pending: records.length }
  }

  for (const item of records) {
    try {
      const { error } = await syncRecord(item)
      if (error) continue
      await removeOutbox(item.id)
    } catch {
      continue
    }
  }

  const remaining = await listOutbox()
  return { synced: records.length - remaining.length, pending: remaining.length }
}

export async function pendingSetCount(): Promise<number> {
  return (await listOutbox()).length
}

async function syncRecord(item: OutboxRecord) {
  if (!supabase) return { error: new Error('Supabase is not configured') }
  if (item.kind === 'set-log') {
    return supabase.from('set_logs').upsert(item.payload, {
      onConflict: 'event_id',
      ignoreDuplicates: true,
    })
  }
  if (item.kind === 'workout-start') {
    const { data: linkId, error: linkError } = await supabase.rpc('app_current_link_id')
    if (linkError || !linkId) return { error: linkError ?? new Error('No active access link') }
    return supabase.from('workout_sessions').upsert({
      id: item.payload.session_id,
      client_link_id: linkId,
      program_id: item.payload.program_id ?? null,
      program_type: item.payload.program_type,
      program_version_id: item.payload.program_version_id,
      started_at: item.payload.started_at,
    }, { onConflict: 'id', ignoreDuplicates: true })
  }
  const { data, error } = await supabase.from('workout_sessions')
    .update({ finished_at: item.payload.finished_at })
    .eq('id', item.payload.session_id)
    .select('id')
    .maybeSingle()
  return { error: error ?? (!data ? new Error('Workout session is not synced yet') : null) }
}

async function addFinishRecord(sessionId: string, finishedAt: string): Promise<void> {
  await addOutbox({
    id: crypto.randomUUID(),
    kind: 'workout-finish',
    created_at: finishedAt,
    payload: { session_id: sessionId, finished_at: finishedAt },
  })
}

function isNetworkError(error: unknown): boolean {
  return !navigator.onLine || error instanceof TypeError || (error instanceof Error && /network|fetch|failed to fetch|load failed/i.test(error.message))
}
