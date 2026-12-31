/**
 * All that the Runtime holds of one run and of the runs that its steps have started, for the test that is made of it (QUA-3). It is read as it is
 * kept, and what the area hides is put back: the made-up values take the places of the real ones, and a sign would only say that there was one.
 */
import type { CaseFiles } from '../agent-step/input-files.ts'
import type { ContentChecks, Json, JsonObject, RunEvent } from '../contracts/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import { innerRunId } from '../runs/index.ts'
import {
  type ApprovalRow, type AreaTx, connectionAskedFor, type DecisionOfRun, FINAL_RUN_STATES, getRun, isRunDeleted, type Kept, listApprovalsOfRun, listAttempts, listDecisionsOfRun, listFilesOfCase, listGivenFilesOfCase, listKeptChangesOfRun, listQuestionsOfRun, listSteps,
  type QuestionRow, type RunRow, type RunState, type StepState, type Store,
} from '../store/index.ts'

export interface SeenStep {
  key: string
  step: string
  kind: string
  state: StepState
  input: Json
  output: Json
  /** Why it failed. */
  problem?: { code: string; message: string } | null
  startedAt: Date
  endedAt: Date | null
}
export interface SeenAsk extends Pick<ApprovalRow, 'id' | 'requestKey' | 'standIn' | 'askedAt' | 'deadlineAt' | 'standInAskedAt' | 'endedAt'> {
  kind: 'approval' | 'question'
  /** Null: named people were asked. */
  role: string | null
  /** `over`: nobody has answered. `withdrawn`: the run did not wait for it any more. */
  end: 'answered' | 'over' | 'withdrawn'
  /** Of an approval: how many have to say yes. */
  peopleNeeded?: number
  said: DecisionOfRun[]
  answer: Json
}
/** Of a list that a workflow keeps, `before` and `after` are only the entry that went or came. */
export interface SeenKeptChange {
  /** Of the value: the changes of several runs stand in one order. */
  version: number
  before: Json
  after: Json
  at: Date
  /** The step that did it. */
  requestKey: string
}
export interface SeenRun {
  id: string
  workflow: string
  /** Before its steps in the order of the package: `one-letter/3>`. Empty for the run itself. */
  place: string
  state: RunState
  startedAt: Date
  startedBy: RunRow['startedBy']
  input: Json
  output: Json
  steps: SeenStep[]
  events: Array<{ at: Date; event: RunEvent }>
  asks: SeenAsk[]
  kept: SeenKeptChange[]
  /** The actions that this run did. One that another run had done is not here. */
  done: Array<{ action: string; requestKey: string; input: JsonObject }>
  /** A person has taken back something that it did. */
  isTakenBack?: boolean
}
export interface SeenFile {
  name: string
  /** Null: nobody can read anything in it. */
  text: string | null
}
export interface SeenCase {
  key: string
  package: string
  releaseId: string
  /** The run itself comes first. Not those of other packages: what they did stands in their own record, and here only what came back. */
  runs: [SeenRun, ...SeenRun[]]
  files: ReadonlyMap<string, SeenFile>
}

export interface SeenOptions {
  store: Store
  record: Pick<StoredRunRecord, 'each'>
  files: CaseFiles
  content: Pick<ContentChecks, 'reveal'>
}

/** Null: there is no such run any more, or its data is deleted. */
export async function seeCase({ store, record, files, content }: SeenOptions, { areaId, runId }: { areaId: string; runId: string }, signal: AbortSignal): Promise<SeenCase | null> {
  const run = await store.inArea(areaId, async (tx) => ((await isRunDeleted(tx, runId)) ? null : await getRun(tx, runId)), 'case_tests.run')
  if (!run) return null
  const { caseId } = run
  const load = async (kept: Kept | undefined): Promise<Json> => (kept === undefined ? null : ((await content.reveal({ areaId, caseId, value: await store.load(areaId, kept) })).value as Json))

  const seen = async (row: RunRow, place: string): Promise<SeenRun[]> => {
    signal.throwIfAborted()
    const read = await store.inArea(areaId, async (tx) => ({ steps: await listSteps(tx, row.id), asks: await asksOf(tx, row.id), kept: await listKeptChangesOfRun(tx, row.id), attempts: await listAttempts(tx, { list: 'run', runId: row.id }) }), 'case_tests.see')
    // a step that a person let go again has a row for each attempt, and the last one counts
    const last = [...new Map(read.steps.map((step) => [step.key, step])).values()]
    const steps = await Promise.all(last.map(async ({ key, step, kind, state, input, output, error, startedAt, endedAt }): Promise<SeenStep> => ({
      key, step, kind, state, input: await load(input), output: await load(output), problem: error && ((await content.reveal({ areaId, caseId, value: { code: error.code, message: error.message } })).value as SeenStep['problem']), startedAt, endedAt,
    })))
    const events: SeenRun['events'] = []
    for await (const { event, at } of record.each({ areaId, runId: row.id })) if (event.type !== 'newer') events.push({ at: new Date(at), event: (await content.reveal({ areaId, caseId, value: event as unknown as Json })).value as unknown as RunEvent })
    const asks = await Promise.all(read.asks.map(async ({ row: ask, said, kind }): Promise<SeenAsk> => ({
      ...ask, kind, said: await Promise.all(said.map(async (one) => ({ ...one, ...((await content.reveal({ areaId, caseId, value: { reason: one.reason, wanted: one.wanted } })).value as Pick<DecisionOfRun, 'reason' | 'wanted'>) }))),
      end: ask.state === 'over' || ask.state === 'withdrawn' ? ask.state : 'answered', answer: await load('answer' in ask ? ask.answer : undefined),
    })))
    const done = await Promise.all(read.attempts.filter(({ state }) => state === 'done').map(async ({ action, requestKey, input }) => ({ action, requestKey, input: (await load(input)) as JsonObject })))
    const own: SeenRun = { id: row.id, workflow: row.workflow, place, state: row.state, startedAt: row.startedAt ?? row.createdAt, startedBy: row.startedBy, input: await load(row.input), output: await load(row.output), steps, events, asks, kept: read.kept, done, isTakenBack: read.attempts.some(({ state, undoes }) => state === 'done' && undoes !== null) }
    const inner: SeenRun[] = []
    for (const { key, kind } of last) {
      const started = kind === 'workflow' ? await store.inArea(areaId, (tx) => getRun(tx, innerRunId(row.id, key)), 'case_tests.inner') : null
      if (started?.package === row.package) inner.push(...(await seen(started, `${place}${key}>`)))
    }
    return [own, ...inner]
  }

  const given = await store.inArea(areaId, async (tx) => [...(await listGivenFilesOfCase(tx, caseId)).filter(({ state }) => state === 'ready'), ...(await listFilesOfCase(tx, caseId))].map(({ id, name }) => ({ id, name })), 'case_tests.files')
  const texts = new Map<string, SeenFile>()
  for (const { id, name } of given) {
    const file = await files.read({ areaId, caseId }, id, signal)
    texts.set(id, { name, text: file?.kind === 'text' ? file.parts.map(({ text }) => text).join('\n\n') : null })
  }
  return { key: run.caseKey, package: run.package, releaseId: run.releaseId, runs: (await seen(run, '')) as [SeenRun, ...SeenRun[]], files: texts }
}

const isAsked = (state: ApprovalRow['state'] | QuestionRow['state']): boolean => state !== 'open'

/** What the steps of a run asked people. Not what an approver asked back, and not that somebody connects their own account: a test does neither. */
async function asksOf(tx: AreaTx, runId: string): Promise<Array<{ kind: SeenAsk['kind']; row: ApprovalRow | QuestionRow; said: DecisionOfRun[] }>> {
  const said = Map.groupBy(await listDecisionsOfRun(tx, runId), ({ about }) => about)
  const approvals = (await listApprovalsOfRun(tx, runId)).map((row) => ({ kind: 'approval' as const, row, said: said.get(row.id) ?? [] }))
  const questions: Array<{ kind: 'question'; row: QuestionRow; said: DecisionOfRun[] }> = []
  for (const row of await listQuestionsOfRun(tx, runId)) {
    if (row.about === null && (await connectionAskedFor(tx, row.id)) === null) questions.push({ kind: 'question', row, said: said.get(row.id) ?? [] })
  }
  return [...approvals, ...questions].filter(({ row }) => isAsked(row.state)).sort((a, b) => a.row.askedAt.getTime() - b.row.askedAt.getTime())
}

export const isOver = (state: RunState): boolean => (FINAL_RUN_STATES as readonly RunState[]).includes(state)
