/** Hears what a chat program answers and what it sends, and says it in names that are written here: no address, no number and no token of anybody is in them. */
import type { Heard } from '@nexgile/agent-connectors/proof'
import type { Fetch, OpenSocket } from '../../../packages/agent-runtime/src/http/index.ts'

export interface Hears {
  heard(heard: Heard): void
  took(ms: number): void
}

const isJson = (answer: Response): boolean => /^application\/json\b/i.test(answer.headers.get('content-type') ?? '')
function readJson(text: string): unknown {
  try {
    return text === '' ? undefined : JSON.parse(text)
  } catch {
    return undefined
  }
}

/** `lineOf`: the name of the call. Null: nobody holds its answer against anything. A no that comes with a good status is one with 400 here. */
export function watchedFetch(fetch: Fetch, lineOf: (method: string, url: URL) => string | null, hears: Hears): Fetch {
  return async (address, init) => {
    const from = performance.now()
    const answer = await fetch(address, init)
    hears.took(performance.now() - from)
    const line = lineOf(init?.method ?? 'GET', new URL(String(address)))
    if (line === null) return answer
    const body = await answer.arrayBuffer()
    const value = isJson(answer) ? readJson(new TextDecoder().decode(body)) : undefined
    const isNo = answer.ok && typeof value === 'object' && value !== null && (value as { ok?: unknown }).ok === false
    hears.heard({ line, status: isNo ? 400 : answer.status, value })
    return new Response([101, 204, 205, 304].includes(answer.status) ? null : body, { status: answer.status, headers: answer.headers })
  }
}

/** `lineOf`: the name of a message that comes over the line, and what of it counts. */
export function watchedSocket(open: OpenSocket, lineOf: (said: unknown) => { line: string; value: unknown } | null, hears: Hears): OpenSocket {
  return (address) => {
    const socket = open(address)
    socket.addEventListener('message', ({ data }: MessageEvent) => {
      const found = typeof data === 'string' ? lineOf(readJson(data)) : null
      if (found) hears.heard({ ...found, status: 200 })
    })
    return socket
  }
}
