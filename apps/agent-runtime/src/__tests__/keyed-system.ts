/** A made-up system that lets in the keys of a test, and nobody else: it says what every place of a secret says when that one is renewed (TOL-1). */
import type { Json, ToolCall } from '@nexgile/agent-runtime/contracts'
import type { Program } from '../program.ts'

export interface KeyedSystem {
  url: string
  /** The keys that it takes now. */
  accepts: Set<string>
  /** Each request with a key, in the order in which they came. */
  calls: Array<{ path: string; key: string; status: number }>
  stop(): Promise<void>
}

/** Whom it does not know it answers with their key, as some systems do. `delayMs`: so long each answer takes, so that calls are open while something else happens. */
export function startKeyedSystem({ delayMs = 0 }: { delayMs?: number } = {}): KeyedSystem {
  const accepts = new Set<string>()
  const calls: KeyedSystem['calls'] = []
  const server = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(request) {
      const key = request.headers.get('authorization')?.replace(/^Bearer /, '') ?? ''
      const isIn = accepts.has(key)
      if (delayMs > 0) await Bun.sleep(delayMs)
      const status = isIn ? 200 : 401
      if (key !== '') calls.push({ path: new URL(request.url).pathname, key, status })
      return Response.json(isIn ? { number: 'A-7' } : { error: `The key ${key} is not known here (****${key.slice(-4)}).` }, { status, headers: isIn ? {} : { 'www-authenticate': 'Bearer' } })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, accepts, calls, stop: () => server.stop(true) }
}

/** What an agent would get when it reads an order over this connection: `A-7`, or what went wrong. */
export async function order({ runtime }: Program, areaId: string, connection: string): Promise<string> {
  const connector = await runtime.connectors.of(areaId, connection)
  if (!connector) return 'no connection'
  const operation = { method: 'GET', path: '/orders/7' } as Json as never
  const outputSchema = { type: 'object', properties: { number: { type: 'string' } }, required: ['number'] }
  const asked: ToolCall = { areaId, connection, operation, input: {}, outputSchema, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 20_000 }
  const outcome = await connector.read(asked)
  return outcome.kind === 'done' ? String((outcome.output as { number: string }).number) : `${outcome.kind} ${outcome.code}`
}
