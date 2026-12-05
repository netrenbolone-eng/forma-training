import { supabase, supabaseConfigured } from './supabase'
import { metaGet, metaSet, metaRemove } from './idb'
import { t } from '../i18n'
import { type LinkRole, type UserRole, type AccessLink } from '../app-types'

export const LINK_TO_USER: Record<LinkRole, UserRole> = { owner: 'admin', user: 'coach', client: 'client' }
export const USER_TO_LINK: Record<UserRole, LinkRole> = { admin: 'owner', coach: 'user', client: 'client' }

export type Profile = {
  id: string
  full_name: string | null
  email: string | null
  avatar_url: string | null
  preferred_role: UserRole | null
  created_at: string
}
export type Me = {
  userId: string
  role: LinkRole
  linkId: string
  paidUntil: string | null
  profile: Profile | null
  links: AccessLink[]
}

export class AuthError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'AuthError' }
}

export async function signInAnonymously(): Promise<string> {
  if (!supabaseConfigured || !supabase) throw new Error(t('access.backendMissing'))
  const { data: current, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw new Error(sessionError.message)
  if (current.session) return current.session.access_token
  const { data, error } = await supabase.auth.signInAnonymously()
  if (error) throw new Error(error.message)
  if (!data.session?.access_token) throw new Error('ANONYMOUS_SESSION_MISSING')
  return data.session.access_token
}

export async function signUpWithEmail(email: string, password: string): Promise<string> {
  if (!supabaseConfigured || !supabase) throw new Error(t('access.backendMissing'))
  const { data, error } = await supabase.auth.signUp({ email, password })
  if (error) throw new Error(error.message)
  if (!data.session?.access_token) throw new Error('SIGNUP_SESSION_MISSING')
  return data.session.access_token
}

export async function fetchMe(): Promise<Me | null> {
  if (!supabase) return null
  try {
    const { data, error } = await supabase.functions.invoke<Me>('auth-me', { body: { action: 'me' } })
    if (error) throw new Error(String((error as { message?: string }).message))
    return data ?? null
  } catch {
    return null
  }
}

export async function switchRole(linkId: string): Promise<void> {
  if (!supabase) throw new Error('backendMissing')
  const { error } = await supabase.functions.invoke('auth-me', { body: { action: 'switch', linkId } })
  if (error) throw new AuthError(String((error as { message?: string }).message || 'SWITCH_FAILED'), t('common.actionBlocked'))
  await metaSet('active-link-id', linkId)
}

export async function updateProfile(patch: Partial<Profile>): Promise<void> {
  if (!supabase) return
  const me = await fetchMe()
  if (!me) return
  const { error } = await supabase.from('profiles').upsert({ id: me.userId, ...patch, updated_at: new Date().toISOString() })
  if (error) throw new Error(error.message)
}

export async function getStoredLinkId(): Promise<string | null> {
  return metaGet<string>('active-link-id')
}

export async function setStoredLinkId(value: string | null): Promise<void> {
  if (value) await metaSet('active-link-id', value)
  else await metaRemove('active-link-id')
}

export function userRoles(links: AccessLink[]): UserRole[] {
  const seen = new Set<UserRole>()
  for (const link of links) {
    if (link.active && (!link.paid_until || new Date(link.paid_until) > new Date())) seen.add(LINK_TO_USER[link.role])
  }
  return Array.from(seen)
}

export function roleLabel(role: UserRole): string {
  return { admin: t('admin.role_owner'), coach: t('admin.role_user'), client: t('admin.role_client') }[role]
}

export function isClient(role: UserRole): boolean { return role === 'client' }
export function isCoach(role: UserRole): boolean { return role === 'coach' }
export function isAdmin(role: UserRole): boolean { return role === 'admin' }
