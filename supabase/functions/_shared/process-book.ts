import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4'
import { extractPdf, extractDocx, decodeText, chunkText, embedTexts } from '../_shared/books.ts'

export async function processBook(admin: SupabaseClient, bookId: string, actorUserId: string): Promise<{ ok: boolean; chunk_count: number; page_count: number; embeddings: string }> {
  const { data: book, error: bookError } = await admin.from('books').select('id,title,author,file_path,mime_type,status,uploaded_by').eq('id', bookId).maybeSingle()
  if (bookError || !book) throw new Error('BOOK_NOT_FOUND')
  if (book.uploaded_by !== actorUserId) throw new Error('FORBIDDEN')

  await admin.from('books').update({ status: 'processing', error_text: null, updated_at: new Date().toISOString() }).eq('id', bookId)

  let buffer: Uint8Array
  try {
    const { data, error } = await admin.storage.from('books').download(book.file_path)
    if (error || !data) throw new Error('STORAGE_DOWNLOAD_FAILED')
    buffer = new Uint8Array(await data.arrayBuffer())
  } catch (error) {
    await admin.from('books').update({ status: 'failed', error_text: String(error instanceof Error ? error.message : error), updated_at: new Date().toISOString() }).eq('id', bookId)
    throw new Error('DOWNLOAD_FAILED')
  }

  let extracted: { text: string; pages: Array<{ page: number; text: string }> }
  try {
    const name = book.file_name.toLowerCase()
    if (name.endsWith('.pdf')) extracted = await extractPdf(buffer)
    else if (name.endsWith('.docx') || name.endsWith('.doc')) extracted = await extractDocx(buffer)
    else if (name.endsWith('.txt')) { const text = await decodeText(buffer); extracted = { text, pages: [{ page: 1, text }] } }
    else throw new Error('UNSUPPORTED_FORMAT')
  } catch (error) {
    await admin.from('books').update({ status: 'failed', error_text: String(error instanceof Error ? error.message : error), updated_at: new Date().toISOString() }).eq('id', bookId)
    throw new Error('EXTRACT_FAILED')
  }

  let chapter = null
  let chunkIndex = 0
  const headings = /^(глава|chapter|part|часть)\s+/i
  const rows: Array<Record<string, unknown>> = []

  for (const page of extracted.pages) {
    for (const line of (page.text || '').split(/\n/)) {
      if (headings.test(line.trim()) && line.trim().length < 80) chapter = line.trim()
    }
    for (const chunk of chunkText(page.text || '')) {
      rows.push({
        book_id: bookId,
        chapter,
        page: page.page,
        text: chunk.text,
        chunk_index: chunkIndex++,
        token_count: Math.ceil(chunk.text.length / 4),
      })
    }
  }

  if (rows.length === 0) {
    await admin.from('books').update({ status: 'failed', error_text: 'Нет извлекаемого текста', updated_at: new Date().toISOString() }).eq('id', bookId)
    throw new Error('NO_TEXT_EXTRACTED')
  }

  await admin.from('book_chunks').delete().eq('book_id', bookId)

  const embeddings = await embedTexts(rows.map((r) => r.text as string))
  for (let i = 0; i < rows.length; i++) {
    if (embeddings) rows[i].embedding = embeddings[i]
  }

  const { error: insertError } = await admin.from('book_chunks').insert(rows)
  if (insertError) throw insertError

  await admin.from('books').update({ status: 'indexed', chunk_count: rows.length, page_count: extracted.pages.length, updated_at: new Date().toISOString() }).eq('id', bookId)
  return { ok: true, chunk_count: rows.length, page_count: extracted.pages.length, embeddings: embeddings ? 'yes' : 'no' }
}
