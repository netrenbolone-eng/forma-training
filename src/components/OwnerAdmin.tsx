import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Icon } from './Icons'
import { t } from '../i18n'
import { Turnstile, useTurnstile } from './Turnstile'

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
  devices?: Array<{ id: string; created_at: string; last_seen_at: string }>
}

export function OwnerAdmin() {
  const [links, setLinks] = useState<AccessLink[]>([])
  const [paidUntil, setPaidUntil] = useState(new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10))
  const [deviceLimit, setDeviceLimit] = useState(2)
  const [newRole, setNewRole] = useState<'user' | 'client'>('user')
  const [userId, setUserId] = useState('')
  const [inviteUrl, setInviteUrl] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  const [resetTarget, setResetTarget] = useState<string | null>(null)
  const { token: turnstileToken, expired: turnstileExpired, reset: resetTurnstile, onVerify, onExpire, onError } = useTurnstile()

  const load = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase.functions.invoke('admin-list')
    if (error) { setNotice(t('admin.loadError')); return }
    setLinks((data?.links ?? []) as AccessLink[])
  }, [])

  useEffect(() => { void load() }, [load])

  const create = async () => {
    if (!supabase) return
    setBusy(true)
    setNotice('')
    const { data, error } = await supabase.functions.invoke('create-link', {
      body: { role: newRole, paidUntil, deviceLimit, userId: userId || null, turnstileToken },
    })
    setBusy(false)
    if (error) { setNotice(t('admin.createError')); resetTurnstile(); return }
    setInviteUrl(String(data.url))
    setUserId('')
    resetTurnstile()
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
    if (error) { setNotice(t('admin.deleteError')); resetTurnstile(); return }
    setDeleteTarget(null)
    resetTurnstile()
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
    if (error) { setNotice(t('admin.deviceResetError')); resetTurnstile(); return }
    setResetTarget(null)
    resetTurnstile()
    await load()
  }

  const changeStatus = async (id: string, active: boolean) => {
    if (!supabase) return
    setBusy(true)
    const { error } = await supabase.functions.invoke('set-link-status', { body: { linkId: id, active } })
    setBusy(false)
    if (error) { setNotice(t('admin.updateError')); return }
    await load()
  }

  const extend = async (id: string) => {
    if (!supabase) return
    setBusy(true)
    const { error } = await supabase.functions.invoke('set-link-status', { body: { linkId: id, paidUntil, deviceLimit } })
    setBusy(false)
    if (error) { setNotice(t('admin.updateError')); return }
    await load()
  }

  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice(t('common.copied')) }
    catch { setNotice(t('admin.copyError')) }
  }

  return (
    <div className="app-shell">
      <div className="app-topline"><div className="brand-mark"><span className="brand-dot" />{t('appName')} · {t('admin.title')}</div><button className="outline-button" onClick={() => { window.location.href = '/' }}>{t('common.close')}</button></div>
      <main className="app-content">
        <header className="page-heading"><p className="eyebrow">{t('admin.eyebrow')}</p><h1>{t('admin.title')}</h1><p className="muted lead">{t('admin.subtitle')}</p></header>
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
            <div className="admin-link-meta">{t('admin.deviceLimit')}: {link.device_limit} · {t('admin.devices')}: {link.devices_count ?? 0}</div>
            {link.devices?.map((device) => <div className="admin-device" key={device.id}><span>{t('admin.device')} {device.id.slice(0, 8)}</span><span>{t('admin.lastActive')}: {new Date(device.last_seen_at).toLocaleString('ru-RU')}</span></div>)}
            <div className="button-pair">
              <button className="button button--light" onClick={() => void changeStatus(link.id, !link.active)}>{link.active ? t('common.disable') : t('common.enable')}</button>
              <button className="button button--dark" onClick={() => void extend(link.id)}>{t('admin.extend')}</button>
              {link.user_id ? (
                <>
                  <button className="button button--light" onClick={() => void resetDevices(link.user_id!)}>{t('admin.resetDevices')}</button>
                  <button className="button button--light" onClick={() => void deleteUser(link.user_id!)}>{t('admin.deleteUser')}</button>
                </>
              ) : null}
            </div>
          </section>
        ))}
        {links.length === 0 && <div className="surface empty-state">{t('admin.empty')}</div>}
      </main>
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
    </div>
  )
}