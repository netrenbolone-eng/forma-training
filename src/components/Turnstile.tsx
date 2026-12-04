import { useCallback, useEffect, useRef, useState } from 'react'

declare global {
  interface Window {
    turnstile: {
      render: (container: HTMLElement, options: { sitekey: string; callback: (token: string) => void; 'expired-callback': () => void; 'error-callback': () => void }) => string
      reset: (widgetId: string) => void
      remove: (widgetId: string) => void
      getResponse: (widgetId: string) => string
    }
  }
}

type TurnstileProps = {
  onVerify: (token: string) => void
  onExpire?: () => void
  onError?: () => void
  sitekey?: string
}

let turnstileApi: Promise<void> | null = null

function loadTurnstileApi(): Promise<void> {
  if (typeof window !== 'undefined' && window.turnstile) return Promise.resolve()
  if (turnstileApi) return turnstileApi
  const pending = new Promise<void>((resolve, reject) => {
    const script = document.querySelector<HTMLScriptElement>('script[data-turnstile-api]') ?? document.createElement('script')
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.defer = true
    script.dataset.turnstileApi = 'true'
    script.onload = () => resolve()
    script.onerror = () => reject(new Error('Turnstile API failed to load'))
    if (!script.isConnected) document.head.appendChild(script)
  })
  turnstileApi = pending.catch((error: unknown) => {
    turnstileApi = null
    throw error
  })
  return turnstileApi
}

export function Turnstile({ onVerify, onExpire, onError, sitekey }: TurnstileProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const sitekeyRef = useRef(sitekey ?? import.meta.env.VITE_TURNSTILE_SITEKEY)

  useEffect(() => {
    let cancelled = false
    const sitekeyValue = sitekeyRef.current
    if (!sitekeyValue) {
      onError?.()
      return
    }
    void loadTurnstileApi().then(() => {
      if (cancelled || !containerRef.current || !window.turnstile) return
      let widgetId = ''
      widgetId = window.turnstile.render(containerRef.current, {
        sitekey: sitekeyValue,
        callback: (token) => {
          onVerify(token)
          window.setTimeout(() => window.turnstile?.reset(widgetId), 0)
        },
        'expired-callback': onExpire ?? (() => {}),
        'error-callback': onError ?? (() => {}),
      })
      widgetIdRef.current = widgetId
    }).catch(() => onError?.())
    return () => {
      cancelled = true
      if (widgetIdRef.current) {
        window.turnstile.remove(widgetIdRef.current)
        widgetIdRef.current = null
      }
    }
  }, [onVerify, onExpire, onError])

  return <div ref={containerRef} className="turnstile-widget" />
}

export function useTurnstile() {
  const [token, setToken] = useState<string>('')
  const [expired, setExpired] = useState(false)

  const handleVerify = useCallback((token: string) => {
    setToken(token)
    setExpired(false)
  }, [])

  const handleExpire = useCallback(() => {
    setToken('')
    setExpired(true)
  }, [])

  const handleError = useCallback(() => {
    setToken('')
    setExpired(true)
  }, [])

  const reset = useCallback(() => {
    setToken('')
    setExpired(false)
  }, [])

  return { token, expired, reset, onVerify: handleVerify, onExpire: handleExpire, onError: handleError }
}