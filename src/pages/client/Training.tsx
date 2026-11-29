import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '../../components/Icons'
import { PageBack } from '../../components/PageBack'
import { MuscleMap } from '../../components/MuscleMap'
import { t } from '../../i18n'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import {
  enqueueSet,
  startWorkoutSession,
  finishWorkoutSession,
  getActiveWorkoutSession,
  syncOutbox,
} from '../../lib/offlineQueue'
import catalogue from '../../data/exercises.json'
import { buildAgentCard, getMuscleNames } from '../../lib/agent'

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
  coachName?: string
}
type SetEntry = { setNumber: number; weight: number; reps: number; completed: boolean; rpe?: number; rir?: number; comment: string; eventId?: string }

type PageProps = { go: (page: string) => void; pending?: number }

export function TrainingPage({ go }: PageProps) {
  const [myPrograms, setMyPrograms] = useState<ExerciseItem[]>([])
  const [coachPrograms, setCoachPrograms] = useState<Array<{ program: ExerciseItem[]; coachName: string; programId: string }>>([])
  const [history, setHistory] = useState<Array<{ id: string; date: string; duration: number; sets: number; volume: number; programType: string }>>([])
  const [tab, setTab] = useState<'my' | 'coach' | 'history'>('my')
  const [view, setView] = useState<'list' | 'player' | 'summary'>('list')
  const [player, setPlayer] = useState<{ exercise: ExerciseItem; sets: SetEntry[]; restSeconds: number; startedAt: string | null } | null>(null)
  const [summary, setSummary] = useState<{ duration: number; exercises: number; sets: number; volume: number } | null>(null)
  const restTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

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
        .select('id, program_id, program_version_id, trainer_link_id, active, programs(id, title, program_type, program_days(day_index, title, program_items(exercise_id, sets, reps, target_weight_kg, reps_from, reps_to, rest_seconds, tempo, rpe, rir, video_url, instruction, sort_order, exercise:exercises(name_ru, name_latin, view))))')
        .eq('client_link_id', linkId)
        .eq('active', true)

      const coachItems: Array<{ program: ExerciseItem[]; coachName: string; programId: string }> = []
      for (const a of (assigned ?? []) as any[]) {
        const p = a.programs
        if (!p) continue
        const { data: prof } = await supabase.from('profiles').select('full_name').eq('id', a.trainer_link_id).maybeSingle()
        const items: ExerciseItem[] = []
        for (const d of p.program_days ?? []) {
          for (const it of d.program_items ?? []) {
            items.push({
              id: String(it.id ?? crypto.randomUUID()),
              exerciseId: it.exercise_id,
              name: (it.exercise as any)?.name_ru ?? it.exercise_id,
              sets: it.sets ?? 3,
              reps: it.reps ?? 10,
              weight: Number(it.target_weight_kg ?? 0),
              completed: false,
              sort_order: it.sort_order ?? 0,
              view: (it.exercise as any)?.view ?? 'front',
              programId: p.id,
              programType: 'coach',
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
    if (!player) { restTimerRef.current && clearInterval(restTimerRef.current); restTimerRef.current = null; return }
    if (player.restSeconds > 0) {
      restTimerRef.current = setInterval(() => setPlayer((p) => p ? { ...p, restSeconds: Math.max(0, p.restSeconds - 1) } : null), 1000)
    } else {
      restTimerRef.current && clearInterval(restTimerRef.current)
    }
    return () => { restTimerRef.current && clearInterval(restTimerRef.current) }
  }, [player])

  const activeList = tab === 'my' ? myPrograms : tab === 'coach' ? coachPrograms.flatMap((c) => c.program) : []

  const openPlayer = (exercise: ExerciseItem) => {
    setPlayer({ exercise, sets: [], restSeconds: 0, startedAt: null })
    setView('player')
  }

  const recordSet = async (weight: number, reps: number) => {
    if (!player) return
    const entry: SetEntry = { setNumber: player.sets.length + 1, weight, reps, completed: true, comment: '' }
    setPlayer((p) => p ? { ...p, sets: [...p.sets, entry], restSeconds: 72 } : null)
    if (!supabase) return
    try {
      const { data: session } = await supabase.auth.getSession()
      if (!session.session) await supabase.auth.signInAnonymously()
      let sessionId: string | undefined
      const active = await getActiveWorkoutSession()
      if (active) sessionId = active
      else { const created = await startWorkoutSession(player.exercise.programId ?? undefined); sessionId = created }
      if (sessionId) {
        await enqueueSet({ exerciseId: player.exercise.exerciseId, weight, reps, workoutSessionId: sessionId, source: 'manual' })
        await syncOutbox()
      }
    } catch {
      // kept locally; synced when back online
    }
  }

  const finishExercise = () => {
    if (!player) return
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
    const duration = player.startedAt ? Math.floor((Date.now() - new Date(player.startedAt).getTime()) / 60000) : 0
    const sets = player.sets.length
    const volume = player.sets.reduce((s, e) => s + e.weight * e.reps, 0) / 1000
    setSummary({ duration, exercises: 1, sets, volume })
    setView('summary')
    setPlayer(null)
    void loadData()
  }

  const tabLabels: Record<'my' | 'coach' | 'history', string> = { my: t('training.tabMy'), coach: t('training.tabCoach'), history: t('training.tabHistory') }

  return (
    <div className="surface training-page">
      <PageBack onClick={() => go('today')} title={t('training.title')} />
      <h1>{t('training.title')}</h1>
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
            const exCard = catalogue.find((c) => c.id === exercise.exerciseId)
            return (
              <div className="exercise-row" key={exercise.id}>
                <div className="exercise-info">
                  <span className="exercise-index">{String(index + 1).padStart(2, '0')}</span>
                  <div>
                    <strong>{exercise.name}</strong>
                    <span className="muted">{exercise.sets} × {exercise.reps} · {exercise.weight > 0 ? `${exercise.weight} {t('common.kg')}` : t('today.weight')}</span>
                    {exercise.programType === 'coach' && exercise.coachName && <span className="coach-tag">{t('training.coachLabel', { name: exercise.coachName })}</span>}
                  </div>
                </div>
                {exCard && <MuscleMap compact primary={buildAgentCard(exCard).primary} synergists={buildAgentCard(exCard).synergists} view={exercise.view as 'front' | 'back'} />}
                <button className="button button--dark" onClick={() => openPlayer(exercise)}>{t('training.record')}</button>
                <button className="button button--light" onClick={() => { sessionStorage.setItem('forma_ai_context', JSON.stringify({ exercise: { id: exercise.exerciseId, name: exercise.name, sets: exercise.sets, reps: exercise.reps, weight: exercise.weight } })); go('ai') }}>{t('ai.askAbout', { target: exercise.name })}</button>
              </div>
            )
          })}
        </section>
      )}

      {view === 'player' && player && (
        <WorkoutPlayer player={player} setPlayer={setPlayer} onRecord={recordSet} onFinish={finishExercise} onFinishWorkout={finishWorkout} onRestReset={() => setPlayer((p) => p ? { ...p, restSeconds: 0 } : null)} />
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
  player: { exercise: ExerciseItem; sets: SetEntry[]; restSeconds: number; startedAt: string | null }
  setPlayer: React.Dispatch<React.SetStateAction<{ exercise: ExerciseItem; sets: SetEntry[]; restSeconds: number; startedAt: string | null } | null>>
  onRecord: (weight: number, reps: number) => void
  onFinish: () => void
  onFinishWorkout: () => void
  onRestReset: () => void
}

function WorkoutPlayer({ player, setPlayer, onRecord, onFinish, onFinishWorkout, onRestReset }: WorkoutPlayerProps) {
  const exCard = catalogue.find((c) => c.id === player.exercise.exerciseId)
  const card = exCard ? buildAgentCard(exCard) : null
  const [weight, setWeight] = useState(player.exercise.weight > 0 ? player.exercise.weight : 10)
  const [reps, setReps] = useState(player.exercise.reps)
  const [rpe, setRpe] = useState<number | null>(null)
  const [rir, setRir] = useState<number | null>(null)
  const [comment, setComment] = useState('')
  const [last, setLast] = useState<{ weight: number; reps: number } | null>(null)
  const [restPaused, setRestPaused] = useState(false)
  const restTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const primaryNames = card ? getMuscleNames(card.primary) : []
  const minutes = String(Math.floor(player.restSeconds / 60)).padStart(2, '0')
  const seconds = String(player.restSeconds % 60).padStart(2, '0')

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
        {card && <MuscleMap primary={card.primary} synergists={card.synergists} antagonists={card.antagonists} view='front' />}
      </section>
      <section className="surface set-editor">
        <div className="previous-set">
          <strong>{t('recording.loggedSets')}: {player.sets.length}</strong>
          {last && <span>{last.weight} {t('common.kg')} × {last.reps}</span>}
        </div>
        <CounterBig label={t('recording.weight')} value={weight} unit={t('common.kg')} onMinus={() => setWeight((v) => Math.max(0, v - 1))} onPlus={() => setWeight((v) => v + 1)} />
        <CounterBig label={t('recording.repetitions')} value={reps} unit={t('common.reps')} onMinus={() => setReps((v) => Math.max(1, v - 1))} onPlus={() => setReps((v) => v + 1)} />
        <div className="rpe-rir">
          <Counter label='RPE' value={rpe ?? 0} unit='' onMinus={() => setRpe((v: number | null) => Math.max(0, (v ?? 0) - 1))} onPlus={() => setRpe((v: number | null) => Math.min(10, (v ?? 0) + 1))} />
          <Counter label='RIR' value={rir ?? 0} unit='' onMinus={() => setRir((v: number | null) => Math.max(0, (v ?? 0) - 1))} onPlus={() => setRir((v: number | null) => (v ?? 0) + 1)} />
        </div>
        <input className="program-comment" value={comment} placeholder={t('program.comment')} onChange={(e) => setComment(e.target.value)} />
        <button className="button button--dark button--wide" onClick={() => { onRecord(weight, reps); setLast({ weight, reps }); setComment('') }}>{t('recording.record')}</button>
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
              <span>{e.setNumber}</span><span>{e.weight} {t('common.kg')} × {e.reps}</span>{e.rpe ? <span className="muted">· RPE {e.rpe}</span> : null}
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
