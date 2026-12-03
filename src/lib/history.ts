export type HistoryChartLog = {
  weight_kg: number
  performed_at: string
}

export type HistoryChartPoint = HistoryChartLog & {
  x: number
  y: number
}

export type HistoryChartSeries = {
  points: HistoryChartPoint[]
  minWeight: number | null
  maxWeight: number | null
  scaleMin: number | null
  scaleMax: number | null
}

export function buildHistoryPoints(logs: HistoryChartLog[]): HistoryChartSeries {
  const recent = [...logs]
    .sort((left, right) => left.performed_at.localeCompare(right.performed_at))
    .slice(-12)
  if (!recent.length) return { points: [], minWeight: null, maxWeight: null, scaleMin: null, scaleMax: null }

  const weights = recent.map((log) => log.weight_kg)
  const minWeight = Math.min(...weights)
  const maxWeight = Math.max(...weights)
  const padding = Math.max((maxWeight - minWeight) * 0.15, Math.abs(maxWeight) * 0.05, 0.5)
  const scaleMin = Math.max(0, minWeight - padding)
  const scaleMax = maxWeight + padding
  const scaleRange = Math.max(scaleMax - scaleMin, 1)

  return {
    points: recent.map((log, index) => ({
      ...log,
      x: recent.length === 1 ? 160 : 36 + (268 * index) / (recent.length - 1),
      y: 140 - ((log.weight_kg - scaleMin) / scaleRange) * 108,
    })),
    minWeight,
    maxWeight,
    scaleMin,
    scaleMax,
  }
}
