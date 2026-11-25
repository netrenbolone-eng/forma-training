import { useEffect, useState } from 'react'
import { App } from '../App'
import { OwnerAdmin } from './OwnerAdmin'
import { checkCurrentAccess, redeemCurrentLink, type GateState } from '../lib/access'
import { t } from '../i18n'

export function AccessGate() {
  const [state, setState] = useState<GateState>({ status: 'loading' })
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true
    const run = async () => {
      try {
        const path = window.location.pathname
        const match = path.match(/^\/(j|owner)\/([^/]+)\/?$/)
        if (match) {
          if (!navigator.onLine) throw new Error(t('access.linkNeedsInternet'))
          try {
            const access = await redeemCurrentLink(match[2])
            window.history.replaceState({}, '', access.role === 'owner' || match[1] === 'owner' ? '/admin' : '/')
          } catch (redeemError) {
            if (import.meta.env.DEV) {
              window.history.replaceState({}, '', match[1] === 'owner' ? '/admin' : '/')
            } else {
              throw redeemError
            }
          }
        }
        const checked = await checkCurrentAccess()
        if (mounted) setState(checked)
      } catch (caught) {
        if (mounted) {
          setError(toFriendlyAccessError(caught))
          setState({ status: 'closed', message: t('access.redeemError') })
        }
      }
    }
    void run()
    const onOnline = () => { void checkCurrentAccess().then((next) => mounted && setState(next)) }
    window.addEventListener('online', onOnline)
    return () => { mounted = false; window.removeEventListener('online', onOnline) }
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

function toFriendlyAccessError(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('DEVICE_LIMIT_REACHED')) return t('access.deviceLimit')
  if (message.includes('access.noBackend')) return t('access.backendMissing')
  if (message.includes('ACCESS_EXPIRED') || message.includes('expired')) return t('access.expired')
  if (message.includes('ACCESS_DISABLED') || message.includes('ACCESS_CLOSED')) return t('access.disabled')
  if (message.includes('LINK_NOT_FOUND') || message.includes('INVALID_INPUT') || message.includes('PARENT_LINK')) return t('access.redeemError')
  if (message.includes('network') || message.includes('fetch')) return t('access.serverUnavailable')
  return t('access.redeemError')
}
