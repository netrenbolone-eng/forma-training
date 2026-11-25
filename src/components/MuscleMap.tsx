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
}

export function MuscleMap({ primary = [], synergists = [], antagonists = [], view = 'front', compact = false }: MuscleMapProps) {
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
      return `<g${cleanAttributes} class="${classFor(id)}">`
    })
    return withClasses.replace('<svg ', '<svg class="muscle-map-svg" ')
  }, [view, primary, synergists, antagonists])
  const label = muscles.filter((muscle) => muscle.view === view).map((muscle) => muscle.name_ru).join(', ')

  return <div className={`muscle-map ${compact ? 'muscle-map--compact' : ''}`} role="img" aria-label={`${t('exercise.anatomyAria')}: ${label}`} dangerouslySetInnerHTML={{ __html: svgMarkup }} />
}
