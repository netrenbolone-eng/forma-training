import { supabase, supabaseConfigured } from './supabase'
import { getOrCreateDeviceToken, metaGet, metaSet, type OfflineCheck } from './idb'
import { t } from '../i18n'

export type AccessResult = { role: 'owner' | 'user' | 'client'; accessLinkId: string; paidUntil: string | null; trialUntil?: string | null }
export type GateState = { status: 'loading' | 'demo' | 'active' | 'closed'; role?: AccessResult['role']; message?: string; trialUntil?: string | null; expiredKind?: 'trial' | 'subscription' }

export async function redeemCurrentLink(token: string, accessToken: string): Promise<AccessResult> {
  if (!supabase) throw new Error(t('access.backendMissing'))
  const deviceToken = await getOrCreateDeviceToken()
  const { data, error } = await supabase.functions.invoke('redeem-link', {
    body: { token, deviceToken },
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (error) throw error
  const role = data?.role as AccessResult['role']
  if (!['owner', 'user', 'client'].includes(role)) throw new Error('access.invalidResponse')
  const result = { role, accessLinkId: String(data?.accessLinkId), paidUntil: data?.paidUntil ?? null, trialUntil: data?.trialUntil ?? null }
  await saveOnlineCheck(result)
  return result
}

export async function redeemProgramInvite(token: string, accessToken: string): Promise<void> {
  if (!supabase) throw new Error(t('access.backendMissing'))
  const deviceToken = await getOrCreateDeviceToken()
  const { error } = await supabase.functions.invoke('redeem-program-invite', {
    body: { token, deviceToken },
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (error) throw error
}

export async function startCurrentTrial(accessToken: string): Promise<AccessResult> {
  if (!supabase) throw new Error(t('access.backendMissing'))
  const deviceToken = await getOrCreateDeviceToken()
  const { data, error } = await supabase.functions.invoke('start-trial', {
    body: { deviceToken },
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (error) throw error
  const role = data?.role as AccessResult['role']
  if (role !== 'user' || typeof data?.accessLinkId !== 'string') throw new Error('access.invalidResponse')
  const result = { role, accessLinkId: data.accessLinkId, paidUntil: data.trialUntil ?? null, trialUntil: data.trialUntil ?? null }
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
    if (!data?.active) return {
      status: 'closed',
      message: data?.reason === 'expired' || data?.reason === 'trial_expired' ? t('access.expired') : t('access.disabled'),
      expiredKind: data?.reason === 'trial_expired' ? 'trial' : data?.reason === 'expired' ? 'subscription' : undefined,
    }

    await saveOnlineCheck({ role: data.role, accessLinkId: data.accessLinkId, paidUntil: data.paidUntil ?? null, trialUntil: data.trialUntil ?? null })
    return { status: 'active', role: data.role, trialUntil: data.trialUntil ?? null }
  } catch (error) {
    if (import.meta.env.DEV) {
      return { status: 'active', role: 'owner' }
    }
    if (!navigator.onLine || isNetworkError(error)) {
      const last = await metaGet<OfflineCheck>('last-online-check')
      if (last && Date.now() - last.checkedAt <= 72 * 60 * 60 * 1000) {
        if (last.trialUntil && new Date(last.trialUntil).getTime() <= Date.now()) {
          return { status: 'closed', message: t('access.expired'), expiredKind: 'trial' }
        }
        if (last.paidUntil && new Date(last.paidUntil).getTime() <= Date.now()) {
          return { status: 'closed', message: t('access.expired'), expiredKind: 'subscription' }
        }
        return { status: 'active', role: (last.role as AccessResult['role']) ?? 'user', trialUntil: last.trialUntil ?? null }
      }
      return { status: 'closed', message: t('access.offlineExpired') }
    }
    return { status: 'closed', message: t('access.serverUnavailable') }
  }
}

async function saveOnlineCheck(result: AccessResult): Promise<void> {
  const record: OfflineCheck = {
    checkedAt: Date.now(),
    role: result.role,
    accessLinkId: result.accessLinkId,
    paidUntil: result.paidUntil,
    trialUntil: result.trialUntil,
  }
  await metaSet('last-online-check', record)
  await metaSet('access-role', result.role)
  await metaSet('access-link-id', result.accessLinkId)
}

function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof Error && /network|fetch|failed to fetch/i.test(error.message))
}
