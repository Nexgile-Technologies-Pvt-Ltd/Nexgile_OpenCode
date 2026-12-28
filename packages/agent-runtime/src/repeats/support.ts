/** What a run needs that repeats another one, from the database: what that one has done, and what somebody wants to be otherwise. */
import type { Json, JsonObject } from '../contracts/index.ts'
import { placeOfKey, type RepeatSupport, type RunStart, StepProblem, type TakenStep, takenOver } from '../interpreter/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { isRunDeleted, type Store } from '../store/index.ts'
import type { StartsOptions } from '../triggers/types.ts'
import { eventOf, readBefore, workflowOf } from './before.ts'

export interface RepeatSupportOptions {
  store: Store
  record: Pick<StoredRunRecord, 'read'>
  releases: StartsOptions['releases']
}

const GONE = 'The run that this one repeats is not kept any more. Start a new run.'
/** So many values are fetched at the same time. */
const AT_ONCE = 20

export class StoredRepeatSupport implements RepeatSupport {
  constructor(private readonly options: RepeatSupportOptions) {}

  async takenBy({ scope: { areaId, releaseDigest }, workflow, repeats }: RunStart): Promise<{ steps: TakenStep[]; input: JsonObject | null }> {
    const { store, releases } = this.options
    const { runId, from, askedIn } = repeats!
    if (await store.inArea(areaId, (tx) => isRunDeleted(tx, runId), 'repeats.deleted')) throw new StepProblem('repeated_run_gone', GONE)
    const checked = await workflowOf(releases, areaId, releaseDigest, workflow)
    const place = from ? placeOfKey(from[0]!) : null
    if (!checked || !place) throw new StepProblem('cannot_run', 'This run cannot begin in the middle of its workflow.')
    const { last, restsOf } = await readBefore(this.options, areaId, runId)
    const { steps } = takenOver(checked, place, last.values())
    const taken: TakenStep[] = []
    const rows = [...steps]
    for (let at = 0; at < rows.length; at += AT_ONCE) {
      taken.push(...(await Promise.all(rows.slice(at, at + AT_ONCE).map(async ([key, row]): Promise<TakenStep> => {
        const output = row.output === undefined ? null : ((await store.load(areaId, row.output)) as Json)
        return { key, id: row.step, kind: row.kind, result: row.state as TakenStep['result'], output, problem: row.error && { code: row.error.code, message: row.error.message }, observationIds: restsOf(row.key) }
      }))))
    }
    const asked = await eventOf(this.options, areaId, askedIn, `run.repeated:${askedIn}`)
    return { steps: taken, input: asked?.event.type === 'run.repeated' ? asked.event.input : null }
  }

  async keptBefore({ scope: { areaId }, repeats }: RunStart): Promise<{ names: string[]; found: string[]; values: JsonObject } | null> {
    const kept = await eventOf(this.options, areaId, repeats!.runId, '@kept')
    if (kept?.event.type !== 'kept.found') return null
    if (kept.personalDataDeleted) throw new StepProblem('repeated_run_gone', GONE)
    const { names, found, values } = kept.event
    return { names, found, values }
  }
}
