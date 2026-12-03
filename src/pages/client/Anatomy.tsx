import { lazy, Suspense, useMemo, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import muscles from '../../anatomy/muscles.json'
import exercises from '../../data/exercises.json'

type PageProps = { go: (page: string) => void }
const Atlas3D = lazy(() => import('../../components/Atlas3D').then((module) => ({ default: module.Atlas3D })))

export function AnatomyPage({ go }: PageProps) {
  const [selectedMuscleId, setSelectedMuscleId] = useState<string | null>(null)
  const selectedMuscle = muscles.find((muscle) => muscle.id === selectedMuscleId)
  const relatedExercises = useMemo(() => selectedMuscle
    ? exercises.filter((exercise) => exercise.primary.includes(selectedMuscle.id) || exercise.synergists.includes(selectedMuscle.id))
    : [], [selectedMuscle])

  const askAboutMuscle = () => {
    if (!selectedMuscle) return
    sessionStorage.setItem('forma_ai_context', JSON.stringify({
      anatomy: {
        id: selectedMuscle.id,
        name: selectedMuscle.name_ru,
        latinName: selectedMuscle.name_latin,
        group: selectedMuscle.group,
        function: selectedMuscle.function,
        relatedExercises: relatedExercises.map((exercise) => exercise.name_ru),
      },
    }))
    go('ai')
  }

  return (
    <div className="surface anatomy-page">
      <PageBack onClick={() => go('today')} title={t('anatomy.title')} />
      <h1>{t('anatomy.title')}</h1>
      <p className="muted lead">{t('anatomy.subtitle')}</p>
      <Suspense fallback={<div className="surface empty-state">{t('atlas.loading')}</div>}>
        <Atlas3D selectedMuscleId={selectedMuscleId} onMuscleSelect={setSelectedMuscleId} />
      </Suspense>
      {selectedMuscle && (
        <section className="surface anatomy-muscle-details" aria-live="polite">
          <div className="anatomy-copy">
            <h2>{selectedMuscle.name_ru}</h2>
            <p className="muted">{selectedMuscle.name_latin} · {selectedMuscle.group}</p>
            <p><strong>{t('atlas.function')}:</strong> {selectedMuscle.function}</p>
            <p><strong>{t('atlas.origin')}:</strong> {selectedMuscle.origin}</p>
            <p><strong>{t('atlas.insertion')}:</strong> {selectedMuscle.insertion}</p>
          </div>
          <h3>{t('exercise.exercises')}</h3>
          {relatedExercises.length
            ? <ul className="anatomy-exercise-list">{relatedExercises.map((exercise) => <li key={exercise.id}>{exercise.name_ru}</li>)}</ul>
            : <p className="muted">{t('anatomy.noRelatedExercises')}</p>}
          <button className="button button--dark button--wide" onClick={askAboutMuscle}>{t('ai.askAnatomy')}</button>
        </section>
      )}
    </div>
  )
}
