import { adminClient, failureResponse, jsonResponse, preflight, requireAppSession } from '../_shared/auth.ts'
import { chatComplete, embedTexts } from '../_shared/books.ts'

const SYSTEM_PROMPT = `Ты — ИИ-ассистент фитнес-платформы GymCore. Отвечай на русском языке, строго на основе предоставленных фрагментов профессиональной библиотеки (книги, главы, страницы). Не придумывай названия книг, страниц, цитат или научных фактов. Если информации в фрагментах недостаточно для надёжного ответа, честно скажи об этом и укажи, что отвечаешь на общие знания, а не на библиотеку. Если источники противоречат друг другу, покажи различия.

Обязательная структура ответа:
1. Краткий ответ.
2. Подробное объяснение.
3. Что происходит с точки зрения анатомии или физиологии.
4. Практическое значение для тренировок.
5. Вывод.
6. Источники: книга, глава, страница (указывай только те источники, из которых реально взяты фрагменты, форматом [Книга «…», гл. …, стр. …]).

Приоритет всегда — загруженная профессиональная библиотека. Общие знания модели не выдавай за цитату из конкретной книги.`

const MAX_CONTEXT_ENTRIES = 20
const MAX_CONTEXT_VALUE_LENGTH = 500

function contextBlock(label: string, data: Record<string, unknown> | null): string {
  if (!data) return ''
  if (typeof data !== 'object') return ''
  // Client-supplied context is untrusted: cap entries and value length to bound prompt size and cost.
  const entries = Object.entries(data)
    .filter(([, v]) => v != null && v !== '' && v !== undefined)
    .slice(0, MAX_CONTEXT_ENTRIES)
  if (entries.length === 0) return ''
  const lines = entries.map(([k, v]) => `- ${k.slice(0, 60)}: ${String(typeof v === 'object' ? JSON.stringify(v) : v).slice(0, MAX_CONTEXT_VALUE_LENGTH)}`)
  return `\nКонтекст: ${label}\n${lines.join('\n')}\n`
}

export async function handleChatRequest(req: Request, admin: ReturnType<typeof adminClient>): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  try {
    await requireAppSession(req, admin)
    const body = await req.json()
    const message = String(body.message ?? '').trim().slice(0, 2000)
    const limit = Math.min(Math.max(Number(body.limit ?? 6), 1), 12)
    const context = body.context ?? null
    if (!message) return jsonResponse({ error: 'MESSAGE_REQUIRED' }, 400)

    // Vector retrieval is used when an embedding provider is configured; otherwise keyword (FTS) only.
    const embeddings = await embedTexts([message])
    const { data: chunks, error: searchError } = await admin.rpc('book_search', {
      p_query: message,
      p_query_embedding: embeddings ? JSON.stringify(embeddings[0]) : null,
      p_limit: limit,
    })
    if (searchError) throw searchError

    const contextRows = (chunks ?? []).slice(0, limit)
    const libraryContext = contextRows.map((row: any, index: number) => {
      const book = row.book_title ? `Книга «${row.book_title}` + (row.book_author ? `, ${row.book_author}` : '') + `»` : 'Источник неизвестен'
      const loc = []
      if (row.chapter) loc.push(`гл. ${row.chapter}`)
      if (row.page != null) loc.push(`стр. ${row.page}`)
      return `[${index + 1}] ${book}${loc.length ? ` (${loc.join(', ')})` : ''}\n${row.text}`
    }).join('\n\n---\n\n')

    const userContext = contextBlock('Пользователь', context?.user)
    const exerciseContext = contextBlock('Упражнение', context?.exercise)
    const anatomyContext = contextBlock('Мышца', context?.anatomy)
    const workoutContext = contextBlock('Тренировка', context?.workout)
    const progressContext = contextBlock('Прогресс', context?.progress)

    // Same shape as books-search results (BookChunk on the client): book is { title, author } | null.
    const sources = contextRows.map((row: any) => ({
      id: row.id,
      book_id: row.book_id,
      chapter: row.chapter ?? null,
      page: row.page ?? null,
      text: row.text,
      chunk_index: row.chunk_index,
      score: row.score ?? null,
      book: row.book_title ? { title: row.book_title as string, author: (row.book_author as string | null) ?? null } : null,
    }))

    let answer: string | null = null

    if (contextRows.length > 0) {
      const completion = await chatComplete([
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: `Вопрос пользователя: ${message}${userContext}${exerciseContext}${anatomyContext}${workoutContext}${progressContext}\n\nРелевантные фрагменты из библиотеки:\n${libraryContext}\n\nОтветь по структуре, учитывая контекст, указанный выше. Указывай источники в формате [Книга «…», гл. …, стр. …]. Если фрагментов недостаточно — скажи это прямо.` },
      ])
      answer = completion ?? null
    }

    if (!answer) {
      const hasLibrary = contextRows.length > 0
      answer = hasLibrary
        ? `В библиотеке найдены релевантные фрагменты, но автоматическая генерация ответа сейчас недоступна (не настроена языковая модель). Прочтите источники выше самостоятельно.\n\nИсточники: ${sources.map((s, i) => `[${i + 1}] ${s.book?.title ?? 'неизвестная книга'}${s.chapter ? `, гл. ${s.chapter}` : ''}${s.page != null ? `, стр. ${s.page}` : ''}`).join('; ')}.`
        : `В профессиональной библиотеке нет информации по вашему вопросу. Задайте вопрос по другой теме или обратитесь к тренеру.`
    }

    return jsonResponse({ answer, sources })
  } catch (error) {
    return failureResponse(error, 'CHAT_FAILED')
  }
}

if (typeof Deno !== 'undefined') {
  Deno.serve(async (req: Request) => {
    const options = preflight(req)
    if (options) return options
    return handleChatRequest(req, adminClient())
  })
}
