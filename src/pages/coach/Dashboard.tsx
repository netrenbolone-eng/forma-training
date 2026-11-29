import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'

type ClientRow = { id: string; name: string; active: boolean; paid_until: string | null; devices_count: number; workouts_count: number; today_exercises: number; today_sets: number; last_seen: string | null; last_workout_at: string | null; progress: string }

type PageProps = { go: (page: string) => void }

export function CoachDashboardPage({ go }: PageProps) {
  const [clients, setClients] = useState<ClientRow[]>([])

  const load = useCallback(async () => {
    if (!supabase) return
    try {
      const { data, error } = await supabase.functions.invoke('admin-list')
      if (error) throw error
      const rows = (data?.links ?? []).filter((r: { role: string }) => r.role === 'client')
      setClients(rows.map((r: any) => ({
        id: r.id, name: r.name ?? `Клиент ${String(r.id).slice(0, 6)}`, active: r.active,
        paid_until: r.paid_until, devices_count: r.devices_count, workouts_count: r.workouts_count,
        today_exercises: r.today_exercises, today_sets: r.today_sets, last_seen: r.last_seen,
        last_workout_at: r.last_workout_at, progress: r.progress,
      })))
    } catch { setClients([]) }
  }, [])

  useEffect(() => { void load() }, [load])

  const active = clients.filter((c) => c.active).length
  const trainedToday = clients.filter((c) => c.today_sets > 0).length
  const missed = clients.filter((c) => c.active && c.today_sets === 0 && c.last_workout_at && new Date(c.last_workout_at) < new Date(Date.now() - 2 * 86400000)).length

  return (
    <div className="surface coach-dashboard">
      <PageBack onClick={() => window.history.back()} title={t('coach.dashboard')} />
      <h1>{t('coach.dashboard')}</h1>
      <div className="stats-grid">
        <section className="surface stat-card"><span>{t('coach.activeClients')}</span><strong>{active}</strong><em>{t('coach.allClients')}</em></section>
        <section className="surface stat-card"><span>{t('coach.trainedToday')}</span><strong>{trainedToday}</strong><em>{t('coach.ofActive')}</em></section>
        <section className="surface stat-card"><span>{t('coach.missed')}</span><strong>{missed}</strong><em>{t('coach.missedNote')}</em></section>
        <section className="surface stat-card"><span>{t('coach.totalWorkouts')}</span><strong>{clients.reduce((s, c) => s + c.workouts_count, 0)}</strong><em>{t('coach.allTime')}</em></section>
      </div>
      <section className="surface client-list">
        <h2>{t('coach.clientsList')}</h2>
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
              <button className="outline-button" onClick={() => go('client')} disabled>{client.active ? t('common.disable') : t('common.enable')}</button>
              <button className="outline-button" onClick={() => { }}>{t('trainer.program')}</button>
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
