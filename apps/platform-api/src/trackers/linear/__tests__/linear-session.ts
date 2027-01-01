/** A made-up Linear behind the made-up network, and signed-in sessions of it, for the tests without a database. */
import { createFakeLinear, type FakeLinear } from '../../../../test/fakes/fake-linear.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import type { ConnectionCredential } from '../../../knowledge/connections/kinds.ts'
import { openSession, type ConnectionSession } from '../../../knowledge/connections/session.ts'

export interface LinearThere {
  linear: FakeLinear
  server: SourceServer
  now: number
  /** What each question cost, in points. */
  costs: number[]
  /** A new workspace, where nobody did anything yet. */
  open(): void
  session(credential: ConnectionCredential, clientId?: string): ConnectionSession
}
export async function linearThere(): Promise<LinearThere> {
  const server = await serveSources([{ answersFor: (h, p) => there.linear.answersFor(h, p), handle: (r) => there.linear.handle(r), failure: (s, r) => there.linear.failure(s, r) }])
  const asked = async (input: string, init?: RequestInit) => {
    const answer = await server.ask(input, init)
    const points = answer.headers.get('x-complexity')
    if (points) there.costs.push(Number(points))
    return answer
  }
  const there: LinearThere = {
    server,
    costs: [],
    now: Date.parse('2026-12-01T10:00:00Z'),
    linear: createFakeLinear({ now: () => there.now }),
    open() {
      there.now = Date.parse('2026-12-01T10:00:00Z')
      there.costs = []
      server.clearFaults()
      server.forget()
      there.linear = createFakeLinear({ now: () => there.now })
    },
    session: (credential, clientId) =>
      openSession('linear', { address: there.linear.address, credential: 'token' in credential ? 'token' : 'secret', places: [], ...(clientId ? { clientId } : {}) }, credential, {
        version: crypto.randomUUID(), now: () => there.now, rules: { resolve: async () => ['93.184.215.14'], fetch: asked },
      }),
  }
  return there
}
