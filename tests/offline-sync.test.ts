import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { enqueueSet, syncOutbox, pendingSetCount } from '../src/lib/offlineQueue'

let queue: Array<{ id: string; kind: string; payload: unknown; created_at: string }> = []

vi.mock('../src/lib/idb', () => ({
  addOutbox: vi.fn(async (record: { id: string; kind: string; payload: unknown; created_at: string }) => {
    queue.push(record)
  }),
  getStoredActiveWorkoutSession: vi.fn(async () => null),
  listOutbox: vi.fn(async () => [...queue]),
  removeOutbox: vi.fn(async (id: string) => {
    queue = queue.filter((record) => record.id !== id)
  }),
  saveActiveWorkoutSession: vi.fn(),
}))

const upsertMock = vi.fn()
vi.mock('../src/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: null, error: null })),
    from: vi.fn(() => ({ upsert: upsertMock })),
  },
}))

import { addOutbox, listOutbox, removeOutbox } from '../src/lib/idb'
import { supabase } from '../src/lib/supabase'

const addOutboxMock = vi.mocked(addOutbox)
const listOutboxMock = vi.mocked(listOutbox)
const removeOutboxMock = vi.mocked(removeOutbox)
const fromMock = vi.mocked(supabase.from)

function setOnline(online: boolean) {
  vi.stubGlobal('navigator', { onLine: online })
}

describe('offline sync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    queue = []
    setOnline(true)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('enqueues a set with a unique event_id, source and performed_at', async () => {
    addOutboxMock.mockResolvedValue(undefined)
    const eventId = await enqueueSet({ exerciseId: 'ex-001', weight: 60, reps: 12, source: 'manual' })
    expect(addOutboxMock).toHaveBeenCalledTimes(1)
    const [record] = addOutboxMock.mock.calls[0]
    expect(record.kind).toBe('set-log')
    expect(record.payload.event_id).toBe(eventId)
    expect(record.payload.exercise_id).toBe('ex-001')
    expect(record.payload.weight_kg).toBe(60)
    expect(record.payload.reps).toBe(12)
    expect(record.payload.source).toBe('manual')
    expect(typeof record.payload.performed_at).toBe('string')
    expect(typeof record.id).toBe('string')
  })

  it('generates a different event_id for every event', async () => {
    addOutboxMock.mockResolvedValue(undefined)
    const first = await enqueueSet({ exerciseId: 'ex-001', weight: 60, reps: 12 })
    const second = await enqueueSet({ exerciseId: 'ex-001', weight: 60, reps: 12 })
    expect(first).not.toBe(second)
    const [a, b] = addOutboxMock.mock.calls.map((call) => call[0].payload.event_id)
    expect(a).not.toBe(b)
  })

  it('does not call the server when offline', async () => {
    setOnline(false)
    queue = [{ id: 'a', kind: 'set-log', payload: { event_id: 'e1', exercise_id: 'ex-001', weight_kg: 60, reps: 12, performed_at: 't', source: 'manual' }, created_at: 't' }]
    const result = await syncOutbox()
    expect(result).toEqual({ synced: 0, pending: 1 })
    expect(fromMock).not.toHaveBeenCalled()
    expect(queue).toHaveLength(1)
  })

  it('syncs all records when back online', async () => {
    queue = [
      { id: 'a', kind: 'set-log', payload: { event_id: 'e1', exercise_id: 'ex-001', weight_kg: 60, reps: 12, performed_at: 't1', source: 'manual' }, created_at: 't1' },
      { id: 'b', kind: 'set-log', payload: { event_id: 'e2', exercise_id: 'ex-002', weight_kg: 70, reps: 8, performed_at: 't2', source: 'voice' }, created_at: 't2' },
    ]
    upsertMock.mockResolvedValue({ error: null })

    const result = await syncOutbox()

    expect(result.synced).toBe(2)
    expect(result.pending).toBe(0)
    expect(upsertMock).toHaveBeenCalledTimes(2)
    expect(upsertMock.mock.calls[0][0]).toMatchObject({ event_id: 'e1', exercise_id: 'ex-001', weight_kg: 60, reps: 12 })
    expect(upsertMock.mock.calls[1][0]).toMatchObject({ event_id: 'e2', exercise_id: 'ex-002', weight_kg: 70, reps: 8 })
    expect(queue).toEqual([])
  })

  it('does not create duplicates when the same event is synced again', async () => {
    const payload = { event_id: 'e1', exercise_id: 'ex-001', weight_kg: 60, reps: 12, performed_at: 't1', source: 'manual' }
    queue = [
      { id: 'a', kind: 'set-log', payload, created_at: 't1' },
      { id: 'b', kind: 'set-log', payload, created_at: 't1' },
    ]
    upsertMock.mockResolvedValue({ error: null })

    const first = await syncOutbox()
    expect(first.synced).toBe(2)
    expect(queue).toEqual([])

    // Re-enqueue the same event_id and sync again: server must not duplicate it.
    queue.push({ id: 'c', kind: 'set-log', payload, created_at: 't1' })
    const second = await syncOutbox()
    expect(second.synced).toBe(1)
    expect(queue).toEqual([])
    expect(upsertMock).toHaveBeenCalledTimes(3)
  })

  it('keeps records in the queue when the server errors (network failure does not delete local data)', async () => {
    queue = [
      { id: 'a', kind: 'set-log', payload: { event_id: 'e1', exercise_id: 'ex-001', weight_kg: 60, reps: 12, performed_at: 't1', source: 'manual' }, created_at: 't1' },
      { id: 'b', kind: 'set-log', payload: { event_id: 'e2', exercise_id: 'ex-002', weight_kg: 70, reps: 8, performed_at: 't2', source: 'manual' }, created_at: 't2' },
    ]
    upsertMock.mockRejectedValue(new Error('Failed to fetch'))

    const result = await syncOutbox()

    expect(result.synced).toBe(0)
    expect(result.pending).toBe(2)
    expect(queue).toHaveLength(2)
    expect(upsertMock).toHaveBeenCalledTimes(2)
  })

  it('continues syncing subsequent records after a failed insert', async () => {
    queue = [
      { id: 'fail', kind: 'set-log', payload: { event_id: 'ef', exercise_id: 'ex-001', weight_kg: 60, reps: 12, performed_at: 't1', source: 'manual' }, created_at: 't1' },
      { id: 'ok', kind: 'set-log', payload: { event_id: 'eo', exercise_id: 'ex-002', weight_kg: 70, reps: 8, performed_at: 't2', source: 'manual' }, created_at: 't2' },
    ]
    upsertMock
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ error: null })

    const result = await syncOutbox()

    expect(result.synced).toBe(1)
    expect(result.pending).toBe(1)
    expect(queue.map((record) => record.id)).toEqual(['fail'])
  })

  it('pendingSetCount reflects the local queue', async () => {
    queue = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(await pendingSetCount()).toBe(3)
  })
})
