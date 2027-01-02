/**
 * A Runtime of a later version, for the programs that were made today: an answer that comes through here has a field that nobody knew, also each thing in a list
 * of it, and who has begun a run is somebody of a kind that there is not yet.
 */
export interface LaterRuntime { address: string; end(): Promise<void> }

const KINDS = new Set(['person', 'api', 'schedule', 'event', 'workflow'])
const isGroup = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const NEW = { ofALaterVersion: { at: 1 } }
/** `isThing`: an answer, or one of a list. Of another group nobody can see here whether it has fields or is a list with names. */
export function asLater(value: unknown, isThing = true): unknown {
  if (Array.isArray(value)) return value.map((one) => asLater(one))
  if (!isGroup(value)) return value
  const fields = Object.entries(value).map(([name, inner]) => {
    const isBeginner = name === 'startedBy' && isGroup(inner) && KINDS.has(inner.kind as string)
    return [name, isBeginner ? { ...inner, kind: 'a_kind_of_later' } : asLater(inner, false)]
  })
  return { ...Object.fromEntries(fields), ...(isThing && NEW) }
}

export async function startLaterRuntime(address: string): Promise<LaterRuntime> {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const headers = new Headers(request.headers)
      headers.delete('host')
      const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer()
      const answer = await fetch(`${address}${pathname}${search}`, { method: request.method, headers, body, redirect: 'manual' })
      if (answer.headers.get('content-type')?.startsWith('application/json') !== true) return answer
      return Response.json(asLater(await answer.json()), { status: answer.status })
    },
  })
  return { address: `http://127.0.0.1:${server.port}`, end: async () => await server.stop(true) }
}
