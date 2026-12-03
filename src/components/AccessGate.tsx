import { useCallback, useEffect, useRef, useState } from 'react'
import { App } from '../App'
import { OwnerAdmin } from './OwnerAdmin'
import { checkCurrentAccess, redeemCurrentLink, shouldShowPublicApp, type GateState } from '../lib/access'
import { signInAnonymously } from '../lib/auth'
import { t } from '../i18n'

export function AccessGate() {
  const [access, setAccess] = useState<GateState>({ status: 'loading' })
  const [token, setToken] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '')
  const [redeeming, setRedeeming] = useState(false)
  const [redeemError, setRedeemError] = useState(false)
  const tokenHandled = useRef(false)
  const ownerRoute = new URLSearchParams(window.location.search).get('type') === 'owner'

  const redeem = useCallback(async (value: string) => {
    setRedeeming(true)
    setRedeemError(false)
    try {
      await signInAnonymously()
      await redeemCurrentLink(value.trim())
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`)
      setToken('')
      setAccess(await checkCurrentAccess())
    } catch {
      if (new URLSearchParams(window.location.search).has('token')) {
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.hash}`)
      }
      setRedeemError(true)
      setAccess({ status: 'closed', message: t('access.redeemError') })
    } finally {
      setRedeeming(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const urlToken = new URLSearchParams(window.location.search).get('token')
    if (urlToken) {
      if (!tokenHandled.current) {
        tokenHandled.current = true
        void redeem(urlToken)
      }
      return () => { cancelled = true }
    }
    void checkCurrentAccess().then((result) => {
      if (!cancelled) setAccess(result)
    })
    return () => { cancelled = true }
  }, [redeem])

  if (import.meta.env.DEV && ownerRoute) {
    return (
      <>
        <div className="local-admin-preview" role="status">{t('access.localAdminPreview')}</div>
        <OwnerAdmin />
      </>
    )
  }

  if (access.status === 'active' || access.status === 'demo') {
    if (ownerRoute && access.role === 'owner') return <OwnerAdmin />
    if (ownerRoute) return <main className="app-content"><section className="surface empty-state">{t('access.ownerOnly')}</section></main>
    return <App />
  }

  if (ownerRoute && access.status !== 'loading' && !redeeming) {
    return <main className="app-content"><section className="surface empty-state">{t('access.ownerOnly')}</section></main>
  }

  if (access.status === 'loading' || redeeming) {
    return <main className="app-content"><section className="surface empty-state">{t('access.checking')}</section></main>
  }

  if (shouldShowPublicApp(access.status, ownerRoute, redeemError)) return <App publicMode />

  return (
    <main className="app-content">
      <section className="surface access-closed">
        <h1>{t('access.closedTitle')}</h1>
        <p className="muted">{access.message ?? t('access.openInvite')}</p>
        {redeemError && <p className="error-text" role="alert">{t('access.redeemError')}</p>}
        <form onSubmit={(event) => { event.preventDefault(); void redeem(token) }}>
          <label htmlFor="access-token">{t('access.linkHint')}</label>
          <input
            id="access-token"
            className="program-comment"
            autoComplete="off"
            value={token}
            onChange={(event) => setToken(event.target.value)}
            placeholder={t('access.linkPlaceholder')}
          />
          <button className="button button--dark button--wide" disabled={redeeming || !token.trim()}>
            {redeeming ? t('common.loading') : t('access.redeem')}
          </button>
        </form>
      </section>
    </main>
  )
}