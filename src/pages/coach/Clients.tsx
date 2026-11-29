import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'

type ClientRow = { id: string; name: string; active: boolean; paid_until: string | null; workouts_count: number; today_exercises: number; today_sets: number; last_seen: string | null; last_workout_at: string | null; progress: string }

type PageProps = { go: (page: string) => void; subId: string | null; setSubId: (id: string | null) => void }

export function CoachClientsPage({ go, setSubId }: PageProps) {
  const [clients, setClients] = useState<ClientRow[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    if (!supabase) return
    setLoading(true)
    try {
      const { data, error } = await supabase.functions.invoke('admin-list')
      if (error) throw error
      const rows = (data?.links ?? []).filter((r: { role: string }) => r.role === 'client')
      setClients(rows.map((r: any) => ({
        id: r.id, name: r.name ?? `Клиент ${String(r.id).slice(0, 6)}`, active: r.active,
        paid_until: r.paid_until, workouts_count: r.workouts_count, today_exercises: r.today_exercises,
        today_sets: r.today_sets, last_seen: r.last_seen, last_workout_at: r.last_workout_at, progress: r.progress,
      })))
    } catch { setClients([]) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  return (
    <div className="surface coach-clients">
      <PageBack onClick={() => window.history.back()} title={t('coach.clients')} />
      <h1>{t('coach.clients')}</h1>
      <p className="muted lead">{t('coach.clientsSubtitle')}</p>
      {loading ? <div className="empty-state">{t('common.loading')}</div> : null}
      <section className="surface client-list">
        {clients.length === 0 ? <div className="empty-state">{t('coach.noClients')}</div> : clients.map((client) => (
          <div className="client-row" key={client.id}>
            <div className="client-main">
              <strong>{client.name}</strong>
              <span>{client.progress}</span>
              <em className={client.active ? 'status-active' : 'status-disabled'}>{client.active ? t('trainer.statusActive') : t('trainer.statusDisabled')}</em>
            </div>
            <div className="client-meta">
              <span>{t('trainer.workouts')}: {client.workouts_count ?? 0}</span>
              {client.last_workout_at ? <span>· {t('trainer.lastWorkout')}: {new Date(client.last_workout_at).toLocaleDateString('ru-RU')}</span> : null}
            </div>
            <div className="client-actions">
              <button className="outline-button" onClick={() => { }} disabled>{client.active ? t('common.disable') : t('common.enable')}</button>
              <button className="outline-button" onClick={() => { void setSubId(client.id); go('client') }}>{t('coach.open')}</button>
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
