import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'

type PageProps = { go: (page: string) => void; subId: string | null; setSubId: (id: string | null) => void }

export function CoachClientPage({ go, subId, setSubId }: PageProps) {
  const [programs, setPrograms] = useState<Array<{ id: string; title: string; created_at: string }>>([])
  const [availablePrograms, setAvailablePrograms] = useState<Array<{ id: string; title: string }>>([])
  const [selectedProgramId, setSelectedProgramId] = useState('')
  const [assignmentMessage, setAssignmentMessage] = useState('')
  const [assigning, setAssigning] = useState(false)
  const [workouts, setWorkouts] = useState<Array<{ id: string; started_at: string; finished_at: string | null; sets: number; duration: number }>>([])
  const [comments, setComments] = useState<Array<{ id: string; text: string; created_at: string; author: string }>>([])
  const [newComment, setNewComment] = useState('')
  const [clientName, setClientName] = useState('')

  const load = useCallback(async () => {
    if (!subId || !supabase) return
    if (!supabase) return
    try {
      const { data: link } = await supabase.from('access_links').select('user_id').eq('id', subId).maybeSingle()
      if (link?.user_id) {
        const { data: prof } = await supabase.from('profiles').select('full_name').eq('id', link.user_id).maybeSingle()
        setClientName(prof?.full_name ?? `Клиент ${String(subId).slice(0, 6)}`)
      }
      const { data: ps } = await supabase.from('programs').select('id,title,created_at').eq('client_link_id', subId).order('created_at', { ascending: false })
      setPrograms(ps ?? [])
      const { data: trainerLinkId } = await supabase.rpc('app_current_link_id')
      if (trainerLinkId) {
        const { data: ownPrograms } = await supabase.from('programs')
          .select('id,title')
          .eq('trainer_link_id', trainerLinkId)
          .eq('program_type', 'coach')
          .order('updated_at', { ascending: false })
        setAvailablePrograms(ownPrograms ?? [])
      } else {
        setAvailablePrograms([])
      }
      const { data: sessions } = await supabase.from('workout_sessions').select('id,started_at,finished_at,duration_seconds').eq('client_link_id', subId).order('started_at', { ascending: false }).limit(20)
      const rows = (sessions ?? []).map((s) => {
        const duration = s.duration_seconds ? Math.floor(s.duration_seconds / 60) : (s.started_at && s.finished_at ? Math.floor((new Date(s.finished_at).getTime() - new Date(s.started_at).getTime()) / 60000) : 0)
        return { id: s.id, started_at: s.started_at, finished_at: s.finished_at ?? null, sets: 0, duration }
      })
      setWorkouts(rows)
      const { data: cs } = await supabase.from('coach_comments').select('id,text,created_at,author_link_id').eq('client_link_id', subId).order('created_at', { ascending: false }).limit(50)
      setComments((cs ?? []).map((c) => ({ id: c.id, text: c.text, created_at: c.created_at, author: 'Тренер' })))
    } catch { /* ignore */ }
  }, [subId])

  useEffect(() => { void load() }, [load, subId])

  const addComment = async () => {
    if (!subId || !supabase || !newComment.trim()) return
    const { data: me } = await supabase.functions.invoke('auth-me', { body: { action: 'me' } })
    await supabase.from('coach_comments').insert({ client_link_id: subId, author_link_id: me?.linkId ?? '', text: newComment.trim() })
    setNewComment('')
    void load()
  }

  const assignProgram = async () => {
    if (!subId || !selectedProgramId || !supabase) return
    setAssigning(true)
    setAssignmentMessage('')
    try {
      const { error } = await supabase.functions.invoke('client-program-assign', {
        body: { programId: selectedProgramId, clientLinkId: subId },
      })
      if (error) throw error
      setAssignmentMessage(t('coach.assigned'))
      await load()
    } catch {
      setAssignmentMessage(t('coach.assignError'))
    } finally {
      setAssigning(false)
    }
  }

  return (
    <div className="surface coach-client">
      <PageBack onClick={() => { setSubId(null); go('clients') }} title={clientName || t('coach.client')} />
      <h1>{clientName || t('coach.client')}</h1>
      <p className="muted lead">{t('coach.clientSubtitle', { id: subId ? String(subId).slice(0, 8) : '' })}</p>

      <section className="surface section-card">
        <h2>{t('coach.programs')}</h2>
        {availablePrograms.length > 0 && (
          <div className="program-assignment">
            <label>
              {t('coach.chooseProgram')}
              <select value={selectedProgramId} onChange={(event) => setSelectedProgramId(event.target.value)}>
                <option value="">{t('coach.chooseProgram')}</option>
                {availablePrograms.map((program) => <option key={program.id} value={program.id}>{program.title}</option>)}
              </select>
            </label>
            <button className="button button--dark" onClick={() => void assignProgram()} disabled={assigning || !selectedProgramId}>
              {assigning ? t('common.loading') : t('coach.assignProgram')}
            </button>
            {assignmentMessage && <p className={assignmentMessage === t('coach.assigned') ? 'muted' : 'error-text'} role="status">{assignmentMessage}</p>}
          </div>
        )}
        {programs.length === 0 ? <div className="empty-state">{t('coach.noPrograms')}</div> : programs.map((p) => (
          <div className="program-row" key={p.id}>
            <div><strong>{p.title}</strong><span className="muted">{new Date(p.created_at).toLocaleDateString('ru-RU')}</span></div>
            <button className="button button--light" onClick={() => { void setSubId(subId); go('program') }}>{t('coach.open')}</button>
          </div>
        ))}
      </section>

      <section className="surface section-card">
        <h2>{t('coach.workouts')}</h2>
        {workouts.length === 0 ? <div className="empty-state">{t('coach.noWorkouts')}</div> : workouts.map((w) => (
          <div className="workout-row" key={w.id}>
            <div><strong>{new Date(w.started_at).toLocaleDateString('ru-RU')}</strong><span className="muted">{w.duration} мин</span></div>
            <span className={w.finished_at ? 'status-active' : 'status-disabled'}>{w.finished_at ? t('coach.finished') : t('coach.inProgress')}</span>
          </div>
        ))}
      </section>

      <section className="surface section-card">
        <h2>{t('coach.activity')}</h2>
        {comments.length === 0 ? <div className="empty-state">{t('coach.noComments')}</div> : comments.map((c) => (
          <div className="comment-row" key={c.id}>
            <div><strong>{c.author}</strong><span className="muted">{new Date(c.created_at).toLocaleString('ru-RU')}</span></div>
            <p>{c.text}</p>
          </div>
        ))}
        <div className="comment-input">
          <input className="program-comment" value={newComment} placeholder={t('coach.commentPlaceholder')} onChange={(e) => setNewComment(e.target.value)} />
          <button className="button button--dark" onClick={addComment} disabled={!newComment.trim()}>{t('coach.send')}</button>
        </div>
      </section>
    </div>
  )
}
