/**
 * LST: somebody replaces the key of a source, or its sign-in is renewed, while an agent works. Its connection to an MCP server was made with the key before, and one
 * answer may take hours. A request that the server refuses for its key goes out once more with the newest one, when there is another by then, so the
 * agent hears nothing of it. An API's tool reads its key for each request (`getCredentialForSource` in `build-servers.ts`).
 */
type Headers_ = Readonly<Record<string, string>>

/** After a sign-in was renewed because its server had refused it, so long it is not renewed for that again: some servers answer 401 to what a person may not do. */
const RENEW_GAP_MS = 60_000

export interface NewestKey {
  /** The headers of the connection, as it was made. */
  used: Headers_
  /** What they are now. `refused`: what the server refused, where a sign-in shall be renewed although its time is not over. Null: there is nothing to ask with any more. */
  now(refused: Headers_ | null): Promise<Headers_ | null>
  send?: (...request: Parameters<typeof fetch>) => Promise<Response>
}

const same = (a: Headers_, b: Headers_) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([name, value]) => b[name] === value)

export function fetchWithNewestKey({ used, now, send = (...request) => fetch(...request) }: NewestKey): typeof fetch {
  let newest = used
  let renewedAt = -Infinity
  /** Requests that are refused at the same moment ask together. */
  let asking: Promise<Headers_ | null> | null = null
  const look = (refused: Headers_ | null) => asking ??= now(refused).catch(() => null).finally(() => { asking = null })
  const request = async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const ask = (key: Headers_) => {
      const headers = new Headers(init?.headers)
      if (key !== used) for (const [name, value] of Object.entries(key)) headers.set(name, value)
      return send(input, { ...init, headers })
    }
    const sent = newest
    const answer = await ask(sent)
    if (answer.status !== 401 && answer.status !== 403) return answer
    if (newest === sent) {
      const renew = answer.status === 401 && Date.now() - renewedAt > RENEW_GAP_MS
      if (renew) renewedAt = Date.now()
      const found = await look(renew ? sent : null)
      if (found && !same(found, newest)) newest = found
    }
    if (newest === sent) return answer
    await answer.body?.cancel().catch(() => {})
    return ask(newest)
  }
  return request as typeof fetch
}
