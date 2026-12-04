import { describe, expect, it } from 'vitest'
import { trialDaysRemaining, trialEndDate, TRIAL_DAYS, MONTHLY_PRICE_RUB } from '../src/lib/subscription'

describe('subscription terms', () => {
  it('sets the trial for ten days and the monthly price to 1000 RUB', () => {
    expect(TRIAL_DAYS).toBe(10)
    expect(MONTHLY_PRICE_RUB).toBe(1000)
    expect(trialEndDate('2026-12-01T10:00:00.000Z')).toBe('2026-12-11T10:00:00.000Z')
    expect(trialDaysRemaining('2026-12-11T10:00:00.000Z', Date.parse('2026-12-01T10:00:00.000Z'))).toBe(10)
    expect(trialDaysRemaining('2026-12-01T09:00:00.000Z', Date.parse('2026-12-01T10:00:00.000Z'))).toBe(0)
  })
})
