import { adminClient, failureResponse, jsonResponse, preflight, requireAppSession } from '../_shared/auth.ts'
import { embedTexts } from '../_shared/books.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  const admin = adminClient()
  try {
    const session = await requireAppSession(req, admin)
    const body = await req.json()
    const query = String(body.query ?? '').trim().slice(0, 500)
    const limit = Math.min(Math.max(Number(body.limit ?? 8), 1), 25)
    if (!query) return jsonResponse({ error: 'QUERY_REQUIRED' }, 400)

    const embeddings = await embedTexts([query])
    const { data, error } = await admin.rpc('book_search', {
      p_query: query,
      p_query_embedding: embeddings ? JSON.stringify(embeddings[0]) : null,
      p_limit: limit,
    })
    if (error) throw error

    const ids = (data ?? []).map((row: { book_id: string }) => row.book_id).filter((id, index, self) => self.indexOf(id) === index)
    let books: Record<string, { title: string; author: string | null }> = {}
    if (ids.length) {
      const { data: bookRows } = await admin.from('books').select('id,title,author').in('id', ids)
      for (const row of bookRows ?? []) books[row.id] = { title: row.title, author: row.author ?? null }
    }

    const results = (data ?? []).map((row: any) => ({
      id: row.id,
      book_id: row.book_id,
      chapter: row.chapter ?? null,
      page: row.page ?? null,
      text: row.text,
      chunk_index: row.chunk_index,
      score: row.score ?? null,
      book: books[row.book_id] ?? null,
    }))

    return jsonResponse({ results, count: results.length })
  } catch (error) {
    return failureResponse(error, 'SEARCH_FAILED')
  }
})
