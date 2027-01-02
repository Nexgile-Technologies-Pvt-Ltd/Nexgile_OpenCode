/**
 * The budgets of the area that are asked before each call of a model (BLD-10, #2209). docs/agents/budgets.md is the page. A step that finds no room waits
 * in the engine, where no process has to be there, and is told when there is some again. A call that is on its way is never cut off by them.
 */
import type { Decimal, DurableEngine } from '../contracts/index.ts'

/** A call of a model that wants to go. */
export interface CallToAsk {
  areaId: string
  runId: string
  /** The step, as in the record. */
  step: string
  /** Null: the step asks its model by itself, without an agent. */
  agentId: string | null
  /** The key of this very call: one that begins again after a stop of the program has the same. */
  callKey: string
  /** What is woken: the same each time that this call asks again. */
  place: string
  /** The most that it can use. `usd` null: nobody knows its price. */
  most: { usd: Decimal | null; tokens: number }
  /** After this time nobody waits for its end any more. */
  lastsMs: number
  /** It has waited before. */
  hasWaited: boolean
  /** Whoever cannot wait for longer than this is refused at once. Left out: it waits for as long as it takes. Zero: it never waits, not for its turn either. */
  patienceMs?: number
}

/** `isCounted`: somebody has to say when it is over (`endCall`). */
export type MayCall = { kind: 'goes'; isCounted: boolean } | { kind: 'waits'; until: Date; message: string } | { kind: 'refused'; message: string }

export interface CallRoom {
  /** Whether the call may go. When it may, it counts as on its way with the most that it can use, until the record has it. */
  askCall(call: CallToAsk): Promise<MayCall>
  /** It is over: whoever waits for its place is told. A second time changes nothing. */
  endCall(call: Pick<CallToAsk, 'areaId' | 'runId' | 'callKey'>): Promise<void>
}

/** The signal for a step that waits for room. */
export const roomSignal = (place: string): string => `room:${place}`

/** Tells such a step to ask again. Each time counts: it may have asked in vain after the one before. */
export async function tellOfRoom(engine: Pick<DurableEngine, 'signal'>, { runId, place }: Pick<CallToAsk, 'runId' | 'place'>): Promise<void> {
  const name = roomSignal(place)
  await engine.signal({ runId, name, signalId: `${name}:${Bun.randomUUIDv7()}`, value: null })
}
