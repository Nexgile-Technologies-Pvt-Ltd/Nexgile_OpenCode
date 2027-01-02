/**
 * What others can do with our agents over the protocol (OPN-4). A message begins a run by the same way as a start over REST, or answers what a run
 * asks as its person does in the inbox. Nothing here decides anything itself: the limits, the approvals, the checks of the content and the record
 * hold because it is the same run.
 */
import { CHOICES_HEADER, choicesInHeader, type NamedChoices, NO_CHOICES_IN_HEADER } from '@nexgile/agent-runtime/connection-choices'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import type { FileBeside } from '@nexgile/agent-runtime/files'
import {
  addAskedTask, addContext, type AreaTx, type AskedTaskRow, countAskedTasks, findContext, getAskedTask, holdAskedTask, isSaveable, listAskedTasks, setTaskAnswers,
} from '@nexgile/agent-runtime/store'
import type { TalkRefusal, TalkRefused } from '@nexgile/agent-runtime/conversations'
import type { StartRefusal, StartRefused } from '@nexgile/agent-runtime/triggers'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { isProgramKey } from '../http/caller.ts'
import { overBudget } from '../http/errors.ts'
import { errorWords } from '../log.ts'
import type { Runtime } from '../runtime.ts'
import { rolesOf } from '../runs/may-see.ts'
import { type Meant, meantBy, saidIn, type SentFile } from './input.ts'
import { type OpenOffer, signedCardOf, triggerFor } from './offers.ts'
import { AskedError, type AskedCode, invalid, isOver, type Message, noSuchTask, type Requests, type Task } from './protocol.ts'
import { type HowMuch, type Open, ownerOf, RUNS_OF, type SeenTask, seenTasks } from './tasks.ts'
import type { Asker } from './who.ts'

export interface Asking {
  runtime: Runtime
  offer: OpenOffer
  asker: Asker
  request: Request
}

const LONGEST_ID = 200
const MOST_IN_A_PAGE = 100
const USUAL_PAGE = 50
/** Of tasks that work, the program itself has to look which of them ask something. It looks at so many, the newest. */
const MOST_LOOKED_AT = 1_000

// ── one task ──────────────────────────────────────────────────────────────

/** The task, or that there is none: also for one of somebody else. */
export async function taskRow({ runtime, offer, asker }: Asking, id: string): Promise<AskedTaskRow> {
  const row = id.length > LONGEST_ID || !isSaveable(id) ? null : await runtime.store.inArea(offer.area, (tx) => getAskedTask(tx, id, ownerOf(asker, offer.row.address)), 'a2a.task')
  if (!row) throw noSuchTask(id)
  return row
}

export async function seenTask({ runtime, offer, asker }: Asking, row: AskedTaskRow, how: HowMuch = { artifacts: true }): Promise<SeenTask> {
  return (await seenTasks(runtime, offer.area, asker, [row], how))[0]!
}

export async function getTask(asking: Asking, { id, historyLength }: Requests['GetTask']): Promise<Task> {
  assertLength(historyLength, 'historyLength')
  return (await seenTask(asking, await taskRow(asking, id))).task
}

export function assertLength(length: number | undefined, field: string): void {
  if (length !== undefined && length < 0) throw invalid([{ field, description: 'is less than 0' }])
}
/** What a caller names itself: at most 200 signs. */
export const assertId = (id: string | undefined, field: string): void => {
  if (id !== undefined && (id.length > LONGEST_ID || /\p{Cc}/u.test(id) || !id.isWellFormed())) throw invalid([{ field, description: `is not a name of 1 to ${LONGEST_ID} signs that everybody can see` }])
}

// ── a list ────────────────────────────────────────────────────────────────

const tokenOf = ({ changedAt, runId }: Pick<AskedTaskRow, 'changedAt' | 'runId'>): string => Buffer.from(JSON.stringify([changedAt.toISOString(), runId])).toString('base64url')
function placeOfToken(token: string): { changedAt: Date; runId: string } {
  try {
    const [at, runId] = JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as unknown[]
    const changedAt = new Date(typeof at === 'string' ? at : Number.NaN)
    // a time as it writes them, and no other one: the database does not have every year of a Date
    if (typeof runId === 'string' && isSaveable(runId) && /^\d{4}-/.test(String(at)) && !Number.isNaN(changedAt.getTime())) return { changedAt, runId }
  } catch {
    // the same words as for every other one that is not ours
  }
  throw invalid([{ field: 'pageToken', description: 'is none that this agent has given' }])
}

export interface TaskPage {
  tasks: Task[]
  /** Empty: this was the last page. */
  nextPageToken: string
  pageSize: number
  totalSize: number
}

export async function listTasks({ runtime, offer, asker }: Asking, wanted: Requests['ListTasks']): Promise<TaskPage> {
  const { contextId, status, pageSize = USUAL_PAGE, pageToken, historyLength, statusTimestampAfter, includeArtifacts = false } = wanted
  if (pageSize < 1 || pageSize > MOST_IN_A_PAGE) throw invalid([{ field: 'pageSize', description: `is not between 1 and ${MOST_IN_A_PAGE}` }])
  assertLength(historyLength, 'historyLength')
  assertId(contextId, 'contextId')
  const owner = ownerOf(asker, offer.row.address)
  const before = pageToken === undefined ? undefined : placeOfToken(pageToken)
  const filter = { ...(contextId !== undefined && { contextId }), ...(status && { states: RUNS_OF[status] }), ...(statusTimestampAfter !== undefined && { since: new Date(statusTimestampAfter) }) }
  const isAsked = asker.person !== null && (status === 'TASK_STATE_WORKING' || status === 'TASK_STATE_INPUT_REQUIRED')
  if (status === 'TASK_STATE_INPUT_REQUIRED' && asker.person === null) return { tasks: [], nextPageToken: '', pageSize, totalSize: 0 }
  // whether a task waits for this very person stands in no column
  const ids = isAsked ? (await seenTasks(runtime, offer.area, asker, await runtime.store.inArea(offer.area, (tx) => listAskedTasks(tx, owner, { ...filter, limit: MOST_LOOKED_AT }), 'a2a.list'), { artifacts: false })).filter(({ state }) => state === status).map(({ row }) => row.runId) : undefined
  const { rows, totalSize } = await runtime.store.inArea(offer.area, async (tx) => ({
    rows: await listAskedTasks(tx, owner, { ...filter, ...(ids && { ids }), ...(before && { before }), limit: pageSize + 1 }), totalSize: ids ? ids.length : await countAskedTasks(tx, owner, filter),
  }), 'a2a.list')
  const page = rows.slice(0, pageSize)
  const seen = await seenTasks(runtime, offer.area, asker, page, { artifacts: includeArtifacts })
  return { tasks: seen.map(({ task }) => task), nextPageToken: rows.length > pageSize ? tokenOf(page.at(-1)!) : '', pageSize, totalSize }
}

// ── a message ─────────────────────────────────────────────────────────────

/** What goes with the task in the same transaction, such as where its caller wants to hear of it. */
export type AlsoWrite = (tx: AreaTx, runId: string) => Promise<void>

/** Takes a message, and answers as soon as it is written down. */
export async function takeMessage(asking: Asking, message: Message, alsoWrite?: AlsoWrite): Promise<{ row: AskedTaskRow; isNew: boolean }> {
  assertId(message.messageId, 'message.messageId')
  assertId(message.contextId, 'message.contextId')
  if (message.taskId === undefined) return await (asking.offer.offered.kind === 'agent' ? say(asking, message, alsoWrite) : begin(asking, message, alsoWrite))
  const row = await taskRow(asking, message.taskId)
  if (message.contextId !== undefined && message.contextId !== row.contextId) throw invalid([{ field: 'message.contextId', description: 'is not the one of this task' }])
  await answer(asking, row, message)
  if (alsoWrite) await asking.runtime.store.inArea(asking.offer.area, (tx) => alsoWrite(tx, row.runId), 'a2a.also')
  return { row: await taskRow(asking, row.runId), isNew: false }
}

/** The protocol has no field for it, so the program says it in a header, as an agent of another kit does. */
function chosenIn({ headers }: Request): NamedChoices | undefined {
  const chosen = choicesInHeader(headers.get(CHOICES_HEADER))
  if (chosen === null) throw new AskedError('INVALID_PARAMS', NO_CHOICES_IN_HEADER, { about: { reason: 'choice_wrong' } })
  return chosen
}

const CODES: Record<StartRefusal, AskedCode> = {
  no_such_workflow: 'NOT_THERE', not_started_this_way: 'NOT_THERE', not_open: 'NOT_ALLOWED', case_taken: 'UNSUPPORTED_OPERATION', say_which: 'INVALID_PARAMS', release_revoked: 'AWAY', release_unusable: 'AWAY', no_connection: 'AWAY',
  input_wrong: 'INVALID_PARAMS', no_case_key: 'INVALID_PARAMS', case_key_hidden: 'INVALID_PARAMS', content_refused: 'INVALID_PARAMS', header_wrong: 'INVALID_PARAMS', choice_wrong: 'INVALID_PARAMS', other_choice: 'UNSUPPORTED_OPERATION', no_json: 'INVALID_PARAMS', other_input: 'INVALID_PARAMS', tries_wrong: 'INVALID_PARAMS',
  busy: 'AWAY', files_wait: 'AWAY', budget_over: 'TOO_MANY', runtime_full: 'AWAY', only_thanks: 'UNSUPPORTED_OPERATION',
}
function refusedStart({ reason, message, fields, stop, say }: StartRefused, meant: Meant): AskedError {
  const headers = stop ? overBudget(stop).headers : reason === 'busy' || reason === 'files_wait' ? { 'retry-after': '10' } : undefined
  if (reason === 'other_input') return invalid([{ field: 'message.messageId', description: 'came before with another content. Give each message a number of its own' }])
  const violations = CODES[reason] === 'INVALID_PARAMS' ? (fields ?? []).map(({ field, message: words }) => ({ field: meant.placeOf(field), description: words })) : []
  return new AskedError(CODES[reason], say ?? message, { ...(violations.length > 0 && { violations }), about: { reason }, ...(headers && { headers }) })
}

async function begin(asking: Asking, message: Message, alsoWrite?: AlsoWrite): Promise<{ row: AskedTaskRow; isNew: boolean }> {
  const { runtime, offer, asker, request } = asking
  const { area, row: { address }, offered } = offer
  const { trigger, openTo, isTheirs } = triggerFor(offer, asker)
  const by = asker.person && isTheirs ? ({ kind: 'person', id: asker.person.id } as const) : ({ kind: 'api', id: asker.key.id } as const)
  const meant = meantBy(message, offered.pkg.workflows[offered.id]!.input, { takesFiles: runtime.files.isOn(area) })
  const owner = ownerOf(asker, address)
  const task = { ...owner, contextId: message.contextId ?? Bun.randomUUIDv7(), messageId: message.messageId, conversationId: null, turnId: null, begunAt: runtime.clock.now() }
  return await withFiles(asking, meant.files, by, async (filesBeside) => {
    const result = await runtime.starts.start({
      areaId: area, workflow: offered.id, package: offered.pkg.manifest.name, trigger: trigger.id, input: meant.input, headers: request.headers, connections: chosenIn(request), by, inTheirName: isTheirs, ...(isTheirs && isProgramKey(asker.key) && { throughKey: asker.key.id }),
      // the same message of the same program, in the name of the same person, is the same request
      idempotencyKey: JSON.stringify(['a2a', address, asker.key.id, message.messageId]),
      ...(openTo && { openTo, seesOnlyOwn: true }), ...(filesBeside.length > 0 && { filesBeside }),
      async alsoWrite(tx, runId) {
        await addAskedTask(tx, { ...task, runId })
        await alsoWrite?.(tx, runId)
      },
    })
    if (result.kind === 'refused') throw refusedStart(result, meant)
    const row = await runtime.store.inArea(area, (tx) => getAskedTask(tx, result.runId, owner), 'a2a.task')
    if (!row) throw new AskedError('UNSUPPORTED_OPERATION', 'This was handed in before, and not by you: the same piece of work is not done twice.', { about: { reason: 'case_taken' } })
    return { value: { row, isNew: result.isNew }, areUsed: result.isNew }
  })
}

/** Takes the files in, and lets go of those that nothing has begun with. */
async function withFiles<T>({ runtime, offer: { area } }: Asking, sent: readonly SentFile[], by: { kind: 'person' | 'api'; id: string }, work: (files: FileBeside[]) => Promise<{ value: T; areUsed: boolean }>): Promise<T> {
  const files: FileBeside[] = []
  let areUsed = false
  const refuse = ({ reason, message }: { reason: string; message: string }, at: string) =>
    reason === 'file_too_large' ? new AskedError('TOO_LARGE', message, { about: { reason } }) : reason === 'too_many_files' || reason === 'area_full' || reason === 'runtime_full' ? new AskedError('TOO_MANY', message, { about: { reason } }) : invalid([{ field: at, description: message }])
  try {
    for (const { field, name, type, bytes, at } of sent) {
      const begun = await runtime.files.begin({ areaId: area, by, name, type, size: bytes.byteLength })
      if (begun.kind === 'refused') throw refuse(begun, at)
      files.push({ field, id: begun.file.id })
      const received = await runtime.files.receive({ areaId: area, id: begun.file.id, by, from: 0, bytes: once(bytes), isEnd: true })
      if (received.kind === 'refused') throw refuse(received, at)
    }
    const done = await work(files)
    areUsed = done.areUsed
    return done.value
  } finally {
    // one that cannot be deleted now goes when its time is over
    if (!areUsed) for (const { id } of files) await runtime.files.drop(area, id, by).catch((err: unknown) => runtime.log.warn('unused_files_left', { area, ...errorWords(err) }))
  }
}
async function* once(bytes: Uint8Array): AsyncIterable<Uint8Array> {
  yield bytes
}

// ── a message to somebody who talks ───────────────────────────────────────

const TALK_CODES: Record<TalkRefusal, AskedCode> = {
  no_such_agent: 'NOT_ALLOWED', no_such_conversation: 'UNSUPPORTED_OPERATION', release_revoked: 'AWAY', release_unusable: 'AWAY', ended: 'UNSUPPORTED_OPERATION', too_many_messages: 'UNSUPPORTED_OPERATION', empty: 'INVALID_PARAMS', too_long: 'INVALID_PARAMS',
  content_refused: 'INVALID_PARAMS', header_wrong: 'INVALID_PARAMS', choice_wrong: 'INVALID_PARAMS', files_wrong: 'INVALID_PARAMS', files_wait: 'AWAY', other_message: 'INVALID_PARAMS', not_failed: 'UNSUPPORTED_OPERATION', no_such_summary: 'UNSUPPORTED_OPERATION',
  summary_changed: 'UNSUPPORTED_OPERATION', result_unknown: 'UNSUPPORTED_OPERATION', busy: 'AWAY', budget_over: 'TOO_MANY', runtime_full: 'AWAY', held: 'UNSUPPORTED_OPERATION',
  no_such_sheet: 'UNSUPPORTED_OPERATION', sheet_changed: 'UNSUPPORTED_OPERATION', sheet_wrong: 'INVALID_PARAMS', sheet_full: 'UNSUPPORTED_OPERATION',
}
function refusedTalk({ reason, message, fields, stop }: TalkRefused, files: readonly SentFile[]): AskedError {
  if (reason === 'other_message') return invalid([{ field: 'message.messageId', description: 'came before with another content. Give each message a number of its own' }])
  if (reason === 'no_such_agent') return new AskedError('NOT_ALLOWED', 'This person may not talk with this agent.', { about: { reason } })
  const headers = stop ? overBudget(stop).headers : reason === 'busy' || reason === 'files_wait' ? { 'retry-after': '10' } : undefined
  const violations = TALK_CODES[reason] !== 'INVALID_PARAMS' ? [] : (fields ?? [{ field: '', message }]).map((one) => ({ field: files[Number(/^files\.(\d+)/.exec(one.field)?.[1] ?? -1)]?.at ?? 'message.parts', description: one.message }))
  return new AskedError(TALK_CODES[reason], message, { ...(violations.length > 0 && { violations }), about: { reason }, ...(headers && { headers }) })
}

/** Another message began a conversation for the same context a moment ago. */
class ContextTaken extends Error {
  override readonly name = 'ContextTaken'
}

/** What belongs together for the caller is one conversation here, and each message in it is a task. */
async function say(asking: Asking, message: Message, alsoWrite?: AlsoWrite): Promise<{ row: AskedTaskRow; isNew: boolean }> {
  const { runtime, offer: { area, row: { address }, offered }, asker, request } = asking
  const { store, clock, conversations } = runtime
  // `triggerFor` is for workflows: with an agent of a chat only people talk, or whoever proves that one of them has sent it
  if (!asker.person) throw new AskedError('NOT_ALLOWED', 'Only people talk with this agent. Come with a token of the sign-in service that was made for a person.')
  const { person } = asker
  const { text, files } = saidIn(message, { takesFiles: runtime.files.isOn(area) })
  const owner = ownerOf(asker, address)
  const contextId = message.contextId ?? Bun.randomUUIDv7()
  const context = { address, key: asker.key.id, personId: person.id, contextId }
  const roles = rolesOf(person, area)
  return await withFiles(asking, files, { kind: 'person', id: person.id }, async (filesBeside) => {
    const common = { areaId: area, person: { id: person.id, roles }, text, ...(filesBeside.length > 0 && { files: filesBeside.map(({ id }) => id) }), headers: request.headers, key: JSON.stringify(['a2a', address, asker.key.id, message.messageId]), ...(isProgramKey(asker.key) && { throughKey: asker.key.id }) }
    const send = async (): Promise<Awaited<ReturnType<typeof conversations.send>>> => {
      const conversation = await store.inArea(area, (tx) => findContext(tx, context), 'a2a.context')
      const write = async (tx: AreaTx, { conversation: id, turn, runId }: { conversation: string; turn: number; runId: string }): Promise<void> => {
        if (conversation === null && !(await addContext(tx, context, { conversationId: id, at: clock.now() }))) throw new ContextTaken()
        await addAskedTask(tx, { ...owner, runId, contextId, messageId: message.messageId, conversationId: id, turnId: String(turn), begunAt: clock.now() })
        await alsoWrite?.(tx, runId)
      }
      return await (conversation === null ? conversations.begin({ ...common, package: offered.pkg.manifest.name, agent: offered.id, connections: chosenIn(request), alsoWrite: write }) : conversations.send({ ...common, conversation, alsoWrite: write }))
    }
    const taken = await send().catch((error: unknown) => {
      if (error instanceof ContextTaken) return send()
      throw error
    })
    if (taken.kind === 'refused') throw refusedTalk(taken, files)
    const row = await store.inArea(area, (tx) => getAskedTask(tx, taken.runId, owner), 'a2a.task')
    if (!row) throw new AskedError('UNSUPPORTED_OPERATION', 'This message was sent before, and not over this address.', { about: { reason: 'case_taken' } })
    return { value: { row, isNew: taken.isNew }, areUsed: taken.isNew }
  })
}

// ── an answer ─────────────────────────────────────────────────────────────

/** Gives what a task asks: the answer to a question, or a yes or no to an approval. Only the person who may do that in the inbox can do it here. */
async function answer(asking: Asking, row: AskedTaskRow, message: Message): Promise<void> {
  const { runtime, offer: { area }, asker } = asking
  const { state, open } = await seenTask(asking, row, { artifacts: false })
  /** Whether this very message was an answer that counted. It can come twice at once, and then the second one is late. */
  const hasCounted = async (): Promise<boolean> => (await taskRow(asking, row.runId)).answers.some((one) => one.message === message.messageId)
  // it began the task, or it came already. This is read after the state, which it may have changed
  if (row.messageId === message.messageId || (await hasCounted())) return
  if (isOver(state)) throw new AskedError('UNSUPPORTED_OPERATION', 'This task is over, and takes no message any more. Send one without a taskId to begin another task.', { about: { taskId: row.runId, state } })
  if (!open || !asker.person) throw new AskedError('UNSUPPORTED_OPERATION', 'This task does not ask you anything now. It goes on by itself.', { about: { taskId: row.runId, state } })
  const give = open.kind === 'question' ? questionAnswer(message, open) : approvalAnswer(message, open)
  // in the transaction of the answer: so a message that is there has counted, also when the program dies in the middle
  const alsoWrite = async (tx: AreaTx): Promise<void> => setTaskAnswers(tx, row.runId, [...(await holdAskedTask(tx, row.runId)), { message: message.messageId, to: open.id }])
  const late = async (): Promise<void> => {
    if (!(await hasCounted())) throw new AskedError('UNSUPPORTED_OPERATION', 'Somebody was faster: this was answered already, or its time is over.', { about: { taskId: row.runId } })
  }
  const person = asker.person.id
  let result: Awaited<ReturnType<typeof runtime.questions.answer>> | Awaited<ReturnType<typeof runtime.approvals.decide>>
  if (give.kind === 'decision') result = await runtime.approvals.decide({ areaId: area, approvalId: open.id, person, answer: give.answer, reason: give.reason, wanted: give.wanted, ...(give.cameAgain !== null && { cameAgain: give.cameAgain }), alsoWrite })
  else {
    const input = { ...give.meant.input }
    for (const { field, name, type, bytes, at } of give.meant.files) {
      const added = await runtime.questions.addFile({ areaId: area, questionId: open.id, person, field, name, type, bytes })
      if (added.kind === 'late') return await late()
      if (added.kind === 'refused') throw invalid([{ field: at, description: added.problem.message }])
      input[field] = Array.isArray(input[field]) ? [...(input[field] as unknown[]), added.file.id] : (open as Extract<Open, { kind: 'question' }>).form.properties[field]?.type === 'array' ? [added.file.id] : added.file.id
    }
    result = await runtime.questions.answer({ areaId: area, questionId: open.id, person, answer: input as JsonObject, alsoWrite })
  }
  if (result.kind === 'taken') return
  if (result.kind === 'late') return await late()
  const problems = (result.problem.details as { problems?: Array<{ field: string; message: string }> } | undefined)?.problems ?? []
  throw invalid(problems.length > 0 ? problems.map(({ field, message: words }) => ({ field: give.kind === 'fields' ? give.meant.placeOf(field) : `message.parts[0].data.${field}`, description: words })) : [{ field: 'message.parts', description: result.problem.message }], result.problem.message)
}

const questionAnswer = (message: Message, { form }: { form: ObjectData }) => ({ kind: 'fields' as const, meant: meantBy(message, form, { takesFiles: true }) })

const DECISION: ObjectData = { type: 'object', properties: { approval: { type: 'string' }, answer: { type: 'string', enum: ['yes', 'no'] }, reason: { type: 'string' }, cameAgain: { type: 'integer' }, wanted: { type: 'object', properties: {} } }, required: ['approval', 'answer'] }
/** A yes is only one when it names what it is for: a word in a text is none. */
function approvalAnswer(message: Message, { id }: { id: string }): { kind: 'decision'; answer: 'yes' | 'no'; reason: string | null; cameAgain: number | null; wanted: JsonObject | null } {
  const { input: { approval, answer: said, reason, cameAgain, wanted: other }, placeOf } = meantBy(message, DECISION, { takesFiles: false })
  const wrong = [
    ...(approval === id ? [] : [{ field: placeOf('approval'), description: `is not "${id}", which this task asks for now` }]),
    ...(said === 'yes' || said === 'no' ? [] : [{ field: placeOf('answer'), description: 'is neither "yes" nor "no"' }]),
    ...(reason === undefined || reason === null || typeof reason === 'string' ? [] : [{ field: placeOf('reason'), description: 'is not a text' }]),
    ...(cameAgain === undefined || cameAgain === null || (typeof cameAgain === 'number' && Number.isInteger(cameAgain) && cameAgain >= 0) ? [] : [{ field: placeOf('cameAgain'), description: 'is not a whole number' }]),
    ...(other === undefined || other === null || (typeof other === 'object' && !Array.isArray(other)) ? [] : [{ field: placeOf('wanted'), description: 'is not an object' }]),
  ]
  if (wrong.length > 0) throw invalid(wrong)
  return { kind: 'decision', answer: said as 'yes' | 'no', reason: (reason as string | null | undefined) ?? null, cameAgain: (cameAgain as number | null | undefined) ?? null, wanted: (other as JsonObject | null | undefined) ?? null }
}

// ── an end ────────────────────────────────────────────────────────────────

/** Ends the run between two of its steps. What was sent to a system is not called back, and what is not done yet is not done any more. */
export async function cancelTask(asking: Asking, id: string): Promise<AskedTaskRow> {
  const { runtime, offer: { area }, asker } = asking
  const row = await taskRow(asking, id)
  const notNow = () => new AskedError('TASK_NOT_CANCELABLE', 'This task is over: there is nothing to cancel.', { about: { taskId: row.runId } })
  const who = asker.person ? ({ kind: 'person', id: asker.person.id } as const) : ({ kind: 'access_key', id: asker.key.id } as const)
  if (row.endedAt !== null) throw notNow()
  if (row.conversationId !== null && asker.person) {
    if (!(await runtime.conversations.stop(area, asker.person.id, row.conversationId, Number(row.turnId)))?.length) throw notNow()
    return row
  }
  const result = await runtime.switches.set(area, { covers: 'run', id: row.worksIn, form: 'end', allowsReserve: false, reason: 'Whoever asked for this over A2A has canceled it.' }, who)
  if (result.kind === 'refused') throw notNow()
  return row
}

/** The longer card, for whoever may ask. */
export const longCard = async ({ runtime, offer: { area, row, offered } }: Asking): Promise<JsonObject> => (await signedCardOf(runtime, area, row.address, offered, { isLong: true })).card
