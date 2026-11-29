import { useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase, supabaseConfigured } from '../../lib/supabase'
import { getOrCreateDeviceToken } from '../../lib/idb'
import { switchRole } from '../../lib/auth'

export function InviteAcceptPage({ go, subId }: { go: (page: string) => void; subId: string | null }) {
  const [status, setStatus] = useState<'idle' | 'success' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')

  useEffect(() => {
    if (!subId || status !== 'idle') return
    const redeem = async () => {
      if (!supabaseConfigured || !supabase) { setStatus('error'); setErrorMsg('Бэкенд недоступен'); return }
      try {
        const deviceToken = await getOrCreateDeviceToken()
        const { data, error } = await supabase.functions.invoke('redeem-program-invite', { body: { token: subId, deviceToken } })
        if (error) throw new Error(String((error as { message?: string }).message))
        if (data?.client_link_id) await switchRole(data.client_link_id)
        setStatus('success')
      } catch (err) {
        setStatus('error')
        setErrorMsg(err instanceof Error ? err.message : t('invite.error'))
      }
    }
    void redeem()
  }, [subId, status])

  if (status === 'success') return (
    <div className="surface">
      <PageBack onClick={() => go('today')} title={t('invite.accepted')} />
      <h1>{t('invite.accepted')}</h1>
      <p className="muted">{t('invite.programAssigned')}</p>
      <button className="button button--dark button--wide" onClick={() => go('today')}>{t('common.goToToday')}</button>
    </div>
  )

  return (
    <div className="surface">
      <PageBack onClick={() => go('today')} title={t('invite.acceptTitle')} />
      <h1>{t('invite.acceptTitle')}</h1>
      {status === 'error' && <div className="surface empty-state">{errorMsg}</div>}
      <p className="muted">{t('invite.description')}</p>
      <button className="button button--dark button--wide" disabled={status !== 'idle'}>
        {status === 'idle' ? t('invite.accept') : t('common.loading')}
      </button>
    </div>
  )
}
