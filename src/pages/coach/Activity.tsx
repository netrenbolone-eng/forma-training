import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'

type Entry = { id: string; client: string; exercise: string; weight: number; reps: number; performed_at: string; comment: string | null }

type PageProps = { go: (page: string) => void }

export function CoachActivityPage({ go }: PageProps) {
  void go
  const [entries, setEntries] = useState<Entry[]>([])

  const load = useCallback(async () => {
    if (!supabase) return
    try {
      const me: any = await supabase.functions.invoke('auth-me', { body: { action: 'me' } })
      const myClients: string[] = []
      if (me?.links) {
        for (const l of me.links) {
          if (l.role === 'client') myClients.push(l.id)
        }
      }
      if (!myClients.length) { setEntries([]); return }
      const since = new Date(Date.now() - 14 * 86400000).toISOString()
      const { data } = await supabase.from('set_logs').select('id,client_link_id,exercise_id,weight_kg,reps,performed_at,note').in('client_link_id', myClients).gte('performed_at', since).order('performed_at', { ascending: false }).limit(200)
      const rows: Entry[] = []
      for (const r of data ?? []) {
        const clientName = `Клиент ${String(r.client_link_id).slice(0, 6)}`
        const { data: ex } = await supabase.from('exercises').select('name_ru').eq('id', r.exercise_id).maybeSingle()
        rows.push({ id: r.id, client: clientName, exercise: ex?.name_ru ?? r.exercise_id, weight: r.weight_kg, reps: r.reps, performed_at: r.performed_at, comment: r.note ?? null })
      }
      setEntries(rows)
    } catch { setEntries([]) }
  }, [])

  useEffect(() => { void load() }, [load])

  return (
    <div className="surface coach-activity">
      <PageBack onClick={() => window.history.back()} title={t('coach.activity')} />
      <h1>{t('coach.activity')}</h1>
      <p className="muted lead">{t('coach.activitySubtitle')}</p>
      <section className="surface activity-list">
        {entries.length === 0 ? <div className="empty-state">{t('coach.noActivity')}</div> : entries.map((e) => (
          <div className="activity-row" key={e.id}>
            <div>
              <strong>{e.client}</strong>
              <span className="muted">{e.exercise} · {e.weight} {t('common.kg')} × {e.reps}</span>
            </div>
            <span>{new Date(e.performed_at).toLocaleString('ru-RU')}</span>
          </div>
        ))}
      </section>
    </div>
  )
}
