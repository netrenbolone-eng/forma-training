import { useMemo } from 'react'
import frontSvg from '../anatomy/front.svg?raw'
import backSvg from '../anatomy/back.svg?raw'
import muscles from '../anatomy/muscles.json'
import { t } from '../i18n'

type MuscleMapProps = {
  primary?: string[]
  synergists?: string[]
  antagonists?: string[]
  view?: 'front' | 'back'
  compact?: boolean
  selectedMuscleId?: string | null
  onMuscleSelect?: (muscleId: string) => void
}

export function MuscleMap({
  primary = [],
  synergists = [],
  antagonists = [],
  view = 'front',
  compact = false,
  selectedMuscleId = null,
  onMuscleSelect,
}: MuscleMapProps) {
  const svgMarkup = useMemo(() => {
    const source = view === 'back' ? backSvg : frontSvg
    const classFor = (id: string) => primary.includes(id)
      ? 'muscle-primary'
      : synergists.includes(id)
        ? 'muscle-synergist'
        : antagonists.includes(id)
          ? 'muscle-antagonist'
          : 'muscle-neutral'
    const withClasses = source.replace(/<g\b([^>]*\bid=['"]muscle-([a-z0-9-]+)['"][^>]*)>/g, (_match, attributes: string, id: string) => {
      const cleanAttributes = attributes.replace(/\sclass=['"][^'"]*['"]/i, '')
      const selectedClass = id === selectedMuscleId ? ' muscle-selected' : ''
      if (!onMuscleSelect) return `<g${cleanAttributes} class="${classFor(id)}${selectedClass}">`
      const muscle = muscles.find((entry) => entry.id === id)
      const name = muscle?.name_ru ?? id
      return `<g${cleanAttributes} class="${classFor(id)}${selectedClass}" tabindex="0" role="button" aria-label="${name}">`
    })
    return withClasses.replace('<svg ', '<svg class="muscle-map-svg" ')
  }, [view, primary, synergists, antagonists, selectedMuscleId, onMuscleSelect])
  const label = muscles.filter((muscle) => muscle.view === view).map((muscle) => muscle.name_ru).join(', ')
  const selectMuscle = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return
    const layer = target.closest<SVGGElement>('g[id^="muscle-"]')
    const muscleId = layer?.id.slice('muscle-'.length)
    if (muscleId) onMuscleSelect?.(muscleId)
  }

  return (
    <div
      className={`muscle-map ${compact ? 'muscle-map--compact' : ''}`}
      role={onMuscleSelect ? 'group' : 'img'}
      aria-label={`${t('exercise.anatomyAria')}: ${label}`}
      onClick={onMuscleSelect ? (event) => selectMuscle(event.target) : undefined}
      onKeyDown={onMuscleSelect ? (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          selectMuscle(event.target)
        }
      } : undefined}
      dangerouslySetInnerHTML={{ __html: svgMarkup }}
    />
  )
}
