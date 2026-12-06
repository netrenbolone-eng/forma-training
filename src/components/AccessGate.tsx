import { useCallback, useEffect, useRef, useState } from 'react'
import { PageBack } from './PageBack'
import { PublicComments } from './PublicComments'
import { App } from '../App'
import { OwnerAdmin } from './OwnerAdmin'
import { checkCurrentAccess, redeemCurrentLink, redeemProgramInvite, startCurrentTrial, type GateState } from '../lib/access'
import { signInAnonymously, signUpWithEmail } from '../lib/auth'
import { supabase, supabaseConfigured } from '../lib/supabase'
import { MONTHLY_PRICE_RUB, TRIAL_DAYS } from '../lib/subscription'
import { t } from '../i18n'

function routeAccess() {
  const params = new URLSearchParams(window.location.search)
  const pathMatch = window.location.pathname.match(/^\/(owner|j|public|p)\/([^/]+)\/?$/)
  let pathToken = pathMatch?.[2] ?? ''
  try { pathToken = decodeURIComponent(pathToken) } catch { pathToken = pathMatch?.[2] ?? '' }
  return {
    token: params.get('token') ?? pathToken,
    programInvite: pathMatch?.[1] === 'j',
    ownerRoute: params.get('type') === 'owner' || window.location.pathname === '/admin' || pathMatch?.[1] === 'owner',
    publicRoute: pathMatch?.[1] === 'public' || pathMatch?.[1] === 'p',
    publicToken: (pathMatch?.[1] === 'public' || pathMatch?.[1] === 'p') ? pathToken : '',
  }
}

// Only http(s) links are rendered in the public view; javascript:/data: URLs are never made clickable.
function isHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false
  try {
    const { protocol } = new URL(value)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

export function AccessGate() {
  const [access, setAccess] = useState<GateState>({ status: 'loading' })
  const [token, setToken] = useState(() => routeAccess().token)
  const [redeeming, setRedeeming] = useState(false)
  const [startingTrial, setStartingTrial] = useState(false)
  const [registering, setRegistering] = useState(false)
  const [showRegister, setShowRegister] = useState(false)
  const [regEmail, setRegEmail] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [redeemError, setRedeemError] = useState(false)
  const [trialError, setTrialError] = useState('')
  const [registerError, setRegisterError] = useState('')
  const [publicProgram, setPublicProgram] = useState<{ program: Record<string, unknown>; days: Array<Record<string, unknown>>; comments: Array<Record<string, unknown>> } | null>(null)
  const [publicLoading, setPublicLoading] = useState(false)
  const [publicError, setPublicError] = useState('')
  const tokenHandled = useRef(false)
  const { ownerRoute, publicRoute, publicToken } = routeAccess()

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
      const message = error instanceof Error ? error.message : t('access.trialError')
      if (message === 'ANONYMOUS_TRIAL_NOT_ALLOWED') {
        setShowRegister(true)
        setTrialError(t('access.anonymousTrialNotAllowed'))
      } else {
        setTrialError(message)
      }
    } finally {
      setStartingTrial(false)
    }
  }

  const registerAndStartTrial = async () => {
    if (!regEmail.trim() || !regPassword.trim()) {
      setRegisterError(t('access.registerFillFields'))
      return
    }
    setRegistering(true)
    setRegisterError('')
    try {
      const accessToken = await signUpWithEmail(regEmail.trim(), regPassword.trim())
      await startCurrentTrial(accessToken)
      setShowRegister(false)
      setRegEmail('')
      setRegPassword('')
      setAccess(await checkCurrentAccess())
    } catch (error) {
      setRegisterError(error instanceof Error ? error.message : t('access.registerError'))
    } finally {
      setRegistering(false)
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
    if (route.publicRoute && route.publicToken && supabaseConfigured && supabase) {
      const client = supabase
      const loadPublic = async () => {
        setPublicLoading(true)
        try {
          const { data, error } = await client.functions.invoke('program-public', {
            body: { token: route.publicToken },
          })
          if (error) throw new Error(String((error as { message?: string }).message || 'PUBLIC_LOAD_FAILED'))
          if (!cancelled) setPublicProgram(data)
        } catch (caught) {
          if (!cancelled) setPublicError(caught instanceof Error ? caught.message : t('access.redeemError'))
        } finally {
          if (!cancelled) setPublicLoading(false)
        }
      }
      void loadPublic()
    } else {
      void checkCurrentAccess().then((result) => {
        if (!cancelled) setAccess(result)
      })
    }
    return () => { cancelled = true }
  }, [redeem, publicRoute, publicToken])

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

  if (publicRoute && publicProgram) {
    const program = publicProgram.program as {
      title: string
      description: string | null
      version: number
      createdAt: string
    }
    const days = publicProgram.days as Array<{
      id: string
      title: string
      items: Array<{
        id: string
        exerciseId: string
        exercise: { name_ru?: string; name_latin?: string } | null
        sets: number | null
        repsFrom: number | null
        repsTo: number | null
        weight: number | null
        restSeconds: number | null
        instruction: string | null
        videoUrl: string | null
        comment: string | null
        sortOrder: number
      }>
    }>
    const comments = publicProgram.comments as Array<{
      id: string
      authorName: string
      text: string
      createdAt: string
    }>
    return (
      <main className="app-content">
        <section className="surface public-program">
          <PageBack onClick={() => setPublicProgram(null)} title={program.title} />
          <h1>{program.title}</h1>
          {program.description && <p className="muted">{program.description}</p>}
          <div className="public-program-meta">
            <span>{t('public.programVersion', { version: program.version })}</span>
            <span>
              {t('public.published', { date: new Date(program.createdAt).toLocaleDateString('ru-RU') })}
            </span>
          </div>
          {days.length === 0 && (
            <div className="surface empty-state">{t('public.noDays')}</div>
          )}
          {days.map((day) => (
            <section className="surface public-day" key={day.id}>
              <h2>{day.title}</h2>
              {day.items.length === 0 && <p className="muted">{t('public.noExercises')}</p>}
              {day.items.map((item) => (
                <div className="public-exercise" key={item.id}>
                  <div className="public-exercise-head">
                    <strong>{item.exercise?.name_ru ?? item.exerciseId}</strong>
                    <span className="muted">{item.exercise?.name_latin ? `· ${item.exercise.name_latin}` : ''}</span>
                  </div>
                  <div className="public-exercise-meta">
                    {item.sets && <span>{t('program.sets')}: {item.sets}</span>}
                    {item.repsFrom && item.repsTo && (
                      <span>{t('program.repsFrom')}: {item.repsFrom} — {t('program.repsTo')}: {item.repsTo}</span>
                    )}
                    {item.weight && item.weight > 0 && <span>{t('program.weight')}: {item.weight} {t('common.kg')}</span>}
                    {item.restSeconds && <span>{t('program.rest')}: {item.restSeconds}с</span>}
                  </div>
                  {item.instruction && <p className="muted">{item.instruction}</p>}
                  {isHttpUrl(item.videoUrl) && (
                    <a href={item.videoUrl} target="_blank" rel="noreferrer" className="muted">
                      {t('program.video')}
                    </a>
                  )}
                  {item.comment && <p className="muted">{item.comment}</p>}
                </div>
              ))}
            </section>
          ))}
          <h3>{t('public.commentsTitle')}</h3>
          <PublicComments token={publicToken} comments={comments} />
        </section>
      </main>
    )
  }

  if (publicRoute && publicLoading) {
    return <main className="app-content"><section className="surface empty-state">{t('common.loading')}</section></main>
  }

  if (publicRoute && publicError) {
    return (
      <main className="app-content">
        <section className="surface empty-state">{publicError}</section>
      </main>
    )
  }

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
        {!showRegister && !access.expiredKind && (
          <button className="button button--dark button--wide" onClick={() => void startTrial()} disabled={startingTrial || redeeming}>
            {startingTrial ? t('common.loading') : t('access.startTrial')}
          </button>
        )}
        {showRegister && (
          <>
            <h3>{t('access.registerTitle')}</h3>
            <p className="muted">{t('access.registerHint')}</p>
            <form onSubmit={(event) => { event.preventDefault(); void registerAndStartTrial() }} className="register-form">
              <label htmlFor="register-email">{t('access.registerEmail')}</label>
              <input
                id="register-email"
                type="email"
                className="program-comment"
                autoComplete="email"
                value={regEmail}
                onChange={(event) => setRegEmail(event.target.value)}
                placeholder={t('access.registerEmailPlaceholder')}
              />
              <label htmlFor="register-password">{t('access.registerPassword')}</label>
              <input
                id="register-password"
                type="password"
                className="program-comment"
                autoComplete="new-password"
                value={regPassword}
                onChange={(event) => setRegPassword(event.target.value)}
                placeholder={t('access.registerPasswordPlaceholder')}
              />
              {registerError && <p className="error-text" role="alert">{registerError}</p>}
              <div className="button-pair">
                <button className="button button--dark button--wide" type="submit" disabled={registering || startingTrial || redeeming}>
                  {registering ? t('common.loading') : t('access.registerAndStart')}
                </button>
                <button className="button button--light button--wide" type="button" onClick={() => setShowRegister(false)}>
                  {t('common.cancel')}
                </button>
              </div>
            </form>
          </>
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
      </section>
    </main>
  )
}
