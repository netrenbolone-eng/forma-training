const CHUNK_TARGET = 900
const CHUNK_OVERLAP = 150

export function chunkText(text: string, maxChars = CHUNK_TARGET, overlap = CHUNK_OVERLAP): Array<{ text: string; start: number; end: number }> {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  const chunks: Array<{ text: string; start: number; end: number }> = []
  let cursor = 0
  let buffer = ''
  let bufferStart = 0

  const flush = () => {
    if (buffer.trim()) chunks.push({ text: buffer.trim(), start: bufferStart, end: cursor })
    buffer = ''
    bufferStart = cursor
  }

  for (const para of paragraphs) {
    const piece = para + '\n\n'
    if (buffer.length + piece.length <= maxChars) {
      if (!buffer) bufferStart = cursor
      buffer += piece
      cursor += piece.length
      continue
    }
    if (buffer) flush()
    if (piece.length <= maxChars) {
      buffer = piece
      cursor += piece.length
      continue
    }
    // split long paragraph by sentences
    const sentences = piece.split(/(?<=[.!?])\s+/)
    let acc = ''
    for (const sent of sentences) {
      if (acc.length + sent.length <= maxChars) { acc += (acc ? ' ' : '') + sent; continue }
      if (acc) { chunks.push({ text: acc.trim(), start: cursor, end: cursor + acc.length }); cursor += acc.length }
      acc = sent
    }
    if (acc) { buffer = acc + '\n\n'; cursor += acc.length + 2; bufferStart = cursor - buffer.length }
  }
  if (buffer) flush()

  // apply overlap by merging tail of previous chunk into head of next
  const result: Array<{ text: string; start: number; end: number }> = []
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i]
    let text = chunk.text
    if (i > 0) {
      const prev = result[result.length - 1]
      const tail = prev.text.slice(-overlap)
      if (tail && !text.startsWith(tail)) text = tail + ' ' + text
    }
    result.push({ ...chunk, text })
  }
  return result
}

export async function decodeText(buffer: Uint8Array): Promise<string> {
  return new TextDecoder('utf-8', { fatal: false }).decode(buffer)
}

export async function extractPdf(buffer: Uint8Array): Promise<{ text: string; pages: Array<{ page: number; text: string }> }> {
  let pdfParse: any
  try {
    // deno-lint-ignore no-explicit-async
    pdfParse = (await import('https://esm.sh/pdf-parse@2.1.1')).default ?? (await import('https://esm.sh/pdf-parse@2.1.1'))
  } catch {
    throw new Error('PDF_PARSER_UNAVAILABLE')
  }
  let data: any
  try {
    data = await pdfParse(buffer as unknown as Buffer)
  } catch (error) {
    throw new Error(`PDF_EXTRACT_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  }
  const pages = (data.pages ?? []).map((p: { text: string }, index: number) => ({ page: index + 1, text: p.text ?? '' }))
  return { text: data.text ?? '', pages }
}

export async function extractDocx(buffer: Uint8Array): Promise<{ text: string; pages: Array<{ page: number; text: string }> }> {
  let mammoth: any
  try {
    mammoth = await import('https://esm.sh/mammoth@1.7.0')
  } catch {
    throw new Error('DOCX_PARSER_UNAVAILABLE')
  }
  let result: any
  try {
    result = await mammoth.extractRawText({ buffer: buffer as unknown as Buffer })
  } catch (error) {
    throw new Error(`DOCX_EXTRACT_FAILED: ${error instanceof Error ? error.message : String(error)}`)
  }
  const text = result.value ?? ''
  return { text, pages: [{ page: 1, text }] }
}

export async function embedTexts(texts: string[]): Promise<number[][] | null> {
  const baseUrl = Deno.env.get('AI_BASE_URL')
  const key = Deno.env.get('AI_API_KEY')
  const model = Deno.env.get('EMBEDDING_MODEL')
  if (!baseUrl || !key || !model || texts.length === 0) return null
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/embeddings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: texts, model }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return null
    const payload = await response.json()
    const embeddings = (payload.data ?? []).map((item: { embedding: number[] }) => item.embedding)
    if (embeddings.length !== texts.length) return null
    return embeddings
  } catch {
    return null
  }
}

export async function chatComplete(messages: Array<{ role: string; content: string }>): Promise<string | null> {
  const baseUrl = Deno.env.get('AI_BASE_URL')
  const key = Deno.env.get('AI_API_KEY')
  const model = Deno.env.get('CHAT_MODEL') ?? 'nemotron'
  if (!baseUrl || !key) return null
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages, temperature: 0.3 }),
      signal: AbortSignal.timeout(45_000),
    })
    if (!response.ok) return null
    const payload = await response.json()
    return payload?.choices?.[0]?.message?.content ?? null
  } catch {
    return null
  }
}
