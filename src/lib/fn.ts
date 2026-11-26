export type FnError = { code: string; message: string }

export function parseFnError(error: unknown): FnError {
  let raw = ''
  if (error instanceof Error) raw = error.message
  else if (typeof error === 'string') raw = error
  else if (error && typeof error === 'object' && 'message' in error) raw = String((error as { message?: unknown }).message ?? '')
  else raw = String(error)

  let code: string | undefined
  let message = raw
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string') {
      code = parsed.error
      message = parsed.error
    }
  } catch {
    // raw message is not JSON; use it as-is
  }
  return { code: code ?? 'UNKNOWN', message }
}

export const FN_ERROR_KEYS: Record<string, string> = {
  LINK_NOT_FOUND: 'admin.linkNotFound',
  LINK_CREATE_FAILED: 'admin.createError',
  LINK_UPDATE_FAILED: 'admin.updateError',
  UPDATE_FAILED: 'admin.updateError',
  DELETE_FAILED: 'admin.deleteError',
  DEVICE_RESET_FAILED: 'admin.deviceResetError',
  DEVICE_LIMIT_REACHED: 'access.deviceLimit',
  ACCESS_DISABLED: 'access.disabled',
  ACCESS_EXPIRED: 'access.expired',
  ROLE_NOT_ALLOWED: 'common.actionBlocked',
  FORBIDDEN: 'common.actionBlocked',
  NOTHING_TO_UPDATE: 'admin.nothingToUpdate',
  TURNSTILE_FAILED: 'admin.turnstileExpired',
  INVALID_INPUT: 'admin.invalidInput',
  INVALID_DATE: 'admin.invalidDate',
  SESSION_REGISTER_FAILED: 'admin.sessionError',
  APP_SESSION_MISSING: 'access.openInvite',
  AUTH_REQUIRED: 'access.openInvite',
  AUTH_INVALID: 'access.openInvite',
}

export function fnErrorText(error: unknown, t: (key: string) => string): string {
  const { code, message } = parseFnError(error)
  const key = FN_ERROR_KEYS[code]
  if (key) {
    const translated = t(key)
    if (translated !== key) return translated
  }
  return message || t('common.serverError')
}
