import { useCallback, useEffect, useState } from 'react'
import { Icon } from '../../components/Icons'
import { t } from '../../i18n'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import { startWorkoutSession } from '../../lib/offlineQueue'

type ExerciseItem = { id: string; exerciseId: string; name: string; sets: number; reps: number; weight: number; completed: boolean; sort_order: number }
type PageProps = { go: (page: string) => void; pending?: number }

export function TodayPage({ go, pending }: PageProps) {
  const [exercises, setExercises] = useState<ExerciseItem[]>([])
  const [coach, setCoach] = useState<string | null>(null)
  const [sessionStarted, setSessionStarted] = useState(false)

  const loadProgram = useCallback(async () => {
    if (!supabaseConfigured || !supabase) { setExercises([]); return }
    try {
      const linkId = (await supabase.rpc('app_current_link_id')).data
      if (!linkId) { setExercises([]); return }
      const { data: link } = await supabase.from('access_links').select('owner_id').eq('id', linkId).maybeSingle()
      if (link?.owner_id) {
        const { data: me } = await supabase.auth.getSession()
        const { data: owner } = await supabase.from('profiles').select('full_name').eq('id', me.session?.user ?? '').maybeSingle()
        if (owner?.full_name) setCoach(owner.full_name)
      }
      const { data: program } = await supabase
        .from('programs')
        .select('id, program_days(day_index, title, program_items(exercise_id, sets, reps, target_weight_kg, sort_order, exercise:exercises(name_ru)))')
        .eq('client_link_id', linkId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (!program) { setExercises([]); return }
      const todayIndex = new Date().getDay() % 7
      const day = (program.program_days ?? []).find((d: { day_index: number }) => d.day_index === todayIndex) ?? (program.program_days ?? [])[0]
      if (!day) { setExercises([]); return }
      const items = (day.program_items ?? []).map((item: any, index: number) => ({
        id: String(item.id ?? crypto.randomUUID()),
        exerciseId: item.exercise_id,
        name: item.exercise?.name_ru ?? item.exercise_id,
        sets: item.sets ?? 3,
        reps: item.reps ?? 10,
        weight: Number(item.target_weight_kg ?? 0),
        completed: false,
        sort_order: item.sort_order ?? index,
      })).sort((a, b) => a.sort_order - b.sort_order)
      setExercises(items)
    } catch {
      setExercises([])
    }
  }, [])

  useEffect(() => {
    void loadProgram()
  }, [loadProgram])

  const doneCount = exercises.filter((e) => e.completed).length
  const progressPct = exercises.length ? Math.round((doneCount / exercises.length) * 100) : 0
  const todayLabel = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })

  const startWorkout = async () => {
    try {
      await startWorkoutSession()
      setSessionStarted(true)
    } catch (error) {
      console.error('Unable to start a workout session.', error)
    }
  }

  return (
    <div className="surface today-page">
      <div className="today-header">
        <p className="eyebrow">{t('today.header')}</p>
        <h1>{todayLabel}</h1>
        <p className="muted lead">{coach ? `${t('today.coachLine')} ${coach}` : t('today.noCoach')}</p>
      </div>

      <section className="surface today-stats">
        <div className="stat"><span>{t('today.statSetsToday')}</span><strong>{exercises.reduce((s, e) => s + e.sets, 0)}</strong></div>
        <div className="stat"><span>{t('today.statExercises')}</span><strong>{exercises.length}</strong></div>
        <div className="stat"><span>{t('today.statProgress')}</span><strong>{progressPct}%</strong></div>
      </section>

      {sessionStarted ? (
        <div className="surface started-state">
          <h2>{t('workout.inProgress')}</h2>
          <p className="muted">{t('workout.inProgressNote')}</p>
          <button className="button button--dark button--wide" onClick={() => { setSessionStarted(false); void loadProgram() }}>{t('common.continue')}</button>
        </div>
      ) : exercises.length === 0 ? (
        <div className="surface empty-state">
          <p>{t('today.noProgram')}</p>
          <button className="button button--dark button--wide" onClick={() => go('program')}>{t('program.createOwn')}</button>
        </div>
      ) : (
        <>
          <section className="surface progress-section">
            <div className="progress-track"><span className="progress-fill" style={{ width: `${progressPct}%` }} /></div>
            <div className="progress-meta"><span>{doneCount} {t('today.completed')}</span><span>{progressPct}%</span></div>
          </section>
          <section className="surface exercise-list">
            {exercises.map((exercise, index) => (
              <div className={`exercise-row ${exercise.completed ? 'is-done' : ''}`} key={exercise.id}>
                <button className="exercise-row-main" onClick={() => go('training')} >
                  <span className="exercise-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="exercise-row-copy">
                    <strong>{exercise.name}</strong>
                    <span>{exercise.sets} × {exercise.reps} · {exercise.weight > 0 ? `${exercise.weight} ${t('common.kg')}` : t('today.weight')}</span>
                  </span>
                </button>
                <button className={`check-button ${exercise.completed ? 'is-done' : ''}`} onClick={() => setExercises((cur) => cur.map((e) => e.id === exercise.id ? { ...e, completed: !e.completed } : e))} aria-label={exercise.completed ? t('common.done') : `${t('common.done')}: ${exercise.name}`}>
                  {exercise.completed && <Icon name="check" size={17} strokeWidth={2.5} />}
                </button>
              </div>
            ))}
          </section>
          <div className="today-actions">
            <button className="button button--dark button--wide" onClick={startWorkout} disabled={exercises.length === 0}>{t('workout.start')} <Icon name="play" size={18} /></button>
            {((pending ?? 0) > 0) && <span className="pending-hint">{pending} {t('common.pendingSync')}</span>}
          </div>
        </>
      )}
    </div>
  )
}
