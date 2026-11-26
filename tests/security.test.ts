import { describe, it, expect, vi, beforeEach } from 'vitest'
import { errorStatus, checkRateLimit, resetRateLimit } from '../src/lib/security-utils.ts'

describe('Security Utilities', () => {
  beforeEach(() => {
    resetRateLimit()
  })

  describe('Error Status Mapping', () => {
    it('should return 401 for AUTH errors', () => {
      expect(errorStatus(new Error('AUTH_REQUIRED'))).toBe(401)
      expect(errorStatus(new Error('AUTH_INVALID'))).toBe(401)
    })

    it('should return 403 for ACCESS errors', () => {
      expect(errorStatus(new Error('ACCESS_CLOSED'))).toBe(403)
      expect(errorStatus(new Error('LINK_NOT_FOUND'))).toBe(403)
      expect(errorStatus(new Error('ACCESS_DISABLED'))).toBe(403)
      expect(errorStatus(new Error('ACCESS_EXPIRED'))).toBe(403)
    })

    it('should return 400 for other errors', () => {
      expect(errorStatus(new Error('INVALID_INPUT'))).toBe(400)
      expect(errorStatus(new Error('UNKNOWN_ERROR'))).toBe(400)
      expect(errorStatus('string error')).toBe(400)
    })
  })

  describe('Rate Limiting', () => {
    beforeEach(() => {
      // resetRateLimit is called in beforeEach above
    })

    it('should allow requests within limit', () => {
      const result = checkRateLimit('192.168.1.1')
      expect(result.allowed).toBe(true)
    })

    it('should track multiple requests from same IP', () => {
      checkRateLimit('192.168.1.2')
      checkRateLimit('192.168.1.2')
      const result = checkRateLimit('192.168.1.2')
      expect(result.allowed).toBe(true)
    })

    it('should block when limit exceeded', () => {
      const ip = '192.168.1.100'
      for (let i = 0; i < 30; i++) {
        checkRateLimit(ip)
      }
      const result = checkRateLimit(ip)
      expect(result.allowed).toBe(false)
      expect(result.retryAfter).toBeDefined()
    })
  })
})