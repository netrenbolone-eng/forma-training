import { describe, expect, it } from 'vitest'
import { parseVoiceCommand } from '../src/lib/voiceParser'

describe('parseVoiceCommand', () => {
  it('parses spoken weight and reps', () => {
    expect(parseVoiceCommand('пятнадцать на двенадцать')).toEqual({ kind: 'set', weight: 15, reps: 12 })
  })

  it('parses numeric set phrase with units', () => {
    expect(parseVoiceCommand('запиши 20 кг, 12 раз')).toEqual({ kind: 'set', weight: 20, reps: 12 })
  })

  it('extracts exercise name before weight and reps', () => {
    expect(parseVoiceCommand('жим лёжа шестьдесят на восемь')).toEqual({ kind: 'set', weight: 60, reps: 8, exerciseQuery: 'жим лежа' })
  })

  it('understands repeat command using last recorded set', () => {
    expect(parseVoiceCommand('ещё один такой же', { weight: 42.5, reps: 10 })).toEqual({ kind: 'set', weight: 42.5, reps: 10 })
  })

  it('returns exercise search command when no numbers are present', () => {
    expect(parseVoiceCommand('подтягивания широким хватом')).toEqual({ kind: 'exercise', exerciseQuery: 'подтягивания широким хватом' })
  })

  it('combines Russian tens and units', () => {
    expect(parseVoiceCommand('двадцать пять на десять')).toEqual({ kind: 'set', weight: 25, reps: 10 })
  })

  it('asks for the previous set before repeat', () => {
    expect(parseVoiceCommand('ещё один такой же')).toEqual({ kind: 'repeat' })
  })

  it('does not create unsafe values', () => {
    expect(parseVoiceCommand('600 кг на 900')).toEqual({ kind: 'unknown', original: '600 кг на 900' })
  })
})
