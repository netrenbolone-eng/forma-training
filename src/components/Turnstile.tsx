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

export function Turnstile({ onVerify, onExpire, onError, sitekey }: TurnstileProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const sitekeyRef = useRef(sitekey ?? import.meta.env.VITE_TURNSTILE_SITEKEY)

  useEffect(() => {
    if (!containerRef.current || typeof window === 'undefined' || !window.turnstile) return
    const widgetId = window.turnstile.render(containerRef.current, {
      sitekey: sitekeyRef.current,
      callback: onVerify,
      'expired-callback': onExpire ?? (() => {}),
      'error-callback': onError ?? (() => {}),
    })
    widgetIdRef.current = widgetId
    return () => {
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