/**
 * What a step with code got the last time that somebody tried it, alone or in its workflow (SBX-2): the first values of the form for the next
 * try. It reads what the page of the try reads, and starts nothing.
 */
import type { Json } from '@nexgile/agent-spec/schema'
import type { StudioTry } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { firstRoundOf } from '../reshape/last-values'
import { TryStore } from '../try/try-store'

export interface LastInput {
  tryId: string
  startedAt: string
  input: Json
}

/** Pages of the list that are read, and whole tries of the workflow: the step may not have been reached in the last ones. */
const MOST_PAGES = 3
const MOST_WHOLE = 3

/** Null: nobody has tried the step yet, or only a long time ago. */
export async function lastInput(client: StudioClient, params: { orgId: string; projectId: string }, { workflow, step }: { workflow: string; step: string }, signal: AbortSignal): Promise<LastInput | null> {
  let whole = 0
  const inputOf = async ({ id, start, state, endedAt }: StudioTry): Promise<Json | undefined> => {
    // of one that no Runtime took nobody knows whether its input fits
    if (state === 'not_run' || start.id !== workflow) return undefined
    if (start.kind === 'step') return start.step === step ? ((await client.call('studio.tries.input', { params: { ...params, tryId: id } }, { signal })).input as Json) : undefined
    if (start.kind !== 'workflow' || endedAt === null || whole >= MOST_WHOLE) return undefined
    whole++
    const seen = await new TryStore({ client, params }, id).readWhole(signal)
    const got = seen?.steps.find(({ key, input }) => firstRoundOf(key) === step && input !== null)?.input
    return got && 'value' in got ? (got.value as Json) : undefined
  }
  for (let page = 0, before: string | undefined; page < MOST_PAGES; page++) {
    const { tries, more } = await client.call('studio.tries.list', { params, query: { before } }, { signal })
    for (const one of tries) {
      const input = await inputOf(one)
      if (input !== undefined) return { tryId: one.id, startedAt: one.startedAt, input }
    }
    if (!more || tries.length === 0) return null
    before = tries.at(-1)!.id
  }
  return null
}
