import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase, supabaseConfigured } from '../lib/supabase'
import { t } from '../i18n'

type PublicComment = {
  id: string
  authorName: string
  text: string
  createdAt: string
}

type PublicCommentsProps = {
  token: string
  comments: PublicComment[]
}

export function PublicComments({ token, comments }: PublicCommentsProps) {
  const [localComments, setLocalComments] = useState<PublicComment[]>(comments)
  const [authorName, setAuthorName] = useState('')
  const [text, setText] = useState('')
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const mounted = useRef(true)

  useEffect(() => {
    setLocalComments(comments)
    return () => { mounted.current = false }
  }, [comments])

  const postComment = useCallback(async (event: React.FormEvent) => {
    event.preventDefault()
    if (!supabaseConfigured || !supabase) {
      setError(t('access.backendMissing'))
      return
    }
    if (!authorName.trim() || !text.trim()) {
      setError(t('public.commentFillFields'))
      return
    }
    setPosting(true)
    setError('')
    try {
      const { data, error: err } = await supabase.functions.invoke('public-comment', {
        body: { token, authorName: authorName.trim(), text: text.trim() },
      })
      if (err) throw new Error(String((err as { message?: string }).message || 'COMMENT_FAILED'))
      if (!mounted.current) return
      setLocalComments((current) => [...current, { id: data.id, authorName: data.authorName, text: data.text, createdAt: data.createdAt }])
      setText('')
      setSuccess(true)
      setTimeout(() => setSuccess(false), 3000)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('public.commentError'))
    } finally {
      setPosting(false)
    }
  }, [token, authorName, text])

  return (
    <section className="surface public-comments">
      <h3>{t('public.commentsTitle')}</h3>
      {success && <p className="muted" role="status">{t('public.commentPosted')}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {localComments.length === 0 && <p className="muted">{t('public.noComments')}</p>}
      {localComments.map((comment) => (
        <div className="public-comment" key={comment.id}>
          <div className="public-comment-head">
            <strong>{comment.authorName}</strong>
            <span className="muted">{new Date(comment.createdAt).toLocaleString('ru-RU')}</span>
          </div>
          <p>{comment.text}</p>
        </div>
      ))}
      <form onSubmit={postComment} className="public-comment-form">
        <input
          className="program-comment"
          value={authorName}
          onChange={(event) => setAuthorName(event.target.value)}
          placeholder={t('public.authorNamePlaceholder')}
          aria-label={t('public.authorName')}
        />
        <textarea
          className="program-comment"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={t('public.commentPlaceholder')}
          aria-label={t('public.comment')}
          rows={3}
        />
        {error && <p className="error-text" role="alert">{error}</p>}
        <button className="button button--dark button--wide" type="submit" disabled={posting}>
          {posting ? t('common.loading') : t('public.postComment')}
        </button>
      </form>
    </section>
  )
}
