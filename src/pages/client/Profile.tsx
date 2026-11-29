import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import { updateProfile, roleLabel } from '../../lib/auth'
import { type UserRole } from '../../app-types'

type PageProps = { go: (page: string) => void }

export function ClientProfilePage({ go }: PageProps) {
  const [fullName, setFullName] = useState('')
  const [preferred, setPreferred] = useState<UserRole>('client')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!supabaseConfigured || !supabase) return
    try {
      const { data } = await supabase.functions.invoke('auth-me', { body: { action: 'me' } })
      if (data?.profile) {
        setFullName(data.profile.full_name ?? '')
        setPreferred((data.profile.preferred_role ?? 'client') as UserRole)
      }
    } catch { /* ignore */ }
  }, [])

  useEffect(() => { void load() }, [load])

  const save = async () => {
    if (!supabase) return
    setSaving(true)
    try {
      await updateProfile({ full_name: fullName || null, preferred_role: preferred })
    } catch { /* ignore */ } finally { setSaving(false) }
  }

  return (
    <div className="surface profile-page">
      <PageBack onClick={() => go('today')} title={t('menu.profile')} />
      <h1>{t('menu.profile')}</h1>
      <div className="profile-fields">
        <label>{t('profile.fullName')}</label>
        <input className="program-comment" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        <label>{t('profile.preferredRole')}</label>
        <select value={preferred} onChange={(e) => setPreferred(e.target.value as UserRole)}>
          <option value="client">{roleLabel('client')}</option>
          <option value="coach">{roleLabel('coach')}</option>
          <option value="admin">{roleLabel('admin')}</option>
        </select>
      </div>
      <button className="button button--dark button--wide" onClick={save} disabled={saving}>{saving ? t('common.loading') : t('common.save')}</button>
      <button className="button button--light button--wide" onClick={() => { window.location.href = '/' }}>{t('menu.logout')}</button>
    </div>
  )
}
