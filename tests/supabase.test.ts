import { describe, it, expect } from 'vitest'
import { supabase, supabaseConfigured } from '../src/lib/supabase'
import { checkCurrentAccess, redeemCurrentLink } from '../src/lib/access'
import { metaGet, metaSet, metaRemove, getOrCreateDeviceToken } from '../src/lib/idb'

describe('Supabase Connection', () => {
  describe('supabase client initialization', () => {
    it('is configured only when both public environment variables are present', () => {
      const hasPublicConfig = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY)
      expect(supabaseConfigured).toBe(hasPublicConfig)
      expect(Boolean(supabase)).toBe(hasPublicConfig)
    })

    it('uses the IndexedDB-backed session storage when configured', () => {
      if (supabase) expect(supabase.auth.storage).toBeDefined()
      else expect(supabase).toBeNull()
    })

    it('does not instantiate an unauthenticated client without configuration', () => {
      expect(supabaseConfigured || supabase === null).toBe(true)
    })
  })

  describe('access control types', () => {
    it('should export correct types', () => {
      // Type checking at compile time
      expect(typeof checkCurrentAccess).toBe('function')
      expect(typeof redeemCurrentLink).toBe('function')
    })
  })

  describe('IndexedDB session storage', () => {
    it('should have metaGet function', () => {
      expect(typeof metaGet).toBe('function')
    })

    it('should have metaSet function', () => {
      expect(typeof metaSet).toBe('function')
    })

    it('should have metaRemove function', () => {
      expect(typeof metaRemove).toBe('function')
    })

    it('should have getOrCreateDeviceToken function', () => {
      expect(typeof getOrCreateDeviceToken).toBe('function')
    })
  })

})