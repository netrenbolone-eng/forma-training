import { describe, expect, it } from 'vitest'
import { shouldShowPublicApp } from '../src/lib/access'

describe('public app access', () => {
  it('opens the read-only app when no linked role is available', () => {
    expect(shouldShowPublicApp('closed', false, false)).toBe(true)
  })

  it('never exposes the owner route to public visitors', () => {
    expect(shouldShowPublicApp('closed', true, false)).toBe(false)
  })

  it('keeps invalid invite redemption visible instead of silently switching modes', () => {
    expect(shouldShowPublicApp('closed', false, true)).toBe(false)
  })

  it('does not replace the authenticated or loading states', () => {
    expect(shouldShowPublicApp('active', false, false)).toBe(false)
    expect(shouldShowPublicApp('loading', false, false)).toBe(false)
  })
})
