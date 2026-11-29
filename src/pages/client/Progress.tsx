import { useCallback, useEffect, useMemo, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import catalogue from '../../data/exercises.json'

type LogRow = { exercise_id: string; weight_kg: number; reps: number; performed_at: string; source?: string }
type Measurement = { weight_kg?: number; chest_cm?: number; waist_cm?: number; measured_at: string }

type PageProps = { go: (page: string) => void }

export function ProgressPage({ go }: PageProps) {
  const [logs, setLogs] = useState<LogRow[]>([])
  const [measurements, setMeasurements] = useState<Measurement[]>([])
  const [exerciseId, setExerciseId] = useState<string>('')
  const [newWeight, setNewWeight] = useState<number | null>(null)

  const loadLogs = useCallback(async () => {
    if (!supabaseConfigured || !supabase) { setLogs([]); return }
    try {
      const since = new Date(Date.now() - 90 * 86400000).toISOString()
      const { data } = await supabase.from('set_logs').select('exercise_id,weight_kg,reps,performed_at').gte('performed_at', since).order('performed_at', { ascending: true }).limit(1000)
      setLogs(data ?? [])
      const { data: meas } = await supabase.from('body_measurements').select('weight_kg,chest_cm,waist_cm,measured_at').order('measured_at', { ascending: true })
      setMeasurements(meas ?? [])
    } catch { setLogs([]) }
  }, [])

  useEffect(() => { void loadLogs() }, [loadLogs])

  const visible = useMemo(() => logs.filter((r) => !exerciseId || r.exercise_id === exerciseId), [logs, exerciseId])

  const weeksAgo = (n: number) => new Date(Date.now() - n * 7 * 86400000).toISOString().split('T')[0]
  const weekly = useMemo(() => {
    const rows: Array<{ week: string; volume: number; sets: number; workouts: number }> = []
    for (let i = 3; i >= 0; i--) {
      const start = weeksAgo(i + 1); const end = weeksAgo(i)
      const part = logs.filter((r) => r.performed_at >= start && r.performed_at < end)
      const volume = part.reduce((s, r) => s + r.weight_kg * r.reps, 0) / 1000
      const workouts = new Set(part.map((r) => r.performed_at.slice(0, 10))).size
      rows.push({ week: `${start} — ${end}`, volume: Number(volume.toFixed(2)), sets: part.length, workouts })
    }
    return rows
  }, [logs])

  const byExercise = useMemo(() => {
    const map = new Map<string, { id: string; name: string; best: number; sets: number; volume: number; last: string }>()
    for (const r of logs) {
      const rec = catalogue.find((c) => c.id === r.exercise_id)
      const name = rec?.name_ru ?? r.exercise_id
      const cur = map.get(r.exercise_id) ?? { id: r.exercise_id, name, best: 0, sets: 0, volume: 0, last: '' }
      cur.best = Math.max(cur.best, r.weight_kg)
      cur.sets += 1
      cur.volume += r.weight_kg * r.reps
      if (!cur.last || r.performed_at > cur.last) cur.last = r.performed_at
      map.set(r.exercise_id, cur)
    }
    return Array.from(map.values()).sort((a, b) => b.volume - a.volume)
  }, [logs])

  const totalVolume = logs.reduce((s, r) => s + r.weight_kg * r.reps, 0) / 1000
  const workoutDays = new Set(logs.map((r) => r.performed_at.slice(0, 10))).size

  const addMeasurement = async () => {
    if (!supabase || newWeight === null) return
    const today = new Date().toISOString().split('T')[0]
    await supabase.from('body_measurements').upsert({ client_link_id: (await supabase.rpc('app_current_link_id')).data, measured_at: today, weight_kg: newWeight })
    setNewWeight(null)
    void loadLogs()
  }

  return (
    <div className="surface progress-page">
      <PageBack onClick={() => go('today')} title={t('progress.title')} />
      <h1>{t('progress.title')}</h1>
      <p className="muted lead">{t('progress.subtitle')}</p>

      <div className="stats-grid">
        <section className="surface stat-card"><span>{t('progress.workouts')}</span><strong>{workoutDays}</strong><em>{t('progress.days')}</em></section>
        <section className="surface stat-card"><span>{t('progress.sets')}</span><strong>{logs.length}</strong><em>{t('progress.total')}</em></section>
        <section className="surface stat-card"><span>{t('progress.volume')}</span><strong>{totalVolume.toFixed(2)} {t('history.tons')}</strong><em>{t('progress.allTime')}</em></section>
        <section className="surface stat-card"><span>{t('progress.exercises')}</span><strong>{byExercise.length}</strong><em>{t('progress.unique')}</em></section>
      </div>

      <section className="surface chart-card">
        <div className="chart-title"><h2>{t('progress.volumeChart')}</h2><p className="muted">{t('progress.volumeHint')}</p></div>
        <VolumeChart rows={weekly} />
      </section>

      <section className="surface exercise-list">
        <h2>{t('progress.byExercise')}</h2>
        <div className="history-exercise-select">
          <label>{t('history.selectExercise')}</label>
          <select value={exerciseId} onChange={(e) => setExerciseId(e.target.value)}>
            <option value="">{t('progress.allExercises')}</option>
            {catalogue.map((item) => <option key={item.id} value={item.id}>{item.name_ru}</option>)}
          </select>
        </div>
        {byExercise.map((item) => (
          <div className="exercise-row" key={item.id}>
            <div>
              <strong>{item.name}</strong>
              <span className="muted">{item.best.toFixed(1)} {t('common.kg')} · {item.sets} {t('history.sets')} · {item.volume.toFixed(1)} т</span>
            </div>
            <button className="button button--light" onClick={() => { setExerciseId(item.id); go('progress') }}>{t('progress.viewHistory')}</button>
          </div>
        ))}
        {byExercise.length === 0 && <div className="empty-state">{t('progress.noData')}</div>}
      </section>

      {exerciseId && (
        <section className="surface history-detail">
          <PageBack onClick={() => setExerciseId('')} title={catalogue.find((c) => c.id === exerciseId)?.name_ru ?? ''} />
          <h2>{t('progress.history')}</h2>
          <table className="history-table">
            <thead><tr><th>{t('progress.date')}</th><th>{t('progress.weight')}</th><th>{t('progress.reps')}</th><th>{t('progress.volume')}</th></tr></thead>
            <tbody>
              {visible.map((row) => {
                const volume = row.weight_kg * row.reps / 1000
                return <tr key={row.performed_at + row.exercise_id}><td>{new Date(row.performed_at).toLocaleDateString('ru-RU')}</td><td>{row.weight_kg} кг</td><td>{row.reps}</td><td>{volume.toFixed(2)} т</td></tr>
              })}
            </tbody>
          </table>
          {visible.length === 0 && <div className="empty-state">{t('progress.noHistory')}</div>}
        </section>
      )}

      <section className="surface measurements-card">
        <h2>{t('progress.measurements')}</h2>
        <CounterField label={t('progress.bodyWeight')} value={newWeight} unit={t('common.kg')} onChange={(v) => setNewWeight(v)} />
        <button className="button button--dark button--wide" onClick={addMeasurement} disabled={newWeight === null}>{t('progress.saveMeasurement')}</button>
        <div className="measurements-list">
          {measurements.map((m) => (
            <div className="measurement-row" key={m.measured_at}>
              <span>{new Date(m.measured_at).toLocaleDateString('ru-RU')}</span>
              <span>{m.weight_kg != null ? `${m.weight_kg} кг` : '—'}</span>
              {m.chest_cm != null && <span>Грудь {m.chest_cm} см</span>}
              {m.waist_cm != null && <span>Талия {m.waist_cm} см</span>}
            </div>
          ))}
          {measurements.length === 0 && <div className="empty-state">{t('progress.noMeasurements')}</div>}
        </div>
      </section>
    </div>
  )
}

function VolumeChart({ rows }: { rows: Array<{ week: string; volume: number; sets: number; workouts: number }> }) {
  const values = rows.map((r) => r.volume)
  const min = Math.min(0, ...values)
  const max = Math.max(...values) || 1
  const points = values.map((v, i) => {
    const x = 12 + (320 * i) / Math.max(1, values.length - 1)
    const y = 150 - ((v - min) / (max - min || 1)) * 110
    return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
  }).join(' ')
  return <svg className="progress-chart" viewBox="0 0 360 190" role="img" aria-label="Объём нагрузки">
    <path d="M12 165H352M12 120H352M12 75H352M12 30H352" stroke="#e6e7e8" strokeWidth={1} />
    <path d={points} fill="none" stroke="#292b2e" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    <path d={`${points} L352 165 L12 165Z`} fill="url(#chart-fill2)" />
    <defs><linearGradient id="chart-fill2" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#8d9298" stopOpacity=".22"/><stop offset="1" stopColor="#8d9298" stopOpacity="0"/></linearGradient></defs>
  </svg>
}

function CounterField({ label, value, unit, onChange }: { label: string; value: number | null; unit: string; onChange: (v: number | null) => void }) {
  return <div className="counter-row"><div><span>{label}</span><strong>{value != null ? value : '—'}</strong><small>{unit}</small></div><input type="number" step="0.1" min="0" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} placeholder="0" /></div>
}
