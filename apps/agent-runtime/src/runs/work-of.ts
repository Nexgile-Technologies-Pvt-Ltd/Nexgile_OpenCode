/**
 * A run that somebody asks for by the number that they have, when it is over only for a new one to go on with its work: docs/agents/programs.md#when-the-work-goes-on-as-a-new-run.
 * A program that began it has no other number, so for the program the number leads to the run that does the work now, and the numbers of the events go on from one to the next.
 */
import { GOES_ON_AS_NEW } from '@nexgile/agent-runtime/contracts'
import type { PageEvent } from '@nexgile/agent-runtime/record'
import { type AreaTx, listRuns, listStagesOfWork, type RunFilter, type RunSummary } from '@nexgile/agent-runtime/store'
import type { Caller } from '../http/caller.ts'
import type { Runtime } from '../runtime.ts'
import { runsOf } from './may-see.ts'

/** Where a program stands that has read so many events of some work. */
export interface PlaceOfWork {
  /** Between two runs it is at rest (`paused`), and not over. */
  run: RunSummary
  /** So many events of the runs before it stand in front of its first one. */
  before: number
  /** The number of the event with which it ended for the next one. Null: no other run is there. */
  endsAt: number | null
  /** It has ended, and the next one is not there yet. */
  isBetween: boolean
}

/** Whoever reads with a key waits for the work. A person looks at a run as it was, and its page leads to the next one. */
export const followsWork = (caller: Caller): boolean => caller.kind === 'access_key'

/** `after`: so many events were read, or `all` of them, which leads to the run that does the work now. Null: there is no such run for them. */
export async function placeOfWork(tx: AreaTx, runId: string, after: number | 'all', who: Pick<RunFilter, 'forPerson' | 'begunBy'>): Promise<PlaceOfWork | null> {
  const find = async (id: string): Promise<RunSummary | null> => (await listRuns(tx, { ids: [id], limit: 1, ...who }))[0] ?? null
  const first = await find(runId)
  if (first?.error?.code !== GOES_ON_AS_NEW) return first && { run: first, before: 0, endsAt: null, isBetween: false }
  let before = 0
  const runs = await listStagesOfWork(tx, runId)
  for (const { id, endsAt, isBetween } of runs) {
    const own = (endsAt ?? 1) - 1
    if (id !== runs.at(-1)!.id && (after === 'all' || after >= before + own)) {
      before += own
      continue
    }
    const run = id === runId ? first : await find(id)
    return run && { run: isBetween ? { ...run, state: 'paused', endedAt: null, error: null } : run, before, endsAt, isBetween }
  }
  return null
}

export interface PageOfWork extends Pick<PlaceOfWork, 'run' | 'before'> {
  /** This run is over, and a new one goes on with its work: a person who follows it hears that. A program is at the new one then. */
  goesOn: boolean
  /** With the numbers that they have in their run: `before` is missing in them. */
  events: PageEvent[]
  /** More is there already. */
  isCut: boolean
}

/** The next events after a number: for a person of this run alone, and for a program of its work. Null: there is no such run for them. */
export async function nextOfRun(runtime: Runtime, { area, run: runId, after, limit, size }: { area: string; run: string; after: number; limit: number; size: { ofOne: number; ofAll: number } }, caller: Caller): Promise<PageOfWork | null> {
  // the state first: a run that ends in between has more events than its state says
  const place = await runtime.store.inArea(area, async (tx) => {
    if (followsWork(caller)) return placeOfWork(tx, runId, after, runsOf(caller, area))
    const [run] = await listRuns(tx, { ids: [runId], limit: 1, ...runsOf(caller, area) })
    const own = run?.error?.code === GOES_ON_AS_NEW ? await listStagesOfWork(tx, runId) : []
    return run ? { run, before: 0, endsAt: null, isBetween: false, goesOn: own.length > 1 || own[0]?.isBetween === true } : null
  }, 'runs.events')
  if (!place) return null
  const { run, before, endsAt, isBetween } = place
  const goesOn = 'goesOn' in place && place.goesOn
  const from = after - before
  const page = await runtime.record.page({ areaId: area, runId: run.id, after: from, limit: endsAt === null ? limit : Math.min(limit, endsAt - 1 - from), size })
  if (!isBetween) return { run, before, goesOn, events: page.events, isCut: page.isCut || endsAt !== null }
  const end = page.events.findIndex(({ event }) => event.type === 'run.finished')
  return { run, before, goesOn, events: end < 0 ? page.events : page.events.slice(0, end), isCut: end < 0 && page.isCut }
}
