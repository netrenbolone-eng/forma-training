import { createClient } from '@supabase/supabase-js'
import { metaGet, metaRemove, metaSet } from './idb'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigured = Boolean(url && anonKey)

const indexedDbStorage = {
  getItem: async (key: string): Promise<string | null> => {
    try { return await metaGet<string>(`supabase:${key}`) } catch { return null }
  },
  setItem: async (key: string, value: string): Promise<void> => { await metaSet(`supabase:${key}`, value) },
  removeItem: async (key: string): Promise<void> => { await metaRemove(`supabase:${key}`) },
}

export const supabase = supabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: {
        storage: indexedDbStorage,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
      global: { headers: { 'x-client-info': 'forma-pwa' } },
    })
  : null
