import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Icon } from './Icons'
import { BrandLockup } from './BrandLockup'
import { t } from '../i18n'
import { Turnstile, useTurnstile } from './Turnstile'
import { fnErrorText } from '../lib/fn'

type AccessLink = {
  id: string
  role: 'owner' | 'user' | 'client'
  active: boolean
  paid_until: string | null
  device_limit: number
  created_at: string
  owner_id: string | null
  user_id: string | null
  email: string
  devices_count?: number
  workouts_count?: number
  last_seen?: string | null
  last_workout_at?: string | null
  devices?: Array<{ id: string; created_at: string; last_seen_at: string }>
}

type AuditEntry = {
  id: string
  action: string
  target_user_id: string | null
  target_link_id: string | null
  details: Record<string, unknown>
  created_at: string
}

type ConfirmKind = 'disable' | 'enable' | 'extend' | 'delete' | 'reset'

const ACTION_LABELS: Record<string, string> = {
  LINK_CREATE: 'admin.linkCreated',
  LINK_STATUS_UPDATE: 'admin.linkUpdated',
  USER_DELETE: 'admin.userDeleted',
  DEVICE_RESET: 'admin.devicesReset',
  AUDIT_READ: 'admin.history',
}

const actionLabel = (action: string): string => {
  const key = ACTION_LABELS[action]
  return key ? t(key) : action
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  try { return new Date(value).toLocaleString('ru-RU') } catch { return String(value) }
}

export function OwnerAdmin() {
  const [links, setLinks] = useState<AccessLink[]>([])
  const [history, setHistory] = useState<AuditEntry[]>([])
  const [paidUntil, setPaidUntil] = useState(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10))
  const [deviceLimit, setDeviceLimit] = useState(2)
  const [newRole, setNewRole] = useState<'user' | 'client'>('user')
  const [userId, setUserId] = useState('')
  const [inviteUrl, setInviteUrl] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  const [resetTarget, setResetTarget] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<{ kind: ConfirmKind; id: string; target: string; targetPaidUntil?: string; targetDeviceLimit?: number } | null>(null)
  const { token: turnstileToken, expired: turnstileExpired, reset: resetTurnstile, onVerify, onExpire, onError } = useTurnstile()

  const load = useCallback(async () => {
    if (!supabase) { setLoading(false); return }
    setLoading(true)
    try {
      const { data, error } = await supabase.functions.invoke('admin-list')
      if (error) { setNotice(fnErrorText(error, t)); setLoading(false); return }
      setLinks((data?.links ?? []) as AccessLink[])
    } catch (caught) {
      setNotice(fnErrorText(caught, t))
    } finally {
      setLoading(false)
    }
  }, [])

  const loadHistory = useCallback(async () => {
    if (!supabase) return
    try {
      const { data, error } = await supabase.functions.invoke('admin-audit', { body: { limit: 50 } })
      if (error) { setNotice(fnErrorText(error, t)); return }
      setHistory((data?.audit ?? []) as AuditEntry[])
    } catch (caught) {
      setNotice(fnErrorText(caught, t))
    }
  }, [])

  useEffect(() => { void load(); void loadHistory() }, [load, loadHistory])

  const setNoticeWithReset = (message: string) => {
    setNotice(message)
    window.setTimeout(() => setNotice(''), 3000)
  }

  const create = async () => {
    if (!supabase) return
    setBusy(true)
    setNotice('')
    const { data, error } = await supabase.functions.invoke('create-link', {
      body: { role: newRole, paidUntil, deviceLimit, userId: userId || null, turnstileToken },
    })
    setBusy(false)
    if (error) { setNotice(fnErrorText(error, t)); resetTurnstile(); return }
    setInviteUrl(String(data.url))
    setUserId('')
    resetTurnstile()
    setNoticeWithReset(t('admin.linkCreated', { role: newRole === 'user' ? t('admin.roleUser') : t('admin.roleClient') }))
    await load()
  }

  const changeStatus = async (id: string, active: boolean) => {
    if (!supabase) return
    const link = links.find((item) => item.id === id)
    const target = link ? `${t(`admin.role_${link.role}`)} #${id.slice(0, 6)}` : id
    setConfirm({ kind: active ? 'disable' : 'enable', id, target })
  }

  const confirmChangeStatus = async () => {
    if (!confirm || !supabase) return
    const { kind, id } = confirm
    setBusy(true)
    setNotice('')
    const { error } = await supabase.functions.invoke('set-link-status', { body: { linkId: id, active: kind === 'enable' } })
    setBusy(false)
    setConfirm(null)
    resetTurnstile()
    if (error) { setNotice(fnErrorText(error, t)); return }
    setNoticeWithReset(kind === 'enable' ? t('trainer.accessEnabled') : t('trainer.accessDisabled'))
    await load()
  }

  const extend = async (id: string) => {
    if (!supabase) return
    const link = links.find((item) => item.id === id)
    const target = link ? `${t(`admin.role_${link.role}`)} #${id.slice(0, 6)}` : id
    const currentExpiry = link?.paid_until ? new Date(link.paid_until).getTime() : Date.now()
    const targetPaidUntil = new Date(Math.max(Date.now(), currentExpiry) + 30 * 86400000).toISOString().slice(0, 10)
    setConfirm({ kind: 'extend', id, target, targetPaidUntil, targetDeviceLimit: link?.device_limit ?? deviceLimit })
  }

  const confirmExtend = async () => {
    if (!confirm || !supabase) return
    const { id, targetPaidUntil, targetDeviceLimit } = confirm
    if (!targetPaidUntil || !targetDeviceLimit) return
    setBusy(true)
    setNotice('')
    const { error } = await supabase.functions.invoke('set-link-status', { body: { linkId: id, paidUntil: targetPaidUntil, deviceLimit: targetDeviceLimit } })
    setBusy(false)
    setConfirm(null)
    resetTurnstile()
    if (error) { setNotice(fnErrorText(error, t)); return }
    setNoticeWithReset(t('admin.linkExtended', { date: new Date(targetPaidUntil).toLocaleDateString('ru-RU'), limit: targetDeviceLimit }))
    await load()
  }

  const deleteUser = async (userIdToDelete: string) => {
    setDeleteTarget(userIdToDelete)
  }

  const confirmDelete = async () => {
    if (!supabase || !deleteTarget) return
    setBusy(true)
    const { error } = await supabase.functions.invoke('delete-user', { body: { userId: deleteTarget, turnstileToken } })
    setBusy(false)
    if (error) { setNotice(fnErrorText(error, t)); resetTurnstile(); return }
    setDeleteTarget(null)
    resetTurnstile()
    setNoticeWithReset(t('admin.userDeleted'))
    await load()
  }

  const resetDevices = async (userIdToReset: string) => {
    setResetTarget(userIdToReset)
  }

  const confirmReset = async () => {
    if (!supabase || !resetTarget) return
    setBusy(true)
    const { error } = await supabase.functions.invoke('device-reset', { body: { userId: resetTarget, turnstileToken } })
    setBusy(false)
    if (error) { setNotice(fnErrorText(error, t)); resetTurnstile(); return }
    setResetTarget(null)
    resetTurnstile()
    setNoticeWithReset(t('admin.devicesReset'))
    await load()
  }

  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNoticeWithReset(t('common.copied')) }
    catch { setNoticeWithReset(t('admin.copyError')) }
  }

  return (
    <div className="app-shell">
      <div className="app-topline"><div className="brand-mark"><BrandLockup /><span>· {t('admin.title')}</span></div><button className="outline-button" onClick={() => { window.location.href = '/' }}>{t('common.close')}</button></div>
      <main className="app-content">
        <header className="page-heading"><p className="eyebrow">{t('admin.eyebrow')}</p><h1>{t('admin.title')}</h1><p className="muted lead">{t('admin.subtitle')}</p></header>

        {loading ? (
          <div className="surface empty-state">{t('common.loading')}</div>
        ) : (
          <>
            <section className="surface admin-create">
              <h2>{t('admin.createTitle')}</h2>
              <label>{t('admin.role')}<select value={newRole} onChange={(e) => setNewRole(e.target.value as 'user' | 'client')}>
                <option value="user">{t('admin.roleUser')}</option>
                <option value="client">{t('admin.roleClient')}</option>
              </select></label>
              <label>{t('admin.userId')}<input type="text" placeholder={t('admin.userIdPlaceholder')} value={userId} onChange={(e) => setUserId(e.target.value)} /></label>
              <label>{t('admin.paidUntil')}<input type="date" value={paidUntil} onChange={(event) => setPaidUntil(event.target.value)} /></label>
              <label>{t('admin.deviceLimit')}<input type="number" min={1} max={10} value={deviceLimit} onChange={(event) => setDeviceLimit(Math.max(1, Number(event.target.value)))} /></label>
              <div className="turnstile-wrapper">
                <Turnstile onVerify={onVerify} onExpire={onExpire} onError={onError} />
                {turnstileExpired && <p className="turnstile-error">{t('admin.turnstileExpired')}</p>}
              </div>
              <button className="button button--dark button--wide" onClick={() => void create()} disabled={busy}>{busy ? t('common.loading') : t('admin.createLink')}</button>
              {inviteUrl && <div className="invite-result"><strong>{inviteUrl}</strong><button className="button button--light button--wide" onClick={() => void copy(inviteUrl)}><Icon name="copy" />{t('trainer.copy')}</button></div>}
            </section>

            {notice && <p className="admin-notice" role="status">{notice}</p>}

            <h2 className="admin-list-title">{t('admin.links')}</h2>
            {links.map((link) => (
              <section className="surface admin-link" key={link.id}>
                <div className="admin-link-head"><strong>{t(`admin.role_${link.role}`)}</strong><span className={link.active ? 'status-active' : 'status-disabled'}>{link.active ? t('trainer.statusActive') : t('trainer.statusDisabled')}</span></div>
                <div className="admin-link-meta">{t('admin.email')}: {link.email || t('admin.noEmail')}</div>
                <div className="admin-link-meta">{t('admin.userId')}: {link.user_id || t('admin.noUserId')}</div>
                <div className="admin-link-meta">{t('admin.paidUntil')}: {link.paid_until ? new Date(link.paid_until).toLocaleDateString('ru-RU') : t('admin.noExpiry')}</div>
                <div className="admin-link-meta">{t('admin.deviceLimit')}: {link.device_limit} · {t('admin.devices')}: {link.devices_count ?? 0} · {t('trainer.workoutsCount')}: {link.workouts_count ?? 0}</div>
                {link.last_seen && <div className="admin-link-meta">{t('trainer.lastSeen')}: {new Date(link.last_seen).toLocaleString('ru-RU')}</div>}
                {link.last_workout_at && <div className="admin-link-meta">{t('trainer.lastWorkout')}: {new Date(link.last_workout_at).toLocaleString('ru-RU')}</div>}
                {link.devices?.map((device) => <div className="admin-device" key={device.id}><span>{t('admin.device')} {device.id.slice(0, 8)}</span><span>{t('admin.lastActive')}: {new Date(device.last_seen_at).toLocaleString('ru-RU')}</span></div>)}
                <div className="button-pair">
                  <button className="button button--light" onClick={() => void changeStatus(link.id, !link.active)} disabled={busy}>{link.active ? t('common.disable') : t('common.enable')}</button>
                  <button className="button button--dark" onClick={() => void extend(link.id)} disabled={busy}>{t('admin.extend')}</button>
                  {link.user_id ? (
                    <>
                      <button className="button button--light" onClick={() => void resetDevices(link.user_id!)} disabled={busy}>{t('admin.resetDevices')}</button>
                      <button className="button button--light" onClick={() => void deleteUser(link.user_id!)} disabled={busy}>{t('admin.deleteUser')}</button>
                    </>
                  ) : null}
                </div>
              </section>
            ))}
            {links.length === 0 && <div className="surface empty-state">{t('admin.empty')}</div>}

            <h2 className="admin-list-title">{t('admin.historyTitle')}</h2>
            <section className="surface admin-history">
              {history.length === 0 ? <div className="empty-state">{t('admin.noHistory')}</div> : history.map((entry) => (
                <div className="admin-history-row" key={entry.id}>
                  <div className="admin-history-main"><span className="admin-history-action">{actionLabel(entry.action)}</span><span className="admin-history-target">{entry.target_link_id ? `#${String(entry.target_link_id).slice(0, 6)}` : entry.target_user_id ? `#${String(entry.target_user_id).slice(0, 6)}` : t('admin.noUserId')}</span></div>
                  <div className="admin-history-time">{formatDate(entry.created_at)}</div>
                  <div className="admin-history-details">{JSON.stringify(entry.details ?? {})}</div>
                </div>
              ))}
            </section>
          </>
        )}
        {confirm && (
          <div className="modal-overlay" onClick={() => setConfirm(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <h3>{confirm.kind === 'extend' ? t('admin.confirmExtend') : confirm.kind === 'disable' ? t('admin.confirmDisable') : t('admin.confirmEnable')}</h3>
              <p className="muted">{t(confirm.kind === 'extend' ? 'admin.confirmExtend' : confirm.kind === 'disable' ? 'admin.confirmDisable' : 'admin.confirmEnable', { target: confirm.target, date: new Date(confirm.targetPaidUntil ?? paidUntil).toLocaleDateString('ru-RU'), limit: confirm.targetDeviceLimit ?? deviceLimit })}</p>
              <div className="modal-actions">
                <button className="button button--light" onClick={() => setConfirm(null)}>{t('common.cancel')}</button>
                <button className="button button--dark" onClick={() => { if (confirm.kind === 'extend') void confirmExtend(); else void confirmChangeStatus() }} disabled={busy}>{busy ? t('common.loading') : t('common.confirm')}</button>
              </div>
            </div>
          </div>
        )}
        {deleteTarget && (
          <div className="modal-overlay" onClick={() => setDeleteTarget(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <h3>{t('admin.deleteConfirm')}</h3>
              <Turnstile onVerify={onVerify} onExpire={onExpire} onError={onError} />
              <div className="modal-actions">
                <button className="button button--light" onClick={() => setDeleteTarget(null)}>{t('common.cancel')}</button>
                <button className="button button--dark" onClick={() => void confirmDelete()} disabled={busy}>{busy ? t('common.loading') : t('common.confirm')}</button>
              </div>
            </div>
          </div>
        )}
        {resetTarget && (
          <div className="modal-overlay" onClick={() => setResetTarget(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <h3>{t('admin.resetDevicesConfirm')}</h3>
              <Turnstile onVerify={onVerify} onExpire={onExpire} onError={onError} />
              <div className="modal-actions">
                <button className="button button--light" onClick={() => setResetTarget(null)}>{t('common.cancel')}</button>
                <button className="button button--dark" onClick={() => void confirmReset()} disabled={busy}>{busy ? t('common.loading') : t('common.confirm')}</button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  )
}
