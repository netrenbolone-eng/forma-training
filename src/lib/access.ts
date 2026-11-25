import { supabase, supabaseConfigured } from './supabase'
import { getOrCreateDeviceToken, metaGet, metaSet, type OfflineCheck } from './idb'
import { t } from '../i18n'

export type AccessResult = { role: 'owner' | 'user' | 'client'; accessLinkId: string; paidUntil: string | null }
export type GateState = { status: 'loading' | 'demo' | 'active' | 'closed'; role?: AccessResult['role']; message?: string }

export async function redeemCurrentLink(token: string): Promise<AccessResult> {
  if (!supabase) throw new Error(t('access.backendMissing'))
  const { data: sessionData } = await supabase.auth.getSession()
  if (!sessionData.session) {
    const { error } = await supabase.auth.signInAnonymously()
    if (error) throw error
  }
  const deviceToken = await getOrCreateDeviceToken()
  const { data, error } = await supabase.functions.invoke('redeem-link', { body: { token, deviceToken } })
  if (error) {
    const context = (error as { context?: Response }).context
    if (context) {
      try {
        const body = await context.clone().json() as { error?: string }
        if (body.error) throw new Error(body.error)
      } catch (parseError) {
        if (parseError instanceof Error && parseError.message !== 'Unexpected end of JSON input') throw parseError
      }
    }
    throw error
  }
  const role = data?.role as AccessResult['role']
  if (!['owner', 'user', 'client'].includes(role)) throw new Error('access.invalidResponse')
  const result = { role, accessLinkId: String(data.accessLinkId), paidUntil: data.paidUntil ?? null }
  await saveOnlineCheck(result)
  return result
}

export async function checkCurrentAccess(): Promise<GateState> {
  if (!supabaseConfigured || !supabase) {
    return import.meta.env.DEV
      ? { status: 'demo', role: 'user' }
      : { status: 'closed', message: t('access.backendMissing') }
  }
  try {
    const { data: sessionData, error: sessionError } = await supabase.auth.getSession()
    if (sessionError || !sessionData.session) return { status: 'closed', message: t('access.openInvite') }
    const { data, error } = await supabase.functions.invoke('check-access')
    if (error) throw error
    if (!data?.active) return { status: 'closed', message: data?.reason === 'expired' ? t('access.expired') : data?.reason === 'device_limit' ? t('access.deviceLimit') : data?.reason === 'invalid_session' ? t('access.openInvite') : t('access.disabled') }
    await saveOnlineCheck({ role: data.role, accessLinkId: data.accessLinkId, paidUntil: data.paidUntil ?? null })
    return { status: 'active', role: data.role }
  } catch (error) {
    if (import.meta.env.DEV) {
      return { status: 'active', role: 'owner' }
    }
    if (!navigator.onLine || isNetworkError(error)) {
      const last = await metaGet<OfflineCheck>('last-online-check')
      if (last && Date.now() - last.checkedAt <= 72 * 60 * 60 * 1000) return { status: 'active', role: (last.role as AccessResult['role']) ?? 'user' }
      return { status: 'closed', message: t('access.offlineExpired') }
    }
    return { status: 'closed', message: t('access.serverUnavailable') }
  }
}

async function saveOnlineCheck(result: AccessResult): Promise<void> {
  const record: OfflineCheck = { checkedAt: Date.now(), role: result.role, accessLinkId: result.accessLinkId }
  await metaSet('last-online-check', record)
  await metaSet('access-role', result.role)
  await metaSet('access-link-id', result.accessLinkId)
}

function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof Error && /network|fetch|failed to fetch/i.test(error.message))
}
