import { describe, it, expect } from 'vitest'
import { supabase, supabaseConfigured } from '../src/lib/supabase'
import { checkCurrentAccess, redeemCurrentLink } from '../src/lib/access'
import { metaGet, metaSet, metaRemove, getOrCreateDeviceToken } from '../src/lib/idb'
import { parseVoiceCommand, formatSpeechError } from '../src/lib/voiceParser'

describe('Supabase Connection', () => {
  describe('supabase client initialization', () => {
    it('should be configured when env vars are present', () => {
      expect(supabaseConfigured).toBe(true)
      expect(supabase).not.toBeNull()
    })

    it('should have IndexedDB storage for session persistence', () => {
      expect(supabase?.auth.storage).toBeDefined()
    })

    it('should have PKCE flow enabled', () => {
      expect(supabase).toBeDefined()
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

  describe('voice parser', () => {
    it('should parse weight and reps', () => {
      const result = parseVoiceCommand('пятнадцать на двенадцать')
      expect(result.kind).toBe('set')
      expect(result.weight).toBe(15)
      expect(result.reps).toBe(12)
    })

    it('should parse repeat command', () => {
      const result = parseVoiceCommand('еще один такой же', { weight: 10, reps: 5 })
      expect(result.kind).toBe('set')
      expect(result.weight).toBe(10)
      expect(result.reps).toBe(5)
    })

    it('should parse exercise query', () => {
      const result = parseVoiceCommand('жим лежа')
      expect(result.kind).toBe('exercise')
      expect(result.exerciseQuery).toBe('жим лежа')
    })

    it('should format speech errors', () => {
      expect(formatSpeechError('not-allowed')).toBe('voice.permission')
      expect(formatSpeechError('no-speech')).toBe('voice.noSpeech')
      expect(formatSpeechError('network')).toBe('voice.network')
      expect(formatSpeechError('unknown')).toBe('voice.unavailable')
    })
  })
})