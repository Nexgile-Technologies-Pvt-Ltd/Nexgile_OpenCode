/** How the bots of the chat programs reach the internet: through `safeFetch`, which calls no address inside a network. */
import type { Fetch, OpenSocket } from '@nexgile/agent-runtime/chat'
import type { FetchRules } from '../../knowledge/connections/session.ts'
import { safeFetch } from '../../http/safe-fetch.ts'
import { throughProxy } from '../../modules/installation/way-out.ts'

/** Files of a message are the largest that is read. */
const MOST_BYTES = 30 * 1024 * 1024
const ANSWERS_WITHIN_MS = 20_000

/** `madeUp`: where the made-up chat programs of a developer's machine answer, without HTTPS. The configuration refuses it everywhere else. */
export const chatFetch = (rules: FetchRules | undefined, madeUp?: string): Fetch => async (url, init = {}) => {
  if (madeUp !== undefined && String(url).startsWith(`${madeUp}/`)) return fetch(url, init)
  const body = init.body === undefined || init.body === null ? undefined : new Uint8Array(await new Response(init.body).arrayBuffer())
  const headers = new Headers(init.headers)
  // the type of a form comes with its body
  if (body && init.body instanceof FormData) headers.set('Content-Type', new Response(init.body).headers.get('Content-Type')!)
  const answer = await safeFetch(String(url), {
    out: 'chat',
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

/** The address of a line comes from the chat program itself, and its bot takes only one that belongs to it. */
export const chatSocket: OpenSocket = (address) => new WebSocket(address, throughProxy(address) as never)
