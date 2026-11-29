import { useMemo, type ComponentType } from 'react'
import { type ShellProps } from '../../app-types'
import { AdminBooksPage } from './Books'
import { AdminUsersPage } from './Users'
import { AdminAuditPage } from './Audit'
import { ClientProfilePage } from '../client/Profile'

type PageProps = { go: (page: string) => void; subId?: string | null; setSubId?: (id: string | null) => void }

export function AdminShell({ page, go, subId, setSubId }: ShellProps) {
  const Page = useMemo(() => {
    switch (page) {
      case 'books': return AdminBooksPage
      case 'users': return AdminUsersPage
      case 'audit': return AdminAuditPage
      case 'profile': return ClientProfilePage
      default: return AdminBooksPage
    }
  }, [page]) as unknown as ComponentType<PageProps>
  return <Page go={go} subId={subId} setSubId={setSubId} />
}
