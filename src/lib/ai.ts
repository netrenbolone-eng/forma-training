import { supabase, supabaseConfigured } from './supabase'

export type Book = {
  id: string
  title: string
  author: string | null
  file_name: string
  file_size: number | null
  mime_type: string
  status: string
  error_text: string | null
  chunk_count: number
  page_count: number | null
  created_at: string
  updated_at: string
}

export type BookChunk = {
  id: string
  book_id: string
  chapter: string | null
  page: number | null
  text: string
  chunk_index: number
  score: number | null
  book: { title: string; author: string | null } | null
}

export type AiContext = {
  user?: Record<string, unknown>
  exercise?: Record<string, unknown>
  anatomy?: Record<string, unknown>
  workout?: Record<string, unknown>
  progress?: Record<string, unknown>
}

export type AiAnswer = { answer: string; sources: BookChunk[] }

class BackendError extends Error {
  constructor(public code: string, message: string) {
    super(message)
    this.name = 'BackendError'
  }
}

async function invoke<T>(name: string, body: any): Promise<T> {
  if (!supabaseConfigured || !supabase) throw new BackendError('backendMissing', 'Бэкенд не настроен')
  const { data, error } = await supabase.functions.invoke<T>(name, { body })
  if (error) throw new BackendError(String((error as any).code) || 'ERROR', String((error as any).message))
  return data as T
}

export async function listBooks(): Promise<Book[]> {
  const result = await invoke<{ books: Book[] }>('books', { action: 'list' })
  return result?.books ?? []
}

export async function uploadBook(file: File, title: string, author?: string): Promise<{ id: string; status: string }> {
  if (!supabase) throw new BackendError('backendMissing', 'Бэкенд не настроен')
  const formData = new FormData()
  formData.append('file', file)
  formData.append('title', title)
  if (author) formData.append('author', author)
  const { data, error } = await supabase.functions.invoke<{ id: string; status: string }>('books', { body: formData })
  if (error) throw new BackendError(String((error as any).code) || 'ERROR', String((error as any).message))
  return data as { id: string; status: string }
}

export async function deleteBook(bookId: string): Promise<void> {
  await invoke<{ ok: boolean }>('books-delete', { bookId })
}

export async function processBook(bookId: string): Promise<{ chunk_count: number; page_count: number; embeddings: string }> {
  return invoke<{ chunk_count: number; page_count: number; embeddings: string }>('books-process', { bookId })
}

export async function reindexBook(bookId: string): Promise<{ chunk_count: number; page_count: number; embeddings: string }> {
  return invoke<{ chunk_count: number; page_count: number; embeddings: string }>('books-reindex', { bookId })
}

export async function searchBooks(query: string, limit?: number): Promise<BookChunk[]> {
  const result = await invoke<{ results: BookChunk[] }>('books-search', { query, limit })
  return result?.results ?? []
}

export async function askAi(message: string, limit?: number, context?: AiContext): Promise<AiAnswer> {
  const result = await invoke<{ answer: string; sources: BookChunk[] }>('books-chat', { message, limit, context })
  return { answer: result?.answer ?? '', sources: result?.sources ?? [] }
}

export function isConfigured(): boolean {
  return Boolean(supabaseConfigured)
}
