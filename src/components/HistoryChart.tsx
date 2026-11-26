import { useMemo } from 'react'
import { t } from '../i18n'

export function HistoryChart({ logs }: { logs: Array<{ exercise_id: string; weight_kg: number; reps: number; performed_at: string }> }) {
  const points = useMemo(() => {
    const values = logs.slice(-12).map((item) => item.weight_kg)
    if (values.length < 2) return 'M10 127 C45 120 55 115 83 108 S125 104 150 86 S205 82 230 65 S275 55 310 27'
    const min = Math.min(...values) - 3
    const max = Math.max(...values) + 3
    return values.map((value, index) => {
      const x = 10 + (300 * index) / (values.length - 1)
      const y = 145 - ((value - min) / Math.max(1, max - min)) * 115
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
    }).join(' ')
  }, [logs])
  return <svg className="progress-chart" viewBox="0 0 320 170" role="img" aria-label={t('history.exerciseLoad')}>
    <path d="M8 142H312M8 101H312M8 60H312M8 19H312" stroke="#e6e7e8" strokeWidth="1" />
    <path d={points} fill="none" stroke="#292b2e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <path d={`${points} L310 150 L10 150Z`} fill="url(#chart-fill)" />
    <defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#8d9298" stopOpacity=".22"/><stop offset="1" stopColor="#8d9298" stopOpacity="0"/></linearGradient></defs>
  </svg>
}

export default HistoryChart