import React, { useEffect, useMemo, useState } from 'react'
import { t } from '../../i18n'
import { supabase } from '../../lib/supabase'
import { pendingSetCount, syncOutbox } from '../../lib/offlineQueue'
import { type ShellProps } from '../../app-types'
import { TodayPage } from './Today'
import { TrainingPage } from './Training'
import { ProgressPage } from './Progress'
import { AnatomyPage } from './Anatomy'
import { AIAssistantPage } from './AIAssistant'
import { ProgramEditorPage } from './ProgramEditor'
import { ClientProfilePage } from './Profile'
import { InviteAcceptPage } from './InviteAccept'

type PageProps = { go: (page: string) => void; subId?: string | null; setSubId?: (id: string | null) => void; pending?: number }

export function ClientShell({ page, go, subId, setSubId }: ShellProps) {
  const [pending, setPending] = useState(0)

  useEffect(() => {
    if (!supabase) return
    pendingSetCount().then(setPending).catch(() => undefined)
    const on = () => syncOutbox().then((result) => setPending(result.pending))
    window.addEventListener('online', on)
    return () => window.removeEventListener('online', on)
  }, [])

  const Page = useMemo(() => {
    switch (page) {
      case 'today': return TodayPage
      case 'training': return TrainingPage
      case 'progress': return ProgressPage
      case 'anatomy': return AnatomyPage
      case 'ai': return AIAssistantPage
      case 'program': return ProgramEditorPage
      case 'profile': return ClientProfilePage
      case 'invite': return InviteAcceptPage
      default: return TodayPage
    }
  }, [page]) as unknown as React.FC<PageProps>

  return (
    <>
      {subId && (
        <div className="surface invite-banner">
          {t('invite.banner', { token: subId.slice(0, 8) })}
          <button className="button button--dark button--wide" onClick={() => { void setSubId(null); go('invite') }}>{t('invite.accept')}</button>
        </div>
      )}
      <Page go={go} pending={pending} />
    </>
  )
}
