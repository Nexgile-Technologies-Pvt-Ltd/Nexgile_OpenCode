/**
 * Where a chat program brings its events: a small server on this machine, to which a tunnel leads from an https address. It stands before there is a bot,
 * because Slack asks an address for a word before it takes it.
 */
import type { AtOnce, RawEvent } from '../../../packages/agent-runtime/src/channels/index.ts'
import { greets } from '../../../packages/agent-runtime/src/channels/slack/index.ts'

const MOST_BYTES = 2_000_000
const NOT_YET: AtOnce = { body: '', type: 'text/plain', status: 503 }

export interface Door {
  port: number
  /** Whoever opens the address sees this word. So the command knows that the address leads here. */
  word: string
  /** Who takes the events. Until then, each one is asked for again. */
  take: ((event: RawEvent) => Promise<AtOnce>) | null
  stop(): Promise<void>
}

/** `port`: 0 for a free one. */
export function openDoor(port: number): Door {
  const server = Bun.serve({
    hostname: '127.0.0.1', port, maxRequestBodySize: MOST_BYTES,
    async fetch(request) {
      if (request.method !== 'POST') return new Response(door.word, { headers: { 'content-type': 'text/plain' } })
      const event: RawEvent = { headers: request.headers, body: new Uint8Array(await request.arrayBuffer()) }
      const greeting = greets(event)
      const { body, type, status = 200 } = greeting !== null ? { body: greeting, type: 'text/plain' } : ((await door.take?.(event)) ?? NOT_YET)
      return new Response(body === '' ? null : body, { status, headers: body === '' ? {} : { 'content-type': type } })
    },
    error: () => new Response(null, { status: 500 }),
  })
  const door: Door = { port: server.port!, word: `nexgile-check-${crypto.randomUUID()}`, take: null, stop: () => server.stop(true) }
  return door
}
