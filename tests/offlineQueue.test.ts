import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { enqueueSet, finishWorkoutSession, startWorkoutSession, syncOutbox, pendingSetCount } from '../src/lib/offlineQueue'

var upsertMock: ReturnType<typeof vi.fn>

vi.mock('../src/lib/idb', () => ({
  addOutbox: vi.fn(),
  getStoredActiveWorkoutSession: vi.fn(async () => null),
  listOutbox: vi.fn(),
  removeOutbox: vi.fn(),
  saveActiveWorkoutSession: vi.fn(),
}))

vi.mock('../src/lib/supabase', () => {
  upsertMock = vi.fn()
  return {
    supabase: {
      rpc: vi.fn(async () => ({ data: null, error: null })),
      from: vi.fn(() => ({ upsert: upsertMock })),
    },
  }
})

import { addOutbox, listOutbox, removeOutbox, saveActiveWorkoutSession } from '../src/lib/idb'
import { supabase } from '../src/lib/supabase'

const addOutboxMock = vi.mocked(addOutbox)
const listOutboxMock = vi.mocked(listOutbox)
const removeOutboxMock = vi.mocked(removeOutbox)
const fromMock = vi.mocked(supabase.from)

describe('offlineQueue', () => {
  let queue: Array<{ id: string; kind: string; payload: unknown; created_at: string }>

  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('navigator', { onLine: true })
    queue = []
    listOutboxMock.mockImplementation(async () => [...queue])
    removeOutboxMock.mockImplementation(async (id: string) => {
      queue = queue.filter((record) => record.id !== id)
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('enqueueSet', () => {
    it('persists a set-log record to the outbox', async () => {
      addOutboxMock.mockResolvedValue(undefined)
      await enqueueSet({ exerciseId: 'ex-001', weight: 60, reps: 12 })
      expect(addOutboxMock).toHaveBeenCalledTimes(1)
      const [record] = addOutboxMock.mock.calls[0]
      expect(record.kind).toBe('set-log')
      expect(record.payload).toMatchObject({
        exercise_id: 'ex-001',
        weight_kg: 60,
        reps: 12,
      })
      expect(typeof record.payload.performed_at).toBe('string')
      expect(typeof record.id).toBe('string')
      expect(typeof record.created_at).toBe('string')
    })

    it('omits note when not provided', async () => {
      addOutboxMock.mockResolvedValue(undefined)
      await enqueueSet({ exerciseId: 'ex-001', weight: 20, reps: 8 })
      const [record] = addOutboxMock.mock.calls[0]
      expect(record.payload.note).toBeUndefined()
    })

    it('includes note when provided', async () => {
      addOutboxMock.mockResolvedValue(undefined)
      await enqueueSet({ exerciseId: 'ex-001', weight: 20, reps: 8, note: 'крепко', rpe: 8, rir: 2, programVersionId: 'version-1', plannedWeightKg: 20, plannedReps: 8, plannedSets: 3 })
      const [record] = addOutboxMock.mock.calls[0]
      expect(record.payload).toMatchObject({
        note: 'крепко',
        rpe: 8,
        rir: 2,
        program_version_id: 'version-1',
        planned_weight_kg: 20,
        planned_reps: 8,
        planned_sets: 3,
      })
    })
  })

  describe('syncOutbox', () => {
    it('queues workout start and finish while offline and persists the active session id', async () => {
      vi.stubGlobal('navigator', { onLine: false })
      addOutboxMock.mockResolvedValue(undefined)
      const sessionId = await startWorkoutSession('program-1')
      await finishWorkoutSession(sessionId)

      expect(addOutboxMock.mock.calls.map(([record]) => record.kind)).toEqual(['workout-start', 'workout-finish'])
      expect(addOutboxMock.mock.calls[0][0].payload).toMatchObject({ session_id: sessionId, program_id: 'program-1' })
      expect(saveActiveWorkoutSession).toHaveBeenNthCalledWith(1, sessionId, expect.any(String))
      expect(saveActiveWorkoutSession).toHaveBeenLastCalledWith(null)
    })

    it('returns early when offline', async () => {
      vi.stubGlobal('navigator', { onLine: false })
      queue = [{ id: 'a', kind: 'set-log', payload: {}, created_at: '' }]
      const result = await syncOutbox()
      expect(result).toEqual({ synced: 0, pending: 1 })
      expect(fromMock).not.toHaveBeenCalled()
    })

    it('returns early when the queue is empty', async () => {
      queue = []
      const result = await syncOutbox()
      expect(result).toEqual({ synced: 0, pending: 0 })
      expect(fromMock).not.toHaveBeenCalled()
    })

    it('syncs all records when every insert succeeds', async () => {
      queue = [
        { id: 'a', kind: 'set-log', payload: { exercise_id: 'ex-1', weight_kg: 60, reps: 10, performed_at: 't1' } },
        { id: 'b', kind: 'set-log', payload: { exercise_id: 'ex-2', weight_kg: 70, reps: 8, performed_at: 't2' } },
      ]
      upsertMock.mockResolvedValue({ error: null })

      const result = await syncOutbox()

      expect(result.synced).toBe(2)
      expect(result.pending).toBe(0)
      expect(upsertMock).toHaveBeenCalledTimes(2)
      expect(queue).toEqual([])
    })

    it('continues past a failed insert and syncs subsequent records', async () => {
      queue = [
        { id: 'fail', kind: 'set-log', payload: { exercise_id: 'ex-1', weight_kg: 60, reps: 10, performed_at: 't1' } },
        { id: 'ok', kind: 'set-log', payload: { exercise_id: 'ex-2', weight_kg: 70, reps: 8, performed_at: 't2' } },
      ]
      upsertMock
        .mockResolvedValueOnce({ error: new Error('boom') })
        .mockResolvedValueOnce({ error: null })

      const result = await syncOutbox()

      expect(result.synced).toBe(1)
      expect(result.pending).toBe(1)
      expect(upsertMock).toHaveBeenCalledTimes(2)
      expect(queue.map((record) => record.id)).toEqual(['fail'])
    })

    it('keeps all records pending when every insert fails', async () => {
      queue = [
        { id: 'a', kind: 'set-log', payload: {} },
        { id: 'b', kind: 'set-log', payload: {} },
      ]
      upsertMock.mockResolvedValue({ error: new Error('boom') })

      const result = await syncOutbox()

      expect(result.synced).toBe(0)
      expect(result.pending).toBe(2)
      expect(queue).toHaveLength(2)
    })
  })

  describe('pendingSetCount', () => {
    it('returns the queue length', async () => {
      queue = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
      expect(await pendingSetCount()).toBe(3)
    })
  })
})
