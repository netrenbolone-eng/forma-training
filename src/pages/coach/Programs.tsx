import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'

type PageProps = { go: (page: string) => void; subId: string | null; setSubId: (id: string | null) => void }

export function CoachProgramsPage({ go, setSubId }: PageProps) {
  const [programs, setPrograms] = useState<Array<{ id: string; title: string; version: number; created_at: string }>>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    if (!supabase) return
    try {
      const { data, error } = await supabase.from('programs').select('id,title,version,created_at').order('created_at', { ascending: false })
      if (error) throw error
      setPrograms(data ?? [])
    } catch { setPrograms([]) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  const create = () => { setSubId(null); go('program') }

  return (
    <div className="surface coach-programs">
      <PageBack onClick={() => window.history.back()} title={t('coach.programs')} />
      <h1>{t('coach.programs')}</h1>
      <p className="muted lead">{t('coach.programsSubtitle')}</p>
      <div className="today-actions">
        <button className="button button--dark button--wide" onClick={create}>{t('program.createNew')}</button>
      </div>
      <section className="surface program-list">
        {loading ? <div className="empty-state">{t('common.loading')}</div> : null}
        {programs.length === 0 && !loading && <div className="empty-state">{t('coach.noPrograms')}</div>}
        {programs.map((p) => (
          <div className="program-row" key={p.id}>
            <div>
              <strong>{p.title}</strong>
              <span className="muted">v{p.version} · {new Date(p.created_at).toLocaleDateString('ru-RU')}</span>
            </div>
            <div className="button-pair">
              <button className="button button--light" onClick={() => { void setSubId(p.id); go('program') }}>{t('coach.open')}</button>
            </div>
          </div>
        ))}
      </section>
    </div>
  )
}
