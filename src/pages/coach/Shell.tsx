import { useMemo, type ComponentType } from 'react'
import { type ShellProps } from '../../app-types'
import { CoachDashboardPage } from './Dashboard'
import { CoachClientsPage } from './Clients'
import { CoachClientPage } from './Client'
import { CoachProgramsPage } from './Programs'
import { CoachProgramBuilderPage } from './ProgramBuilder'
import { CoachActivityPage } from './Activity'
import { ClientProfilePage } from '../client/Profile'

type PageProps = { go: (page: string) => void; subId?: string | null; setSubId?: (id: string | null) => void }

export function CoachShell({ page, go, subId, setSubId }: ShellProps) {
  const Page = useMemo(() => {
    switch (page) {
      case 'dashboard': return CoachDashboardPage
      case 'clients': return CoachClientsPage
      case 'client': return CoachClientPage
      case 'programs': return CoachProgramsPage
      case 'program': return CoachProgramBuilderPage
      case 'activity': return CoachActivityPage
      case 'profile': return ClientProfilePage
      default: return CoachDashboardPage
    }
  }, [page]) as unknown as ComponentType<PageProps>
  return <Page go={go} subId={subId} setSubId={setSubId} />
}
