import { useEffect, useState } from 'react'
import { App } from '../App'
import { OwnerAdmin } from './OwnerAdmin'
import { checkCurrentAccess, type GateState } from '../lib/access'
import { t } from '../i18n'

export function AccessGate() {
  const [state, setState] = useState<GateState>({ status: 'loading' })
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    const run = async () => {
      try {
        const checked = await checkCurrentAccess()
        if (mounted) setState(checked)
      } catch (caught) {
        if (mounted) {
          setError(String(caught))
          setState({ status: 'closed', message: t('access.redeemError') })
        }
      }
    }
    void run()
  }, [])

  if (state.status === 'loading') return <GateMessage title={t('access.checking')} text={t('access.checkingNote')} />
  if (state.status === 'closed') return <GateMessage title={t('access.closedTitle')} text={error || state.message || t('access.disabled')} />
  if (window.location.pathname.startsWith('/admin')) {
    if (state.role !== 'owner') return <GateMessage title={t('access.closedTitle')} text={t('access.ownerOnly')} />
    return <OwnerAdmin />
  }
  return <App />
}

function GateMessage({ title, text }: { title: string; text: string }) {
  return (
    <div className="gate-shell">
      <div className="gate-card">
        <div className="brand-mark"><span className="brand-dot" />{t('appName')}</div>
        <h1>{title}</h1>
        <p>{text}</p>
        <div className="gate-divider" />
        <p className="gate-caption">{t('access.linkHint')}</p>
      </div>
    </div>
  )
}
