import { useCallback, useEffect, useRef, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { listBooks, uploadBook, deleteBook, processBook, reindexBook, type Book } from '../../lib/ai'

type PageProps = { go: (page: string) => void }

export function AdminBooksPage({ go }: PageProps) {
  const [books, setBooks] = useState<Book[]>([])
  const [loading, setLoading] = useState(false)
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try { setBooks(await listBooks()) } catch { setBooks([]) } finally { setLoading(false) }
  }, [])

  useEffect(() => { void load() }, [load])

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!file || !title.trim()) return
    setUploading(true)
    try {
      await uploadBook(file, title.trim(), author.trim() || undefined)
      setTitle('')
      setAuthor('')
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      void load()
    } catch {
      // error
    } finally { setUploading(false) }
  }

  const statusLabel = (s: string) => ({ uploading: t('book.statusUploading'), processing: t('book.statusProcessing'), indexed: t('book.statusIndexed'), failed: t('book.statusFailed') }[s] ?? s)

  return (
    <div className="surface admin-books">
      <PageBack onClick={() => go('profile')} title={t('nav.books')} />
      <h1>{t('admin.booksTitle')}</h1>
      <p className="muted lead">{t('admin.booksSubtitle')}</p>
      <form onSubmit={handleUpload} className="upload-form">
        <input className="program-comment" value={title} placeholder={t('admin.bookTitle')} onChange={(e) => setTitle(e.target.value)} />
        <input className="program-comment" value={author} placeholder={t('admin.bookAuthor')} onChange={(e) => setAuthor(e.target.value)} />
        <input type="file" accept=".pdf,.docx,.doc,.txt" ref={fileInput} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <button className="button button--dark button--wide" disabled={uploading || !file || !title}>{uploading ? t('common.loading') : t('admin.upload')}</button>
      </form>
      <section className="surface book-list">
        {loading ? <div className="empty-state">{t('common.loading')}</div> : null}
        {books.length === 0 && !loading && <div className="empty-state">{t('admin.noBooks')}</div>}
        {books.map((book) => (
          <div className="book-row" key={book.id}>
            <div>
              <strong>{book.title}</strong>{book.author ? <span className="muted"> · {book.author}</span> : null}
              <div className="muted">{book.file_name} · {statusLabel(book.status)}{book.error_text ? ` — ${book.error_text}` : ''}</div>
            </div>
            <div className="button-pair">
              {(book.status === 'failed' || book.status === 'uploading') && (
                <button className="button button--light" onClick={() => { void processBook(book.id).then(() => void load()) }}>{t('admin.process')}</button>
              )}
              {book.status === 'indexed' && (
                <button className="button button--light" onClick={() => { void reindexBook(book.id).then(() => void load()) }}>{t('admin.reindex')}</button>
              )}
              <button className="button button--light" onClick={() => { if (confirm(t('admin.deleteConfirm'))) { void deleteBook(book.id).then(() => void load()) } }}>{t('admin.delete')}</button>
            </div>
          </div>
        ))}
      </section>
      <p className="muted agent-disclaimer">{t('admin.booksNote')}</p>
    </div>
  )
}
