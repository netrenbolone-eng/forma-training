import { adminClient, jsonResponse, preflight, requireRole, logAdminAction } from '../_shared/auth.ts'

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  const admin = adminClient()
  try {
    const session = await requireRole(req, ['owner'], admin)

    if (req.method === 'DELETE') {
      const body = await req.json()
      const bookId = String(body.bookId ?? '')
      if (!bookId) return jsonResponse({ error: 'BOOK_ID_REQUIRED' }, 400)
      const { data: book } = await admin.from('books').select('id,file_path,title,uploaded_by').eq('id', bookId).maybeSingle()
      if (!book) return jsonResponse({ error: 'BOOK_NOT_FOUND' }, 404)
      if (book.uploaded_by !== session.userId) return jsonResponse({ error: 'FORBIDDEN' }, 403)
      await admin.from('books').update({ status: 'deleting', updated_at: new Date().toISOString() }).eq('id', bookId)
      try { await admin.storage.from('books').remove([book.file_path]) } catch { /* best effort */ }
      const { error } = await admin.from('books').delete().eq('id', bookId)
      if (error) throw error
      await logAdminAction(admin, session.userId, 'BOOK_DELETE', null, { book_id: bookId, title: book.title })
      return jsonResponse({ ok: true })
    }

    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'DELETE_FAILED'
    if (message.startsWith('AUTH')) return jsonResponse({ error: message }, 401)
    return jsonResponse({ error: message }, 400)
  }
})
