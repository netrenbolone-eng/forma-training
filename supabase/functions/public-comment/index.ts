import { adminClient, jsonResponse, preflight, sha256 } from '../_shared/auth.ts'

const RATE_LIMIT_WINDOW_MINUTES = 10
const RATE_LIMIT_MAX_PER_SENDER = 5
const RATE_LIMIT_MAX_PER_TOKEN = 30

function getSenderId(req: Request): string {
  // Cloudflare provides the real client IP in CF-Connecting-IP and it is trusted.
  // X-Forwarded-For can be spoofed by the client and must not be used as the
  // primary source of the sender IP.
  const ip = req.headers.get('CF-Connecting-IP') ?? 'unknown'
  const ua = req.headers.get('User-Agent') ?? 'unknown'
  return `${ip}|${ua}`
}

export async function handleCommentRequest(
  req: Request,
  admin: ReturnType<typeof adminClient>
): Promise<Response> {
  if (req.method !== 'POST') return jsonResponse({ error: 'METHOD_NOT_ALLOWED' }, 405)

  try {
    let body: { token?: unknown; authorName?: unknown; text?: unknown }
    try {
      body = await req.json()
    } catch {
      return jsonResponse({ error: 'INVALID_JSON' }, 400)
    }

    const token = typeof body.token === 'string' ? body.token : ''
    const authorName = typeof body.authorName === 'string' ? body.authorName.trim() : ''
    const text = typeof body.text === 'string' ? body.text.trim() : ''

    if (!token) return jsonResponse({ error: 'TOKEN_REQUIRED' }, 400)
    if (token.length < 8 || token.length > 128) return jsonResponse({ error: 'INVALID_TOKEN' }, 400)
    if (!authorName || authorName.length < 1 || authorName.length > 100) {
      return jsonResponse({ error: 'INVALID_AUTHOR_NAME' }, 400)
    }
    if (!text || text.length < 1 || text.length > 2000) {
      return jsonResponse({ error: 'INVALID_TEXT' }, 400)
    }

    const tokenHash = await sha256(token)
    const senderHash = await sha256(getSenderId(req))

    // Verify the public link is active before checking rate limits
    const { data: link, error: linkError } = await admin
      .from('public_program_links')
      .select('id, program_id, revoked_at, expires_at')
      .eq('token_hash', tokenHash)
      .maybeSingle()
    if (linkError || !link) return jsonResponse({ error: 'PUBLIC_LINK_NOT_FOUND' }, 404)
    if (link.revoked_at) return jsonResponse({ error: 'PUBLIC_LINK_REVOKED' }, 410)
    if (link.expires_at && new Date(link.expires_at).getTime() <= Date.now()) {
      return jsonResponse({ error: 'PUBLIC_LINK_EXPIRED' }, 410)
    }

    // Atomic rate-limit check and increment via PostgreSQL RPC.
    // This runs inside a transaction with advisory locking, so concurrent
    // requests cannot bypass the limits.
    const { data: rateResult, error: rateError } = await admin
      .rpc('check_and_increment_comment_rate_limit', {
        p_token_hash: tokenHash,
        p_sender_hash: senderHash,
        p_window_minutes: RATE_LIMIT_WINDOW_MINUTES,
        p_max_per_sender: RATE_LIMIT_MAX_PER_SENDER,
        p_max_per_token: RATE_LIMIT_MAX_PER_TOKEN,
      })
    if (rateError) throw rateError

    const rateRows = Array.isArray(rateResult) ? rateResult : (rateResult?.data ?? [])
    const result = rateRows[0]
    if (!result?.allowed) {
      return jsonResponse(
        { error: 'RATE_LIMIT_EXCEEDED' },
        429,
        { 'Retry-After': String(result?.retry_after_seconds ?? RATE_LIMIT_WINDOW_MINUTES * 60) }
      )
    }

    // Create the comment only after rate-limit check passed.
    // program_id comes from the verified link record, never from the client.
    const { data: comment, error: commentError } = await admin
      .from('public_comments')
      .insert({ program_id: link.program_id, author_name: authorName, text })
      .select('id, author_name, text, created_at')
      .single()
    if (commentError) throw commentError

    return jsonResponse({
      id: comment.id,
      authorName: comment.author_name,
      text: comment.text,
      createdAt: comment.created_at,
    })
  } catch (error) {
    // Never return raw SQL errors, stack traces, or internal Supabase messages
    return jsonResponse({ error: 'PUBLIC_COMMENT_FAILED' }, 400)
  }
}

if (typeof Deno !== 'undefined') {
  Deno.serve(async (req: Request) => {
    const options = preflight(req)
    if (options) return options
    return handleCommentRequest(req, adminClient())
  })
}
