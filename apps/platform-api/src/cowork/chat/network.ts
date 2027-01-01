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
  const sent = init.body === undefined || init.body === null ? null : new Response(init.body)
  const headers = new Headers(init.headers)
  // the type of a form comes with its body, as it does with `fetch`; without it Slack and Microsoft read nothing of it
  const type = sent?.headers.get('Content-Type')
  if (type && !headers.has('Content-Type')) headers.set('Content-Type', type)
  const body = sent && new Uint8Array(await sent.arrayBuffer())
  const answer = await safeFetch(String(url), {
    out: 'chat',
    ...rules,
    method: (init.method ?? 'GET') as 'GET',
    headers: Object.fromEntries(headers),
    ...(body ? { body } : {}),
    timeoutMs: ANSWERS_WITHIN_MS,
    maxBytes: MOST_BYTES,
    // who reads a file looks at each address on the way to it
    answerRedirect: init.redirect === 'manual',
    maxRedirects: (init.redirect ?? 'follow') === 'follow' ? 3 : 0,
    ...(init.signal ? { signal: init.signal } : {}),
  })
  return new Response(new Uint8Array(answer.body), { status: answer.status, headers: answer.headers })
}

/** The address of a line comes from the chat program itself, and its bot takes only one that belongs to it. */
export const chatSocket: OpenSocket = (address) => new WebSocket(address, throughProxy(address) as never)
