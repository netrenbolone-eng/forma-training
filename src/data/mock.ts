import { t } from '../i18n'
import catalogue from './exercises.json'

export type Exercise = {
  id: string
  name: string
  sets: number
  reps: string
  weight: number
  completed: boolean
}

export const catalogueExercises = catalogue

const initialIds = ['ex-001', 'ex-003', 'ex-007', 'ex-012', 'ex-010']
const defaultRows = [
  { sets: 4, reps: '8', weight: 60, completed: true },
  { sets: 3, reps: '10', weight: 22, completed: true },
  { sets: 3, reps: '12', weight: 15, completed: false },
  { sets: 3, reps: '10', weight: 30, completed: false },
  { sets: 3, reps: t('common.max'), weight: 0, completed: false },
]

export const initialExercises: Exercise[] = initialIds.map((id, index) => ({
  id,
  name: catalogue.find((exercise) => exercise.id === id)?.name_ru ?? t('exercise.title'),
  ...defaultRows[index],
}))

export const clients = [
  { id: 'ivan', name: t('trainerNames.ivan'), progressKey: 'trainer.todayProgress', active: true },
  { id: 'anna', name: t('trainerNames.anna'), progressKey: 'trainer.yesterdayProgress', active: true },
  { id: 'dmitry', name: t('trainerNames.dmitry'), progressKey: 'trainer.daysAgo', active: false },
]

export const programExercises = [
  { id: 'ex-001', name: catalogue[0].name_ru, sets: '4 × 8', weight: 60, reps: 8, comment: 'commentText' },
  { id: 'ex-003', name: catalogue[2].name_ru, sets: '3 × 10', weight: 22, reps: 10, comment: 'commentText' },
  { id: 'ex-007', name: catalogue[6].name_ru, sets: '3 × 12', weight: 15, reps: 12, comment: 'commentText' },
]
