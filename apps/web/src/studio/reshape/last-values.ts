/**
 * The values of the last try of a workflow (STU-10), to show what a step that reshapes data would make of them (FLW-3). It reads what the page
 * of the try reads, and starts nothing.
 */
import type { ExprValues } from '@nexgile/agent-spec/expr'
import type { PackageModel } from '@nexgile/agent-spec/files'
import type { TryStep } from '@nexgile/agent-spec/studio-link'
import type { StudioTry } from '@nexgile/platform-client'
import type { StudioClient } from '../home-store'
import { TryStore } from '../try/try-store'
import { wholeTry } from '../try/whole-try'

export interface LastValues {
  tryId: string
  startedAt: string
  input: unknown
  /** What the steps gave, by their ids. Of a step inside a loop it is what its first round gave. */
  steps: Readonly<Record<string, { output: unknown }>>
  /** Steps whose output was too long to be kept. */
  cut: ReadonlySet<string>
}

/** Pages of the list that are read to find a try of this workflow. */
const MOST_PAGES = 5
/** `look`, and `look/1/1` in the first round of two loops. `pay>look` belongs to another workflow. */
const FIRST_ROUND = /^([^/>]+)(?:\/1)*$/
/** The id of the step of this workflow whose first round a key names, or undefined. */
export const firstRoundOf = (key: string): string | undefined => FIRST_ROUND.exec(key)?.[1]

/** The newest try of a workflow. Null: nobody has tried it. `alsoRunning`: one that a Runtime works on counts too. */
export async function newestTry(client: StudioClient, params: { orgId: string; projectId: string }, workflow: string, signal: AbortSignal, { alsoRunning = false }: { alsoRunning?: boolean } = {}): Promise<StudioTry | null> {
  for (let page = 0, before: string | undefined; page < MOST_PAGES; page++) {
    const { tries, more } = await client.call('studio.tries.list', { params, query: { before } }, { signal })
    // one that is on its way has only a part of its values, and of one that no Runtime took there are none
    const found = tries.find(({ start, state, endedAt }) => start.kind === 'workflow' && start.id === workflow && (endedAt !== null || (alsoRunning && state === 'running')) && state !== 'not_run')
    if (found) return found
    if (!more || tries.length === 0) return null
    before = tries.at(-1)!.id
  }
  return null
}

export function stepValues(steps: readonly Pick<TryStep, 'key' | 'output'>[]): Pick<LastValues, 'steps' | 'cut'> {
  const [found, cut] = [new Map<string, { output: unknown }>(), new Set<string>()]
  for (const { key, output } of steps) {
    const id = firstRoundOf(key)
    if (id === undefined || output === null) continue
    if ('cut' in output) cut.add(id)
    else found.set(id, { output: output.value })
  }
  return { steps: Object.fromEntries(found), cut }
}

export interface LastTry extends Pick<LastValues, 'tryId' | 'startedAt'> {
  /** With those that a try before it had done, when it began at a step. */
  steps: readonly TryStep[]
}

async function stepsOfTry(client: StudioClient, params: { orgId: string; projectId: string }, tryId: string, model: PackageModel, signal: AbortSignal): Promise<LastTry | null> {
  const read = (id: string) => new TryStore({ client, params }, id).readWhole(signal)
  const seen = await read(tryId)
  if (!seen) return null
  const { seen: { try: { startedAt }, steps } } = await wholeTry(seen, model, read)
  return { tryId, startedAt, steps }
}

/** What the steps of the last try did. Null: nobody has tried this workflow, or the try is gone. */
export async function lastTry(client: StudioClient, params: { orgId: string; projectId: string }, workflow: string, model: PackageModel, signal: AbortSignal): Promise<LastTry | null> {
  const last = await newestTry(client, params, workflow, signal)
  return last && await stepsOfTry(client, params, last.id, model, signal)
}

/** Null: nobody has tried this workflow, or the try is gone. */
export async function lastValues(client: StudioClient, params: { orgId: string; projectId: string }, workflow: string, model: PackageModel, signal: AbortSignal): Promise<LastValues | null> {
  const last = await newestTry(client, params, workflow, signal)
  if (!last) return null
  const [seen, { input }] = await Promise.all([stepsOfTry(client, params, last.id, model, signal), client.call('studio.tries.input', { params: { ...params, tryId: last.id } }, { signal })])
  return seen && { tryId: seen.tryId, startedAt: seen.startedAt, input, ...stepValues(seen.steps) }
}

export const valuesOf = ({ tryId, startedAt, input, steps }: LastValues, timeZone: unknown): ExprValues => ({
  input, steps, run: { id: tryId, caseId: null, startedAt, timeZone: typeof timeZone === 'string' && timeZone !== '' ? timeZone : 'UTC' },
})
