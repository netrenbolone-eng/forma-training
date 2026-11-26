import { adminClient, jsonResponse, preflight, requireAppSession, sha256 } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    const admin = adminClient()
    const session = await requireAppSession(req, admin)
    const body = await req.json()
    const query = String(body.query ?? '').trim().slice(0, 180)
    if (query.length < 2) return jsonResponse({ error: 'QUERY_TOO_SHORT' }, 400)
    const normalized = query.toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim()
    const hash = await sha256(normalized)
    const { data: cached } = await admin.from('agent_cache').select('exercise_id').eq('query_hash', hash).maybeSingle()
    const { data: allExercises, error: exercisesError } = await admin.from('exercises').select('id,name_ru,name_latin,primary_muscles,synergists,antagonists').limit(120)
    if (exercisesError || !allExercises?.length) return jsonResponse({ error: 'EXERCISE_CATALOG_EMPTY' }, 503)
    const candidates = allExercises as ExerciseRow[]
    let exerciseId = cached?.exercise_id as string | undefined
    let provider = 'cache'
    if (!exerciseId) {
      const selectedProvider = (Deno.env.get('AGENT_PROVIDER') ?? '').toLowerCase()
      const result = selectedProvider === 'gemini'
        ? await chooseWithGemini(query, candidates)
        : selectedProvider === 'groq'
          ? await chooseWithGroq(query, candidates)
          : null
      if (!result) return jsonResponse({ error: 'AGENT_PROVIDER_NOT_CONFIGURED' }, 503)
      if (!candidates.some((candidate) => candidate.id === result.exerciseId)) return jsonResponse({ error: 'INVALID_EXERCISE_MATCH' }, 422)
      exerciseId = result.exerciseId
      provider = selectedProvider
      await admin.from('agent_cache').upsert({ query_hash: hash, normalized_query: normalized, exercise_id: exerciseId, provider })
    }
    const exercise = candidates.find((row) => row.id === exerciseId)
    if (!exercise) return jsonResponse({ error: 'EXERCISE_NOT_FOUND' }, 404)
    const ids = [...exercise.primary_muscles, ...exercise.synergists, ...exercise.antagonists]
    const { data: references } = await admin.from('muscles').select('id').in('id', ids)
    const allowed = new Set((references ?? []).map((row) => row.id))
    return jsonResponse({
      exerciseId: exercise.id,
      nameRu: exercise.name_ru,
      nameLatin: exercise.name_latin,
      primary: exercise.primary_muscles.filter((id) => allowed.has(id)),
      synergists: exercise.synergists.filter((id) => allowed.has(id)),
      antagonists: exercise.antagonists.filter((id) => allowed.has(id)),
    })
  } catch (error) {
    return jsonResponse({ error: error instanceof Error ? error.message : 'AGENT_MATCH_FAILED' }, 422)
  }
})

const ProviderChoice = z.object({ exerciseId: z.string().min(3).max(24) }).strict()

type ExerciseRow = {
  id: string
  name_ru: string
  name_latin: string
  primary_muscles: string[]
  synergists: string[]
  antagonists: string[]
}

async function chooseWithGemini(query: string, candidates: ExerciseRow[]) {
  const key = Deno.env.get('GEMINI_API_KEY')
  const model = Deno.env.get('GEMINI_MODEL')
  if (!key || !model) throw new Error('GEMINI_NOT_CONFIGURED')
  const ids = candidates.map((row) => row.id)
  const list = candidates.map((row) => `${row.id}: ${row.name_ru} / ${row.name_latin}`).join('\n')
  const prompt = `Сопоставь запрос с одним упражнением из списка. Не придумывай id. Верни только JSON с единственным полем exerciseId.\nЗапрос: ${query}\nСписок:\n${list}`
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { exerciseId: { type: 'STRING', enum: ids } }, required: ['exerciseId'] } },
    }),
  })
  if (!response.ok) throw new Error(`GEMINI_HTTP_${response.status}`)
  const payload = await response.json()
  const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text
  return ProviderChoice.parse(JSON.parse(text))
}

async function chooseWithGroq(query: string, candidates: ExerciseRow[]) {
  const key = Deno.env.get('GROQ_API_KEY')
  const model = Deno.env.get('GROQ_MODEL')
  if (!key || !model) throw new Error('GROQ_NOT_CONFIGURED')
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: `Выбери ближайшее упражнение строго из списка и верни JSON с единственным полем exerciseId. Никаких других полей. Допустимые ID: ${candidates.map((row) => row.id).join(', ')}` },
        { role: 'user', content: query },
      ],
    }),
  })
  if (!response.ok) throw new Error(`GROQ_HTTP_${response.status}`)
  const payload = await response.json()
  return ProviderChoice.parse(JSON.parse(payload?.choices?.[0]?.message?.content ?? '{}'))
}

import { z } from 'https://esm.sh/zod@3.25.76'
import { adminClient, jsonResponse, preflight, requireAppSession, sha256 } from '../_shared/auth.ts'

const ProviderChoice = z.object({ exerciseId: z.string().min(3).max(24) }).strict()

type ExerciseRow = {
  id: string
  name_ru: string
  name_latin: string
  primary_muscles: string[]
  synergists: string[]
  antagonists: string[]
}

async function chooseWithGemini(query: string, candidates: ExerciseRow[]) {
  const key = Deno.env.get('GEMINI_API_KEY')
  const model = Deno.env.get('GEMINI_MODEL')
  if (!key || !model) throw new Error('GEMINI_NOT_CONFIGURED')
  const ids = candidates.map((row) => row.id)
  const list = candidates.map((row) => `${row.id}: ${row.name_ru} / ${row.name_latin}`).join('\n')
  const prompt = `Сопоставь запрос с одним упражнением из списка. Не придумывай id. Верни только JSON с единственным полем exerciseId.\nЗапрос: ${query}\nСписок:\n${list}`
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { exerciseId: { type: 'STRING', enum: ids } }, required: ['exerciseId'] } },
    }),
  })
  if (!response.ok) throw new Error(`GEMINI_HTTP_${response.status}`)
  const payload = await response.json()
  const text = payload?.candidates?.[0]?.content?.parts?.[0]?.text
  return ProviderChoice.parse(JSON.parse(text))
}

async function chooseWithGroq(query: string, candidates: ExerciseRow[]) {
  const key = Deno.env.get('GROQ_API_KEY')
  const model = Deno.env.get('GROQ_MODEL')
  if (!key || !model) throw new Error('GROQ_NOT_CONFIGURED')
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: `Выбери ближайшее упражнение строго из списка и верни JSON с единственным полем exerciseId. Никаких других полей. Допустимые ID: ${candidates.map((row) => row.id).join(', ')}` },
        { role: 'user', content: query },
      ],
    }),
  })
  if (!response.ok) throw new Error(`GROQ_HTTP_${response.status}`)
  const payload = await response.json()
  return ProviderChoice.parse(JSON.parse(payload?.choices?.[0]?.message?.content ?? '{}'))
}