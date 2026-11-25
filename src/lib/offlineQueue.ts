import { addOutbox, listOutbox, removeOutbox } from './idb'
import { supabase } from './supabase'

export async function enqueueSet(input: { exerciseId: string; weight: number; reps: number; note?: string }): Promise<void> {
  await addOutbox({
    id: crypto.randomUUID(),
    kind: 'set-log',
    created_at: new Date().toISOString(),
    payload: {
      exercise_id: input.exerciseId,
      weight_kg: input.weight,
      reps: input.reps,
      performed_at: new Date().toISOString(),
      ...(input.note ? { note: input.note } : {}),
    },
  })
}

export async function syncOutbox(): Promise<{ synced: number; pending: number }> {
  const records = await listOutbox()
  if (!supabase || !navigator.onLine || records.length === 0) return { synced: 0, pending: records.length }
  let synced = 0
  for (const item of records) {
    const { error } = await supabase.from('set_logs').insert(item.payload)
    if (error) continue
    await removeOutbox(item.id)
    synced += 1
  }
  return { synced, pending: (await listOutbox()).length }
}

export async function pendingSetCount(): Promise<number> {
  return (await listOutbox()).length
}
