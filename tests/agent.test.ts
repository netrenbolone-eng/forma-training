import { describe, expect, it } from 'vitest'
import { findExercise, extractExerciseQuery } from '../src/lib/agent'

describe('exercise phrase matching', () => {
  it('removes conversational filler and technique phrasing', () => {
    expect(extractExerciseQuery('Как правильно выполнять жим лёжа?')).toBe('жим лежа')
  })

  it('finds an exercise inside an anatomy question', () => {
    expect(findExercise('Какие мышцы работают в жиме лёжа')?.id).toBe('ex-001')
  })

  it('finds an exercise inside a technique question', () => {
    expect(findExercise('Как правильно делать жим лёжа?')?.id).toBe('ex-001')
  })

  it('matches inflected Russian exercise names in questions', () => {
    expect(findExercise('Какие мышцы работают в жиме лёжа')?.id).toBe('ex-001')
  })
})
