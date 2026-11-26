export function errorStatus(error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith('AUTH')) return 401
  if (message === 'ACCESS_CLOSED' || message.includes('LINK') || message === 'ACCESS_DISABLED' || message === 'ACCESS_EXPIRED') return 403
  return 400
}

const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 30
const rateLimitMap = new Map<string, { count: number; resetAt: number }>()

export function checkRateLimit(ip: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now()
  const entry = rateLimitMap.get(ip)
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS })
    return { allowed: true }
  }
  if (entry.count >= RATE_LIMIT_MAX) {
    return { allowed: false, retryAfter: entry.resetAt - Date.now() }
  }
  entry.count++
  return { allowed: true }
}

export function resetRateLimit() {
  rateLimitMap.clear()
}