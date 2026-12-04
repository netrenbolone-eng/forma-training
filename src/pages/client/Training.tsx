import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/Icons'
import { PageBack } from '../../components/PageBack'
import { MuscleMap } from '../../components/MuscleMap'
import { t } from '../../i18n'
import { ExerciseVisual } from '../../components/ExerciseVisual'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import { metaGet, metaRemove, metaSet } from '../../lib/idb'
import {
  enqueueSet,
  startWorkoutSession,
  finishWorkoutSession,
  getActiveWorkoutSession,
  syncOutbox,
} from '../../lib/offlineQueue'
import catalogue from '../../data/exercises.json'
import { buildAgentCard, getMuscleNames, type ExerciseRecord } from '../../lib/agent'
import { loadCustomExercises } from '../../lib/customExercises'

const Atlas3D = lazy(() => import('../../components/Atlas3D').then((module) => ({ default: module.Atlas3D })))

type ExerciseItem = {
  id: string
  exerciseId: string
  name: string
  sets: number
  reps: number
  weight: number
  completed: boolean
  sort_order: number
  view?: string
  programId?: string
  programType?: 'own' | 'coach'
  programVersionId?: string
  restSeconds?: number
  coachName?: string
}
type SetEntry = { exerciseId: string; setNumber: number; weight: number; reps: number; completed: boolean; rpe?: number; rir?: number; comment: string; eventId?: string }
type PlayerState = { exercise: ExerciseItem; sets: SetEntry[]; restSeconds: number; startedAt: string | null }
type WorkoutDraft = { startedAt: string; exerciseIds: string[]; sets: SetEntry[] }
type ActiveWorkout = { player: PlayerState | null; draft: WorkoutDraft }

type PageProps = { go: (page: string) => void; pending?: number }

export function TrainingPage({ go }: PageProps) {
  const [myPrograms, setMyPrograms] = useState<ExerciseItem[]>([])
  const [coachPrograms, setCoachPrograms] = useState<Array<{ program: ExerciseItem[]; coachName: string; programId: string }>>([])
  const [history, setHistory] = useState<Array<{ id: string; date: string; duration: number; sets: number; volume: number; programType: string }>>([])
  const [tab, setTab] = useState<'my' | 'coach' | 'history'>('my')
  const [view, setView] = useState<'list' | 'player' | 'summary'>('list')
  const [player, setPlayer] = useState<PlayerState | null>(null)
  const [draft, setDraft] = useState<WorkoutDraft | null>(null)
  const [summary, setSummary] = useState<{ duration: number; exercises: number; sets: number; volume: number } | null>(null)
  const [workoutRestored, setWorkoutRestored] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const [customExercises, setCustomExercises] = useState<ExerciseRecord[]>([])
  const [customExerciseLoadError, setCustomExerciseLoadError] = useState(false)

  const loadData = useCallback(async () => {
    if (!supabaseConfigured || !supabase) return
    try {
      const linkId = (await supabase.rpc('app_current_link_id')).data
      if (!linkId) return

      const { data: own } = await supabase
        .from('programs')
        .select('id, title, program_type, program_days(day_index, title, program_items(exercise_id, sets, reps, target_weight_kg, reps_from, reps_to, rest_seconds, tempo, rpe, rir, video_url, instruction, sort_order, exercise:exercises(name_ru, name_latin, view)))')
        .eq('client_link_id', linkId)
        .eq('program_type', 'own')
        .order('created_at', { ascending: false })

      const ownItems: ExerciseItem[] = []
      for (const p of (own ?? []) as any[]) {
        for (const d of (p.program_days ?? [])) {
          for (const it of (d.program_items ?? [])) {
            ownItems.push({
              id: String(it.id ?? crypto.randomUUID()),
              exerciseId: it.exercise_id,
              name: (it.exercise as any)?.name_ru ?? it.exercise_id,
              sets: it.sets ?? 3,
              reps: it.reps ?? 10,
              weight: Number(it.target_weight_kg ?? 0),
              restSeconds: it.rest_seconds ?? 90,
              completed: false,
              sort_order: it.sort_order ?? 0,
              view: (it.exercise as any)?.view ?? 'front',
              programId: p.id,
              programType: 'own',
            })
          }
        }
      }
      setMyPrograms(ownItems)

      const { data: assigned } = await supabase
        .from('client_program_assignments')
        .select('id, program_id, program_version_id, trainer_link_id, active, programs(id, title, program_type, program_days(day_index, title, program_items(exercise_id, sets, reps, target_weight_kg, reps_from, reps_to, rest_seconds, tempo, rpe, rir, video_url, instruction, sort_order, exercise:exercises(name_ru, name_latin, view))), program_versions(id, title, program_version_days(day_index, title, program_version_items(id, exercise_id, sets, reps_from, reps_to, target_weight_kg, rest_seconds, tempo, rpe, rir, video_url, instruction, sort_order, exercise:exercises(name_ru, name_latin, view))))')
        .eq('client_link_id', linkId)
        .eq('active', true)

      const coachItems: Array<{ program: ExerciseItem[]; coachName: string; programId: string }> = []
      for (const a of (assigned ?? []) as any[]) {
        const p = a.programs
        if (!p) continue
        const { data: prof } = await supabase.from('profiles').select('full_name').eq('id', a.trainer_link_id).maybeSingle()
        const items: ExerciseItem[] = []
        const version = Array.isArray(a.program_versions) ? a.program_versions[0] : a.program_versions
        const programDays = version?.program_version_days ?? p.program_days ?? []
        for (const d of programDays) {
          for (const it of d.program_version_items ?? d.program_items ?? []) {
            items.push({
              id: String(it.id ?? crypto.randomUUID()),
              exerciseId: it.exercise_id,
              name: (it.exercise as any)?.name_ru ?? it.exercise_id,
              sets: it.sets ?? 3,
              reps: it.reps ?? it.reps_to ?? it.reps_from ?? 10,
              weight: Number(it.target_weight_kg ?? 0),
              restSeconds: it.rest_seconds ?? 90,
              completed: false,
              sort_order: it.sort_order ?? 0,
              view: (it.exercise as any)?.view ?? 'front',
              programId: p.id,
              programType: 'coach',
              programVersionId: a.program_version_id ?? undefined,
              coachName: prof?.full_name ?? 'Тренер',
            })
          }
        }
        coachItems.push({ program: items, coachName: prof?.full_name ?? 'Тренер', programId: p.id })
      }
      setCoachPrograms(coachItems)

      const { data: sessions } = await supabase.from('workout_sessions').select('id, started_at, finished_at, duration_seconds, program_type').order('started_at', { ascending: false }).limit(20)
      setHistory((sessions ?? []).map((s) => ({
        id: s.id,
        date: s.started_at,
        duration: s.duration_seconds ? Math.floor(s.duration_seconds / 60) : 0,
        sets: 0,
        volume: 0,
        programType: s.program_type ?? 'own',
      })))
    } catch {
      // ignore
    }
  }, [])

  useEffect(() => { void loadData() }, [loadData])

  useEffect(() => {
    let cancelled = false
    void loadCustomExercises()
      .then((items) => { if (!cancelled) setCustomExercises(items) })
      .catch((error: unknown) => {
        console.error('Unable to load custom exercise media for training.', error)
        if (!cancelled) setCustomExerciseLoadError(true)
      })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    void metaGet<ActiveWorkout>('active-workout')
      .then((saved) => {
        if (cancelled || !saved) return
        setPlayer(saved.player)
        setDraft(saved.draft)
        if (saved.player) setView('player')
      })
      .catch(() => { if (!cancelled) setStorageError(true) })
      .finally(() => { if (!cancelled) setWorkoutRestored(true) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!workoutRestored) return
    if (draft) {
      void metaSet('active-workout', { player, draft }).catch(() => setStorageError(true))
    } else {
      void metaRemove('active-workout').catch(() => setStorageError(true))
    }
  }, [player, draft, workoutRestored])

  const exerciseRecords: ExerciseRecord[] = [...catalogue, ...customExercises]
  const exerciseById = new Map(exerciseRecords.map((exercise) => [exercise.id, exercise] as const))
  const activeList = (tab === 'my' ? myPrograms : tab === 'coach' ? coachPrograms.flatMap((c) => c.program) : [])
    .map((item) => {
      const record = exerciseById.get(item.exerciseId)
      return record ? {
        ...item,
        view: record.view,
        mediaType: record.media_type ?? undefined,
        mediaUrl: record.media_url ?? undefined,
        videoUrl: record.video_url ?? undefined,
      } : item
    })

  const openPlayer = (exercise: ExerciseItem) => {
    const startedAt = draft?.startedAt ?? new Date().toISOString()
    setDraft((current) => current ?? { startedAt, exerciseIds: [], sets: [] })
    setPlayer({ exercise, sets: [], restSeconds: 0, startedAt })
    setView('player')
  }

  const recordSet = async (weight: number, reps: number, rpe?: number, rir?: number, comment?: string) => {
    if (!player) return
    let sessionId: string | undefined
    if (supabase) {
      try {
        const { data: session } = await supabase.auth.getSession()
        if (!session.session) await supabase.auth.signInAnonymously()
        const active = await getActiveWorkoutSession()
        if (active) sessionId = active
        else sessionId = await startWorkoutSession(player.exercise.programId, {
          programType: player.exercise.programType,
          programVersionId: player.exercise.programVersionId,
        })
      } catch {
        sessionId = undefined
      }
    }
    const eventId = await enqueueSet({
      exerciseId: player.exercise.exerciseId,
      weight,
      reps,
      rpe,
      rir,
      note: comment,
      workoutSessionId: sessionId,
      programVersionId: player.exercise.programVersionId,
      plannedWeightKg: player.exercise.weight,
      plannedReps: player.exercise.reps,
      plannedSets: player.exercise.sets,
      source: 'manual',
    })
    const entry: SetEntry = { exerciseId: player.exercise.exerciseId, setNumber: player.sets.length + 1, weight, reps, rpe, rir, comment: comment ?? '', eventId, completed: true }
    setPlayer((p) => p ? { ...p, sets: [...p.sets, entry], restSeconds: p.exercise.restSeconds ?? 90 } : null)
    setDraft((current) => {
      const currentDraft = current ?? { startedAt: player.startedAt ?? new Date().toISOString(), exerciseIds: [], sets: [] }
      return {
        ...currentDraft,
        exerciseIds: currentDraft.exerciseIds.includes(player.exercise.exerciseId)
          ? currentDraft.exerciseIds
          : [...currentDraft.exerciseIds, player.exercise.exerciseId],
        sets: [...currentDraft.sets, entry],
      }
    })
    if (supabase) await syncOutbox()
  }

  const finishExercise = () => {
    if (!player) return
    if (player.sets.length) {
      setDraft((current) => current && !current.exerciseIds.includes(player.exercise.exerciseId)
        ? { ...current, exerciseIds: [...current.exerciseIds, player.exercise.exerciseId] }
        : current)
    }
    setView('list')
    setPlayer(null)
  }

  const finishWorkout = async () => {
    if (!player) return
    if (supabase) {
      try {
        const active = await getActiveWorkoutSession()
        if (active) await finishWorkoutSession(active)
      } catch { /* best effort */ }
    }
    const startedAt = draft?.startedAt ?? player.startedAt
    const workoutSets = draft?.sets ?? player.sets
    const exerciseIds = new Set(draft?.exerciseIds ?? [])
    if (player.sets.length) exerciseIds.add(player.exercise.exerciseId)
    const duration = startedAt ? Math.floor((Date.now() - new Date(startedAt).getTime()) / 60000) : 0
    const volume = workoutSets.reduce((total, entry) => total + entry.weight * entry.reps, 0) / 1000
    setSummary({ duration, exercises: exerciseIds.size, sets: workoutSets.length, volume })
    setDraft(null)
    setView('summary')
    setPlayer(null)
    void loadData()
  }

  const tabLabels: Record<'my' | 'coach' | 'history', string> = { my: t('training.tabMy'), coach: t('training.tabCoach'), history: t('training.tabHistory') }

  return (
    <div className="surface training-page">
      <PageBack onClick={() => go('today')} title={t('training.title')} />
      <h1>{t('training.title')}</h1>
      {storageError && <p className="error-text" role="alert">{t('recording.localSaveError')}</p>}
      {customExerciseLoadError && <p className="error-text" role="alert">{t('customExercise.loadError')}</p>}
      <div className="tab-bar">
        {(['my', 'coach', 'history'] as const).map((tkey) => (
          <button key={tkey} className={`tab-button ${tab === tkey ? 'is-active' : ''}`} onClick={() => setTab(tkey)}>{tabLabels[tkey]}</button>
        ))}
      </div>

      {tab === 'history' && (
        <section className="surface history-list">
          <h2>{t('training.tabHistory')}</h2>
          {history.length === 0 ? <div className="empty-state">{t('training.noHistory')}</div> : history.map((h) => (
            <div className="history-row" key={h.id}>
              <div>
                <strong>{new Date(h.date).toLocaleDateString('ru-RU')}</strong>
                <span className="muted">{h.programType === 'coach' ? t('training.fromCoach') : t('training.ownProgram')}</span>
              </div>
              <div className="history-meta">
                <span>{h.duration} мин</span>
                <span>{h.sets} подходов</span>
                <span>{h.volume.toFixed(2)} т</span>
              </div>
            </div>
          ))}
        </section>
      )}

      {tab !== 'history' && (
        <section className="surface program-list">
          {activeList.length === 0 && (
            <div className="empty-state">
              <p>{tab === 'my' ? t('training.noMyPrograms') : t('training.noCoachPrograms')}</p>
              {tab === 'my' && <button className="button button--dark button--wide" onClick={() => go('program')}>{t('program.createOwn')}</button>}
            </div>
          )}
          {activeList.map((exercise, index) => {
            const exCard = exerciseById.get(exercise.exerciseId)
            return (
              <div className="exercise-row" key={exercise.id}>
                <div className="exercise-info">
                  <span className="exercise-index">{String(index + 1).padStart(2, '0')}</span>
                  <div>
                    <strong>{exercise.name}</strong>
                    <span className="muted">{exercise.sets} × {exercise.reps} · {exercise.weight > 0 ? `${exercise.weight} ${t('common.kg')}` : t('today.weight')}</span>
                    {exercise.programType === 'coach' && exercise.coachName && <span className="coach-tag">{t('training.coachLabel', { name: exercise.coachName })}</span>}
                  </div>
                </div>
                {exCard && (exCard.media_type === 'image' || exCard.media_type === 'video')
                  ? <ExerciseVisual exercise={exCard} compact />
                  : exCard && <MuscleMap compact primary={buildAgentCard(exCard).primary} synergists={buildAgentCard(exCard).synergists} view={exercise.view as 'front' | 'back'} />}
                <button className="button button--dark" onClick={() => openPlayer(exercise)}>{t('training.record')}</button>
                <button className="button button--light" onClick={() => { sessionStorage.setItem('forma_ai_context', JSON.stringify({ exercise: { id: exercise.exerciseId, name: exercise.name, sets: exercise.sets, reps: exercise.reps, weight: exercise.weight } })); go('ai') }}>{t('ai.askAbout', { target: exercise.name })}</button>
              </div>
            )
          })}
        </section>
      )}

      {view === 'player' && player && (
        <WorkoutPlayer player={player} exerciseRecord={exerciseById.get(player.exercise.exerciseId) ?? null} setPlayer={setPlayer} onRecord={recordSet} onFinish={finishExercise} onFinishWorkout={finishWorkout} onRestReset={() => setPlayer((p) => p ? { ...p, restSeconds: 0 } : null)} />
      )}
      {view === 'summary' && summary && (
        <div className="surface summary-card">
          <Icon name="check" size={36} className="summary-icon" />
          <h2>{t('common.completed')}</h2>
          <p className="muted">{t('common.goodJob')}</p>
          <div className="summary-stats">
            <div><span>{t('common.duration')}</span><strong>{summary.duration} мин</strong></div>
            <div><span>{t('common.exercisesCount')}</span><strong>{summary.exercises}</strong></div>
            <div><span>{t('common.setsCount')}</span><strong>{summary.sets}</strong></div>
            <div><span>{t('common.volume')}</span><strong>{summary.volume} т</strong></div>
          </div>
          <button className="button button--dark button--wide" onClick={() => { setSummary(null); go('today') }}>{t('common.ok')}</button>
        </div>
      )}
    </div>
  )
}

type WorkoutPlayerProps = {
  player: PlayerState
  exerciseRecord: ExerciseRecord | null
  setPlayer: React.Dispatch<React.SetStateAction<PlayerState | null>>
  onRecord: (weight: number, reps: number, rpe?: number, rir?: number, comment?: string) => Promise<void>
  onFinish: () => void
  onFinishWorkout: () => void
  onRestReset: () => void
}

function WorkoutPlayer({ player, exerciseRecord, setPlayer, onRecord, onFinish, onFinishWorkout, onRestReset }: WorkoutPlayerProps) {
  const exCard = exerciseRecord
  const card = exCard ? buildAgentCard(exCard) : null
  const [weight, setWeight] = useState(player.exercise.weight > 0 ? player.exercise.weight : 10)
  const [reps, setReps] = useState(player.exercise.reps)
  const [rpe, setRpe] = useState<number | null>(null)
  const [rir, setRir] = useState<number | null>(null)
  const [comment, setComment] = useState('')
  const [last, setLast] = useState<{ weight: number; reps: number } | null>(null)
  const [restPaused, setRestPaused] = useState(false)
  const [recordError, setRecordError] = useState(false)
  const restTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const primaryNames = card ? getMuscleNames(card.primary) : []
  const minutes = String(Math.floor(player.restSeconds / 60)).padStart(2, '0')
  const seconds = String(player.restSeconds % 60).padStart(2, '0')

  const record = async () => {
    setRecordError(false)
    try {
      await onRecord(weight, reps, rpe ?? undefined, rir ?? undefined, comment.trim() || undefined)
      setLast({ weight, reps })
      setRpe(null)
      setRir(null)
      setComment('')
    } catch {
      setRecordError(true)
    }
  }

  useEffect(() => {
    if (!restPaused && player.restSeconds > 0) {
      restTimerRef.current = setInterval(() => setPlayer((p) => p ? { ...p, restSeconds: Math.max(0, p.restSeconds - 1) } : null), 1000)
    } else {
      restTimerRef.current && clearInterval(restTimerRef.current)
    }
    return () => { restTimerRef.current && clearInterval(restTimerRef.current) }
  }, [player.restSeconds, restPaused])

  return (
    <div className="surface player-page fast-workout">
      <PageBack onClick={onFinish} title={player.exercise.name} />
      <section className="surface anatomy-card">
        <h2>{player.exercise.name}</h2>
        <p className="muted">{primaryNames.join(', ') || t('exercise.muscles')}</p>
        {exCard?.media_type === 'atlas' ? (
          <Suspense fallback={<div className="atlas3d-status" role="status">{t('atlas.loading')}</div>}>
            <Atlas3D selectedExercise={exCard} selectedMuscleId={card?.primary[0] ?? null} />
          </Suspense>
        ) : exCard && (exCard.media_type === 'image' || exCard.media_type === 'video')
          ? <ExerciseVisual exercise={exCard} />
          : card && <MuscleMap primary={card.primary} synergists={card.synergists} antagonists={card.antagonists} view={exCard?.view === 'back' ? 'back' : 'front'} />}
      </section>
      <section className="surface set-editor">
        <div className="previous-set">
          <strong>{t('recording.loggedSets')}: {player.sets.length}</strong>
          {last && <span>{last.weight} {t('common.kg')} × {last.reps}</span>}
        </div>
        <CounterBig label={t('recording.weight')} value={weight} unit={t('common.kg')} onMinus={() => setWeight((v) => Math.max(0, v - 1))} onPlus={() => setWeight((v) => v + 1)} />
        <CounterBig label={t('recording.repetitions')} value={reps} unit={t('common.reps')} onMinus={() => setReps((v) => Math.max(1, v - 1))} onPlus={() => setReps((v) => v + 1)} />
        <div className="rpe-rir">
          <Counter label='RPE' value={rpe ?? 0} unit='' onMinus={() => setRpe((v: number | null) => v === null ? null : Math.max(1, v - 1))} onPlus={() => setRpe((v: number | null) => Math.min(10, (v ?? 0) + 1))} />
          <Counter label='RIR' value={rir ?? 0} unit='' onMinus={() => setRir((v: number | null) => Math.max(0, (v ?? 0) - 1))} onPlus={() => setRir((v: number | null) => Math.min(20, (v ?? 0) + 1))} />
        </div>
        <input className="program-comment" value={comment} placeholder={t('program.comment')} onChange={(e) => setComment(e.target.value)} />
        <button className="button button--dark button--wide" onClick={() => void record()}>{t('recording.record')}</button>
        {recordError && <p className="error-text" role="alert">{t('recording.localSaveError')}</p>}
        <div className="rest-controls">
          <span className="rest-label">{t('recording.rest')}</span>
          <strong className="rest-time">{minutes}:{seconds}</strong>
          <div className="rest-actions">
            <button className="rest-btn" onClick={() => setRestPaused((p) => !p)}>{restPaused ? t('common.resume') : t('common.pause')}</button>
            <button className="rest-btn" onClick={onRestReset}>{t('common.skip')}</button>
          </div>
        </div>
        <div className="set-history">
          <h4>{t('training.setsLog')}</h4>
          {player.sets.map((e) => (
            <div className="set-row" key={e.setNumber}>
              <span>{e.setNumber}</span><span>{e.weight} {t('common.kg')} × {e.reps}</span>{e.rpe !== undefined ? <span className="muted">· RPE {e.rpe}</span> : null}{e.rir !== undefined ? <span className="muted">· RIR {e.rir}</span> : null}
              {e.comment && <span className="muted">{e.comment}</span>}
            </div>
          ))}
        </div>
      </section>
      <div className="button-pair bottom-actions">
        <button className="button button--light button--wide" onClick={onFinish}>{t('training.finishExercise')}</button>
        <button className="button button--dark button--wide" onClick={onFinishWorkout}>{t('workout.finish')}</button>
      </div>
    </div>
  )
}

function CounterBig({ label, value, unit, onMinus, onPlus }: { label: string; value: number; unit: string; onMinus: () => void; onPlus: () => void }) {
  return (
    <div className="counter-row big">
      <div><span>{label}</span><strong>{value}</strong><small>{unit}</small></div>
      <div className="stepper big"><button onClick={onMinus} aria-label={t('common.decrease')}>–</button><button onClick={onPlus} aria-label={t('common.increase')}>+</button></div>
    </div>
  )
}

function Counter({ label, value, unit, onMinus, onPlus }: { label: string; value: number; unit: string; onMinus: () => void; onPlus: () => void }) {
  return (
    <div className="counter-row">
      <div><span>{label}</span><strong>{value}</strong><small>{unit}</small></div>
      <div className="stepper"><button onClick={onMinus} aria-label={t('common.decrease')}>–</button><button onClick={onPlus} aria-label={t('common.increase')}>+</button></div>
    </div>
  )
}
