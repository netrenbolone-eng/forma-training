ify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' } })
}

export function preflight(req: Request) {
  return req.method === 'OPTIONS' ? new Response('ok', { headers: corsHeaders }) : null
}

export function adminClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL')
  const keys = Deno.env.get('SUPABASE_SECRET_KEYS')
  let key: string | undefined
  if (keys) {
    try {
      const parsed = JSON.parse(keys)
      key = parsed['default']
    } catch {
      // ignore parse error, fallback below
    }
  }
  key = key ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!url || !key) throw new Error('Supabase Edge Function secrets are not configured')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export function randomToken(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes))
  return Array.from(data, (value) => value.toString(16).padStart(2, '0')).join('')
}

export async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
}

export type AppSession = {
  userId: string
  linkId: string
  role: 'owner' | 'user' | 'client'
  deviceId: string
  paidUntil: string | null
}

type LinkRow = { id: string; role: 'owner' | 'user' | 'client'; owner_id: string | null; active: boolean; paid_until: string | null; device_limit: number }

export async function getBearerUser(req: Request, admin = adminClient()) {
  const header = req.headers.get('Authorization') ?? ''
  const token = header.replace(/^Bearer\s+/i, '')
  if (!token) throw new Error('AUTH_REQUIRED')
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) throw new Error('AUTH_INVALID')
  return data.user
}

export async function requireAppSession(req: Request, admin = adminClient()): Promise<AppSession> {
  const user = await getBearerUser(req, admin)
  const { data: session, error } = await admin.from('app_sessions').select('access_link_id,device_id').eq('user_id', user.id).maybeSingle()
  if (error || !session) throw new Error('APP_SESSION_MISSING')
  const { data: ownLink, error: linkError } = await admin.from('access_links').select('id,role,owner_id,active,paid_until,device_limit').eq('id', session.access_link_id).single()
  if (linkError || !ownLink) throw new Error('LINK_MISSING')
  const chain: LinkRow[] = []
  let current: LinkRow | null = ownLink as LinkRow
  let depth = 0
  while (current && depth < 8) {
    chain.push(current)
    if (!current.owner_id) break
    const { data: parent, error: parentError } = await admin.from('access_links').select('id,role,owner_id,active,paid_until,device_limit').eq('id', current.owner_id).single()
    if (parentError || !parent) throw new Error('PARENT_LINK_MISSING')
    current = parent as LinkRow
    depth += 1
  }
  if (!chain.length || chain[chain.length - 1].role !== 'owner') throw new Error('OWNER_CHIAN_INVALID')
  const now = Date.now()
  if (chain.some((link) => !link.active)) throw new Error('ACCESS_DISABLED')
  if (chain.some((link) => link.paid_until && new Date(link.paid_until).getTime() <= now)) throw new Error('ACCESS_EXPIRED')
  await admin.from('app_sessions').update({ last_seen_at: new Date().toISOString() }).eq('user_id', user.id)
  await admin.from('devices').update({ last_seen_at: new Date().toISOString(), user_id: user.id }).eq('id', session.device_id)
  return { userId: user.id, linkId: ownLink.id, role: ownLink.role, deviceId: session.device_id, paidUntil: ownLink.paid_until }
}

export function errorStatus(error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith('AUTH')) return 401
  if (message === 'ACCESS_CLOSED' || message.includes('LINK')) return 403
  return 400
}

export async function verifyTurnstile(token: string): Promise<boolean> {
  const secret = Deno.env.get('TURNSTILE_SECRET_KEY')
  if (!secret || !token) return false
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }),
    })
    const result = await response.json()
    return result.success === true
  } catch {
    return false
  }
}

const RATE_LIMIT_WINDOW_MS = 60_000
const RATE_LIMIT_MAX = 30
const rateLimitMap = new Map<string, { count: number; resetAt: number }>()

export function checkRateLimit(ip: string): { allowed: boolean; retryAfter?: number } {
  const now = Date.now()
  const entry = rateLimitMap.get(ip)
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + 60_000 })
    return { allowed: true }
  }
  if (entry.count >= 30) {
    return { allowed: false, retryAfter: entry.resetAt - Date.now() }
  }
  entry.count++
  return { allowed: true }
}

export async function logAdminAction(admin: SupabaseClient, adminUserId: string, action: string, targetUserId: string | null, details: Record<string, unknown>) {
  try {
    await admin.from('admin_audit_log').insert({
      admin_user_id: adminUserId,
      action,mport { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4'

export const corsHeaders = {
  'Access-Control-Allow-Origin': Deno.env.get('APP_BASE_URL') ?? '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-bootstrap-secret, x-turnstile-token',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringi
      target_user_id: targetUserId,
      details,
      created_at: new Date().toISOString(),
    })
  } catch {
    // best effort logging
  }
}

export function errorStatus(error: unknown): number {
  const message = error instanceof Error ? error.message : String(error)
  if (message.startsWith('AUTH')) return 401
  if (message === 'ACCESS_CLOSED' || message.includes('LINK')) return 403
  return 400
}

export async function verifyTurnstile(token: string): Promise<boolean> {
  const secret = Deno.env.get('TURNSTILE_SECRET_KEY')
  if (!secret || !token) return false
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret, response: token }),
    })
    const result = await response.json()
    return result.success === true
  } catch {
    return false
  }
}