export type LinkRole = 'owner' | 'user' | 'client'
export type UserRole = 'admin' | 'coach' | 'client'

export type ClientPage = 'today' | 'training' | 'progress' | 'anatomy' | 'ai' | 'program' | 'profile' | 'settings' | 'invite'
export type CoachPage = 'dashboard' | 'clients' | 'client' | 'programs' | 'program' | 'activity' | 'profile' | 'settings'
export type AdminPage = 'books' | 'users' | 'audit' | 'profile' | 'settings'

export type ShellProps = {
  page: string
  go: (page: string) => void
  subId: string | null
  setSubId: (id: string | null) => void
}

export type PageProps = { go: (page: string) => void; subId: string | null; setSubId?: (id: string | null) => void; pending?: number }

export type AccessLink = {
  id: string
  role: LinkRole
  active: boolean
  paid_until: string | null
  device_limit: number
  owner_id: string | null
  user_id: string | null
}
