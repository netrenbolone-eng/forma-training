import { describe, expect, it } from 'vitest'
import { buildHistoryPoints } from '../src/lib/history'

describe('history chart series', () => {
  it('does not create chart points when there are no recorded sets', () => {
    expect(buildHistoryPoints([])).toEqual({
      points: [],
      minWeight: null,
      maxWeight: null,
      scaleMin: null,
      scaleMax: null,
    })
  })

  it('plots a single recorded set as one point without inventing a trend', () => {
    const series = buildHistoryPoints([{ weight_kg: 50, performed_at: '2026-12-03T12:00:00Z' }])
    expect(series.points).toHaveLength(1)
    expect(series.points[0]).toMatchObject({ weight_kg: 50, x: 160 })
    expect(series.minWeight).toBe(50)
    expect(series.maxWeight).toBe(50)
  })
})
