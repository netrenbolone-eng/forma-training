import { adminClient, jsonResponse, preflight, requireAppSession, requireRole, logAdminAction } from '../_shared/auth.ts'

const ACCEPTED_MIMES = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword', 'text/plain']
const ACCEPTED_EXTS = ['.pdf', '.docx', '.doc', '.txt']

Deno.serve(async (req) => {
  const options = preflight(req)
  if (options) return options
  const admin = adminClient()
  try {
    if (req.method === 'GET') {
      const session = await requireAppSession(req, admin)
      const q = new URL(req.url).searchParams
      const limit = Math.min(Math.max(Number(q.get('limit') ?? '20'), 1), 100)
      const offset = Math.max(Number(q.get('offset') ?? '0'), 0)
      const { data, error, count } = await admin
        .from('books')
        .select('id,title,author,file_name,file_size,mime_type,status,error_text,chunk_count,page_count,created_at,updated_at')
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1)
      if (error) throw error
      return jsonResponse({ books: data ?? [], count: count ?? 0, limit, offset })
    }

    if (req.method === 'POST') {
      const session = await requireRole(req, ['owner'], admin)
      const contentType = req.headers.get('content-type') ?? ''
      if (contentType.startsWith('multipart/form-data')) {
        const formData = await req.formData()
        const file = formData.get('file')
        const title = String(formData.get('title') ?? '').trim()
        const author = String(formData.get('author') ?? '').trim() || null
        if (!(file instanceof File) || !file.size) return jsonResponse({ error: 'FILE_REQUIRED' }, 400)
        if (!title) return jsonResponse({ error: 'TITLE_REQUIRED' }, 400)
        const ext = file.name.toLowerCase().slice(file.name.lastIndexOf('.'))
        if (!ACCEPTED_EXTS.includes(ext)) return jsonResponse({ error: 'UNSUPPORTED_FILE_TYPE' }, 400)
        if (file.type && !ACCEPTED_MIMES.includes(file.type)) return jsonResponse({ error: 'UNSUPPORTED_FILE_TYPE' }, 400)
        const maxSize = 50 * 1024 * 1024
        if (file.size > maxSize) return jsonResponse({ error: 'FILE_TOO_LARGE' }, 400)

        const buffer = new Uint8Array(await file.arrayBuffer())
        const filePath = `books/${session.userId}/${crypto.randomUUID()}${ext}`
        const { error: uploadError } = await admin.storage.from('books').upload(filePath, buffer, { contentType: file.type || 'application/octet-stream', cacheControl: '3600' })
        if (uploadError) throw uploadError

        const { data: book, error: insertError } = await admin.from('books').insert({
          title,
          author,
          file_name: file.name,
          file_path: filePath,
          file_size: file.size,
          mime_type: file.type || 'application/octet-stream',
          status: 'uploading',
          uploaded_by: session.userId,
        }).select('id').single()
        if (insertError || !book) throw insertError ?? new Error('BOOK_INSERT_FAILED')

        await logAdminAction(admin, session.userId, 'BOOK_UPLOAD', null, { book_id: book.id, file_name: file.name, mime_type: file.type })
        return jsonResponse({ id: book.id, status: 'uploading' })
      }

      const body = await req.json()
      const action = String(body.action ?? '')
      if (action === 'list') {
        const q = new URL(req.url).searchParams
        const limit = Math.min(Math.max(Number(q.get('limit') ?? '20'), 1), 100)
        const offset = Math.max(Number(q.get('offset') ?? '0'), 0)
        const { data, error, count } = await admin
          .from('books')
          .select('id,title,author,file_name,file_size,mime_type,status,error_text,chunk_count,page_count,created_at,updated_at')
          .order('created_at', { ascending: false })
          .range(offset, offset + limit - 1)
        if (error) throw error
        return jsonResponse({ books: data ?? [], count: count ?? 0, limit, offset })
      }
      return jsonResponse({ error: 'UNKNOWN_ACTION' }, 400)
    }

    return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'BOOKS_FAILED'
    if (message.startsWith('AUTH')) return jsonResponse({ error: message }, 401)
    return jsonResponse({ error: message }, 400)
  }
})
