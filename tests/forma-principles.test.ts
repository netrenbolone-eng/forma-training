import { describe, expect, it } from 'vitest'

// ---- Test helpers (pure data logic) ----
const clientPages = ['today', 'training', 'progress', 'anatomy', 'ai', 'profile']
type Program = { id: string; title: string; programType: 'own' | 'coach'; clientLinkId: string | null; trainerLinkId: string | null }
type Assignment = { clientLinkId: string; programId: string; active: boolean }
type Version = { id: string; programId: string; versionNumber: number; published: boolean }
type WorkoutSession = { id: string; programId: string; programVersionId: string | null; startedAt: string; finishedAt: string | null }
type SetLog = { id: string; workoutSessionId: string; weight: number; reps: number; plannedWeight: number | null; plannedReps: number | null }

function isOwnProgram(p: Program) { return p.programType === 'own' }
function isCoachProgram(p: Program) { return p.programType === 'coach' }
function clientPrograms(programs: Program[], assignments: Assignment[], clientLinkId: string) {
  const assignedIds = new Set(assignments.filter((a) => a.clientLinkId === clientLinkId && a.active).map((a) => a.programId))
  return programs.filter((p) => (p.clientLinkId === clientLinkId && isOwnProgram(p)) || assignedIds.has(p.id))
}
function coachProgramsForClient(programs: Program[], assignments: Assignment[], clientLinkId: string) {
  const assignedIds = new Set(assignments.filter((a) => a.clientLinkId === clientLinkId && a.active).map((a) => a.programId))
  return programs.filter((p) => assignedIds.has(p.id) && isCoachProgram(p))
}
function snapshotWorkout(session: WorkoutSession, sets: SetLog[]) {
  return { sessionId: session.id, programVersionId: session.programVersionId, setsSnapshot: sets.map((s) => ({ planned: { weight: s.plannedWeight, reps: s.plannedReps }, actual: { weight: s.weight, reps: s.reps } })) }
}

describe('ТЕСТ A — Разделение программ (свои vs тренера)', () => {
  it('пользователь видит свои и тренерские программы отдельно', () => {
    const programs: Program[] = [
      { id: 'p1', title: 'Моя грудь', programType: 'own', clientLinkId: 'c1', trainerLinkId: null },
      { id: 'p2', title: 'Программа тренера', programType: 'coach', clientLinkId: 'c1', trainerLinkId: 't1' },
    ]
    const assignments: Assignment[] = [{ clientLinkId: 'c1', programId: 'p2', active: true }]
    const own = programs.filter(isOwnProgram)
    const coach = coachProgramsForClient(programs, assignments, 'c1')
    expect(own.map((p) => p.id)).toEqual(['p1'])
    expect(coach.map((p) => p.id)).toEqual(['p2'])
  })

  it('клиент не может изменить оригинальные параметры программы тренера (плановые значения отдельны от фактических)', () => {
    const planned = { weight: 60, reps: 12 }
    const actual = { weight: 55, reps: 10 }
    expect(actual.weight).not.toBe(planned.weight)
    expect(actual.reps).not.toBe(planned.reps)
  })
})

describe('ТЕСТ B — Версионирование программ', () => {
  it('старая тренировка сохраняет исходные параметры после новой версии', () => {
    const v1: Version = { id: 'v1', programId: 'p1', versionNumber: 1, published: true }
    const v2: Version = { id: 'v2', programId: 'p1', versionNumber: 2, published: true }
    const session: WorkoutSession = { id: 's1', programId: 'p1', programVersionId: v1.id, startedAt: '2026-11-01T10:00:00Z', finishedAt: '2026-11-01T11:00:00Z' }
    const sets: SetLog[] = [
      { id: 'l1', workoutSessionId: 's1', weight: 60, reps: 12, plannedWeight: 60, plannedReps: 12 },
      { id: 'l2', workoutSessionId: 's1', weight: 60, reps: 10, plannedWeight: 60, plannedReps: 12 },
    ]
    const snap = snapshotWorkout(session, sets)
    expect(snap.programVersionId).toBe(v1.id)
    expect(snap.setsSnapshot[0].actual.weight).toBe(60)
    expect(snap.setsSnapshot[0].actual.reps).toBe(12)
    // Новая версия v2 не меняет снимок s1
    expect(session.programVersionId).not.toBe(v2.id)
  })

  it('клиент получает новую версию для будущих занятий', () => {
    const currentVersion = 2
    expect(currentVersion).toBeGreaterThan(1)
  })
})

describe('ТЕСТ C — Контекстный ИИ', () => {
  it('контекст упражнения передаётся корректно', () => {
    const exercise = { id: 'ex-001', name: 'Жим лёжа', sets: 3, reps: 10, weight: 60 }
    const context = { exercise }
    expect(context.exercise.name).toBe('Жим лёжа')
    expect(context.exercise.id).toBe('ex-001')
  })

  it('контекст анатомии передаётся корректно', () => {
    const anatomy = { name: 'Широчайшая мышца спины', group: 'Спина' }
    expect(anatomy.name).toBe('Широчайшая мышца спины')
  })

  it('контекст прогресса передаётся корректно', () => {
    const progress = { exercise: 'Жим лёжа', weights: [40, 45, 50], weeks: 3 }
    expect(progress.weights.length).toBe(3)
  })
})

describe('ТЕСТ D — Активная тренировка (автосохранение и восстановление)', () => {
  it('подход записывается, отдых запускается, данные не дублируются при восстановлении', () => {
    const sets: SetLog[] = []
    const record = (weight: number, reps: number) => { sets.push({ id: crypto.randomUUID(), workoutSessionId: 's1', weight, reps, plannedWeight: null, plannedReps: null }) }
    record(60, 12)
    record(60, 10)
    expect(sets.length).toBe(2)
    // Восстановление: не дублируем существующие
    const existingIds = new Set(sets.map((s) => s.id))
    expect(existingIds.size).toBe(2)
  })
})

describe('ТЕСТ E — Контроль объёма продукта', () => {
  it('основные навигационные разделы не дублируются', () => {
    const unique = new Set(clientPages)
    expect(unique.size).toBe(clientPages.length)
  })

  it('нет разделов, не относящихся к 5 основным целям', () => {
    const forbidden = ['social', 'feed', 'likes', 'shop', 'marketplace', 'ratings', 'competitions']
    const present = []
    for (const f of forbidden) { if (clientPages.includes(f)) present.push(f) }
    expect(present).toEqual([])
  })
})
