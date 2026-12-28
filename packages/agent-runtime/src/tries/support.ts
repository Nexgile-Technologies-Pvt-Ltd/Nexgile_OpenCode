/** What a run of a draft needs beside what every run has: which connections it may reach, and what an earlier try did when it begins in the middle. */
import { type AgentPackage, type Step, walkSteps } from '@nexgile/agent-spec/schema'
import type { Clock, ContentChecks, Json, ModelRequest, RunScope } from '../contracts/index.ts'
import { type DoneBefore, type Releases, StepProblem, type TrySupport } from '../interpreter/index.ts'
import { stepOfRequest, takeKeptOver } from '../kept-values/index.ts'
import { readCaseKey, type RuntimeKeys } from '../record/index.ts'
import { innerRunId } from '../runs/index.ts'
import { getConnection, getRun, getRunFacts, isTryCase, listSteps, type StepRow, type Store } from '../store/index.ts'
import { keepTold, toldFrom } from './told.ts'

export interface TrySupportOptions {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  content: Pick<ContentChecks, 'check' | 'reveal'>
  releases: Pick<Releases, 'open'>
}

/** `book` and `book/back-2`: the step by itself, and the times that the run went back and did it once more. */
const KEY = /^[^/]+(?:\/back-(\d+))?$/
const roundOf = ({ key }: StepRow): number => Number(KEY.exec(key)?.[1] ?? 0)

export class StoredTrySupport implements TrySupport {
  constructor(private readonly options: TrySupportOptions) {}

  async isForTests(areaId: string, connection: string): Promise<boolean> {
    return (await this.options.store.inArea(areaId, (tx) => getConnection(tx, connection), 'tries.connection'))?.forTests === true
  }

  async stepsOf({ areaId, caseId, releaseDigest }: RunScope, runId: string, ids: readonly string[]): Promise<DoneBefore[]> {
    const { store, content, releases } = this.options
    const found = await store.inArea(areaId, async (tx) => {
      const run = await getRun(tx, runId)
      if (!run || !(await isTryCase(tx, run.caseId))) return null
      return { run, facts: (await getRunFacts(tx, runId))!, rows: await listSteps(tx, runId) }
    }, 'tries.earlier')
    if (!found || found.facts.valuesDeleted) throw new StepProblem('earlier_try_gone', 'The try that this one goes on from is not kept any more. Start one from the beginning.')
    const { run, facts, rows } = found
    const [before, now] = [await releases.open(areaId, facts.release.digest), await releases.open(areaId, releaseDigest)].map((pkg) => stepsIn(pkg, run.workflow))
    // The draft may have changed in between. What a step did holds only for the step that was there then
    const isSame = (id: string): boolean => Bun.deepEquals(before!.get(id), now!.get(id), true)

    const wanted = new Set(ids)
    const last = new Map<string, StepRow>()
    for (const row of rows) {
      const isEnd = row.kind === 'end' && row.state === 'done'
      if (!wanted.has(row.step) || !(KEY.test(row.key) || isEnd) || !isSame(row.step)) continue
      const there = last.get(row.step)
      if (!there || roundOf(row) > roundOf(there) || (roundOf(row) === roundOf(there) && row.attempt > there.attempt)) last.set(row.step, row)
    }
    const done: DoneBefore[] = []
    for (const [id, { state, output }] of last) {
      if (state === 'skipped') done.push({ id, end: 'skipped', result: { skipped: true } })
      if (state === 'failed') done.push({ id, end: 'finished', result: { failed: true } })
      if (state !== 'done') continue
      // The signs of the values that the area hides belong to a case, and this try has a case of its own
      const { value } = await content.reveal({ areaId, caseId: run.caseId, value: output === undefined ? null : ((await store.load(areaId, output)) as Json) })
      done.push({ id, end: 'finished', result: { output: (await content.check({ areaId, caseId, place: 'input', value })).value } })
    }
    return done
  }

  async keepTold({ areaId, runId, caseId }: RunScope, given: { request: ModelRequest; call: number }): Promise<void> {
    const { store, keys } = this.options
    const caseKey = await store.inArea(areaId, (tx) => readCaseKey(keys, tx, { areaId, caseId }), 'tries.key')
    // somebody has deleted the chat in this moment
    if (caseKey) await keepTold(store.objects, { areaId, runId }, caseKey, toldFrom(given))
  }

  async takeKept({ areaId, caseId, runId }: RunScope, earlier: string, ids: readonly string[]): Promise<void> {
    const { store, clock } = this.options
    const taken = new Set(ids)
    await store.inArea(areaId, async (tx) => {
      const { caseId: from } = (await getRun(tx, earlier))!
      await takeKeptOver(tx, { from, to: caseId, runId, at: clock.now() }, async () => {
        // the runs that its steps have started, each with the step of the first one that is behind it
        const startedBy = new Map<string, string | null>([[earlier, null]])
        for (const [id, step] of startedBy) for (const row of await listSteps(tx, id)) if (row.kind === 'workflow') startedBy.set(innerRunId(id, row.key), step ?? row.step)
        return ({ runId: id, requestKey }) => taken.has(startedBy.get(id) ?? stepOfRequest(requestKey))
      })
    }, 'tries.kept')
  }
}

/** The steps of a workflow by their ids, also those that stand in others. */
function stepsIn(pkg: AgentPackage, id: string): Map<string, Step> {
  const found = new Map<string, Step>()
  const workflow = pkg.workflows[id]
  if (workflow) walkSteps(workflow, (step) => void found.set(step.id, step))
  return found
}
