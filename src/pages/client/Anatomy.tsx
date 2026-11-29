import { useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { MuscleMap } from '../../components/MuscleMap'
import { Atlas3D } from '../../components/Atlas3D'
import { t } from '../../i18n'

type PageProps = { go: (page: string) => void }

export function AnatomyPage({ go }: PageProps) {
  const [view, setView] = useState<'front' | 'back'>('front')

  return (
    <div className="surface anatomy-page">
      <PageBack onClick={() => go('today')} title={t('anatomy.title')} />
      <h1>{t('anatomy.title')}</h1>
      <p className="muted lead">{t('anatomy.subtitle')}</p>
      <div className="anatomy-view-toggle">
        <button className={view === 'front' ? 'is-selected' : ''} onClick={() => setView('front')}>{t('exercise.front')}</button>
        <button className={view === 'back' ? 'is-selected' : ''} onClick={() => setView('back')}>{t('exercise.back')}</button>
      </div>
      <div className="anatomy-art"><MuscleMap view={view} /></div>
      <div className="today-actions">
        <button className="button button--dark button--wide" onClick={() => { sessionStorage.setItem('forma_ai_context', JSON.stringify({ anatomy: { view } })); go('ai') }}>{t('ai.askAnatomy')}</button>
      </div>
      <section className="surface atlas3d-card">
        <h2>{t('atlas.title')}</h2>
        <p className="muted">{t('atlas.subtitle')}</p>
        <Atlas3D />
      </section>
    </div>
  )
}
