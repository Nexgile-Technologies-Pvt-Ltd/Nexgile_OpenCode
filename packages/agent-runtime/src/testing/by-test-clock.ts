/** The functions of the catalogue by the clock of a test: a pause moves that clock, and nobody waits. */
import { type AskHow, type FunctionParts, FUNCTIONS, PREPARES, SHOWS } from '@nexgile/agent-connectors/run'
import type { JsonObject } from '../contracts/index.ts'

export interface TestClock {
  now(): Date
  later(ms: number): void
}
/** When the next call for a thing may go, for all functions of one clock. */
const NEXT = new WeakMap<TestClock, Map<string, number>>()
type Functions = Readonly<Record<string, (parts: never) => unknown>>

/** `spaced` too: what the gate of a system does by the clock of the machine, this does by the one of the test. So a copy that counts its calls still refuses whoever asks too fast. */
function byTestClock<Of extends Functions>(all: Of, clock: TestClock): Of {
  let nextOf = NEXT.get(clock)
  if (!nextOf) NEXT.set(clock, (nextOf = new Map()))
  const inTurn = ({ of, ms }: NonNullable<AskHow['spaced']>): void => {
    const left = (nextOf.get(of) ?? 0) - clock.now().getTime()
    // a test that goes back to its beginning has another clock
    if (left > 0 && left <= ms) clock.later(left)
    nextOf.set(of, clock.now().getTime() + ms)
  }
  return Object.fromEntries(Object.entries(all).map(([name, work]) => [name, (parts: Pick<FunctionParts, 'ask'>) => work({
    ...parts,
    wait: async (ms: number) => clock.later(ms),
    ask: async (request: Parameters<FunctionParts['ask']>[0], values?: JsonObject, { spaced, ...how }: AskHow = {}) => {
      if (spaced) inTurn(spaced)
      return parts.ask(request, values, how)
    },
  } as never)])) as unknown as Of
}

/** What one system of the catalogue does in functions, by this clock. */
export function appByTestClock(id: string, clock: TestClock): { functions: typeof FUNCTIONS; prepares: typeof PREPARES; shows: typeof SHOWS } {
  const quick = <Of extends Functions>(all: Readonly<Record<string, Of>>): Readonly<Record<string, Of>> => ({ ...all, ...(all[id] && { [id]: byTestClock(all[id], clock) }) })
  return { functions: quick(FUNCTIONS), prepares: quick(PREPARES), shows: quick(SHOWS) }
}
