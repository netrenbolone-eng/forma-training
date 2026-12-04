import { z } from 'zod'
import { supabase } from './supabase'
import exercises from '../data/exercises.json'
import muscles from '../anatomy/muscles.json'

export const AgentCardSchema = z.object({
  exerciseId: z.string(),
  nameRu: z.string(),
  nameLatin: z.string(),
  primary: z.array(z.string()),
  synergists: z.array(z.string()),
  antagonists: z.array(z.string()),
}).strict()

export type AgentCard = z.infer<typeof AgentCardSchema>
export type ExerciseRecord = (typeof exercises)[number] & {
  media_type?: 'atlas' | 'image' | 'video' | null
  media_url?: string | null
  video_url?: string | null
}

const QUERY_STOPWORDS = new Set([
  'как', 'делать', 'выполнять', 'правильно', 'покажи', 'объясни', 'техника', 'технику',
  'какие', 'какая', 'какой', 'что', 'это', 'такое', 'мышцы', 'мышца', 'работают', 'работает',
  'задействованы', 'задействует', 'при', 'во', 'в', 'на', 'для', 'упражнение', 'упражнения',
  'упражнении', 'название', 'мне', 'пожалуйста', 'расскажи', 'про', 'об', 'этого', 'этой',
])

export function extractExerciseQuery(query: string): string {
  return normalize(query).split(' ').filter((term) => term && !QUERY_STOPWORDS.has(term)).join(' ')
}

export function findExercise(query: string): ExerciseRecord | null {
  const normalized = normalize(query)
  if (!normalized) return null
  const compactQuery = extractExerciseQuery(normalized) || normalized
  const terms = compactQuery.split(' ').filter(Boolean).map(stemToken)
  const candidates = exercises.map((exercise) => {
    const fields = [exercise.name_ru, exercise.name_latin, ...exercise.aliases].map(normalize)
    const score = fields.reduce((best, field) => {
      const fieldTerms = field.split(' ').filter(Boolean).map(stemToken)
      const fieldStemmed = fieldTerms.join(' ')
      const queryStemmed = terms.join(' ')
      if (field === normalized || field === compactQuery || fieldStemmed === queryStemmed) return Math.max(best, 100)
      if (fieldStemmed.includes(queryStemmed) || queryStemmed.includes(fieldStemmed)) return Math.max(best, 90)
      const matched = terms.filter((term) => fieldTerms.some((fieldTerm) => fieldTerm.includes(term) || term.includes(fieldTerm))).length
      return Math.max(best, terms.length ? Math.round((matched / terms.length) * 80) : 0)
    }, 0)
    return { exercise, score }
  }).sort((a, b) => b.score - a.score)
  return candidates[0]?.score && candidates[0].score >= 60 ? candidates[0].exercise as ExerciseRecord : null
}

export function buildAgentCard(exercise: ExerciseRecord): AgentCard {
  const allowed = new Set(muscles.map((muscle) => muscle.id))
  return AgentCardSchema.parse({
    exerciseId: exercise.id,
    nameRu: exercise.name_ru,
    nameLatin: exercise.name_latin,
    primary: exercise.primary.filter((id) => allowed.has(id)),
    synergists: exercise.synergists.filter((id) => allowed.has(id)),
    antagonists: exercise.antagonists.filter((id) => allowed.has(id)),
  })
}

export async function matchUnknownExercise(query: string, exerciseCatalog: ExerciseRecord[] = exercises): Promise<AgentCard | null> {
  if (!supabase) return null
  const { data, error } = await supabase.functions.invoke('agent-match', { body: { query } })
  if (error) throw error
  const parsed = AgentCardSchema.safeParse(data)
  if (!parsed.success) throw new Error('agent.invalidResponse')
  const local = exerciseCatalog.find((exercise) => exercise.id === parsed.data.exerciseId)
  return local ? buildAgentCard(local as ExerciseRecord) : null
}

export function getMuscleNames(ids: string[]): string[] {
  return ids.map((id) => muscles.find((muscle) => muscle.id === id)?.name_ru).filter((name): name is string => Boolean(name))
}

export function getMuscleDetails(ids: string[]) {
  return ids.map((id) => muscles.find((muscle) => muscle.id === id)).filter((muscle): muscle is (typeof muscles)[number] => Boolean(muscle))
}

function normalize(value: string): string {
  return value.toLocaleLowerCase('ru-RU').replace(/[ё]/g, 'е').replace(/[^a-zа-я0-9 ]/gi, ' ').replace(/\s+/g, ' ').trim()
}

function stemToken(token: string): string {
  if (token.length < 4 || /^[a-z0-9]+$/i.test(token)) return token
  return token.replace(/(иями|ями|ами|ого|ему|ому|ыми|ими|его|ее|ая|яя|ое|ые|ие|ых|их|ой|ей|ам|ям|ом|ем|ах|ях|ов|ев|а|я|ы|и|у|ю|е)$/i, '') || token
}
