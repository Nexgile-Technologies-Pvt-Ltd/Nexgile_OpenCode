/** A run as somebody else sees it: a task of the protocol, with its state, what it asks, and what it brought out (OPN-4). */
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import { type AskedTaskRow, listEndsOfRuns, listMadeFiles, listRunsOfTasks, listWaitsFor, type RunState, type RunWaitsFor, type TaskOwner } from '@nexgile/agent-runtime/store'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Caller, KeyCaller } from '../http/caller.ts'
import { approvalView } from '../inbox/approval-view.ts'
import { givenFile } from '../inbox/given-file.ts'
import { questionView } from '../inbox/question-view.ts'
import type { Runtime } from '../runtime.ts'
import { toldOf } from '../runs/told.ts'
import { wanted } from './input.ts'
import { urlOf } from './offers.ts'
import type { Artifact, Part, Task, TaskState, TaskStatus } from './protocol.ts'
import type { Asker } from './who.ts'

export const ownerOf = ({ key, person }: Asker, address: string): TaskOwner => ({ address, key: key.id, personId: person?.id ?? null })

/** What a task wants from whoever asked. */
export type Open =
  | { kind: 'question'; id: string; runId: string; title: string; text: string; form: ObjectData }
  | { kind: 'approval'; id: string; runId: string; title: string; about: JsonObject }

/**
 * Whoever reads the values of a run here. A program that may start the run reads what an access key of an operator reads over REST, and nothing of
 * what belongs to one person alone.
 */
export const readerOf = ({ key, person }: Asker): Caller => person ?? ({ ...key, role: 'operator' } satisfies KeyCaller)

const OVER: Partial<Record<RunState, TaskState>> = { done: 'TASK_STATE_COMPLETED', failed: 'TASK_STATE_FAILED', overdue: 'TASK_STATE_FAILED', canceled: 'TASK_STATE_CANCELED' }
/** Which runs can stand behind a state. */
export const RUNS_OF: Record<TaskState, readonly RunState[]> = {
  TASK_STATE_SUBMITTED: ['queued'], TASK_STATE_WORKING: ['running', 'waiting', 'paused'], TASK_STATE_INPUT_REQUIRED: ['running', 'waiting', 'paused'],
  TASK_STATE_COMPLETED: ['done'], TASK_STATE_FAILED: ['failed', 'overdue'], TASK_STATE_CANCELED: ['canceled'], TASK_STATE_REJECTED: [], TASK_STATE_AUTH_REQUIRED: [],
}

const WAITS_FOR: Record<RunWaitsFor['about'], string> = {
  approval: 'for a person here who approves the next step', question: 'for the answer of a person here', event: 'for an event of another system', time: 'for a time', worker: 'for a program of the company',
  agent: 'for another agent', connection: 'until a connection is set up again',
}
const FAILED: Partial<Record<RunState, string>> = { failed: 'The work ended without a result. The people who look after it here can see why.', overdue: 'The work was not done in the time that it has here.' }

export interface SeenTask {
  row: AskedTaskRow
  state: TaskState
  /** What it wants from whoever asks here. */
  open: Open | null
  task: Task
}

/** What waits in these runs and in those that their steps have started, the oldest first. */
async function waitsOf(runtime: Runtime, area: string, rows: readonly AskedTaskRow[]): Promise<Map<string, RunWaitsFor[]>> {
  const open = rows.filter(({ state }) => OVER[state] === undefined).map(({ runId }) => runId)
  if (open.length === 0) return new Map()
  return await runtime.store.inArea(area, async (tx) => {
    const below = await listRunsOfTasks(tx, open, { isOpen: true })
    const waits = await listWaitsFor(tx, below.map(({ id }) => id))
    const rootOf = new Map(below.map(({ root, id }) => [id, root]))
    return Map.groupBy(waits, ({ runId }) => rootOf.get(runId)!)
  }, 'a2a.waits')
}

/** The first of them that this person may answer. */
async function openFor(runtime: Runtime, area: string, { person }: Asker, waits: readonly RunWaitsFor[]): Promise<Open | null> {
  if (person === null) return null
  for (const { about, id, runId } of waits) {
    if (about === 'question') {
      const view = await questionView(runtime, area, person.id, id)
      if (view?.you.may && view.state === 'open' && view.values === 'shown') return { kind: 'question', id, runId, title: view.title, text: view.text, form: view.form as unknown as ObjectData }
    } else if (about === 'approval') {
      const view = await approvalView(runtime, area, person.id, id)
      if (view?.you.may && view.state === 'open' && view.values === 'shown') {
        return { kind: 'approval', id, runId, title: view.title, about: { action: view.action, effect: view.effect, amount: view.amount, input: view.input as JsonObject } }
      }
    }
  }
  return null
}

const saidBy = (row: AskedTaskRow, id: string, parts: Part[]): TaskStatus['message'] => ({ messageId: id, contextId: row.contextId, taskId: row.runId, role: 'ROLE_AGENT', parts })

function statusOf(row: AskedTaskRow, waits: readonly RunWaitsFor[], open: Open | null): TaskStatus {
  const timestamp = row.changedAt.toISOString()
  const over = OVER[row.state]
  if (over) return { state: over, timestamp, ...(FAILED[row.state] !== undefined && { message: saidBy(row, `${row.runId}.${row.state}`, [{ text: FAILED[row.state] }]) }) }
  if (open?.kind === 'question') {
    const { id, title, text, form } = open
    return { state: 'TASK_STATE_INPUT_REQUIRED', timestamp, message: saidBy(row, id, [{ text: [title, text, wanted(form)].filter((one) => one !== '').join('\n\n') }, { data: { question: id, title, form }, mediaType: 'application/json' }]) }
  }
  if (open?.kind === 'approval') {
    const { id, title, about } = open
    const how = `This needs your yes. Answer with one part "data": {"approval": "${id}", "answer": "yes"}, or {"approval": "${id}", "answer": "no", "reason": "…"}.`
    return { state: 'TASK_STATE_INPUT_REQUIRED', timestamp, message: saidBy(row, id, [{ text: `${title}\n\n${how}` }, { data: { approval: id, title, ...about }, mediaType: 'application/json' }]) }
  }
  if (row.state === 'queued') return { state: 'TASK_STATE_SUBMITTED', timestamp }
  const [first] = waits
  return { state: 'TASK_STATE_WORKING', timestamp, ...(row.state === 'waiting' && first && { message: saidBy(row, `${row.runId}.${first.id}`, [{ text: `It waits ${WAITS_FOR[first.about]}.` }]) }) }
}

export interface HowMuch {
  artifacts: boolean
}

export async function seenTasks(runtime: Runtime, area: string, asker: Asker, rows: readonly AskedTaskRow[], { artifacts }: HowMuch): Promise<SeenTask[]> {
  const waits = await waitsOf(runtime, area, rows)
  const brought = artifacts ? await artifactsOf(runtime, area, asker, rows.filter(({ state }) => OVER[state] !== undefined)) : null
  const seen: SeenTask[] = []
  for (const row of rows) {
    const its = waits.get(row.runId) ?? []
    const open = await openFor(runtime, area, asker, its)
    const status = statusOf(row, its, open)
    const made = brought?.get(row.runId)
    seen.push({ row, open, state: status.state, task: { id: row.runId, contextId: row.contextId, status, ...(made && made.length > 0 && { artifacts: made }) } })
  }
  return seen
}

const LARGEST_RESULT = 10_000_000

/** What the runs that are over have brought out: the result, and the files that an agent has written. Only what this caller may read. */
async function artifactsOf(runtime: Runtime, area: string, asker: Asker, rows: readonly AskedTaskRow[]): Promise<Map<string, Artifact[]>> {
  const found = new Map<string, Artifact[]>()
  if (rows.length === 0) return found
  const ids = rows.map(({ runId }) => runId)
  const { ends, files } = await runtime.store.inArea(area, async (tx) => {
    // a step can have started another workflow, whose agent has written the file
    const rootOf = new Map((await listRunsOfTasks(tx, ids, { isOpen: false })).map(({ root, id }) => [id, root]))
    return { ends: await listEndsOfRuns(tx, ids), files: Map.groupBy(await listMadeFiles(tx, [...rootOf.keys()]), ({ runId }) => rootOf.get(runId!)!) }
  }, 'a2a.results')
  for (const { runId, address } of rows) {
    const number = ends.get(runId)
    const all: Artifact[] = []
    if (number !== undefined) {
      const { events: kept } = await runtime.record.page({ areaId: area, runId, after: number - 1, limit: 1, size: { ofOne: LARGEST_RESULT, ofAll: Number.MAX_SAFE_INTEGER } })
      const { events: [told] } = await toldOf(runtime, { area, runId }, kept, readerOf(asker))
      const output = told?.values === 'shown' ? ((told.event as { output?: Json }).output ?? null) : null
      if (output !== null) all.push({ artifactId: 'result', name: 'Result', parts: partsOf(output) })
    }
    for (const { id, name, type } of files.get(runId) ?? []) {
      if ((await givenFile(runtime, area, readerOf(asker), id)) === null) continue
      all.push({ artifactId: `file-${id}`, name, parts: [{ url: `${urlOf(runtime.settings, area, address)}/files/${id}`, filename: name, mediaType: type }] })
    }
    found.set(runId, all)
  }
  return found
}

/** Fields as data. Many callers read no data at all: when all that came is one text, it stands beside them as a text. */
function partsOf(output: Json): Part[] {
  const values = typeof output === 'object' && output !== null && !Array.isArray(output) ? Object.values(output) : []
  const text = typeof output === 'string' ? output : values.length === 1 && typeof values[0] === 'string' ? values[0] : null
  return [...(text === null ? [] : [{ text }]), ...(typeof output === 'string' ? [] : [{ data: output, mediaType: 'application/json' }])]
}
