import { t } from '../i18n'
import type { ExerciseRecord } from '../lib/agent'

type Props = { exercise: ExerciseRecord; compact?: boolean }

export function ExerciseVisual({ exercise, compact = false }: Props) {
  if (exercise.media_type === 'image' && exercise.media_url) {
    return (
      <img
        className={`custom-exercise-image ${compact ? 'is-compact' : ''}`}
        src={exercise.media_url}
        alt={exercise.name_ru}
        loading="lazy"
      />
    )
  }
  if (exercise.media_type === 'video' && exercise.video_url) {
    return (
      <a className="custom-exercise-video-link" href={exercise.video_url} target="_blank" rel="noreferrer">
        {t('customExercise.openVideo')}
      </a>
    )
  }
  return null
}
