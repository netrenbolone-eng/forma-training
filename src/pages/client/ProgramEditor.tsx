import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../../components/Icons'
import { CustomExerciseForm } from '../../components/CustomExerciseForm'
import { ExerciseVisual } from '../../components/ExerciseVisual'
import { MuscleMap } from '../../components/MuscleMap'
import { PageBack } from '../../components/PageBack'
import { ProgramDayTabs } from '../../components/ProgramDayTabs'
import { t } from '../../i18n'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import catalogue from '../../data/exercises.json'
import { buildAgentCard, getMuscleNames, type ExerciseRecord } from '../../lib/agent'
import { getProgramDayTitle, MAX_PROGRAM_DAYS } from '../../lib/programDays'
import { loadCustomExercises } from '../../lib/customExercises'

type ProgramItem = {
  id: string
  exerciseId: string
  name: string
  sets: number
  repsFrom: number
  repsTo: number
  weight: number
  restSeconds: number
  comment: string
  sort_order: number
}
type Day = { id: string; dayIndex: number; title: string; items: ProgramItem[] }

type PageProps = { go: (page: string) => void }

export function ProgramEditorPage({ go }: PageProps) {
  const [title, setTitle] = useState('')
  const [days, setDays] = useState<Day[]>([{ id: 'd0', dayIndex: 0, title: 'День A', items: [] }])
  const [dayIndex, setDayIndex] = useState(0)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [customExercises, setCustomExercises] = useState<ExerciseRecord[]>([])
  const [customExerciseFormOpen, setCustomExerciseFormOpen] = useState(false)
  const [canCreateExercises, setCanCreateExercises] = useState(false)
  const [exerciseLoadError, setExerciseLoadError] = useState(false)

  const allExercises = useMemo(() => [...catalogue, ...customExercises], [customExercises])
  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е')
    if (!q) return allExercises.slice(0, 12)
    return allExercises.filter((e) =>
      [e.name_ru, e.name_latin, ...e.aliases].some((v) =>
        v.toLocaleLowerCase('ru').replace(/ё/g, 'е').includes(q)
      )
    )
  }, [allExercises, query])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      if (!supabase) return
      try {
        const { data: role, error: roleError } = await supabase.rpc('app_current_role')
        if (roleError) throw roleError
        if (!cancelled) setCanCreateExercises(role === 'owner' || role === 'user')
        const exercises = await loadCustomExercises()
        if (!cancelled) setCustomExercises(exercises)
      } catch (error) {
        console.error('Unable to load custom exercises for the program editor.', error)
        if (!cancelled) setExerciseLoadError(true)
      }
    })()
    return () => { cancelled = true }
  }, [])

  const currentDay = days[dayIndex]
  const activeDayId = currentDay.id

  const addExercise = (ex: { id: string; name_ru: string }) => {
    setDays((cur) =>
      cur.map((d) =>
        d.id === activeDayId
          ? {
              ...d,
              items: [
                ...d.items,
                {
                  id: crypto.randomUUID(),
                  exerciseId: ex.id,
                  name: ex.name_ru,
                  sets: 3,
                  repsFrom: 8,
                  repsTo: 12,
                  weight: 0,
                  restSeconds: 90,
                  comment: '',
                  sort_order: d.items.length,
                },
              ],
            }
          : d
      )
    )
    if (query) setQuery('')
  }

  const removeItem = (itemId: string) => {
    setDays((cur) =>
      cur.map((d) =>
        d.id === activeDayId ? { ...d, items: d.items.filter((i) => i.id !== itemId) } : d
      )
    )
  }

  const addDay = (dayIndex: number) => {
    if (days.length >= MAX_PROGRAM_DAYS) return
    if (days.some((day) => day.dayIndex === dayIndex)) return
    const nextDay: Day = {
      id: crypto.randomUUID(),
      dayIndex,
      title: getProgramDayTitle(dayIndex),
      items: [],
    }
    const updatedDays = [...days, nextDay].sort((a, b) => a.dayIndex - b.dayIndex)
    setDays(updatedDays)
    setDayIndex(updatedDays.findIndex((day) => day.id === nextDay.id))
  }

  const removeDay = (day: Day, index: number) => {
    if (days.length <= 1) return
    setDays((current) => current.filter((entry) => entry.id !== day.id))
    setDayIndex((current) => Math.min(current > index ? current - 1 : current, days.length - 2))
  }

  const updateItem = (itemId: string, patch: Partial<ProgramItem>) => {
    setDays((cur) =>
      cur.map((d) =>
        d.id === activeDayId
          ? { ...d, items: d.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) }
          : d
      )
    )
  }

  const saveProgram = async () => {
    if (!supabaseConfigured || !supabase) return
    setSaving(true)
    try {
      const linkId = (await supabase.rpc('app_current_link_id')).data
      if (!linkId) return
      const { data: program, error } = await supabase
        .from('programs')
        .insert({ client_link_id: linkId, trainer_link_id: linkId, title: title || 'Моя программа', version: 1 })
        .select('id')
        .single()
      if (error) throw error
      for (const day of days) {
        const { data: dayRow, error: dayError } = await supabase
          .from('program_days')
          .insert({ program_id: program.id, day_index: day.dayIndex, title: day.title })
          .select('id')
          .single()
        if (dayError) throw dayError
        const rows = day.items.map((item, index) => ({
          program_day_id: dayRow.id,
          exercise_id: item.exerciseId,
          sets: item.sets,
          reps_from: item.repsFrom,
          reps_to: item.repsTo,
          target_weight_kg: item.weight,
          rest_seconds: item.restSeconds,
          comment: item.comment,
          sort_order: index,
        }))
        if (rows.length) {
          const { error: itemsError } = await supabase.from('program_items').insert(rows)
          if (itemsError) throw itemsError
        }
      }
      setSaved(true)
    } catch {
      // ignore
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="surface program-editor">
      <PageBack onClick={() => go('today')} title={t('program.title')} />
      <h1>{t('program.createTitle')}</h1>
      <input
        className="program-comment"
        value={title}
        placeholder={t('program.namePlaceholder')}
        onChange={(e) => setTitle(e.target.value)}
      />
      <ProgramDayTabs
        days={days}
        activeDayIndex={currentDay.dayIndex}
        onSelect={(selectedDay) => setDayIndex(days.findIndex((day) => day.dayIndex === selectedDay))}
        onAdd={addDay}
        onRemove={(removedDay) => {
          const index = days.findIndex((day) => day.dayIndex === removedDay)
          const day = days[index]
          if (day) removeDay(day, index)
        }}
      />
      <div className="search-field">
        <Icon name="search" size={20} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('program.searchExercises')}
        />
      </div>
      {canCreateExercises && (
        <button className="button button--light button--wide custom-exercise-launch" onClick={() => setCustomExerciseFormOpen(true)}>
          <Icon name="plus" size={18} /> {t('customExercise.create')}
        </button>
      )}
      {exerciseLoadError && <p className="error-text" role="alert">{t('customExercise.loadError')}</p>}
      {filtered.map((ex) => {
        const card = buildAgentCard(ex)
        return (
          <section className="surface search-result" key={ex.id}>
            <div className="search-result-top">
              <MuscleMap compact primary={card.primary} synergists={card.synergists} view={ex.view as 'front' | 'back'} />
              <div className="search-result-title">
                <h2>{ex.name_ru}</h2>
              </div>
            </div>
            <ExerciseVisual exercise={ex} compact />
            <p className="result-description">{getMuscleNames(card.primary).join(', ')}</p>
            <button className="button button--dark" onClick={() => addExercise(ex)}>
              {t('program.add')}
            </button>
          </section>
        )
      })}
      <section className="surface program-table">
        <h3>{currentDay.title}</h3>
        {currentDay.items.map((item) => (
          <div className="program-table-row" key={item.id}>
            <strong>{item.name}</strong>
            <span className="muted">
              {item.sets} × {item.repsFrom}-{item.repsTo} · {item.weight} {t('common.kg')} · отдых {item.restSeconds}с
            </span>
            <div className="program-edit-grid">
              <label>
                {t('program.sets')}
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={item.sets}
                  onChange={(e) => updateItem(item.id, { sets: Math.max(1, Number(e.target.value) || 1) })}
                />
              </label>
              <label>
                {t('program.repsFrom')}
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={item.repsFrom}
                  onChange={(e) => updateItem(item.id, { repsFrom: Math.max(1, Number(e.target.value) || 1) })}
                />
              </label>
              <label>
                {t('program.repsTo')}
                <input
                  type="number"
                  min={1}
                  max={300}
                  value={item.repsTo}
                  onChange={(e) => updateItem(item.id, { repsTo: Math.max(1, Number(e.target.value) || 1) })}
                />
              </label>
              <label>
                {t('program.rest')}
                <input
                  type="number"
                  min={0}
                  max={3600}
                  value={item.restSeconds}
                  onChange={(e) => updateItem(item.id, { restSeconds: Math.max(0, Number(e.target.value) || 0) })}
                />
              </label>
            </div>
            <input
              className="program-comment"
              value={item.comment}
              placeholder={t('program.comment')}
              onChange={(e) => updateItem(item.id, { comment: e.target.value })}
            />
            <button className="remove-item" onClick={() => removeItem(item.id)}>
              {t('common.remove')}
            </button>
          </div>
        ))}
      </section>
      <button
        className="button button--dark button--wide"
        onClick={saveProgram}
        disabled={saving || !title}
      >
        {saving ? t('common.loading') : saved ? t('common.saved') : t('common.save')}
      </button>
      {saved && <p className="muted">{t('program.savedNote')}</p>}
      {customExerciseFormOpen && (
        <CustomExerciseForm
          onClose={() => setCustomExerciseFormOpen(false)}
          onCreated={(exercise) => {
            setCustomExercises((current) => [...current, exercise])
            addExercise(exercise)
          }}
        />
      )}
    </div>
  )
}
