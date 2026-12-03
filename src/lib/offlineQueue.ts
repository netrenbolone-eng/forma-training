import { addOutbox, listOutbox, removeOutbox } from './idb'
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

export interface OutboxItem {
  id: string
  kind: 'set-log'
  created_at: string
  payload: {
    event_id: string
    exercise_id: string
    weight_kg: number
    reps: number
    performed_at: string
    session_id?: string
    source: 'manual' | 'voice' | 'offline-sync'
    note?: string
    rpe?: number
    rir?: number
    program_version_id?: string
    planned_weight_kg?: number
    planned_reps?: number
    planned_sets?: number
  }
}

export async function enqueueSet(input: SetLogInput): Promise<string> {
  const eventId = crypto.randomUUID()
  const workoutSessionId = input.workoutSessionId ?? (await getCurrentWorkoutSessionId())
  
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

async function getCurrentWorkoutSessionId(): Promise<string | undefined> {
  if (!supabase) return undefined
  try {
    const { data: session } = await supabase.auth.getSession()
    if (!session.session) return undefined
    
    const { data } = await supabase
      .from('workout_sessions')
      .select('id')
      .eq('client_link_id', (await supabase.rpc('app_current_link_id')).data)
      .is('finished_at', null)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    
    return data?.id
  } catch {
    return undefined
  }
}

export async function startWorkoutSession(programId?: string, context: WorkoutSessionContext = {}): Promise<string | undefined> {
  if (!supabase) return undefined
  try {
    const { data: session } = await supabase.auth.getSession()
    if (!session.session) return undefined

    const linkId = (await supabase.rpc('app_current_link_id')).data
    const { data, error } = await supabase
      .from('workout_sessions')
      .insert({
        client_link_id: linkId,
        program_id: programId,
        program_type: context.programType,
        program_version_id: context.programVersionId,
        started_at: new Date().toISOString(),
      })
      .select('id')
      .single()

    if (error) throw error
    return data.id
  } catch {
    return undefined
  }
}

export async function finishWorkoutSession(sessionId: string): Promise<void> {
  if (!supabase) return
  try {
    await supabase
      .from('workout_sessions')
      .update({ finished_at: new Date().toISOString() })
      .eq('id', sessionId)
  } catch {
    // Ignore errors
  }
}

export async function getActiveWorkoutSession(): Promise<string | undefined> {
  if (!supabase) return undefined
  try {
    const linkId = (await supabase.rpc('app_current_link_id')).data
    if (!linkId) return undefined

    const { data } = await supabase
      .from('workout_sessions')
      .select('id')
      .eq('client_link_id', linkId)
      .is('finished_at', null)
      .order('started_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    return data?.id
  } catch {
    return undefined
  }
}

export async function syncOutbox(): Promise<{ synced: number; pending: number }> {
  const records = await listOutbox()
  if (!supabase || !navigator.onLine || records.length === 0) {
    return { synced: 0, pending: records.length }
  }

  for (const item of records) {
    try {
      const { error } = await supabase.from('set_logs').upsert(item.payload, {
        onConflict: 'event_id',
        ignoreDuplicates: true,
      })
      if (error) {
        // Other errors - keep in queue for retry
        continue
      }
      await removeOutbox(item.id)
    } catch {
      // Network error - keep in queue, don't delete local data
      continue
    }
  }

  const remaining = await listOutbox()
  return { synced: records.length - remaining.length, pending: remaining.length }
}

export async function pendingSetCount(): Promise<number> {
  return (await listOutbox()).length
}