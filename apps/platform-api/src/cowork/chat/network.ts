/** How the bots of the chat programs reach the internet: through `safeFetch`, which calls no address inside a network. */
import type { Fetch } from '@nexgile/agent-runtime/chat'
import type { FetchRules } from '../../knowledge/connections/session.ts'
import { safeFetch } from '../../http/safe-fetch.ts'

/** Files of a message are the largest that is read. */
const MOST_BYTES = 30 * 1024 * 1024
const ANSWERS_WITHIN_MS = 20_000

export const chatFetch = (rules: FetchRules | undefined): Fetch => async (url, init = {}) => {
  const body = init.body === undefined || init.body === null ? undefined : new Uint8Array(await new Response(init.body).arrayBuffer())
  const headers = new Headers(init.headers)
  // the type of a form comes with its body
  if (body && init.body instanceof FormData) headers.set('Content-Type', new Response(init.body).headers.get('Content-Type')!)
  const answer = await safeFetch(String(url), {
    ...rules,
    method: (init.method ?? 'GET') as 'GET',
    headers: Object.fromEntries(headers),
    ...(body ? { body } : {}),
    timeoutMs: ANSWERS_WITHIN_MS,
    maxBytes: MOST_BYTES,
    maxRedirects: 3,
    ...(init.signal ? { signal: init.signal } : {}),
  })
  return new Response(new Uint8Array(answer.body), { status: answer.status, headers: answer.headers })
}
