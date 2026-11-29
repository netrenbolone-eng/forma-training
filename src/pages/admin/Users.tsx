import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'

type LinkRow = { id: string; role: string; active: boolean; paid_until: string | null; email: string | null; devices_count: number; workouts_count: number; last_seen: string | null }

type PageProps = { go: (page: string) => void }

export function AdminUsersPage({ go }: PageProps) {
  const [links, setLinks] = useState<LinkRow[]>([])
  const [loading, setLoading] = useState(false)
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())

  const load = useCallback(async () => {
    setLoading(true)
    if (!supabase) return
    try {
      const { data, error } = await supabase.functions.invoke('admin-list')
      if (error) throw error
      setLinks((data?.links ?? []).map((r: any) => ({
        id: r.id, role: r.role, active: r.active, paid_until: r.paid_until, email: r.email ?? null,
        devices_count: r.devices_count, workouts_count: r.workouts_count, last_seen: r.last_seen,
      })))
    } catch { setLinks([]) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  const toggle = async (row: LinkRow) => {
    setBusyIds((prev) => new Set([...prev, row.id]))
    if (!supabase) return
    try {
      await supabase.functions.invoke('set-link-status', { body: { linkId: row.id, active: !row.active } })
      void load()
    } catch { /* ignore */ } finally {
      setBusyIds((prev) => { const n = new Set(prev); n.delete(row.id); return n })
    }
  }

  const extend = async (row: LinkRow) => {
    const date = window.prompt(t('admin.extendPrompt'), row.paid_until ? row.paid_until.slice(0, 10) : '')
    if (!date) return
    setBusyIds((prev) => new Set([...prev, row.id]))
    if (!supabase) return
    try {
      await supabase.functions.invoke('set-link-status', { body: { linkId: row.id, paidUntil: date } })
      void load()
    } catch { /* ignore */ } finally {
      setBusyIds((prev) => { const n = new Set(prev); n.delete(row.id); return n })
    }
  }

  return (
    <div className="surface admin-users">
      <PageBack onClick={() => go('profile')} title={t('nav.users')} />
      <h1>{t('nav.users')}</h1>
      <p className="muted lead">{t('admin.usersSubtitle')}</p>
      <section className="surface link-list">
        {loading ? <div className="empty-state">{t('common.loading')}</div> : null}
        {links.length === 0 && !loading && <div className="empty-state">{t('admin.noLinks')}</div>}
        {links.map((row) => (
          <div className="admin-link" key={row.id}>
            <div className="admin-link-head">
              <strong>{row.role === 'owner' ? t('admin.role_owner') : row.role === 'user' ? t('admin.role_user') : t('admin.role_client')} #{String(row.id).slice(0, 6)}</strong>
              <span className={row.active ? 'status-active' : 'status-disabled'}>{row.active ? t('trainer.statusActive') : t('trainer.statusDisabled')}</span>
            </div>
            <div className="admin-link-meta">{t('admin.email')}: {row.email ?? t('admin.noEmail')}</div>
            <div className="admin-link-meta">{t('admin.paidUntil')}: {row.paid_until ? new Date(row.paid_until).toLocaleDateString('ru-RU') : t('admin.noExpiry')}</div>
            <div className="admin-link-meta">{t('admin.devices')}: {row.devices_count} · {t('trainer.workoutsCount')}: {row.workouts_count}</div>
            {row.last_seen && <div className="admin-link-meta">{t('trainer.lastSeen')}: {new Date(row.last_seen).toLocaleString('ru-RU')}</div>}
            <div className="button-pair">
              <button className="button button--light" onClick={() => toggle(row)} disabled={busyIds.has(row.id)}>{busyIds.has(row.id) ? t('common.loading') : (row.active ? t('common.disable') : t('common.enable'))}</button>
              <button className="button button--light" onClick={() => extend(row)} disabled={busyIds.has(row.id)}>{t('admin.extend')}</button>
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
