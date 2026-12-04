import { useCallback, useEffect, useRef, useState } from 'react'
import { App } from '../App'
import { OwnerAdmin } from './OwnerAdmin'
import { checkCurrentAccess, redeemCurrentLink, redeemProgramInvite, startCurrentTrial, type GateState } from '../lib/access'
import { signInAnonymously } from '../lib/auth'
import { MONTHLY_PRICE_RUB, TRIAL_DAYS } from '../lib/subscription'
import { t } from '../i18n'

function routeAccess() {
  const params = new URLSearchParams(window.location.search)
  const pathMatch = window.location.pathname.match(/^\/(owner|j)\/([^/]+)\/?$/)
  let pathToken = pathMatch?.[2] ?? ''
  try { pathToken = decodeURIComponent(pathToken) } catch { pathToken = pathMatch?.[2] ?? '' }
  return {
    token: params.get('token') ?? pathToken,
    programInvite: pathMatch?.[1] === 'j',
    ownerRoute: params.get('type') === 'owner' || window.location.pathname === '/admin' || pathMatch?.[1] === 'owner',
  }
}

export function AccessGate() {
  const [access, setAccess] = useState<GateState>({ status: 'loading' })
  const [token, setToken] = useState(() => routeAccess().token)
  const [redeeming, setRedeeming] = useState(false)
  const [startingTrial, setStartingTrial] = useState(false)
  const [redeemError, setRedeemError] = useState(false)
  const [trialError, setTrialError] = useState('')
  const [browseOnly, setBrowseOnly] = useState(false)
  const tokenHandled = useRef(false)
  const { ownerRoute } = routeAccess()

  const redeem = useCallback(async (value: string, programInvite = false) => {
    setRedeeming(true)
    setRedeemError(false)
    try {
      const accessToken = await signInAnonymously()
      if (programInvite) await redeemProgramInvite(value.trim(), accessToken)
      else await redeemCurrentLink(value.trim(), accessToken)
      window.history.replaceState(null, '', `${programInvite ? '/' : ownerRoute ? '/admin' : '/'}${window.location.hash}`)
      setToken('')
      setAccess(await checkCurrentAccess())
    } catch {
      if (routeAccess().token) {
        window.history.replaceState(null, '', `${ownerRoute ? '/admin' : '/'}${window.location.hash}`)
      }
      setRedeemError(true)
      setAccess({ status: 'closed', message: t('access.redeemError') })
    } finally {
      setRedeeming(false)
    }
  }, [])

  const startTrial = async () => {
    setStartingTrial(true)
    setTrialError('')
    try {
      const accessToken = await signInAnonymously()
      await startCurrentTrial(accessToken)
      setAccess(await checkCurrentAccess())
    } catch (error) {
      setTrialError(error instanceof Error ? error.message : t('access.trialError'))
    } finally {
      setStartingTrial(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const route = routeAccess()
    if (route.token) {
      if (!tokenHandled.current) {
        tokenHandled.current = true
        void redeem(route.token, route.programInvite)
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
    return <App trialUntil={access.trialUntil ?? undefined} />
  }

  if (ownerRoute && access.status !== 'loading' && !redeeming) {
    return <main className="app-content"><section className="surface empty-state">{t('access.ownerOnly')}</section></main>
  }

  if (access.status === 'loading' || redeeming) {
    return <main className="app-content"><section className="surface empty-state">{t('access.checking')}</section></main>
  }

  if (browseOnly && !ownerRoute) return <App publicMode />

  return (
    <main className="app-content">
      <section className="surface access-closed">
        <h1>{t(access.expiredKind === 'trial' ? 'access.trialExpiredTitle' : access.expiredKind === 'subscription' ? 'access.subscriptionRequiredTitle' : 'access.closedTitle')}</h1>
        <p className="muted">{access.message ?? t('access.openInvite')}</p>
        {!access.expiredKind
          ? <p className="muted">{t('access.trialOffer', { days: TRIAL_DAYS, price: MONTHLY_PRICE_RUB.toLocaleString('ru-RU') })}</p>
          : <p className="muted">{t('access.paymentNotConfigured', { price: MONTHLY_PRICE_RUB.toLocaleString('ru-RU') })}</p>}
        {redeemError && <p className="error-text" role="alert">{t('access.redeemError')}</p>}
        {trialError && <p className="error-text" role="alert">{trialError}</p>}
        {!access.expiredKind && (
          <button className="button button--dark button--wide" onClick={() => void startTrial()} disabled={startingTrial || redeeming}>
            {startingTrial ? t('common.loading') : t('access.startTrial')}
          </button>
        )}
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
        <button className="button button--light button--wide" onClick={() => setBrowseOnly(true)}>{t('access.browseOnly')}</button>
      </section>
    </main>
  )
}