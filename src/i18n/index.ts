import { ru } from './ru'

export const messages = ru

export function t(path: string, variables?: Record<string, string | number>): string {
  const value = path.split('.').reduce<unknown>((current, key) => {
    if (current && typeof current === 'object' && key in current) {
      return (current as Record<string, unknown>)[key]
    }
    return undefined
  }, messages)
  if (typeof value !== 'string') return path
  if (!variables) return value
  return Object.entries(variables).reduce((text, [key, replacement]) => text.replaceAll(`{${key}}`, String(replacement)), value)
}
