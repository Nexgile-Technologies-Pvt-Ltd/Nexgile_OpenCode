/**
 * Whether the program lives, and whether it can work. A supervisor starts a program anew that does not live, and a load balancer sends
 * nothing to one that is not ready. Studio has no say in it: agents run without it.
 */
import { isFull } from '@nexgile/agent-runtime/store'
import { z } from 'zod'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { route } from '../http/routes.ts'

/** How long a part has for its answer. */
export const CHECK_MS = 3000
/** Anybody may ask, so the parts are asked at most this often. */
export const KEEP_MS = 2000

/** `full`: its disk has no room, so everything can be read and nothing can be saved. */
const State = z.enum(['ok', 'full', 'down'])
type State = z.infer<typeof State>
const Ready = z.object({ ready: z.boolean(), stopping: z.boolean(), parts: z.record(z.string(), State) })
export type Readiness = z.infer<typeof Ready>

async function ask(name: string, check: () => Promise<void>, runtime: Runtime): Promise<[string, State]> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      check(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error('no answer'), { code: 'timeout' })), CHECK_MS)
      }),
    ])
    return [name, 'ok']
  } catch (err) {
    const state = isFull(err) ? 'full' : 'down'
    runtime.log.warn(`part_is_${state}`, { part: name, ...errorWords(err) })
    return [name, state]
  } finally {
    clearTimeout(timer)
  }
}

interface Round {
  parts: Promise<Record<string, State>>
  /** Until when the answers count; for ever while the parts are being asked. */
  until: number
}
const rounds = new WeakMap<Runtime, Round>()

/** Asks the database, the object store and every part at the same time. */
export async function readiness(runtime: Runtime): Promise<Readiness> {
  let round = rounds.get(runtime)
  if (!round || performance.now() > round.until) {
    const { store, parts } = runtime
    const checks: Array<[string, () => Promise<void>]> = [['database', () => store.ping()], ['objects', () => store.objects.check()]]
    for (const part of parts) if (part.check) checks.push([part.name, () => part.check!()])
    const next: Round = { until: Infinity, parts: Promise.all(checks.map(([name, check]) => ask(name, check, runtime))).then((all) => Object.fromEntries(all)) }
    void next.parts.then(() => (next.until = performance.now() + KEEP_MS))
    rounds.set(runtime, (round = next))
  }
  const parts = await round.parts
  // every program has the same disk: taken away from the people because it is full, none would be left that shows them anything
  return { ready: !runtime.stopping && Object.values(parts).every((state) => state !== 'down'), stopping: runtime.stopping, parts }
}

export const healthRoutes = [
  route({
    id: 'health.live',
    method: 'GET',
    path: '/health/live',
    who: { kind: 'anyone', why: 'a supervisor asks it, and it says only that the program answers' },
    summary: 'Whether the program lives. Start it anew when it does not answer.',
    answer: z.object({ live: z.boolean() }),
    handle: async () => ({ live: true }),
  }),
  route({
    id: 'health.ready',
    method: 'GET',
    path: '/health/ready',
    who: { kind: 'anyone', why: 'a load balancer asks it, and it names only parts and whether they answer' },
    summary: 'Whether the database, the object store and the engine answer, and the program is not stopping. 503 when not.',
    answer: { own: 'The state of each part, `ok`, `full` or `down`. `full`: its disk has no room, so everything can be read and nothing can be saved', json: { 200: Ready, 503: Ready } },
    handle: async ({ runtime }) => {
      const state = await readiness(runtime)
      return Response.json(Ready.parse(state), { status: state.ready ? 200 : 503 })
    },
  }),
]
