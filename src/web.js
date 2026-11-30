// Shared web helpers for this bundle's routes.
//
// The host applies the same trust decision to a plugin route as to its own
// `/api` routes, so every plugin route runs the connection fence first and
// answers with no-store JSON. Keeping the helpers here means the style picker and
// the restart routes cannot drift apart.

export const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
})

/**
 * Same trust decision the host applies to its own `/api` routes.
 * @returns {{status: number, code: string}|undefined} a rejection, or undefined when admitted
 */
export function guard(ctx, requestLike) {
  let connection
  try {
    connection = ctx?.get?.('connection')
  } catch {
    return { status: 503, code: 'guard-unavailable' }
  }
  if (!connection || typeof connection.requestRejection !== 'function') {
    return { status: 503, code: 'guard-unavailable' }
  }
  try {
    const status = connection.requestRejection({ headers: requestLike?.headers ?? {} })
    if (status === undefined) return undefined
    if (status === 401) return { status: 401, code: 'unauthorized' }
    if (status === 403) return { status: 403, code: 'forbidden' }
    return { status: 503, code: 'guard-unavailable' }
  } catch {
    return { status: 503, code: 'guard-unavailable' }
  }
}

export function sendJson(req, res, status, payload) {
  const text = JSON.stringify(payload)
  res.statusCode = status
  for (const [name, value] of Object.entries(JSON_HEADERS)) res.setHeader(name, value)
  if (req?.method !== 'HEAD') res.setHeader('content-length', String(Buffer.byteLength(text, 'utf8')))
  if (req?.method === 'HEAD') res.end()
  else res.end(text)
}

export function sendError(req, res, status, code, message) {
  sendJson(req, res, status, { ok: false, error: { code, message } })
}

/** Read a bounded JSON body from a Node request stream. */
export async function readJsonBody(req, maxBytes = 64 * 1024) {
  if (req !== null && typeof req === 'object' && req.body !== null && typeof req.body === 'object') return req.body
  const chunks = []
  let size = 0
  for await (const chunk of req ?? []) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
    size += buffer.length
    if (size > maxBytes) throw new Error('body-too-large')
    chunks.push(buffer)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text === '') return {}
  const parsed = JSON.parse(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid-body')
  return parsed
}
