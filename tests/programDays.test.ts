import { describe, expect, it } from 'vitest'
import { getNextProgramDayIndex, getOptionalProgramDayIndexes, getProgramDayLetter, getProgramDayTitle, MAX_PROGRAM_DAYS } from '../src/lib/programDays'

describe('program training days', () => {
  it('creates labels for the seven database-supported days', () => {
    expect(Array.from({ length: MAX_PROGRAM_DAYS }, (_, index) => getProgramDayLetter(index))).toEqual([
      'A', 'B', 'C', 'D', 'E', 'F', 'G',
    ])
    expect(getProgramDayTitle(0)).toBe('День A')
    expect(getProgramDayTitle(6)).toBe('День G')
  })

  it('reuses the first free day index and stops at the seven-day limit', () => {
    expect(getNextProgramDayIndex([0, 2])).toBe(1)
    expect(getNextProgramDayIndex([0, 1, 2, 3, 4, 5, 6])).toBeNull()
  })

  it('only offers missing B, C, and D tabs as optional workout programs', () => {
    expect(getOptionalProgramDayIndexes([0])).toEqual([1, 2, 3])
    expect(getOptionalProgramDayIndexes([0, 1, 3])).toEqual([2])
    expect(getOptionalProgramDayIndexes([0, 1, 2, 3])).toEqual([])
  })

  it('rejects day labels outside the database-supported range', () => {
    expect(() => getProgramDayLetter(7)).toThrow(RangeError)
  })
})
