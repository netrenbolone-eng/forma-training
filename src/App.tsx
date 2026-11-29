import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Icon } from './components/Icons'
import { MuscleMap } from './components/MuscleMap'
import { Atlas3D } from './components/Atlas3D'
import { AtlasAttribution } from './components/AtlasAttribution'
import attribution from './anatomy/ATTRIBUTION.json'
import catalogue from './data/exercises.json'
import { t } from './i18n'
import { buildAgentCard, findExercise, getMuscleDetails, getMuscleNames, matchUnknownExercise, type AgentCard, type ExerciseRecord } from './lib/agent'
import { enqueueSet, startWorkoutSession, finishWorkoutSession, getActiveWorkoutSession, syncOutbox, pendingSetCount } from './lib/offlineQueue'
import { formatSpeechError, parseVoiceCommand } from './lib/voiceParser'
import { useRussianSpeech } from './lib/speech'
import { supabase } from './lib/supabase'
import { fnErrorText } from './lib/fn'
import { metaGet } from './lib/idb'

type Page = 'today' | 'detail' | 'recording' | 'search' | 'agent' | 'trainer' | 'program' | 'history' | 'install' | 'atlas'
type ChatMessage = { id: number; from: 'agent' | 'user'; text: string }
type ProgramRow = { id: string; exerciseId: string; name: string; sets: number; reps: number; weight: number; comment: string }
type TrainerClient = { id: string; name: string; active: boolean; paid_until?: string | null; devices_count?: number; workouts_count?: number; today_exercises?: number; today_sets?: number; last_seen?: string | null; last_workout_at?: string | null; progress?: string }
type TodayExercise = { id: string; exerciseId: string; name: string; sets: number; reps: number; weight: number; completed: boolean; sort_order: number }
type HistoryLog = { exercise_id: string; weight_kg: number; reps: number; performed_at: string }
type WeeklyProgress = { week: string; volume: number; sets: number; exercises: number }

export function App() {
  const [page, setPage] = useState<Page>('today')
  const [todayExercises, setTodayExercises] = useState<TodayExercise[]>([])
  const [selected, setSelected] = useState<TodayExercise | null>(null)
  const [anatomyView, setAnatomyView] = useState<'front' | 'back'>('front')
  const [weight, setWeight] = useState(15)
  const [reps, setReps] = useState(12)
  const [setsLogged, setSetsLogged] = useState(0)
  const [restSeconds, setRestSeconds] = useState(0)
  const [query, setQuery] = useState('')
  const [chatInput, setChatInput] = useState('')
  const [chat, setChat] = useState<ChatMessage[]>([{ id: 1, from: 'agent', text: t('agent.welcome') }])
  const [agentCard, setAgentCard] = useState<AgentCard | null>(null)
  const [agentView, setAgentView] = useState<'front' | 'back'>('front')
  const [toast, setToast] = useState('')
  const [pending, setPending] = useState(0)
  const [programDay, setProgramDay] = useState(0)
  const [programRows, setProgramRows] = useState<ProgramRow[]>([])
  const [clients, setClients] = useState<TrainerClient[]>([])
  const [clientsLoading, setClientsLoading] = useState(false)
  const [inviteUrl, setInviteUrl] = useState('')
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null)
  const [programId, setProgramId] = useState<string | null>(null)
  const [trainerConfirm, setTrainerConfirm] = useState<{ id: string; active: boolean } | null>(null)
  const [trainerBusy, setTrainerBusy] = useState(false)
  const [historyLogs, setHistoryLogs] = useState<HistoryLog[]>([])
  const [historyExerciseId, setHistoryExerciseId] = useState('ex-001')
  const [workoutSessionId, setWorkoutSessionId] = useState<string | null>(null)
  const [workoutStarted, setWorkoutStarted] = useState(false)
  const [workoutStartTime, setWorkoutStartTime] = useState<string | null>(null)
  const [workoutCompleted, setWorkoutCompleted] = useState(false)
  const [role, setRole] = useState<'owner' | 'user' | 'client'>('client')
  const [weeklyProgress, setWeeklyProgress] = useState<WeeklyProgress[]>([])
  const [lastSet, setLastSet] = useState<{ weight: number; reps: number } | null>(null)
  const speechListeningRef = useRef<boolean>(false)

  const visibleHistoryLogs = useMemo(() => historyLogs.filter((row) => row.exercise_id === historyExerciseId), [historyLogs, historyExerciseId])

  const selectedRecord = useMemo(() => catalogue.find((item) => item.id === selected?.exerciseId) as ExerciseRecord | undefined, [selected])
  const selectedCard = useMemo(() => selectedRecord ? buildAgentCard(selectedRecord) : null, [selectedRecord])
  const doneCount = todayExercises.filter((item) => item.completed).length
  const progress = todayExercises.length ? Math.round((doneCount / todayExercises.length) * 100) : 0
  const filteredExercises = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase('ru').replace(/ё/g, 'е')
    if (!normalized) return catalogue.slice(0, 12)
    return catalogue.filter((item) => [item.name_ru, item.name_latin, ...item.aliases].some((value) => value.toLocaleLowerCase('ru').replace(/ё/g, 'е').includes(normalized)))
  }, [query])

  const notify = useCallback((message: string) => {
    setToast(message)
    window.setTimeout(() => setToast(''), 2600)
  }, [])

  const loadTodayProgram = useCallback(async () => {
    if (!supabase) return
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

      const dayIndex = new Date().getDay() % 3
      const day = (program.program_days ?? []).find((d: { day_index: number }) => d.day_index === dayIndex % 3) ?? (program.program_days ?? [])[0]
      
      if (!day) {
        setTodayExercises([])
        return
      }

      const exercises = (day.program_items ?? []).map((item: Record<string, unknown>, index: number) => ({
        id: String(item.id),
        exerciseId: String(item.exercise_id),
        name: String(((item.exercise as Array<{ name_ru?: string }> | null | undefined)?.[0]?.name_ru) ?? item.exercise_id),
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
  }, [])

  const loadTrainerClients = useCallback(async () => {
    if (!supabase) return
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
  }, [])

  const loadHistory = useCallback(async () => {
    if (!supabase) return
    const since = new Date(Date.now() - 28 * 86400000).toISOString()
    const { data } = await supabase.from('set_logs').select('exercise_id,weight_kg,reps,performed_at').gte('performed_at', since).order('performed_at', { ascending: true }).limit(500)
    if (data) setHistoryLogs(data)
  }, [])

  const loadWeeklyProgress = useCallback(async () => {
    if (!supabase) return
    const now = Date.now()
    const weeks = []
    for (let i = 3; i >= 0; i--) {
      const weekStart = new Date(now - (i + 1) * 7 * 86400000)
      const weekEnd = new Date(now - i * 7 * 86400000)
      const weekStartStr = weekStart.toISOString().split('T')[0]
      const weekEndStr = weekEnd.toISOString().split('T')[0]
      
      const { data } = await supabase
        .from('set_logs')
        .select('exercise_id,weight_kg,reps,performed_at')
        .gte('performed_at', weekStartStr)
        .lt('performed_at', weekEndStr)
      
      if (data) {
        const volume = data.reduce((sum, row) => sum + row.weight_kg * row.reps, 0) / 1000
        const exercises = new Set(data.map((row) => row.exercise_id)).size
        weeks.push({
          week: `${weekStartStr} — ${weekEndStr}`,
          volume: Number(volume.toFixed(1)),
          sets: data.length,
          exercises,
        })
      }
    }
    setWeeklyProgress(weeks)
  }, [])

  const loadProgramForClient = useCallback(async (clientId: string | null) => {
    if (!supabase) return
    let query = supabase.from('programs').select('id,program_days(id,day_index,title,program_items(id,exercise_id,sets,reps,target_weight_kg,comment,exercise:exercises(name_ru)))')
    if (clientId) query = query.eq('client_link_id', clientId) as typeof query
    const { data, error } = await query.order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error || !data) { setProgramId(null); setProgramRows([]); return }
    setProgramId(data.id)
    const days = (data.program_days ?? []) as Array<{ id: string; day_index: number; program_items: Array<{ id: string; exercise_id: string; sets: number; reps: number; target_weight_kg: number; comment: string; exercise?: { name_ru?: string } }> }>
    const day = days.find((item) => item.day_index === programDay) ?? days[0]
    if (day) {
      setProgramDay(day.day_index)
      setProgramRows(day.program_items.map((item) => ({ id: item.id, exerciseId: item.exercise_id, name: item.exercise?.name_ru ?? item.exercise_id, sets: item.sets, reps: item.reps, weight: Number(item.target_weight_kg), comment: item.comment })))
    } else setProgramRows([])
  }, [programDay])

  useEffect(() => {
    metaGet<string>('access-role').then((value) => value && setRole(value as 'owner' | 'user' | 'client'))
    syncOutbox().then((result) => setPending(result.pending)).catch(() => undefined)
    pendingSetCount().then(setPending).catch(() => undefined)
    loadTrainerClients()
    loadHistory()
    loadWeeklyProgress()
    loadTodayProgram()
    const online = () => { syncOutbox().then((result) => setPending(result.pending)); loadHistory() }
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [loadHistory, loadTrainerClients, loadTodayProgram, loadWeeklyProgress])

  useEffect(() => {
    if (restSeconds <= 0) return
    const timer = window.setInterval(() => setRestSeconds((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [restSeconds > 0])

  useEffect(() => {
    if (page !== 'program' || !supabase) return
    const channel = supabase.channel(`program-live-${selectedClientId ?? 'self'}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'program_items' }, () => notify(t('program.updatedLive')))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'set_logs' }, () => { loadHistory(); notify(t('program.clientSetLogged')) })
      .subscribe()
    return () => { if (supabase) supabase.removeChannel(channel) }
  }, [page, selectedClientId, loadHistory, notify])

  useEffect(() => {
    if (page !== 'program' || !supabase) return
    loadProgramForClient(role === 'client' ? null : selectedClientId)
  }, [page, role, selectedClientId, programDay, loadProgramForClient])

  useEffect(() => {
    if (page !== 'history' || !supabase) return
    const channel = supabase.channel(`history-live-${historyExerciseId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'set_logs', filter: `exercise_id=eq.${historyExerciseId}` }, () => { loadHistory(); loadWeeklyProgress() })
      .subscribe()
    return () => { if (supabase) supabase.removeChannel(channel) }
  }, [historyExerciseId, loadHistory, loadWeeklyProgress])

  useEffect(() => {
    if (!agentCard) return
    const record = catalogue.find((item) => item.id === agentCard.exerciseId)
    if (record) setAgentView(record.view as 'front' | 'back')
  }, [agentCard?.exerciseId])

  const openExercise = (exercise: { exerciseId: string; name: string; id?: string; sets?: number; reps?: number; weight?: number; completed?: boolean; sort_order?: number }) => {
    const record = catalogue.find((item) => item.id === exercise.exerciseId)
    const name = record?.name_ru ?? exercise.name
    const recordData = catalogue.find((item) => item.id === exercise.exerciseId)
    setAnatomyView((recordData?.view ?? 'front') as 'front' | 'back')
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
    const sessionId = await startWorkoutSession(programId ?? undefined)
    if (sessionId) {
      setWorkoutSessionId(sessionId)
      setWorkoutStarted(true)
      setWorkoutStartTime(new Date().toISOString())
      setSetsLogged(0)
      setWorkoutCompleted(false)
      notify(t('workout.started'))
    }
  }, [notify])

  const finishWorkout = useCallback(async () => {
    if (workoutSessionId) {
      await finishWorkoutSession(workoutSessionId)
      setWorkoutStarted(false)
      setWorkoutCompleted(true)
      setWorkoutSessionId(null)
      loadHistory()
      loadWeeklyProgress()
      notify(t('workout.finished'))
    }
  }, [workoutSessionId, notify])

  const toggleExercise = (id: string) => {
    setTodayExercises((current) => current.map((item) => item.id === id ? { ...item, completed: !item.completed } : item))
  }

  const recordSet = useCallback(async (nextWeight = weight, nextReps = reps, exerciseId = selected?.exerciseId) => {
    const sessionId = workoutSessionId ?? await getActiveWorkoutSession()
    if (!sessionId) {
      notify(t('workout.noSession'))
      return
    }
    
    const source = speechListeningRef.current ? 'voice' : 'manual'
    await enqueueSet({ exerciseId: exerciseId!, weight: nextWeight, reps: nextReps, workoutSessionId: sessionId, source })
    setSetsLogged((value) => value + 1)
    setLastSet({ weight: nextWeight, reps: nextReps })
    setRestSeconds(72)
    const result = await syncOutbox().catch(() => ({ pending: 1, synced: 0 }))
    setPending(result.pending)
    notify(result.synced ? t('recording.synced') : t('recording.queuedOffline'))
  }, [weight, reps, selected, workoutSessionId, notify])

  const voiceError = useCallback((error: string) => {
    const key = formatSpeechError(error)
    notify(t(key))
  }, [notify])

  const voiceResult = useCallback((text: string) => {
    if (page === 'search') {
      setQuery(text)
      return
    }
    const parsed = parseVoiceCommand(text, lastSet ?? undefined)
    if (parsed.kind === 'set') {
      const exercise = parsed.exerciseQuery ? findExercise(parsed.exerciseQuery) : undefined
      if (exercise) {
        const nextExercise: TodayExercise = { id: exercise.id, exerciseId: exercise.id, name: exercise.name_ru, sets: 3, reps: parsed.reps, weight: parsed.weight, completed: false, sort_order: 0 }
        setSelected(nextExercise)
        void recordSet(parsed.weight, parsed.reps, exercise.id)
      } else {
        setWeight(parsed.weight)
        setReps(parsed.reps)
        void recordSet(parsed.weight, parsed.reps)
      }
    } else if (parsed.kind === 'repeat') {
      if (lastSet) void recordSet(lastSet.weight, lastSet.reps)
      else notify(t('voice.repeatFirst'))
    } else if (parsed.kind === 'exercise') {
      const found = findExercise(parsed.exerciseQuery)
      if (found) openExercise({ exerciseId: found.id, name: found.name_ru })
      else { setQuery(parsed.exerciseQuery); setPage('search') }
    } else {
      notify(t('voice.notRecognized'))
    }
  }, [page, lastSet, recordSet, notify])

  const speech = useRussianSpeech(voiceResult, voiceError)
  useEffect(() => { speechListeningRef.current = speech.listening }, [speech.listening])

  const copyInvite = async () => {
    if (!supabase) { notify(t('trainer.inviteNeedsBackend')); return }
    const paidUntil = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
    const { data, error } = await supabase.functions.invoke('create-link', { body: { role: 'client', paidUntil, deviceLimit: 2 } })
    if (error || !data?.url) { notify(t('trainer.inviteError')); return }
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
      const probable = findExercise(text)
      if (probable) setAgentCard(buildAgentCard(probable))
      else {
        matchUnknownExercise(text).then((matched) => { if (matched) setAgentCard(matched) }).catch(() => undefined)
      }
      return
    }
    const match = findExercise(text)
    if (match) {
      setAgentCard(buildAgentCard(match))
      setChat((current) => [...current, { id: Date.now() + 2, from: 'agent', text: t('agent.cardReady') }])
      return
    }
    try {
      const matched = await matchUnknownExercise(text)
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
    setProgramRows((rows) => rows.some((row) => row.exerciseId === exercise.id) ? rows : [...rows, {
      id: crypto.randomUUID(), exerciseId: exercise.id, name: exercise.name_ru, sets: 3, reps: 10, weight: 0, comment: t('program.commentText'),
    }])
    notify(t('program.added'))
    if (page === 'search') setPage('program')
  }

  const saveProgram = async () => {
    if (!supabase || role === 'client') return
    try {
      const clientLinkId = selectedClientId ?? (role === 'user' ? await metaGet<string>('access-link-id') : null)
      if (!clientLinkId) { notify(t('program.saveError')); return }
      let nextProgramId = programId
      if (!nextProgramId) {
        const { data, error } = await supabase.from('programs').insert({ client_link_id: clientLinkId, trainer_link_id: role === 'user' ? await metaGet<string>('access-link-id') : null, title: t(['program.dayA', 'program.dayB', 'program.dayC'][programDay]) }).select('id').single()
        if (error) throw error
        nextProgramId = data.id
        setProgramId(nextProgramId)
      }
      const { data: dayData, error: dayError } = await supabase.from('program_days').upsert({ program_id: nextProgramId, day_index: programDay, title: t(['program.dayA', 'program.dayB', 'program.dayC'][programDay]) }, { onConflict: 'program_id,day_index' }).select('id').single()
      if (dayError) throw dayError
      await supabase.from('program_items').delete().eq('program_day_id', dayData.id)
      const rows = programRows.map((row, index) => ({ program_day_id: dayData.id, exercise_id: row.exerciseId, sets: row.sets, reps: row.reps, target_weight_kg: row.weight, comment: row.comment, sort_order: index }))
      if (rows.length) {
        const { error } = await supabase.from('program_items').insert(rows)
        if (error) throw error
      }
    } catch {
      notify(t('program.saveError'))
      return
    }
    notify(t('common.saved'))
  }

  const startNewProgram = (clientId: string) => {
    setSelectedClientId(clientId)
    setProgramDay(0)
    setProgramRows([])
    setProgramId(null)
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

  const workoutDuration = workoutStartTime ? Math.floor((Date.now() - new Date(workoutStartTime).getTime()) / 60000) : 0

  return (
    <div className="app-shell">
      <div className="app-topline">
        <button className="brand-mark brand-mark-button" onClick={() => go('install')}>
          <span className="brand-dot" />{t('appName')}
        </button>
        <button className="topline-caption" onClick={() => go('install')}>
          {pending > 0 ? `${pending} {t('common.pendingSync')}` : workoutStarted ? t('workout.inProgress') : t('today.startHint')}
        </button>
      </div>

      <main className="app-content">
        {page === 'today' && (
          <>
            <header className="page-heading page-heading--today">
              <p className="eyebrow">{new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
              <h1>{t('today.title')}</h1>
              <p className="muted lead">{todayExercises.length} {t('today.exerciseCount')} · {t('today.duration')}</p>
            </header>
            {!workoutStarted && !workoutCompleted && (
              <div className="today-start-section">
                <p className="muted">{todayExercises.length === 0 ? t('today.noProgram') : t('today.readyToStart')}</p>
                <button className="button button--dark button--wide" onClick={startWorkout} disabled={todayExercises.length === 0}>
                  {t('workout.start')}
                </button>
              </div>
            )}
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
                          <span>{exercise.sets} × {exercise.reps} · {exercise.weight > 0 ? `${exercise.weight} {t('common.kg')}` : t('today.weight')}</span>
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
              <button className={`voice-button today-mic ${speech.listening ? 'is-listening' : ''}`} onClick={() => speech.listening ? speech.stop() : speech.start()} aria-label={t('common.voice')}><Icon name="mic" size={24} /></button>
            </div>
          </>
        )}

        {page === 'detail' && selected && (
          <>
            <PageBack onClick={goBack} title={selected.name} />
            <section className="surface anatomy-card">
              <div className="anatomy-view-toggle"><button className={anatomyView === 'front' ? 'is-selected' : ''} onClick={() => setAnatomyView('front')}>{t('exercise.front')}</button><button className={anatomyView === 'back' ? 'is-selected' : ''} onClick={() => setAnatomyView('back')}>{t('exercise.back')}</button></div>
              <div className="anatomy-art"><MuscleMap primary={selectedCard?.primary} synergists={selectedCard?.synergists} antagonists={selectedCard?.antagonists} view={anatomyView} /></div>
              <div className="legend-row"><span><i className="legend-dot legend-dot--primary" />{t('exercise.primary')}</span><span><i className="legend-dot legend-dot--secondary" />{t('exercise.synergists')}</span><span><i className="legend-dot legend-dot--neutral" />{t('exercise.antagonists')}</span></div>
            </section>
            <section className="anatomy-copy">
              <h2>{primaryNames.join(', ') || t('exercise.title')}</h2>
              <p className="muted"><strong>{t('exercise.primary')}:</strong> {primaryNames.join(', ')}</p>
              <p className="muted"><strong>{t('exercise.synergists')}:</strong> {synergistNames.join(', ')}</p>
              <p className="muted"><strong>{t('exercise.antagonists')}:</strong> {antagonistNames.join(', ')}</p>
              <div className="anatomy-facts">
                {allMuscleDetails.map((muscle) => <div className="muscle-fact" key={muscle.id}><strong>{muscle.name_ru} · {muscle.name_latin}</strong><p><span>{t('exercise.origin')}:</span> {muscle.origin}</p><p><span>{t('exercise.insertion')}:</span> {muscle.insertion}</p><p><span>{t('exercise.function')}:</span> {muscle.function}</p></div>)}
              </div>
              <p className="latin-name">{selectedRecord?.name_latin}</p>
            </section>
            <div className="button-pair bottom-actions">
              <button className="button button--light" onClick={() => go('agent')}>{t('common.askAgent')}</button>
              <button className="button button--dark" onClick={() => selectedRecord && addToProgram(selectedRecord)}>{t('common.addToProgram')}</button>
            </div>
            <button className="button button--dark button--wide detail-record" onClick={() => openRecording(selected)}>{t('common.recordSet')}</button>
          </>
        )}

        {page === 'recording' && selected && (
          <>
            <PageBack onClick={goBack} title={selected.name} subtitle={`${t('recording.set')} ${setsLogged + 1}`} />
            <section className="surface previous-set"><div><strong>{t('recording.loggedSets')}: {setsLogged}</strong><span>{lastSet ? `${lastSet.weight} {t('common.kg')} × {lastSet.reps}` : t('recording.noSets')}</span></div><span className="check-button is-done">{setsLogged}</span></section>
            <section className="surface set-editor">
              <Counter label={t('recording.weight')} value={weight} unit={t('common.kg')} onMinus={() => setWeight((value) => Math.max(0, value - 1))} onPlus={() => setWeight((value) => value + 1)} />
              <Counter label={t('recording.repetitions')} value={reps} unit={t('common.reps')} onMinus={() => setReps((value) => Math.max(1, value - 1))} onPlus={() => setReps((value) => value + 1)} />
              <button className="button button--dark button--wide" onClick={() => void recordSet()}>{t('recording.record')}</button>
            </section>
            <div className="rest-display"><span>{t('recording.rest')}</span><strong>{minutes}:{seconds}</strong><button className="rest-reset" onClick={() => setRestSeconds(72)}>{t('recording.resetRest')}</button></div>
            <div className="voice-area">
              <button className={`voice-button ${speech.listening ? 'is-listening' : ''}`} onClick={() => speech.listening ? speech.stop() : speech.start()} aria-label={t('common.voice')}><Icon name="mic" size={28} /></button>
              <p>{speech.supported ? (speech.listening ? t('voice.listening') : t('recording.voiceHint')) : t('voice.unsupportedHint')}</p>
            </div>
            <button className="button button--light button--wide" onClick={() => { toggleExercise(selected!.id); goBack() }}>{t('recording.finish')}</button>
          </>
        )}

        {page === 'search' && (
          <>
            <header className="page-heading"><h1>{t('search.title')}</h1><p className="muted lead">{t('search.catalogCount', { count: catalogue.length })}</p></header>
            <div className="search-field"><Icon name="search" size={20} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('search.placeholder')} aria-label={t('search.title')} /><button className={`mic-small ${speech.listening ? 'is-listening' : ''}`} aria-label={t('common.voice')} onClick={() => speech.listening ? speech.stop() : speech.start()}><Icon name="mic" /></button></div>
            {!speech.supported && <p className="muted voice-fallback">{t('voice.unsupportedHint')}</p>}
            <p className="section-label">{t('search.result')}</p>
            {filteredExercises.length === 0 ? <div className="surface empty-state">{t('common.noResults')}</div> : filteredExercises.map((exercise) => {
              const card = buildAgentCard(exercise)
              const names = getMuscleNames(card.primary)
              return <section className="surface search-result" key={exercise.id}>
                <div className="search-result-top"><MuscleMap compact primary={card.primary} synergists={card.synergists} view={exercise.view as 'front' | 'back'} /><div className="search-result-title"><h2>{exercise.name_ru}</h2><div className="chips"><span>{names[0] ?? t('exercise.muscles')}</span><span>{t('search.strength')}</span></div></div></div>
                <p className="result-description">{t('exercise.primary')}: {names.join(', ')} · {t('exercise.openCard')}</p>
                <div className="button-pair"><button className="button button--dark" onClick={() => openExercise({ exerciseId: exercise.id, name: exercise.name_ru })}>{t('common.muscleScheme')}</button><button className="button button--light" onClick={() => addToProgram(exercise)}>{t('common.addToProgram')}</button></div>
              </section>
            })}
          </>
        )}

        {page === 'agent' && (
          <>
            <header className="page-heading"><h1>{t('agent.title')}</h1><p className="muted lead">{t('agent.subtitle')}</p></header>
            {agentCard && <section className="surface agent-card agent-card-full">
              <div className="anatomy-view-toggle agent-view-toggle"><button className={agentView === 'front' ? 'is-selected' : ''} onClick={() => setAgentView('front')}>{t('exercise.front')}</button><button className={agentView === 'back' ? 'is-selected' : ''} onClick={() => setAgentView('back')}>{t('exercise.back')}</button></div>
              <div className="agent-anatomy"><MuscleMap compact primary={agentCard.primary} synergists={agentCard.synergists} antagonists={agentCard.antagonists} view={agentView} /></div>
              <div className="agent-card-heading"><h2>{agentCard.nameRu}</h2><p className="latin-name">{agentCard.nameLatin}</p><p><strong>{t('exercise.primary')}:</strong> {getMuscleNames(agentCard.primary).join(', ')}</p></div>
              <div className="agent-card-copy"><p><strong>{t('exercise.synergists')}:</strong> {getMuscleNames(agentCard.synergists).join(', ')}</p><p><strong>{t('exercise.antagonists')}:</strong> {getMuscleNames(agentCard.antagonists).join(', ')}</p>{getMuscleDetails([...agentCard.primary, ...agentCard.synergists, ...agentCard.antagonists]).map((muscle) => <p key={muscle.id}><strong>{muscle.name_ru}:</strong> {t('exercise.origin')} — {muscle.origin}; {t('exercise.insertion').toLocaleLowerCase('ru')} — {muscle.insertion}; {t('exercise.function').toLocaleLowerCase('ru')} — {muscle.function}</p>)}</div>
            </section>}
            <section className="chat-thread">{chat.map((message) => <div className={`chat-bubble ${message.from === 'user' ? 'chat-bubble--user' : ''}`} key={message.id}>{message.text}</div>)}</section>
            <form className="agent-compose" onSubmit={(event) => void sendMessage(event)}><input value={chatInput} onChange={(event) => setChatInput(event.target.value)} placeholder={t('agent.placeholder')} aria-label={t('agent.placeholder')} /><button type="submit" className="mic-small" aria-label={t('agent.send')}><Icon name="send" /></button></form>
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
            <section className="surface invite-card"><span className="muted">{t('trainer.inviteTitle')}</span><strong className="invite-url">{inviteUrl || t('trainer.inviteDescription')}</strong><button className="button button--dark button--wide" onClick={copyInvite}><Icon name="copy" size={18} />{t('trainer.copy')}</button></section>
            <button className="button button--light button--wide new-program" onClick={() => { setSelectedClientId(clients[0]?.id ?? null); setProgramRows([]); setProgramId(null); go('program') }}>{t('common.newProgram')}</button>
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
            <PageBack onClick={() => go('trainer')} title={t('program.title')} subtitle={t('program.clientProgramHint')} />
            <div className="day-tabs"><button className={`day-tab ${programDay === 0 ? 'is-selected' : ''}`} onClick={() => setProgramDay(0)}>{t('program.dayAShort')}</button><button className={`day-tab ${programDay === 1 ? 'is-selected' : ''}`} onClick={() => setProgramDay(1)}>{t('program.dayBShort')}</button><button className={`day-tab ${programDay === 2 ? 'is-selected' : ''}`} onClick={() => setProgramDay(2)}>{t('program.dayCShort')}</button></div>
            <div className="program-day-title">{t(['program.dayA', 'program.dayB', 'program.dayC'][programDay])}</div>
            <section className="surface program-table">
              <div className="program-table-head"><span>{t('program.exercise')}</span><span>{t('program.volume')}</span></div>
              {programRows.map((item) => <div className="program-table-row" key={item.id}>
                <strong>{item.name}</strong>
                <span>{item.sets} × {item.reps} · {item.weight} {t('common.kg')}</span>
                <div className="program-edit-grid"><label>{t('program.sets')}<input type="number" min={1} max={20} value={item.sets} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, sets: Math.max(1, Number(event.target.value)) } : row))} /></label><label>{t('program.reps')}<input type="number" min={1} max={100} value={item.reps} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, reps: Math.max(1, Number(event.target.value)) } : row))} /></label><label>{t('program.weight')}<input type="number" min={0} max={500} value={item.weight} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, weight: Math.max(0, Number(event.target.value)) } : row))} /></label></div><input className="program-comment" value={item.comment} aria-label={t('program.comment')} onChange={(event) => setProgramRows((rows) => rows.map((row) => row.id === item.id ? { ...row, comment: event.target.value } : row))} />
                {role === 'client' ? <button className="button button--dark button--wide client-set-button" onClick={() => recordSet(item.weight, item.reps, item.exerciseId)}>{t('common.recordSet')}</button> : <button className="remove-item" onClick={() => setProgramRows((rows) => rows.filter((row) => row.id !== item.id))}>{t('common.remove')}</button>}
              </div>)}
              {role !== 'client' && <button className="add-exercise-row" onClick={() => { setQuery(''); setPage('search') }}><Icon name="plus" size={17} /> {t('common.addToProgram')}</button>}
            </section>
            {role !== 'client' && <button className="button button--dark button--wide" onClick={saveProgram}>{t('common.save')}</button>}
            <p className="muted agent-disclaimer">{t('program.liveNotice')}</p>
          </>
        )}

        {page === 'history' && (
          <>
            <header className="page-heading"><h1>{t('history.title')}</h1><p className="muted lead">{t('history.lastMonth')}</p></header>
            <label className="history-exercise-select">{t('history.selectExercise')}<select value={historyExerciseId} onChange={(event) => setHistoryExerciseId(event.target.value)}>{catalogue.map((item) => <option key={item.id} value={item.id}>{item.name_ru}</option>)}</select></label>
            <div className="stats-grid">
              <section className="surface stat-card"><span>{t('history.records')}</span><strong>{visibleHistoryLogs.length ? Math.max(...visibleHistoryLogs.map((row) => row.weight_kg)).toFixed(1) : '—'} <small>{t('common.kg')}</small></strong><em>{t('history.best')}</em></section>
              <section className="surface stat-card"><span>{t('history.volume')}</span><strong>{(visibleHistoryLogs.reduce((sum, row) => sum + row.weight_kg * row.reps, 0) / 1000).toFixed(1)} <small>{t('history.tons')}</small></strong><em>{visibleHistoryLogs.length} {t('history.sets')}</em></section>
            </div>
            <section className="surface chart-card"><div className="chart-title"><div><h2>{t('history.exerciseLoad')}</h2><p className="muted">{t('history.chartHint')}</p></div><span className="chart-period">{t('history.fourWeeks')}</span></div><HistoryChart logs={visibleHistoryLogs} /><div className="chart-labels"><span>{t('history.week1')}</span><span>{t('history.week2')}</span><span>{t('history.week3')}</span><span>{t('history.week4')}</span></div></section>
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
            <section className="surface history-row"><div><strong>{t('history.sessions')}</strong><span>{t('history.recordedSets')}: {visibleHistoryLogs.length}</span></div><strong>{new Set(visibleHistoryLogs.map((row) => row.performed_at.slice(0, 10))).size}</strong></section>
          </>
        )}

        {page === 'install' && (
          <>
            <PageBack onClick={goBack} title={t('install.title')} />
            <section className="surface install-card"><div className="install-icon"><Icon name="plus" size={30} /></div><h2>{t('install.iphoneTitle')}</h2><ol><li>{t('install.iphone1')}</li><li>{t('install.iphone2')}</li><li>{t('install.iphone3')}</li></ol><p className="muted">{t('install.iphoneNote')}</p></section>
            <section className="surface install-card"><h2>{t('install.androidTitle')}</h2><p>{t('install.androidText')}</p></section>
            <section className="surface install-card"><h2>{t('install.aboutTitle')}</h2><p>{t('install.aboutText')}</p><p className="muted">{attribution.external_assets_used ? t('install.externalAttribution') : t('install.attribution')}</p>{attribution.assets.map((asset) => <p className="attribution-entry" key={asset.file}><strong>{asset.file}</strong><br />{t('install.author')}: {asset.author}<br />{t('install.license')}: {asset.license}{'source' in asset && asset.source ? <><br />{t('install.source')}: {asset.source}</> : null}</p>)}</section>
            <button className="button button--light button--wide" onClick={() => { syncOutbox().then((result) => { setPending(result.pending); notify(t('common.syncComplete')) }) }}>{t('common.syncNow')}</button>
          </>
        )}

        {page === 'atlas' && (
          <>
            <PageBack onClick={goBack} title={t('atlas.title')} />
            <Atlas3D selectedExercise={selectedRecord ?? undefined} onMuscleSelect={() => {}} />
            <AtlasAttribution />
          </>
        )}
      </main>

      {page !== 'recording' && <nav className="bottom-nav" aria-label={t('nav.aria')}>
        <NavButton active={page === 'today' || page === 'detail'} icon="home" label={t('nav.today')} onClick={() => go('today')} />
        <NavButton active={page === 'search'} icon="search" label={t('nav.search')} onClick={() => go('search')} />
        <NavButton active={page === 'agent'} icon="message" label={t('nav.agent')} onClick={() => go('agent')} />
        <NavButton active={page === 'trainer' || page === 'program'} icon="users" label={t(role === 'client' ? 'nav.coach' : 'nav.trainer')} onClick={() => go(role === 'client' ? 'program' : 'trainer')} />
        <NavButton active={page === 'history'} icon="chart" label={t('nav.history')} onClick={() => go('history')} />
        <NavButton active={page === 'atlas'} icon="users" label={t('nav.atlas')} onClick={() => go('atlas')} />
      </nav>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  )
}

function HistoryChart({ logs }: { logs: Array<{ exercise_id: string; weight_kg: number; reps: number; performed_at: string }> }) {
  const points = useMemo(() => {
    const values = logs.slice(-12).map((item) => item.weight_kg)
    if (values.length < 2) return 'M10 127 C45 120 55 115 83 108 S125 104 150 86 S205 82 230 65 S275 55 310 27'
    const min = Math.min(...values) - 3
    const max = Math.max(...values) + 3
    return values.map((value, index) => {
      const x = 10 + (300 * index) / (values.length - 1)
      const y = 145 - ((value - min) / Math.max(1, max - min)) * 115
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
    }).join(' ')
  }, [logs])
  return <svg className="progress-chart" viewBox="0 0 320 170" role="img" aria-label={t('history.exerciseLoad')}>
    <path d="M8 142H312M8 101H312M8 60H312M8 19H312" stroke="#e6e7e8" strokeWidth="1" />
    <path d={points} fill="none" stroke="#292b2e" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    <path d={`${points} L310 150 L10 150Z`} fill="url(#chart-fill)" />
    <defs><linearGradient id="chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#8d9298" stopOpacity=".22"/><stop offset="1" stopColor="#8d9298" stopOpacity="0"/></linearGradient></defs>
  </svg>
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