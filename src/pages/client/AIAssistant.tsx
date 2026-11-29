import { useCallback, useEffect, useRef, useState } from 'react'
import { PageBack } from '../../components/PageBack'
import { t } from '../../i18n'
import { askAi, isConfigured, type BookChunk, type AiAnswer, type AiContext } from '../../lib/ai'

type ChatMessage = { id: number; from: 'user' | 'assistant'; text: string; sources?: BookChunk[] }

type PageProps = { go: (page: string) => void; initialTopic?: string; initialContext?: AiContext }

const CTX_STORAGE_KEY = 'forma_ai_context'

export function AIAssistantPage({ go, initialTopic, initialContext }: PageProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [context, setContext] = useState<AiContext | null>(null)
  const [topic, setTopic] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setConfigured(isConfigured())
    const stored = sessionStorage.getItem(CTX_STORAGE_KEY)
    const ctx = initialContext ?? (stored ? JSON.parse(stored) as AiContext : null)
    const tp = initialTopic ?? (ctx?.exercise ? `Упражнение: ${(ctx.exercise as any).name}` : ctx?.anatomy ? `Мышца: ${(ctx.anatomy as any).name}` : null)
    setContext(ctx)
    setTopic(tp ?? null)
    sessionStorage.removeItem(CTX_STORAGE_KEY)

    if (messages.length === 0) {
      if (configured === false) {
        setMessages([{ id: 1, from: 'assistant', text: t('ai.notConfigured') }])
      } else if (tp) {
        setMessages([{ id: 1, from: 'assistant', text: t('ai.contextWelcome', { topic: tp }) }])
      } else {
        setMessages([{ id: 1, from: 'assistant', text: t('ai.welcome') }])
      }
    }
  }, [])

  useEffect(() => {
    void scrollRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const clearContext = () => { setContext(null); setTopic(null) }

  const send = useCallback(async () => {
    const text = input.trim()
    if (!text || sending) return
    const userMsg: ChatMessage = { id: Date.now(), from: 'user', text }
    setMessages((cur) => [...cur, userMsg])
    setInput('')
    setSending(true)
    try {
      const answer: AiAnswer = await askAi(text, 8, context ?? undefined)
      setMessages((cur) => [...cur, { id: Date.now() + 1, from: 'assistant', text: answer.answer, sources: answer.sources }])
    } catch {
      setMessages((cur) => [...cur, { id: Date.now() + 1, from: 'assistant', text: t('ai.error') }])
    } finally {
      setSending(false)
    }
  }, [input, sending, context])

  const renderSources = (sources: BookChunk[] | undefined) => {
    if (!sources?.length) return null
    return (
      <section className="surface sources-card">
        <h4>{t('ai.sources')}</h4>
        {sources.map((s, index) => (
          <div className="source-row" key={index}>
            <span className="source-index">[{index + 1}]</span>
            <div>
              <strong>{s.book?.title ?? t('ai.unknownBook')}</strong>{s.chapter ? <span className="muted"> · гл. {s.chapter}</span> : null}{s.page != null ? <span className="muted"> · стр. {s.page}</span> : null}
            </div>
          </div>
        ))}
      </section>
    )
  }

  return (
    <div className="surface ai-page">
      <PageBack onClick={() => go('today')} title={t('nav.ai')} />
      <h1>{t('nav.ai')}</h1>
      <p className="muted lead">{t('ai.subtitle')}</p>
      {topic && (
        <div className="surface context-card">
          <strong>{t('ai.currentTopic')}</strong> {topic}
          <button className="context-clear" onClick={clearContext}>{t('ai.clearContext')}</button>
        </div>
      )}
      {!configured && <div className="surface empty-state">{t('ai.backendMissing')}</div>}
      <div className="chat-thread" ref={scrollRef}>
        {messages.map((m) => (
          <div key={m.id} className={`chat-bubble ${m.from === 'user' ? 'chat-bubble--user' : ''}`}>
            {m.text}
            {m.from === 'assistant' && renderSources(m.sources)}
          </div>
        ))}
        {sending && <div className="chat-bubble">{t('ai.typing')}</div>}
      </div>
      <form className="agent-compose" onSubmit={(e) => { e.preventDefault(); void send() }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={t('ai.placeholder')} aria-label={t('ai.placeholder')} />
        <button type="submit" className="button button--dark" disabled={sending || !configured}>{sending ? t('common.loading') : t('common.send')}</button>
      </form>
      <p className="muted agent-disclaimer">{t('ai.disclaimer')}</p>
    </div>
  )
}
