import { useEffect, useMemo, useState } from 'react'
import { Icon } from '../../components/Icons'
import { MuscleMap } from '../../components/MuscleMap'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'
import catalogue from '../../data/exercises.json'
import { buildAgentCard, getMuscleNames } from '../../lib/agent'

type Item = {
  id: string
  exerciseId: string
  name: string
  sets: number
  repsFrom: number
  repsTo: number
  weight: number
  restSeconds: number
  tempo: string
  rpe: number | null
  rir: number | null
  instruction: string
  videoUrl: string
  sort_order: number
}
type Day = { id: string; dayIndex: number; title: string; items: Item[] }

type PageProps = { go: (page: string) => void; subId: string | null; setSubId: (id: string | null) => void }

export function CoachProgramBuilderPage({ go, subId, setSubId }: PageProps) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [days, setDays] = useState<Day[]>([{ id: 'd0', dayIndex: 0, title: 'День A', items: [] }])
  const [dayIndex, setDayIndex] = useState(0)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е')
    if (!q) return catalogue.slice(0, 12)
    return catalogue.filter((e) =>
      [e.name_ru, e.name_latin, ...e.aliases].some((v) =>
        v.toLocaleLowerCase('ru').replace(/ё/g, 'е').includes(q)
      )
    )
  }, [query])

  useEffect(() => {
    if (!subId || !supabase) return
    ;(async () => {
      const { data: program } = await supabase.from('programs').select('title, description').eq('id', subId).maybeSingle()
      if (program) {
        setTitle(program.title ?? '')
        setDescription(program.description ?? '')
      }
      const { data: pdays } = await supabase.from('program_days').select('id, day_index, title').eq('program_id', subId).order('day_index', { ascending: true })
      const loaded: Day[] = []
      for (const d of pdays ?? []) {
        const { data: items } = await supabase
          .from('program_items')
          .select('exercise_id, sets, reps_from, reps_to, target_weight_kg, rest_seconds, tempo, rpe, rir, instruction, video_url, sort_order')
          .eq('program_day_id', d.id)
          .order('sort_order', { ascending: true })
        loaded.push({
          id: `day-${d.id}`,
          dayIndex: d.day_index,
          title: d.title,
          items: (items ?? []).map((it) => ({
            id: `item-${crypto.randomUUID()}`,
            exerciseId: it.exercise_id,
            name: '',
            sets: it.sets,
            repsFrom: it.reps_from ?? 8,
            repsTo: it.reps_to ?? 12,
            weight: Number(it.target_weight_kg ?? 0),
            restSeconds: it.rest_seconds ?? 90,
            tempo: it.tempo ?? '',
            rpe: it.rpe ?? null,
            rir: it.rir ?? null,
            instruction: it.instruction ?? '',
            videoUrl: it.video_url ?? '',
            sort_order: it.sort_order,
          })),
        })
      }
      setDays(loaded)
    })()
  }, [subId])

  const activeDay = days[dayIndex]

  const addExercise = (ex: { id: string; name_ru: string }) => {
    setDays((cur) =>
      cur.map((d) =>
        d.id === activeDay.id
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
                  tempo: '',
                  rpe: null,
                  rir: null,
                  instruction: '',
                  videoUrl: '',
                  sort_order: d.items.length,
                },
              ],
            }
          : d
      )
    )
    setQuery('')
  }

  const updateItem = (itemId: string, patch: Partial<Item>) => {
    setDays((cur) =>
      cur.map((d) =>
        d.id === activeDay.id
          ? { ...d, items: d.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i)) }
          : d
      )
    )
  }

  const moveItem = (itemId: string, dir: number) => {
    const d = activeDay
    const idx = d.items.findIndex((i) => i.id === itemId)
    const target = idx + dir
    if (target < 0 || target >= d.items.length) return
    const items = [...d.items]
    ;[items[idx], items[target]] = [items[target], items[idx]]
    items.forEach((it, i) => {
      it.sort_order = i
    })
    setDays((cur) =>
      cur.map((day) => (day.id === d.id ? { ...day, items } : day))
    )
  }

  const save = async () => {
    if (!supabase) return
    setSaving(true)
    try {
      const me: any = await supabase.functions.invoke('auth-me', { body: { action: 'me' } })
      const linkId = me?.linkId
      if (!linkId) return

      let programId = subId
      if (!programId) {
        const { data, error } = await supabase
          .from('programs')
          .insert({ title: title || 'Программа', description, trainer_link_id: linkId, client_link_id: linkId, version: 1 })
          .select('id')
          .single()
        if (error) throw error
        programId = data.id
      } else {
        const { error } = await supabase.from('programs').update({ title, description }).eq('id', programId)
        if (error) throw error
      }

      for (const day of days) {
        let dayId: string | null = day.id.startsWith('day-') ? null : day.id
        if (!dayId) {
          const { data: drow, error: derr } = await supabase
            .from('program_days')
            .upsert({ program_id: programId, day_index: day.dayIndex, title: day.title }, { onConflict: 'program_id, day_index' })
            .select('id')
            .single()
          if (derr) throw derr
          dayId = drow.id
        }
        const { error: delError } = await supabase.from('program_items').delete().eq('program_day_id', dayId)
        if (delError) throw delError
        const rows = day.items.map((it, index) => ({
          program_day_id: dayId,
          exercise_id: it.exerciseId,
          sets: it.sets,
          reps_from: it.repsFrom,
          reps_to: it.repsTo,
          target_weight_kg: it.weight,
          rest_seconds: it.restSeconds,
          tempo: it.tempo,
          rpe: it.rpe,
          rir: it.rir,
          instruction: it.instruction,
          video_url: it.videoUrl,
          sort_order: index,
        }))
        if (rows.length) {
          const { error: ierr } = await supabase.from('program_items').insert(rows)
          if (ierr) throw ierr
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
    <div className="surface program-builder">
      <PageBack onClick={() => { setSubId(null); go('programs') }} title={subId ? t('program.edit') : t('program.createNew')} />
      <h1>{subId ? t('program.editTitle') : t('program.createTitle')}</h1>
      <input
        className="program-comment"
        value={title}
        placeholder={t('program.namePlaceholder')}
        onChange={(e) => setTitle(e.target.value)}
      />
      <input
        className="program-comment"
        value={description}
        placeholder={t('program.descriptionPlaceholder')}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="day-tabs">
        {days.map((d, i) => (
          <button
            key={d.id}
            className={`day-tab ${i === dayIndex ? 'is-selected' : ''}`}
            onClick={() => setDayIndex(i)}
          >
            {d.title}
          </button>
        ))}
        <button
          className="button button--light"
          onClick={() =>
            setDays([
              ...days,
              {
                id: crypto.randomUUID(),
                dayIndex: days.length,
                title: `День ${String.fromCharCode(65 + days.length)}`,
                items: [],
              },
            ])
          }
        >
          + {t('program.addDay')}
        </button>
      </div>
      <div className="search-field">
        <Icon name="search" size={20} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('program.searchExercises')}
        />
      </div>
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
            <p className="result-description">{getMuscleNames(card.primary).join(', ')}</p>
            <button className="button button--dark" onClick={() => addExercise(ex)}>
              {t('program.add')}
            </button>
          </section>
        )
      })}
      <section className="surface program-table">
        <h3>{activeDay.title}</h3>
        {activeDay.items.map((item) => (
          <div className="program-table-row" key={item.id}>
            <div>
              <strong>{item.name}</strong>
              <span className="muted">
                {item.sets} × {item.repsFrom}-{item.repsTo} · {item.weight} {t('common.kg')} · отдых {item.restSeconds}с
              </span>
            </div>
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
              value={item.instruction}
              placeholder={t('program.instruction')}
              onChange={(e) => updateItem(item.id, { instruction: e.target.value })}
            />
            <div className="program-edit-grid">
              <label>
                {t('program.tempo')}
                <input value={item.tempo} onChange={(e) => updateItem(item.id, { tempo: e.target.value })} />
              </label>
              <label>
                {t('program.rpe')}
                <input
                  type="number"
                  min={1}
                  max={10}
                  step={0.5}
                  value={item.rpe ?? ''}
                  onChange={(e) => updateItem(item.id, { rpe: e.target.value ? Number(e.target.value) : null })}
                />
              </label>
              <label>
                {t('program.rir')}
                <input
                  type="number"
                  min={0}
                  max={30}
                  value={item.rir ?? ''}
                  onChange={(e) => updateItem(item.id, { rir: e.target.value ? Number(e.target.value) : null })}
                />
              </label>
              <label>
                {t('program.video')}
                <input value={item.videoUrl} placeholder="https://..." onChange={(e) => updateItem(item.id, { videoUrl: e.target.value })} />
              </label>
            </div>
            <button className="remove-item" onClick={() => updateDayItems((items) => items.filter((i) => i.id !== item.id))}>
              {t('common.remove')}
            </button>
            <button className="outline-button" onClick={() => moveItem(item.id, -1)} disabled={activeDay.items[0]?.id === item.id}>
              {t('program.up')}
            </button>
            <button className="outline-button" onClick={() => moveItem(item.id, 1)} disabled={activeDay.items[activeDay.items.length - 1]?.id === item.id}>
              {t('program.down')}
            </button>
          </div>
        ))}
      </section>
      <button
        className="button button--dark button--wide"
        onClick={save}
        disabled={saving || !title}
      >
        {saving ? t('common.loading') : saved ? t('common.saved') : t('common.save')}
      </button>
      {saved && <p className="muted">{t('program.versionNote')}</p>}
    </div>
  )

  function updateDayItems(patch: (items: Item[]) => Item[]) {
    setDays((cur) =>
      cur.map((d) => (d.id === activeDay.id ? { ...d, items: patch(d.items) } : d))
    )
  }
}
