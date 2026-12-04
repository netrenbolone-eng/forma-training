export const TRIAL_DAYS = 10
export const MONTHLY_PRICE_RUB = 1000

export function trialEndDate(startedAt: string, days = TRIAL_DAYS): string {
  const end = new Date(startedAt)
  if (Number.isNaN(end.getTime())) throw new Error('Invalid trial start date')
  end.setUTCDate(end.getUTCDate() + days)
  return end.toISOString()
}

export function trialDaysRemaining(trialUntil: string, now = Date.now()): number {
  const end = new Date(trialUntil).getTime()
  if (Number.isNaN(end)) return 0
  return Math.max(0, Math.ceil((end - now) / 86400000))
}
