import { adminClient, jsonResponse, preflight, requireRole, logAdminAction } from '../_shared/auth.ts'
import { processBook } from '../_shared/process-book.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  const admin = adminClient()
  try {
    const session = await requireRole(req, ['owner'], admin)
    const body = await req.json()
    const bookId = String(body.bookId ?? '')
    if (!bookId) return jsonResponse({ error: 'BOOK_ID_REQUIRED' }, 400)

    const result = await processBook(admin, bookId, session.userId)
    await logAdminAction(admin, session.userId, 'BOOK_INDEXED', null, { book_id: bookId, chunks: result.chunk_count, pages: result.page_count, embeddings: result.embeddings })
    return jsonResponse({ ok: true, ...result })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PROCESS_FAILED'
    if (message.startsWith('AUTH')) return jsonResponse({ error: message }, 401)
    return jsonResponse({ error: message }, 400)
  }
})
