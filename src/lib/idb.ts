const DB_NAME = 'forma-local'
const DB_VERSION = 2

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB недоступен'))
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' })
        if (!db.objectStoreNames.contains('outbox')) {
          const store = db.createObjectStore('outbox', { keyPath: 'id' })
          store.createIndex('kind', 'kind', { unique: false })
        }
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error ?? new Error('Не удалось открыть локальную базу'))
    })
  }
  return dbPromise
}

export async function metaGet<T>(key: string): Promise<T | null> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('meta', 'readonly').objectStore('meta').get(key)
    request.onsuccess = () => resolve((request.result as { key: string; value: T } | undefined)?.value ?? null)
    request.onerror = () => reject(request.error)
  })
}

export async function metaSet(key: string, value: unknown): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite')
    tx.objectStore('meta').put({ key, value } satisfies { key: string; value: unknown })
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function metaRemove(key: string): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite')
    tx.objectStore('meta').delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export interface SetLogOutboxRecord {
  id: string
  kind: 'set-log'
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
  created_at: string
}

export interface WorkoutStartOutboxRecord {
  id: string
  kind: 'workout-start'
  payload: {
    session_id: string
    program_id?: string
    program_type?: 'own' | 'coach'
    program_version_id?: string
    started_at: string
  }
  created_at: string
}

export interface WorkoutFinishOutboxRecord {
  id: string
  kind: 'workout-finish'
  payload: { session_id: string; finished_at: string }
  created_at: string
}

export type OutboxRecord = SetLogOutboxRecord | WorkoutStartOutboxRecord | WorkoutFinishOutboxRecord

export async function addOutbox(record: OutboxRecord): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite')
    tx.objectStore('outbox').put(record)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function listOutbox(): Promise<OutboxRecord[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('outbox', 'readonly').objectStore('outbox').getAll()
    request.onsuccess = () => resolve(request.result as OutboxRecord[])
    request.onerror = () => reject(request.error)
  })
}

export type ActiveWorkoutSession = { id: string; startedAt: string }

export async function saveActiveWorkoutSession(sessionId: string | null, startedAt?: string): Promise<void> {
  if (sessionId) {
    await metaSet('active-workout-session', { id: sessionId, startedAt: startedAt ?? new Date().toISOString() } satisfies ActiveWorkoutSession)
    return
  }
  await metaRemove('active-workout-session')
}

export async function getStoredActiveWorkoutSession(): Promise<ActiveWorkoutSession | null> {
  const stored = await metaGet<string | ActiveWorkoutSession>('active-workout-session')
  if (!stored) return null
  if (typeof stored === 'string') return { id: stored, startedAt: new Date().toISOString() }
  return stored
}

export async function removeOutbox(id: string): Promise<void> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('outbox', 'readwrite')
    tx.objectStore('outbox').delete(id)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
}

export async function getOrCreateDeviceToken(): Promise<string> {
  const existing = await metaGet<string>('device-token')
  if (existing) return existing
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const token = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
  await metaSet('device-token', token)
  return token
}

export type OfflineCheck = { checkedAt: number; role?: string; accessLinkId?: string; paidUntil?: string | null; trialUntil?: string | null }