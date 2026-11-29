import { useCallback, useEffect, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'

type Entry = { id: string; action: string; target_user_id: string | null; target_link_id: string | null; details: Record<string, unknown>; created_at: string }

type PageProps = { go: (page: string) => void }

export function AdminAuditPage({ go }: PageProps) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [loading, setLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    if (!supabase) return
    try {
      const { data, error } = await supabase.functions.invoke('admin-audit')
      if (error) throw error
      setEntries((data?.audit ?? []).map((e: any) => ({ id: e.id, action: e.action, target_user_id: e.target_user_id, target_link_id: e.target_link_id, details: e.details ?? {}, created_at: e.created_at })))
    } catch { setEntries([]) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  const LABELS: Record<string, string> = {
    LINK_CREATE: t('admin.audit.linkCreated'), LINK_STATUS_UPDATE: t('admin.audit.linkUpdated'),
    USER_DELETE: t('admin.audit.userDeleted'), DEVICE_RESET: t('admin.audit.devicesReset'),
    AUDIT_READ: t('admin.audit.auditRead'), PROGRAM_INVITE_CREATE: t('admin.audit.inviteCreated'),
    PROGRAM_INVITE_REVOKE: t('admin.audit.inviteRevoked'), BOOK_UPLOAD: t('admin.audit.bookUpload'),
    BOOK_INDEXED: t('admin.audit.bookIndexed'), BOOK_DELETE: t('admin.audit.bookDeleted'),
    BOOK_REINDEX: t('admin.audit.bookReindex'),
  }

  return (
    <div className="surface admin-audit">
      <PageBack onClick={() => go('profile')} title={t('nav.audit')} />
      <h1>{t('nav.audit')}</h1>
      <p className="muted lead">{t('admin.auditSubtitle')}</p>
      <section className="surface audit-list">
        {loading ? <div className="empty-state">{t('common.loading')}</div> : null}
        {entries.length === 0 && !loading && <div className="empty-state">{t('admin.noHistory')}</div>}
        {entries.map((e) => (
          <div className="audit-row" key={e.id}>
            <div>
              <strong>{LABELS[e.action] ?? e.action}</strong>
              <span className="muted">{e.target_link_id ? `#${String(e.target_link_id).slice(0, 6)}` : e.target_user_id ? `#${String(e.target_user_id).slice(0, 6)}` : t('admin.noUserId')}</span>
            </div>
            <span>{new Date(e.created_at).toLocaleString('ru-RU')}</span>
          </div>
        ))}
      </section>
    </div>
  )
}
