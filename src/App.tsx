import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Icon } from './components/Icons'
import { BrandLockup } from './components/BrandLockup'
import { AtlasAttribution } from './components/AtlasAttribution'
import { ProgramDayTabs } from './components/ProgramDayTabs'
import { CustomExerciseForm } from './components/CustomExerciseForm'
import { ExerciseVisual } from './components/ExerciseVisual'
import attribution from './anatomy/ATTRIBUTION.json'
import catalogue from './data/exercises.json'
import { t } from './i18n'
import { buildAgentCard, findExercise, getMuscleDetails, getMuscleNames, matchUnknownExercise, type AgentCard, type ExerciseRecord } from './lib/agent'
import { enqueueSet, startWorkoutSession, finishWorkoutSession, getActiveWorkoutSession, getActiveWorkoutDetails, syncOutbox, pendingSetCount } from './lib/offlineQueue'
import { supabase, supabaseConfigured } from './lib/supabase'
import { fnErrorText } from './lib/fn'
import { metaGet } from './lib/idb'
import { getProgramDayTitle, MAX_PROGRAM_DAYS } from './lib/programDays'
import { loadCustomExercises } from './lib/customExercises'
import { buildHistoryPoints } from './lib/history'
import { Turnstile, useTurnstile } from './components/Turnstile'
import { MONTHLY_PRICE_RUB, trialDaysRemaining } from './lib/subscription'

const Atlas3D = lazy(() => import('./components/Atlas3D').then((module) => ({ default: module.Atlas3D })))

type Page = 'today' | 'detail' | 'recording' | 'search' | 'agent' | 'trainer' | 'program' | 'history' | 'install' | 'atlas'
type ChatMessage = { id: number; from: 'agent' | 'user'; text: string }
type ProgramRow = { id: string; exerciseId: string; name: string; sets: number; reps: number; weight: number; comment: string }
type TrainerClient = { id: string; name: string; active: boolean; paid_until?: string | null; devices_count?: number; workouts_count?: number; today_exercises?: number; today_sets?: number; last_seen?: string | null; last_workout_at?: string | null; progress?: string }
type TodayExercise = { id: string; exerciseId: string; name: string; sets: number; reps: number; weight: number; completed: boolean; sort_order: number }
type HistoryLog = { exercise_id: string; weight_kg: number; reps: number; performed_at: string }
type WeeklyProgress = { week: string; volume: number; sets: number; exercises: number }

export function App({ publicMode = false, trialUntil }: { publicMode?: boolean; trialUntil?: string }) {
  const [page, setPage] = useState<Page>('today')
  const [todayExercises, setTodayExercises] = useState<TodayExercise[]>([])
  const [selected, setSelected] = useState<TodayExercise | null>(null)
  const [weight, setWeight] = useState(15)
  const [reps, setReps] = useState(12)
  const [setsLogged, setSetsLogged] = useState(0)
  const [restSeconds, setRestSeconds] = useState(0)
  const [query, setQuery] = useState('')
  const [chatInput, setChatInput] = useState('')
  const [chat, setChat] = useState<ChatMessage[]>([{ id: 1, from: 'agent', text: t('agent.welcome') }])
  const [agentCard, setAgentCard] = useState<AgentCard | null>(null)
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)
  const [pending, setPending] = useState(0)
  const [programDay, setProgramDay] = useState(0)
  const [programDays, setProgramDays] = useState<number[]>([0])
  const [removedProgramDays, setRemovedProgramDays] = useState<number[]>([])
  const [programRows, setProgramRows] = useState<ProgramRow[]>([])
  const [pendingProgramExercise, setPendingProgramExercise] = useState<ProgramRow | null>(null)
  const [programLoading, setProgramLoading] = useState(false)
  const [programLoadError, setProgramLoadError] = useState(false)
  const [programEditing, setProgramEditing] = useState(false)
  const [clients, setClients] = useState<TrainerClient[]>([])
  const [clientsLoading, setClientsLoading] = useState(false)
  const [inviteUrl, setInviteUrl] = useState('')
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null)
  const [programId, setProgramId] = useState<string | null>(null)
  const [trainerConfirm, setTrainerConfirm] = useState<{ id: string; active: boolean } | null>(null)
  const [trainerBusy, setTrainerBusy] = useState(false)
  const [historyLogs, setHistoryLogs] = useState<HistoryLog[]>([])
  const [historyExerciseId, setHistoryExerciseId] = useState('ex-001')
  const [historyPeriodDays, setHistoryPeriodDays] = useState(28)
  const [workoutSessionId, setWorkoutSessionId] = useState<string | null>(null)
  const [workoutStarted, setWorkoutStarted] = useState(false)
  const [workoutStartTime, setWorkoutStartTime] = useState<string | null>(null)
  const [clockNow, setClockNow] = useState(Date.now())
  const [workoutCompleted, setWorkoutCompleted] = useState(false)
  const [role, setRole] = useState<'owner' | 'user' | 'client' | 'guest'>(publicMode ? 'guest' : supabaseConfigured ? 'client' : 'user')
  const [weeklyProgress, setWeeklyProgress] = useState<WeeklyProgress[]>([])
  const [lastSet, setLastSet] = useState<{ weight: number; reps: number } | null>(null)
  const [customExercises, setCustomExercises] = useState<ExerciseRecord[]>([])
  const [customExerciseFormOpen, setCustomExerciseFormOpen] = useState(false)
  const { token: inviteTurnstileToken, expired: inviteTurnstileExpired, reset: resetInviteTurnstile, onVerify: onInviteTurnstileVerify, onExpire: onInviteTurnstileExpire, onError: onInviteTurnstileError } = useTurnstile()

  const allExercises = useMemo(() => [...catalogue, ...customExercises], [customExercises])
  const readOnlyRole = role === 'client' || role === 'guest'
  const visibleHistoryLogs = useMemo(() => {
    const since = Date.now() - historyPeriodDays * 86400000
    return historyLogs.filter((row) => row.exercise_id === historyExerciseId && new Date(row.performed_at).getTime() >= since)
  }, [historyLogs, historyExerciseId, historyPeriodDays])
  const historyWeekLogs = useMemo(
    () => visibleHistoryLogs.filter((row) => new Date(row.performed_at).getTime() >= Date.now() - 7 * 86400000),
    [visibleHistoryLogs],
  )
  const historyWeeklyVolume = historyWeekLogs.reduce((sum, row) => sum + row.weight_kg * row.reps, 0) / 1000
  const historyWeightChange = visibleHistoryLogs.length > 1
    ? visibleHistoryLogs[visibleHistoryLogs.length - 1].weight_kg - visibleHistoryLogs[0].weight_kg
    : null

  const selectedRecord = useMemo(() => allExercises.find((item) => item.id === selected?.exerciseId) as ExerciseRecord | undefined, [allExercises, selected])
  const selectedCard = useMemo(() => selectedRecord ? buildAgentCard(selectedRecord) : null, [selectedRecord])
  const agentExercise = useMemo(
    () => agentCard ? allExercises.find((item) => item.id === agentCard.exerciseId) as ExerciseRecord | undefined : undefined,
    [agentCard, allExercises],
  )
  const doneCount = todayExercises.filter((item) => item.completed).length
  const progress = todayExercises.length ? Math.round((doneCount / todayExercises.length) * 100) : 0
  const filteredExercises = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е')
    if (!normalized) return allExercises.slice(0, 12)
    return allExercises.filter((item) => [item.name_ru, item.name_latin, ...item.aliases].some((value) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').includes(normalized)))
  }, [allExercises, query])

  const notify = useCallback((message: string) => {
    setToast(message)
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => {
      setToast('')
      toastTimer.current = null
    }, 2600)
  }, [])

  useEffect(() => () => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
  }, [])

  useEffect(() => {
    if (role === 'guest') {
      setCustomExercises([])
      return
    }
    let cancelled = false
    void loadCustomExercises()
      .then((items) => { if (!cancelled) setCustomExercises(items) })
      .catch((error: unknown) => {
        console.error('Unable to load custom exercises.', error)
        if (!cancelled) notify(t('customExercise.loadError'))
      })
    return () => { cancelled = true }
  }, [notify, role])

  const loadTodayProgram = useCallback(async () => {
    if (!supabase || role === 'guest') return
    try {
      const linkId = (await supabase.rpc('app_current_link_id')).data
      if (!linkId) return

      const { data: program } = await supabase
        .from('programs')
        .select('id, program_days(id, day_index, title, program_items(id, exercise_id, sets, reps, target_weight_kg, comment, sort_order, exercise:exercises(name_ru)))')
        .eq('client_link_id', linkId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (!program) {
        setTodayExercises([])
        return
      }

      const dayIndex = new Date().getDay()
      const day = (program.program_days ?? []).find((d: { day_index: number }) => d.day_index === dayIndex) ?? (program.program_days ?? [])[0]
      
      if (!day) {
        setTodayExercises([])
        return
      }

      const exercises = (day.program_items ?? []).map((item: Record<string, unknown>, index: number) => ({
        id: String(item.id),
        exerciseId: String(item.exercise_id),
        name: String(((item.exercise as { name_ru?: string } | null | undefined)?.name_ru) ?? item.exercise_id),
        sets: Number(item.sets),
        reps: Number(item.reps),
        weight: Number(item.target_weight_kg),
        completed: false,
        sort_order: Number(item.sort_order ?? index),
      })).sort((a, b) => a.sort_order - b.sort_order)

      setTodayExercises(exercises)
      setProgramId(program.id)
    } catch {
      setTodayExercises([])
    }
  }, [role])

  const loadTrainerClients = useCallback(async () => {
    if (!supabase || role === 'guest') return
    setClientsLoading(true)
    notify('')
    try {
      const { data, error } = await supabase.functions.invoke('admin-list')
      if (error) { notify(fnErrorText(error, t)); setClientsLoading(false); return }
      const rows = (data?.links ?? []).filter((row: { role: string }) => row.role === 'client')
      setClients(rows.map((row: { id: string; active: boolean; paid_until: string | null; devices_count: number; workouts_count: number; today_exercises: number; today_sets: number; last_seen: string | null; last_workout_at: string | null }) => ({
        id: row.id,
        name: `${t('trainer.client')} ${row.id.slice(0, 6).toUpperCase()}`,
        active: row.active,
        paid_until: row.paid_until,
        devices_count: row.devices_count,
        workouts_count: row.workouts_count,
        today_exercises: row.today_exercises,
        today_sets: row.today_sets,
        last_seen: row.last_seen,
        last_workout_at: row.last_workout_at,
        progress: row.today_sets > 0
          ? t('trainer.todayActivity', { exercises: row.today_exercises, sets: row.today_sets })
          : row.last_seen ? `${t('trainer.lastSeen')}: ${new Date(row.last_seen).toLocaleDateString('ru-RU')}` : t('trainer.noSessions'),
      })))
    } catch (caught) {
      notify(fnErrorText(caught, t))
    } finally {
      setClientsLoading(false)
    }
  }, [role])

  const loadHistory = useCallback(async () => {
    if (!supabase || role === 'guest') return
    const since = new Date(Date.now() - 90 * 86400000).toISOString()
    const { data } = await supabase.from('set_logs').select('exercise_id,weight_kg,reps,performed_at').gte('performed_at', since).order('performed_at', { ascending: true }).limit(500)
    if (data) setHistoryLogs(data)
  }, [role])

  const loadWeeklyProgress = useCallback(() => {
    if (role === 'guest') return
    const now = Date.now()
    const weeks: WeeklyProgress[] = []
    const exerciseLogs = historyLogs.filter((row) => row.exercise_id === historyExerciseId)
    for (let i = 3; i >= 0; i--) {
      const weekStart = new Date(now - (i + 1) * 7 * 86400000)
      const weekEnd = new Date(now - i * 7 * 86400000)
      const weekStartStr = weekStart.toISOString().split('T')[0]
      const weekEndStr = weekEnd.toISOString().split('T')[0]
      const data = exerciseLogs.filter((row) => row.performed_at >= weekStart.toISOString() && row.performed_at < weekEnd.toISOString())
      const volume = data.reduce((sum, row) => sum + row.weight_kg * row.reps, 0) / 1000
      weeks.push({
        week: `${weekStartStr} — ${weekEndStr}`,
        volume: Number(volume.toFixed(1)),
        sets: data.length,
        exercises: new Set(data.map((row) => row.exercise_id)).size,
      })
    }
    setWeeklyProgress(weeks)
  }, [historyExerciseId, historyLogs, role])

  const loadProgramForClient = useCallback(async (clientId: string | null) => {
    if (!supabase || role === 'guest') return
    setProgramLoading(true)
    setProgramLoadError(false)
    try {
      const targetClientId = clientId ?? await metaGet<string>('access-link-id')
      if (!targetClientId) {
        setProgramId(null)
        setProgramRows([])
        setProgramDays([0])
        setProgramDay(0)
        return
      }
      const { data, error } = await supabase
        .from('programs')
        .select('id,program_days(id,day_index,title,program_items(id,exercise_id,sets,reps,target_weight_kg,comment,exercise:exercises(name_ru)))')
        .eq('client_link_id', targetClientId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      if (!data) {
        setProgramId(null)
        setProgramRows([])
        setProgramDays([0])
        setProgramDay(0)
        return
      }
      setProgramId(data.id)
      const days = ((data.program_days ?? []) as Array<{ id: string; day_index: number; title: string; program_items: Array<{ id: string; exercise_id: string; sets: number; reps: number; target_weight_kg: number; comment: string; exercise?: { name_ru?: string } }> }>)
        .sort((left, right) => left.day_index - right.day_index)
      const activeDays = days.filter((day) => !removedProgramDays.includes(day.day_index))
      setProgramDays(activeDays.length ? activeDays.map((day) => day.day_index) : [0])
      const day = activeDays.find((item) => item.day_index === programDay)
      if (day) {
        setProgramRows(day.program_items.map((item) => ({ id: item.id, exerciseId: item.exercise_id, name: item.exercise?.name_ru ?? item.exercise_id, sets: item.sets, reps: item.reps, weight: Number(item.target_weight_kg), comment: item.comment })))
      } else {
        setProgramRows([])
        if (activeDays.length) setProgramDay(activeDays[0].day_index)
      }
    } catch (error) {
      console.error('Unable to load program.', error)
      setProgramLoadError(true)
      setProgramId(null)
      setProgramRows([])
      notify(t('program.loadError'))
    } finally {
      setProgramLoading(false)
    }
  }, [programDay, removedProgramDays, notify, role])

  useEffect(() => {
    if (publicMode) {
      setRole('guest')
      setCustomExercises([])
      setPending(0)
      return
    }
    let cancelled = false
    void getActiveWorkoutDetails().then((active) => {
      if (!cancelled && active) {
        setWorkoutSessionId(active.id)
        setWorkoutStartTime(active.startedAt)
        setWorkoutStarted(true)
      }
    }).catch((error: unknown) => console.error('Unable to restore the active workout.', error))
    metaGet<string>('access-role').then((value) => value && setRole(value as 'owner' | 'user' | 'client'))
    syncOutbox().then((result) => setPending(result.pending)).catch((error: unknown) => console.error('Unable to sync offline workout data.', error))
    pendingSetCount().then(setPending).catch((error: unknown) => console.error('Unable to count pending workout data.', error))
    loadTrainerClients()
    loadHistory()
    loadTodayProgram()
    const online = () => {
      syncOutbox().then((result) => setPending(result.pending)).catch((error: unknown) => console.error('Unable to sync offline workout data.', error))
      loadHistory()
    }
    window.addEventListener('online', online)
    return () => {
      cancelled = true
      window.removeEventListener('online', online)
    }
  }, [publicMode, loadHistory, loadTrainerClients, loadTodayProgram])

  useEffect(() => {
    loadWeeklyProgress()
  }, [loadWeeklyProgress])

  useEffect(() => {
    if (!workoutStarted) return
    const timer = window.setInterval(() => setClockNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [workoutStarted])

  useEffect(() => {
    if (restSeconds <= 0) return
    const timer = window.setInterval(() => setRestSeconds((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [restSeconds > 0])

  useEffect(() => {
    if (page !== 'program' || !supabase || role === 'guest') return
    const channel = supabase.channel(`program-live-${selectedClientId ?? 'self'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'program_items' }, () => notify(t('program.updatedLive')))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'set_logs' }, () => { loadHistory(); notify(t('program.clientSetLogged')) })
      .subscribe()
    return () => { if (supabase) supabase.removeChannel(channel) }
  }, [page, selectedClientId, loadHistory, notify, role])

  useEffect(() => {
    if (page !== 'program' || !supabase || programEditing || role === 'guest') return
    loadProgramForClient(role === 'client' ? null : selectedClientId)
  }, [page, role, selectedClientId, programDay, programEditing, loadProgramForClient])

  useEffect(() => {
    if (page !== 'program' || programLoading || programLoadError || !pendingProgramExercise) return
    setProgramRows((rows) => rows.some((row) => row.exerciseId === pendingProgramExercise.exerciseId)
      ? rows
      : [...rows, pendingProgramExercise])
    setProgramEditing(true)
    setPendingProgramExercise(null)
  }, [page, programLoading, programLoadError, pendingProgramExercise])

  useEffect(() => {
    if (page !== 'history' || !supabase || role === 'guest') return
    const channel = supabase.channel(`history-live-${historyExerciseId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'set_logs', filter: `exercise_id=eq.${historyExerciseId}` }, () => { loadHistory(); loadWeeklyProgress() })
      .subscribe()
    return () => { if (supabase) supabase.removeChannel(channel) }
  }, [historyExerciseId, loadHistory, loadWeeklyProgress, page, role])

  const openExercise = (exercise: { exerciseId: string; name: string; id?: string; sets?: number; reps?: number; weight?: number; completed?: boolean; sort_order?: number }) => {
    const record = allExercises.find((item) => item.id === exercise.exerciseId)
    const name = record?.name_ru ?? exercise.name
    setSelected({
      id: exercise.id ?? crypto.randomUUID(),
      exerciseId: exercise.exerciseId,
      name,
      sets: exercise.sets ?? 3,
      reps: exercise.reps ?? 12,
      weight: exercise.weight ?? 0,
      completed: exercise.completed ?? false,
      sort_order: exercise.sort_order ?? 0,
    })
    setPage('detail')
  }

  const openRecording = (exercise?: TodayExercise) => {
    const ex = exercise ?? todayExercises.find((item) => !item.completed) ?? todayExercises[0]
    if (!ex) return
    setSelected(ex)
    setWeight(ex.weight || 10)
    setReps(ex.reps)
    setSetsLogged(0)
    setRestSeconds(0)
    setPage('recording')
  }

  const startWorkout = useCallback(async () => {
    if (role === 'guest') return
    try {
      const sessionId = await startWorkoutSession(programId ?? undefined)
      setWorkoutSessionId(sessionId)
      setWorkoutStarted(true)
      setWorkoutStartTime(new Date().toISOString())
      setSetsLogged(0)
      setWorkoutCompleted(false)
      notify(t('workout.started'))
    } catch (error) {
      notify(error instanceof Error ? error.message : t('workout.startError'))
    }
  }, [notify, programId, role])

  const finishWorkout = useCallback(async () => {
    if (workoutSessionId) {
      try {
        await finishWorkoutSession(workoutSessionId)
        setWorkoutStarted(false)
        setWorkoutCompleted(true)
        setWorkoutSessionId(null)
        loadHistory()
        loadWeeklyProgress()
        notify(t('workout.finished'))
      } catch (error) {
        notify(error instanceof Error ? error.message : t('workout.finishError'))
      }
    }
  }, [workoutSessionId, notify, loadHistory, loadWeeklyProgress])

  const toggleExercise = (id: string) => {
    setTodayExercises((current) => current.map((item) => item.id === id ? { ...item, completed: !item.completed } : item))
  }

  const recordSet = useCallback(async (nextWeight = weight, nextReps = reps, exerciseId = selected?.exerciseId) => {
    if (role === 'guest') return
    const sessionId = workoutSessionId ?? await getActiveWorkoutSession()
    if (!sessionId) {
      notify(t('workout.noSession'))
      return
    }
    
    await enqueueSet({ exerciseId: exerciseId!, weight: nextWeight, reps: nextReps, workoutSessionId: sessionId, source: 'manual' })
    setSetsLogged((value) => value + 1)
    setLastSet({ weight: nextWeight, reps: nextReps })
    setRestSeconds(72)
    const result = await syncOutbox().catch(() => ({ pending: 1, synced: 0 }))
    setPending(result.pending)
    notify(result.synced ? t('recording.synced') : t('recording.queuedOffline'))
  }, [weight, reps, selected, workoutSessionId, notify, role])

  const copyInvite = async () => {
    if (!supabase) { notify(t('trainer.inviteNeedsBackend')); return }
    if (!inviteTurnstileToken) { notify(t('admin.turnstileExpired')); return }
    const { data, error } = await supabase.functions.invoke('create-link', { body: { role: 'client', trialDays: 10, deviceLimit: 2, turnstileToken: inviteTurnstileToken } })
    resetInviteTurnstile()
    if (error || !data?.url) { notify(error ? fnErrorText(error, t) : t('trainer.inviteError')); return }
    setInviteUrl(data.url)
    try { await navigator.clipboard.writeText(data.url); notify(t('common.copied')) }
    catch { notify(t('trainer.copyManually')) }
    loadTrainerClients()
  }

  const changeClientStatus = async (client: { id: string; active: boolean }) => {
    setTrainerConfirm({ id: client.id, active: !client.active })
  }

  const confirmChangeClientStatus = async () => {
    if (!trainerConfirm || !supabase) return
    const { id, active } = trainerConfirm
    setTrainerBusy(true)
    notify('')
    const { error } = await supabase.functions.invoke('set-link-status', { body: { linkId: id, active } })
    setTrainerBusy(false)
    if (error) { notify(fnErrorText(error, t)); setTrainerConfirm(null); return }
    if (error) { notify(fnErrorText(error, t)); setTrainerConfirm(null); return }
    setTrainerConfirm(null)
    notify(active ? t('trainer.accessEnabled') : t('trainer.accessDisabled'))
    await loadTrainerClients()
  }

  const sendMessage = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const text = chatInput.trim()
    if (!text) return
    setChat((current) => [...current, { id: Date.now(), from: 'user', text }])
    setChatInput('')
    setAgentCard(null)
    if (/техник|как делать|как выполнять|как правильно|покажи как/i.test(text)) {
      setChat((current) => [...current, { id: Date.now() + 1, from: 'agent', text: t('agent.technique') }])
      const normalized = text.toLocaleLowerCase('ru').replace(/ё/g, 'е')
      const probable = allExercises.find((exercise) => [exercise.name_ru, exercise.name_latin, ...exercise.aliases].some((value) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').includes(normalized))) ?? findExercise(text)
      if (probable) setAgentCard(buildAgentCard(probable))
      else if (role !== 'guest') {
        matchUnknownExercise(text, allExercises).then((matched) => { if (matched) setAgentCard(matched) }).catch(() => undefined)
      } else {
        setChat((current) => [...current, { id: Date.now() + 2, from: 'agent', text: t('agent.notFound') }])
      }
      return
    }
    const normalized = text.toLocaleLowerCase('ru').replace(/ё/g, 'е')
    const match = allExercises.find((exercise) => [exercise.name_ru, exercise.name_latin, ...exercise.aliases].some((value) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').includes(normalized))) ?? findExercise(text)
    if (match) {
      setAgentCard(buildAgentCard(match))
      setChat((current) => [...current, { id: Date.now() + 2, from: 'agent', text: t('agent.cardReady') }])
      return
    }
    if (role === 'guest') {
      setChat((current) => [...current, { id: Date.now() + 3, from: 'agent', text: t('agent.notFound') }])
      return
    }
    try {
      const matched = await matchUnknownExercise(text, allExercises)
      if (matched) {
        setAgentCard(matched)
        setChat((current) => [...current, { id: Date.now() + 3, from: 'agent', text: t('agent.cardReady') }])
      } else {
        setChat((current) => [...current, { id: Date.now() + 4, from: 'agent', text: t('agent.notFound') }])
      }
    } catch {
      setChat((current) => [...current, { id: Date.now() + 5, from: 'agent', text: t('agent.notFound') }])
    }
  }

  const addToProgram = (exercise: { id: string; name_ru: string; primary: string[]; synergists: string[]; antagonists: string[]; view: string; category: string }) => {
    if (readOnlyRole) return
    const newRow: ProgramRow = {
      id: crypto.randomUUID(), exerciseId: exercise.id, name: exercise.name_ru, sets: 3, reps: 10, weight: 0, comment: t('program.commentText'),
    }
    if (page === 'search' && supabase && !programId && !programEditing) {
      setPendingProgramExercise(newRow)
      setSelectedClientId(null)
      setProgramLoadError(false)
      setProgramLoading(true)
      setPage('program')
      return
    }
    setProgramRows((rows) => rows.some((row) => row.exerciseId === exercise.id) ? rows : [...rows, newRow])
    setProgramEditing(true)
    notify(t('program.added'))
    if (page === 'search') setPage('program')
  }

  const addProgramDay = (dayIndex: number) => {
    if (programDays.length >= MAX_PROGRAM_DAYS) return
    if (programDays.includes(dayIndex)) return
    setProgramDays((current) => [...current, dayIndex].sort((a, b) => a - b))
    setRemovedProgramDays((current) => current.filter((day) => day !== dayIndex))
    setProgramDay(dayIndex)
    setProgramRows([])
  }

  const removeProgramDay = (dayIndex: number) => {
    if (programDays.length <= 1) return
    const updatedDays = programDays.filter((day) => day !== dayIndex)
    setProgramDays(updatedDays)
    setRemovedProgramDays((current) => [...new Set([...current, dayIndex])])
    if (programDay === dayIndex) {
      setProgramDay(updatedDays[0])
      setProgramRows([])
    }
  }

  const saveProgram = async () => {
    if (!supabase || readOnlyRole) return
    try {
      const creatorLinkId = role === 'owner' || role === 'user' ? await metaGet<string>('access-link-id') : null
      const clientLinkId = selectedClientId ?? creatorLinkId
      if (!clientLinkId) { notify(t('program.saveError')); return }
      let nextProgramId = programId
      if (!nextProgramId) {
        const { data, error } = await supabase.from('programs').insert({ client_link_id: clientLinkId, trainer_link_id: creatorLinkId, title: getProgramDayTitle(programDay) }).select('id').single()
        if (error) throw error
        nextProgramId = data.id
        setProgramId(nextProgramId)
      }
      for (const removedDay of removedProgramDays) {
        const { error } = await supabase.from('program_days').delete().eq('program_id', nextProgramId).eq('day_index', removedDay)
        if (error) throw error
      }
      const { data: dayData, error: dayError } = await supabase.from('program_days').upsert({ program_id: nextProgramId, day_index: programDay, title: getProgramDayTitle(programDay) }, { onConflict: 'program_id,day_index' }).select('id').single()
      if (dayError) throw dayError
      const { error: deleteItemsError } = await supabase.from('program_items').delete().eq('program_day_id', dayData.id)
      if (deleteItemsError) throw deleteItemsError
      const rows = programRows.map((row, index) => ({ program_day_id: dayData.id, exercise_id: row.exerciseId, sets: row.sets, reps: row.reps, target_weight_kg: row.weight, comment: row.comment, sort_order: index }))
      if (rows.length) {
        const { error } = await supabase.from('program_items').insert(rows)
        if (error) throw error
      }
      setRemovedProgramDays([])
      setProgramEditing(false)
    } catch {
      notify(t('program.saveError'))
      return
    }
    notify(t('common.saved'))
  }

  const startNewProgram = (clientId: string) => {
    setSelectedClientId(clientId)
    setProgramDay(0)
    setProgramDays([0])
    setRemovedProgramDays([])
    setProgramRows([])
    setPendingProgramExercise(null)
    setProgramId(null)
    setProgramLoading(false)
    setProgramLoadError(false)
    setProgramEditing(true)
    go('program')
  }

  const beginProgramCreation = () => {
    setSelectedClientId(null)
    setProgramDay(0)
    setProgramDays([0])
    setRemovedProgramDays([])
    setProgramRows([])
    setPendingProgramExercise(null)
    setProgramId(null)
    setProgramLoading(false)
    setProgramLoadError(false)
    setProgramEditing(true)
  }

  const openProgramTab = () => {
    if (page === 'program') return
    setSelectedClientId(null)
    setProgramEditing(false)
    setPendingProgramExercise(null)
    setProgramLoadError(false)
    if (supabase && role !== 'guest') setProgramLoading(true)
    go('program')
  }

  const go = (target: 'today' | 'detail' | 'recording' | 'search' | 'agent' | 'trainer' | 'program' | 'history' | 'install' | 'atlas') => setPage(target)
  const goBack = () => setPage('today')
  const minutes = String(Math.floor(restSeconds / 60)).padStart(2, '0')
  const seconds = String(restSeconds % 60).padStart(2, '0')
  const primaryNames = selectedCard ? getMuscleNames(selectedCard.primary) : []
  const synergistNames = selectedCard ? getMuscleNames(selectedCard.synergists) : []
  const antagonistNames = selectedCard ? getMuscleNames(selectedCard.antagonists) : []
  const allMuscleDetails = selectedCard ? getMuscleDetails([...selectedCard.primary, ...selectedCard.synergists, ...selectedCard.antagonists]) : []

  const workoutDuration = workoutStartTime ? Math.floor((clockNow - new Date(workoutStartTime).getTime()) / 60000) : 0

  return (
    <div className="app-shell">
      <div className="app-topline">
        <button className="brand-mark brand-mark-button" onClick={() => go('install')}>
          <BrandLockup />
        </button>
        <button className="topline-caption" onClick={() => go('install')}>
          {pending > 0 ? `${pending} ${t('common.pendingSync')}` : workoutStarted ? t('workout.inProgress') : t('today.startHint')}
        </button>
      </div>

      <main className="app-content">
        {trialUntil && <p className="trial-banner" role="status">{t('access.trialRemaining', { days: trialDaysRemaining(trialUntil), price: MONTHLY_PRICE_RUB.toLocaleString('ru-RU') })}</p>}
        {page === 'today' && (
          <>
            <header className="today-hero">
              <img className="today-hero-watermark" src="/gymcore-mark.svg" alt="" aria-hidden="true" />
              <div className="today-hero-topline">
                <BrandLockup className="today-hero-brand" />
                <span className="today-hero-date">{new Date().toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
              </div>
              <div className="today-hero-copy">
                <p className="today-hero-kicker">{todayExercises.length > 0 ? t('today.planReady') : t('today.greeting')}</p>
                <h1>{todayExercises.length > 0 ? t('today.planTitle') : t('today.welcomeTitle')}</h1>
                <p>{todayExercises.length > 0
                  ? `${todayExercises.length} ${t('today.exerciseCount')} · ${t('today.duration')}`
                  : t('today.welcomeText')}</p>
              </div>
              {!workoutStarted && !workoutCompleted && (
                <button
                  className="today-hero-cta"
                  onClick={() => todayExercises.length > 0 ? startWorkout() : go('search')}
                >
                  {todayExercises.length > 0 ? t('workout.start') : t('today.exploreExercises')}
                  <Icon name="arrow" size={18} />
                </button>
              )}
            </header>
            {workoutStarted && !workoutCompleted && (
              <div className="workout-header">
                <div className="workout-timer">{String(Math.floor(workoutDuration / 60)).padStart(2, '0')}:{String(workoutDuration % 60).padStart(2, '0')}</div>
                <button className="button button--light button--wide" onClick={finishWorkout}>{t('workout.finish')}</button>
              </div>
            )}
            {workoutCompleted && (
              <div className="workout-complete">
                <Icon name="check" size={32} className="complete-icon" />
                <h2>{t('workout.completed')}</h2>
                <p className="muted">{t('workout.goodJob')}</p>
                <button className="button button--dark button--wide" onClick={() => { setWorkoutCompleted(false); go('today') }}>{t('common.ok')}</button>
              </div>
            )}
            {todayExercises.length > 0 && (
              <>
                <section className="progress-section" aria-label={t('today.completed')}>
                  <div className="progress-track"><span className="progress-fill" style={{ width: `${progress}%` }} /></div>
                  <div className="progress-meta"><span>{doneCount} {t('today.completed')}</span><span>{progress}%</span></div>
                </section>
                <section className="surface exercise-list">
                  {todayExercises.map((exercise, index) => (
                    <div className={`exercise-row ${exercise.completed ? 'is-done' : ''}`} key={exercise.id}>
                      <button className="exercise-row-main" onClick={() => openExercise(exercise)}>
                        <span className="exercise-index">{String(index + 1).padStart(2, '0')}</span>
                        <span className="exercise-row-copy">
                          <strong>{exercise.name}</strong>
                          <span>{exercise.sets} × {exercise.reps} · {exercise.weight > 0 ? `${exercise.weight} ${t('common.kg')}` : t('today.weight')}</span>
                        </span>
                      </button>
                      <button className={`check-button ${exercise.completed ? 'is-done' : ''}`} onClick={() => toggleExercise(exercise.id)} aria-label={exercise.completed ? t('common.done') : `${t('common.done')}: ${exercise.name}`}>
                        {exercise.completed && <Icon name="check" size={17} strokeWidth={2.5} />}
                      </button>
                    </div>
                  ))}
                </section>
              </>
            )}
            {todayExercises.length === 0 && !workoutStarted && (
              <div className="surface empty-state">{t('today.noProgram')}</div>
            )}
            <div className="today-bottom-note"><Icon name="clock" size={16} /> {pending > 0 ? t('common.pendingOffline') : t('today.startHint')}</div>
            <div className="today-actions">
              <button className="button button--dark button--wide" onClick={() => openRecording(todayExercises.find((item) => !item.completed) ?? todayExercises[0])} disabled={todayExercises.length === 0}>{t('common.continue')} <Icon name="arrow" size={18} /></button>
            </div>
          </>
        )}

        {page === 'detail' && selected && (
          <>
            <PageBack onClick={goBack} title={selected.name} />
            <section className="surface anatomy-card">
              {selectedRecord && (selectedRecord.media_type === 'image' || selectedRecord.media_type === 'video')
                ? <ExerciseVisual exercise={selectedRecord} />
                : <>
                  <Suspense fallback={<div className="atlas3d-status" role="status">{t('atlas.loading')}</div>}>
                    <Atlas3D selectedExercise={selectedRecord ?? null} selectedMuscleId={selectedCard?.primary[0] ?? null} exerciseCatalog={allExercises} />
                  </Suspense>
                  <div className="legend-row">
                    <span><i className="legend-dot legend-dot--primary" />{t('exercise.primary')}</span>
                    <span><i className="legend-dot legend-dot--secondary" />{t('exercise.synergists')}</span>
                    <span><i className="legend-dot legend-dot--antagonist" />{t('exercise.antagonists')}</span>
                  </div>
                </>}
            </section>
            <section className="anatomy-copy">
              <div className="exercise-muscle-roles">
                <div className="exercise-muscle-role exercise-muscle-role--target">
                  <span>{t('exercise.primary')}</span>
                  <strong>{primaryNames.join(', ') || t('exercise.muscles')}</strong>
                </div>
                <div className="exercise-muscle-role exercise-muscle-role--synergist">
                  <span>{t('exercise.synergists')}</span>
                  <strong>{synergistNames.join(', ') || t('exercise.noMuscles')}</strong>
                </div>
                <div className="exercise-muscle-role exercise-muscle-role--antagonist">
                  <span>{t('exercise.antagonists')}</span>
                  <strong>{antagonistNames.join(', ') || t('exercise.noMuscles')}</strong>
                </div>
              </div>
              <div className="anatomy-facts">
                {allMuscleDetails.map((muscle) => <div className="muscle-fact" key={muscle.id}><strong>{muscle.name_ru} · {muscle.name_latin}</strong><p><span>{t('exercise.origin')}:</span> {muscle.origin}</p><p><span>{t('exercise.insertion')}:</span> {muscle.insertion}</p><p><span>{t('exercise.function')}:</span> {muscle.function}</p></div>)}
              </div>
              <p className="latin-name">{selectedRecord?.name_latin}</p>
            </section>
            <div className="button-pair bottom-actions">
              <button className="button button--light" onClick={() => go('agent')}>{t('common.askAgent')}</button>
              {!readOnlyRole && <button className="button button--dark" onClick={() => selectedRecord && addToProgram(selectedRecord)}>{t('common.addToProgram')}</button>}
            </div>
            {role !== 'guest' && <button className="button button--dark button--wide detail-record" onClick={() => openRecording(selected)}>{t('common.recordSet')}</button>}
          </>
        )}

        {page === 'recording' && selected && (
          <>
            <PageBack onClick={goBack} title={selected.name} subtitle={`${t('recording.set')} ${setsLogged + 1}`} />
            <section className="surface previous-set"><div><strong>{t('recording.loggedSets')}: {setsLogged}</strong><span>{lastSet ? `${lastSet.weight} ${t('common.kg')} × ${lastSet.reps}` : t('recording.noSets')}</span></div><span className="check-button is-done">{setsLogged}</span></section>
            <section className="surface set-editor">
              <Counter label={t('recording.weight')} value={weight} unit={t('common.kg')} onMinus={() => setWeight((value) => Math.max(0, value - 1))} onPlus={() => setWeight((value) => value + 1)} />
              <Counter label={t('recording.repetitions')} value={reps} unit={t('common.reps')} onMinus={() => setReps((value) => Math.max(1, value - 1))} onPlus={() => setReps((value) => value + 1)} />
              <button className="button button--dark button--wide" onClick={() => void recordSet()}>{t('recording.record')}</button>
            </section>
            <div className="rest-display"><span>{t('recording.rest')}</span><strong>{minutes}:{seconds}</strong><button className="rest-reset" onClick={() => setRestSeconds(72)}>{t('recording.resetRest')}</button></div>
            <button className="button button--light button--wide" onClick={() => { toggleExercise(selected!.id); goBack() }}>{t('recording.finish')}</button>
          </>
        )}

        {page === 'search' && (
          <>
            <header className="page-heading"><h1>{t('search.title')}</h1><p className="muted lead">{t('search.catalogCount', { count: allExercises.length })}</p></header>
            {(role === 'owner' || role === 'user') && (
              <button className="button button--light button--wide custom-exercise-launch" onClick={() => setCustomExerciseFormOpen(true)}>
                <Icon name="plus" size={18} /> {t('customExercise.create')}
              </button>
            )}
            <button className="button button--light button--wide atlas-launch" onClick={() => go('atlas')}>
              <Icon name="users" size={18} /> {t('atlas.title')}
            </button>
            <div className="search-field"><Icon name="search" size={20} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('search.placeholder')} aria-label={t('search.title')} /></div>
            <p className="section-label">{t('search.result')}</p>
            {filteredExercises.length === 0 ? <div className="surface empty-state">{t('common.noResults')}</div> : filteredExercises.map((exercise) => {
              const card = buildAgentCard(exercise)
              const primary = getMuscleNames(card.primary)
              return <section className="surface search-result" key={exercise.id}>
                <div className="search-result-top"><div className="search-result-title"><h2>{exercise.name_ru}</h2><div className="chips"><span>{t('exercise.primary')}: {primary[0] ?? t('exercise.muscles')}</span><span>{t('search.strength')}</span></div></div></div>
                <ExerciseVisual exercise={exercise} compact />
                <p className="result-description"><strong>{t('exercise.primary')}:</strong> {primary.join(', ') || t('exercise.noMuscles')}<br /><strong>{t('exercise.synergists')}:</strong> {getMuscleNames(card.synergists).join(', ') || t('exercise.noMuscles')}<br /><strong>{t('exercise.antagonists')}:</strong> {getMuscleNames(card.antagonists).join(', ') || t('exercise.noMuscles')}</p>
                <div className="button-pair"><button className="button button--dark" onClick={() => openExercise({ exerciseId: exercise.id, name: exercise.name_ru })}>{t('common.muscleScheme')}</button>{!readOnlyRole && <button className="button button--light" onClick={() => addToProgram(exercise)}>{t('common.addToProgram')}</button>}</div>
              </section>
            })}
          </>
        )}

        {page === 'agent' && (
          <>
            <header className="page-heading"><h1>{t('agent.title')}</h1><p className="muted lead">{t('agent.subtitle')}</p></header>
            {agentCard && <section className="surface agent-card agent-card-full">
              <div className="agent-anatomy">
                <Suspense fallback={<div className="atlas3d-status" role="status">{t('atlas.loading')}</div>}>
                  <Atlas3D selectedExercise={agentExercise ?? null} selectedMuscleId={agentCard.primary[0] ?? null} exerciseCatalog={allExercises} />
                </Suspense>
              </div>
              <div className="agent-card-heading"><h2>{agentCard.nameRu}</h2><p className="latin-name">{agentCard.nameLatin}</p><p><strong>{t('exercise.primary')}:</strong> {getMuscleNames(agentCard.primary).join(', ')}</p></div>
              <div className="agent-card-copy"><p><strong>{t('exercise.synergists')}:</strong> {getMuscleNames(agentCard.synergists).join(', ')}</p><p><strong>{t('exercise.antagonists')}:</strong> {getMuscleNames(agentCard.antagonists).join(', ')}</p>{getMuscleDetails([...agentCard.primary, ...agentCard.synergists, ...agentCard.antagonists]).map((muscle) => <p key={muscle.id}><strong>{muscle.name_ru}:</strong> {t('exercise.origin')} — {muscle.origin}; {t('exercise.insertion').toLocaleLowerCase('ru')} — {muscle.insertion}; {t('exercise.function').toLocaleLowerCase('ru')} — {muscle.function}</p>)}</div>
            </section>}
            <section className="chat-thread">{chat.map((message) => <div className={`chat-bubble ${message.from === 'user' ? 'chat-bubble--user' : ''}`} key={message.id}>{message.text}</div>)}</section>
            <form className="agent-compose" onSubmit={(event) => void sendMessage(event)}><input value={chatInput} onChange={(event) => setChatInput(event.target.value)} placeholder={t('agent.placeholder')} aria-label={t('agent.placeholder')} /><button type="submit" className="icon-round-button" aria-label={t('agent.send')}><Icon name="send" /></button></form>
            <p className="muted agent-disclaimer">{t('agent.policy')}</p>
          </>
        )}

        {page === 'trainer' && (
          <>
            {clientsLoading ? (
              <div className="surface empty-state">{t('common.loading')}</div>
            ) : (
              <>
            <header className="page-heading"><h1>{t('trainer.title')}</h1><p className="muted lead">{clients.filter((client) => client.active).length} {t('trainer.activeClients')} · {clients.filter((client) => !client.active).length} {t('trainer.disabledClients')}</p></header>
            <section className="surface client-list">
              {clients.map((client) => <div className="client-row" key={client.id}>
                <div className="client-main"><strong>{client.name}</strong><span>{client.progress}</span><em className={client.active ? 'status-active' : 'status-disabled'}>{client.active ? t('trainer.statusActive') : t('trainer.statusDisabled')}</em></div>
                <div className="client-meta"><span>{t('trainer.workouts')}: {client.workouts_count ?? 0}</span>{client.last_workout_at ? <span>· {t('trainer.lastWorkout')}: {new Date(client.last_workout_at).toLocaleDateString('ru-RU')}</span> : null}</div>
                <div className="client-actions"><button className="outline-button" onClick={() => changeClientStatus(client)} disabled={trainerConfirm?.id === client.id}>{trainerConfirm?.id === client.id ? t('common.loading') : (client.active ? t('common.disable') : t('common.enable'))}</button><button className="outline-button" onClick={() => startNewProgram(client.id)}>{t('trainer.program')}</button></div>
              </div>)}
            </section>
              </>
            )}
            <section className="surface invite-card"><span className="muted">{t('trainer.inviteTitle')}</span><strong className="invite-url">{inviteUrl || t('trainer.inviteDescription')}</strong><div className="turnstile-wrapper"><Turnstile onVerify={onInviteTurnstileVerify} onExpire={onInviteTurnstileExpire} onError={onInviteTurnstileError} />{inviteTurnstileExpired && <p className="turnstile-error">{t('admin.turnstileExpired')}</p>}</div><button className="button button--dark button--wide" onClick={copyInvite} disabled={!inviteTurnstileToken}><Icon name="copy" size={18} />{t('trainer.copy')}</button></section>
            <button className="button button--light button--wide new-program" onClick={() => clients[0] ? startNewProgram(clients[0].id) : beginProgramCreation()}>{t('common.newProgram')}</button>
            {trainerConfirm && (
              <div className="modal-overlay" onClick={() => setTrainerConfirm(null)}>
                <div className="modal" onClick={(e) => e.stopPropagation()}>
                  <h3>{trainerConfirm.active ? t('admin.confirmEnable') : t('admin.confirmDisable')}</h3>
                  <p className="muted">{trainerConfirm.active ? t('trainer.accessEnabled') : t('trainer.accessDisabled')}</p>
                  <div className="modal-actions">
                    <button className="button button--light" onClick={() => setTrainerConfirm(null)}>{t('common.cancel')}</button>
                    <button className="button button--dark" onClick={() => void confirmChangeClientStatus()} disabled={trainerBusy}>{trainerBusy ? t('common.loading') : t('common.confirm')}</button>
                  </div>
                </div>
              </div>
            )}
            <p className="muted agent-disclaimer">{t('trainer.manualPayment')}</p>
          </>
        )}

        {page === 'program' && (
          <>
            <PageBack onClick={() => readOnlyRole ? go('today') : go('trainer')} title={t('program.title')} subtitle={t('program.clientProgramHint')} />
            {programLoading ? (
              <div className="surface empty-state" role="status">{t('program.loading')}</div>
            ) : programLoadError ? (
              <section className="surface empty-state program-empty">
                <p>{t('program.loadError')}</p>
                <button className="button button--light" onClick={() => loadProgramForClient(role === 'client' ? null : selectedClientId)}>{t('program.retryLoad')}</button>
              </section>
            ) : !programId && !programEditing ? (
              <section className="surface empty-state program-empty">
                <h2>{role === 'guest' ? t('program.publicNoProgramTitle') : role === 'client' ? t('common.noProgram') : t('program.noProgramTitle')}</h2>
                <p>{role === 'guest' ? t('program.publicNoProgramHint') : role === 'client' ? t('program.clientNoProgramHint') : t('program.noProgramHint')}</p>
                {!readOnlyRole && <button className="button button--dark" onClick={beginProgramCreation}>{t('program.startCreating')}</button>}
              </section>
            ) : (
              <>
                <ProgramDayTabs
                  days={programDays.map((dayIndex) => ({ dayIndex, title: getProgramDayTitle(dayIndex) }))}
                  activeDayIndex={programDay}
                  onSelect={setProgramDay}
                  onAdd={addProgramDay}
                  onRemove={removeProgramDay}
                  canManage={!readOnlyRole}
                />
                <div className="program-day-title">{getProgramDayTitle(programDay)}</div>
                <section className="surface program-table">
                  <div className="program-table-head"><span>{t('program.exercise')}</span><span>{t('program.volume')}</span></div>
                  {programRows.map((item) => <div className="program-table-row" key={item.id}>
                    <strong>{item.name}</strong>
                    <span>{item.sets} × {item.reps} · {item.weight} {t('common.kg')}</span>
                    {readOnlyRole ? (
                      <p className="program-comment program-comment--readonly">{item.comment || t('program.readOnly')}</p>
                    ) : (
                      <>
                        <div className="program-edit-grid"><label>{t('program.sets')}<input type="number" min={1} max={20} value={item.sets} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, sets: Math.max(1, Number(event.target.value)) } : row))} /></label><label>{t('program.reps')}<input type="number" min={1} max={100} value={item.reps} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, reps: Math.max(1, Number(event.target.value)) } : row))} /></label><label>{t('program.weight')}<input type="number" min={0} max={500} value={item.weight} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, weight: Math.max(0, Number(event.target.value)) } : row))} /></label></div>
                        <input className="program-comment" value={item.comment} aria-label={t('program.comment')} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, comment: event.target.value } : row))} />
                      </>
                    )}
                    {role === 'client' ? <button className="button button--dark button--wide client-set-button" onClick={() => recordSet(item.weight, item.reps, item.exerciseId)}>{t('common.recordSet')}</button> : role === 'guest' ? null : <button className="remove-item" onClick={() => setProgramRows((rows) => rows.filter((row) => row.id !== item.id))}>{t('common.remove')}</button>}
                  </div>)}
                  {!readOnlyRole && <button className="add-exercise-row" onClick={() => { setProgramEditing(true); setQuery(''); setPage('search') }}><Icon name="plus" size={17} /> {t('common.addToProgram')}</button>}
                </section>
                {!readOnlyRole && <button className="button button--dark button--wide" onClick={saveProgram}>{t('common.save')}</button>}
                <p className="muted agent-disclaimer">{t('program.liveNotice')}</p>
              </>
            )}
          </>
        )}

        {page === 'history' && (
          <>
            <header className="page-heading"><h1>{t('history.title')}</h1><p className="muted lead">{t('history.lastMonth')}</p></header>
            <label className="history-exercise-select">{t('history.selectExercise')}<select value={historyExerciseId} onChange={(event) => setHistoryExerciseId(event.target.value)}>{allExercises.map((item) => <option key={item.id} value={item.id}>{item.name_ru}</option>)}</select></label>
            <label className="history-period-select">{t('history.period')}<select value={historyPeriodDays} onChange={(event) => setHistoryPeriodDays(Number(event.target.value))}>
              <option value={7}>{t('history.sevenDays')}</option>
              <option value={28}>{t('history.twentyEightDays')}</option>
              <option value={90}>{t('history.ninetyDays')}</option>
            </select></label>
            <div className="stats-grid">
              <section className="surface stat-card"><span>{t('history.best')}</span><strong>{visibleHistoryLogs.length ? Math.max(...visibleHistoryLogs.map((row) => row.weight_kg)).toFixed(1) : '—'} <small>{t('common.kg')}</small></strong><em>{t('history.records')}</em></section>
              <section className="surface stat-card"><span>{t('history.volume')}</span><strong>{visibleHistoryLogs.length ? (visibleHistoryLogs.reduce((sum, row) => sum + row.weight_kg * row.reps, 0) / 1000).toFixed(1) : '—'} <small>{t('history.tons')}</small></strong><em>{visibleHistoryLogs.length} {t('history.sets')}</em></section>
              <section className="surface stat-card"><span>{t('history.weeklyVolume')}</span><strong>{historyWeekLogs.length ? historyWeeklyVolume.toFixed(1) : '—'} <small>{t('history.tons')}</small></strong><em>{historyWeekLogs.length} {t('history.sets')}</em></section>
              <section className="surface stat-card"><span>{t('history.weightChange')}</span><strong>{historyWeightChange === null ? '—' : `${historyWeightChange > 0 ? '+' : ''}${historyWeightChange.toFixed(1)}`} <small>{historyWeightChange === null ? '' : t('common.kg')}</small></strong><em>{historyWeightChange === null ? t('history.noWeightChange') : t('history.chartHint')}</em></section>
            </div>
            <section className="surface chart-card">
              <div className="chart-title"><div><h2>{t('history.exerciseLoad')}</h2><p className="muted">{t('history.chartHint')}</p></div><span className="chart-period">{t(historyPeriodDays === 7 ? 'history.sevenDays' : historyPeriodDays === 28 ? 'history.twentyEightDays' : 'history.ninetyDays')}</span></div>
              {visibleHistoryLogs.length
                ? <HistoryChart logs={visibleHistoryLogs} />
                : <div className="chart-empty empty-state"><strong>{t('history.noData')}</strong><p>{t('history.noDataHint')}</p><button className="button button--light" onClick={() => go('today')}>{t('common.goToStart')}</button></div>}
            </section>
            {weeklyProgress.some((week) => week.sets > 0) && (
              <section className="surface weekly-progress">
                <h3>{t('history.weeklyProgress')}</h3>
                <div className="weekly-grid">
                  {weeklyProgress.map((week, index) => (
                    <section className="surface week-card" key={index}>
                      <p className="week-label">{week.week}</p>
                      <div className="week-stats">
                        <span>{week.volume} {t('history.tons')}</span>
                        <span>{week.sets} {t('history.sets')}</span>
                        <span>{week.exercises} {t('history.exercises')}</span>
                      </div>
                    </section>
                  ))}
                </div>
              </section>
            )}
            <section className="surface history-row"><div><strong>{t('history.sessions')}</strong><span>{t('history.recordedSets')}: {visibleHistoryLogs.length}</span></div><strong>{new Set(visibleHistoryLogs.map((row) => row.performed_at.slice(0, 10))).size}</strong></section>
          </>
        )}

        {page === 'install' && (
          <>
            <PageBack onClick={goBack} title={t('install.title')} />
            <section className="surface install-card"><div className="install-icon"><Icon name="plus" size={30} /></div><h2>{t('install.iphoneTitle')}</h2><ol><li>{t('install.iphone1')}</li><li>{t('install.iphone2')}</li><li>{t('install.iphone3')}</li></ol><p className="muted">{t('install.iphoneNote')}</p></section>
            <section className="surface install-card"><h2>{t('install.androidTitle')}</h2><p>{t('install.androidText')}</p></section>
            <section className="surface install-card">
              <h2>{t('install.aboutTitle')}</h2>
              <p>{t('install.aboutText')}</p>
              <p className="muted">{attribution.external_assets_used ? t('install.externalAttribution') : t('install.attribution')}</p>
              <details className="attribution-disclosure">
                <summary>{t('install.attributionDetails')}</summary>
                {attribution.assets.map((asset) => (
                  <p className="attribution-entry" key={asset.file}>
                    <strong>{asset.file}</strong><br />
                    {t('install.author')}: {asset.author}<br />
                    {t('install.license')}: {'licenseUrl' in asset && asset.licenseUrl
                      ? <a href={asset.licenseUrl} target="_blank" rel="noreferrer">{asset.license}</a>
                      : asset.license}
                    {'source' in asset && asset.source ? <><br />{t('install.source')}: {asset.source}</> : null}
                    {'changes' in asset && asset.changes ? <><br />{t('install.changes')}: {asset.changes}</> : null}
                  </p>
                ))}
              </details>
            </section>
            <button className="button button--light button--wide" onClick={() => { syncOutbox().then((result) => { setPending(result.pending); notify(t('common.syncComplete')) }) }}>{t('common.syncNow')}</button>
          </>
        )}

        {page === 'atlas' && (
          <>
            <PageBack onClick={() => go('search')} title={t('atlas.title')} />
            <Suspense fallback={<div className="surface empty-state">{t('atlas.loading')}</div>}>
              <Atlas3D exerciseCatalog={allExercises} />
            </Suspense>
            <AtlasAttribution />
          </>
        )}
      </main>

      {page !== 'recording' && <nav className="bottom-nav" aria-label={t('nav.aria')}>
        <NavButton active={page === 'today' || page === 'detail'} icon="home" label={t('nav.today')} onClick={() => go('today')} />
        <NavButton active={page === 'search' || page === 'atlas'} icon="search" label={t('nav.search')} onClick={() => go('search')} />
        <NavButton active={page === 'agent'} icon="message" label={t('nav.agent')} onClick={() => go('agent')} />
        <NavButton active={page === 'trainer' || page === 'program'} icon="users" label={t('nav.coach')} onClick={openProgramTab} />
        <NavButton active={page === 'history'} icon="chart" label={t('nav.history')} onClick={() => go('history')} />
      </nav>}
      {customExerciseFormOpen && (
        <CustomExerciseForm
          onClose={() => setCustomExerciseFormOpen(false)}
          onCreated={(exercise) => {
            setCustomExercises((current) => [...current, exercise])
            notify(t('customExercise.created'))
          }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

function HistoryChart({ logs }: { logs: HistoryLog[] }) {
  const series = useMemo(() => buildHistoryPoints(logs), [logs])
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
  useEffect(() => setSelectedIndex(null), [logs])

  if (!series.points.length || series.scaleMin === null || series.scaleMax === null) return null

  const selectedPoint = series.points[selectedIndex ?? series.points.length - 1]
  const linePath = series.points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join(' ')
  const areaPath = series.points.length > 1
    ? `${linePath} L${series.points[series.points.length - 1].x.toFixed(1)} 146 L${series.points[0].x.toFixed(1)} 146 Z`
    : null
  const axisValues = [series.scaleMax, (series.scaleMax + series.scaleMin) / 2, series.scaleMin]
  const dateLabel = (value: string) => new Date(value).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })
  const formatWeight = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 1 })

  return (
    <div className="history-chart-wrap">
      <svg className="progress-chart" viewBox="0 0 320 178" aria-label={t('history.exerciseLoad')} role="group">
        {axisValues.map((value, index) => {
          const y = [34, 86, 138][index]
          return <g key={index}>
            <line x1="32" x2="310" y1={y} y2={y} stroke="var(--steel-border)" strokeWidth="1" />
            <text x="1" y={y + 3} fill="var(--steel-ink)" fontSize="8">{formatWeight(value)}</text>
          </g>
        })}
        {areaPath && <path d={areaPath} fill="url(#chart-fill)" />}
        {series.points.length > 1 && <path d={linePath} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />}
        {series.points.map((point, index) => (
          <circle
            key={`${point.performed_at}-${index}`}
            cx={point.x}
            cy={point.y}
            r={index === (selectedIndex ?? series.points.length - 1) ? 5 : 3.5}
            fill={index === (selectedIndex ?? series.points.length - 1) ? 'var(--accent)' : 'var(--steel-soft)'}
            stroke="var(--accent)"
            strokeWidth="1.5"
            role="button"
            aria-label={`${dateLabel(point.performed_at)}: ${formatWeight(point.weight_kg)} ${t('common.kg')}`}
            tabIndex={0}
            onClick={() => setSelectedIndex(index)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                setSelectedIndex(index)
              }
            }}
          />
        ))}
        {series.points.length === 1 ? (
          <text x="160" y="169" fill="var(--steel-ink)" fontSize="9" textAnchor="middle">{dateLabel(series.points[0].performed_at)}</text>
        ) : (
          <>
            <text x="36" y="169" fill="var(--steel-ink)" fontSize="9">{dateLabel(series.points[0].performed_at)}</text>
            <text x="304" y="169" fill="var(--steel-ink)" fontSize="9" textAnchor="end">{dateLabel(series.points[series.points.length - 1].performed_at)}</text>
          </>
        )}
        <defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--accent)" stopOpacity=".2" /><stop offset="1" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs>
      </svg>
      <div className="chart-point-detail" aria-live="polite">
        <span>{dateLabel(selectedPoint.performed_at)}</span>
        <strong>{formatWeight(selectedPoint.weight_kg)} {t('common.kg')}</strong>
      </div>
    </div>
  )
}

function PageBack({ onClick, title, subtitle }: { onClick: () => void; title: string; subtitle?: string }) {
  return <header className="subpage-heading"><button className="back-button" onClick={onClick} aria-label={t('common.back')}><Icon name="back" size={22} /></button><div><h1>{title}</h1>{subtitle && <p className="muted">{subtitle}</p>}</div></header>
}

function Counter({ label, value, unit, onMinus, onPlus }: { label: string; value: number; unit: string; onMinus: () => void; onPlus: () => void }) {
  return <div className="counter-row"><div><span>{label}</span><strong>{value}</strong><small>{unit}</small></div><div className="stepper"><button onClick={onMinus} aria-label={t('common.decrease')}><Icon name="minus" /></button><button onClick={onPlus} aria-label={t('common.increase')}><Icon name="plus" /></button></div></div>
}

function NavButton({ active, icon, label, onClick }: { active: boolean; icon: 'home' | 'search' | 'message' | 'users' | 'chart'; label: string; onClick: () => void }) {
  return <button className={`nav-item ${active ? 'is-active' : ''}`} onClick={onClick}><Icon name={icon} size={21} /><span>{label}</span></button>
}

export default App