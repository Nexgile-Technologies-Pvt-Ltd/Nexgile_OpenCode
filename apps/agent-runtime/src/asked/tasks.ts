/** A run as somebody else sees it: a task of the protocol, with its state, what it asks, and what it brought out (OPN-4). */
import { leftOutIn, unsourcedIn, withWords } from '@nexgile/agent-runtime/claims'
import { AtOnce } from '@nexgile/agent-runtime/clock'
import type { Json, JsonObject } from '@nexgile/agent-runtime/contracts'
import type { HeldPart, MessageView } from '@nexgile/agent-runtime/conversations'
import { type AskedTaskRow, listEndsOfRuns, listMadeFiles, listRunsOfTasks, listWaitsFor, runsWithSomethingLeft, type RunState, type RunWaitsFor, type TaskOwner } from '@nexgile/agent-runtime/store'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import { realNow } from '@nexgile/agent-spec/tests-reach'
import { type Caller, isProgramKey, type KeyCaller } from '../http/caller.ts'
import { type ApprovalView, approvalView } from '../inbox/approval-view.ts'
import { givenFile, isShut } from '../inbox/given-file.ts'
import { questionView } from '../inbox/question-view.ts'
import type { Runtime } from '../runtime.ts'
import type { CameAgain } from '../runs/came-again.ts'
import { readEnd, type Said } from '../runs/end-of-run.ts'
import type { WantedDay } from '../runs/wanted.ts'
import { wanted } from './input.ts'
import { urlOf } from './offers.ts'
import type { Artifact, Part, Task, TaskState, TaskStatus } from './protocol.ts'
import type { Asker } from './who.ts'

export const ownerOf = ({ key, person }: Asker, address: string): TaskOwner => ({ address, key: key.id, personId: person?.id ?? null })

/** What a task wants from whoever asked. */
export type Open =
  | { kind: 'question'; id: string; runId: string; title: string; text: string; form: ObjectData; cameAgain?: JsonObject; wantedBy?: WantedDay }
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

export const WAITS_FOR: Record<RunWaitsFor['about'], string> = {
  approval: 'for a person here who approves the next step', question: 'for the answer of a person here', event: 'for an event of another system', time: 'for a time', worker: 'for a program of the company',
  agent: 'for another agent', connection: 'until a connection is set up again', file: 'until the pages of a file are read', stop: 'until the work here may go on again', model: 'until a model has time for it',
}
const FAILED: Partial<Record<RunState, string>> = { failed: 'The work ended without a result. The people who look after it here can see why.', overdue: 'The work was not done in the time that it has here.' }
/** Of a task that ended in the middle. What it was stands in no answer: these are the systems of the company. */
const LEFT = 'Something that it had done by then in the systems here stays as it is. The people who look after it here can see it.'

export interface SeenTask {
  row: AskedTaskRow
  state: TaskState
  /** What it wants from whoever asks here. */
  open: Open | null
  task: Task
}

/** What waits in these runs and in those that their steps have started, the oldest first. */
export async function waitsOf(runtime: Pick<Runtime, 'store'>, area: string, rows: ReadonlyArray<Pick<AskedTaskRow, 'worksIn' | 'state'>>): Promise<Map<string, RunWaitsFor[]>> {
  const open = rows.filter(({ state }) => OVER[state] === undefined).map(({ worksIn }) => worksIn)
  if (open.length === 0) return new Map()
  return await runtime.store.inArea(area, async (tx) => {
    const below = await listRunsOfTasks(tx, open, { isOpen: true })
    const waits = await listWaitsFor(tx, below.map(({ id }) => id))
    const rootOf = new Map(below.map(({ root, id }) => [id, root]))
    return Map.groupBy(waits, ({ runId }) => rootOf.get(runId)!)
  }, 'a2a.waits')
}

/** The first of them that this person may answer. An approval is only given by themselves, and never by a program with a key that speaks for them (TLK-3). */
async function openFor(runtime: Runtime, area: string, { key, person }: Asker, waits: readonly RunWaitsFor[]): Promise<Open | null> {
  if (person === null) return null
  for (const { about, id, runId } of waits) {
    if (about === 'question') {
      const view = await questionView(runtime, area, person.id, id)
      if (view?.you.may && view.state === 'open' && view.values === 'shown') return { kind: 'question', id, runId, title: view.title, text: view.text, form: view.form as unknown as ObjectData, ...(view.cameAgain !== null && { cameAgain: cameAgainToAsk(view.cameAgain) }), ...(view.wanted !== null && { wantedBy: view.wanted }) }
    } else if (about === 'approval' && !isProgramKey(key)) {
      const view = await approvalView(runtime, area, person.id, id)
      if (view?.you.may && view.state === 'open' && view.values === 'shown') {
        return { kind: 'approval', id, runId, title: view.title, about: { action: view.action, effect: view.effect, amount: view.amount, input: view.input as JsonObject, ...forReal(view), ...(view.mailSender !== null && { mailSender: view.mailSender }), ...(view.mailInCopy && { mailInCopy: true }), ...(view.cameAgain !== null && { cameAgain: cameAgainToAsk(view.cameAgain) }), ...(view.wanted !== null && { wantedBy: { ...view.wanted } }) } }
      }
    }
  }
  return null
}

/** In an area for tests: who would get it for real all the same, or the system of which nothing says that it is one for tests. */
export function forReal({ checks, input, realSystem }: Pick<ApprovalView, 'checks' | 'input' | 'realSystem'>): JsonObject {
  const real = realNow(checks, input)
  if (real === null) return realSystem === undefined ? {} : { realSystem }
  const { written, hasMore, inPackage, answers, everybody } = real
  const who = [...written, ...(hasMore ? ['others'] : []), ...(inPackage ? ['an address that stands in the package'] : []), ...(answers ? ['whoever is answered'] : []), ...(everybody ? ['everybody who can read it'] : [])]
  return { realPeople: who.length > 0 ? who : ['somebody outside of the company'] }
}

const saidBy = (row: AskedTaskRow, id: string, parts: Part[]): TaskStatus['message'] => ({ messageId: id, contextId: row.contextId, taskId: row.runId, role: 'ROLE_AGENT', parts })

/** What came later for the case, for a program that shows it to the person: how many things, when the last one came, and what that one says otherwise. */
const cameAgainToAsk = ({ came, last: { at, differs } }: CameAgain): JsonObject => ({ came, at: new Date(at).toISOString(), differs: (differs ?? []) as unknown as Json })

const CAME_LATER = 'Something else came for this case after the work on it had begun, and "cameAgain" says what is different: show that to the person first. '

const WANTS: Readonly<Record<WantedDay['what'], string>> = { answer: 'An answer is wanted by', money: 'Money is wanted by', send: 'Something is to be sent by', do: 'Something is to be done by', offer: 'An offer holds until' }
/** The day that a letter has set, before the question. What the person has said themselves does not come here. */
const setDay = ({ what, day, isOver, isLast }: WantedDay): string => `${WANTS[what]} ${day}, as a letter in this matter says${isLast ? ', with what happens otherwise' : ''}.${isOver ? ' That day is over.' : ''} `

/** What another program shows to the person whose yes is needed: in words, and for the program. */
export function approvalToAsk({ id, title, about }: Extract<Open, { kind: 'approval' }>): Part[] {
  const real = about.realPeople !== undefined ? `This comes from an area for tests, but after a yes it goes out for real, to: ${(about.realPeople as string[]).join('; ')}. Show that to the person first. ` : about.realSystem === undefined ? '' : `This comes from an area for tests, but nothing says that the system behind "${String(about.realSystem)}" is one for tests too. So it can happen for real. `
  const sender = about.mailSender === undefined ? '' : about.mailSender === 'failed' ? 'The check of who sent the email behind this has failed: most often somebody else wrote this address into it. ' : about.mailSender === 'passed_on' ? 'The letter behind this came through a form of a website, and nothing proves who has filled it in, so ask the person another way first. ' : about.mailSender === 'through_colleague' ? 'A colleague has passed on the letter behind this, and nothing proves who has written it, so ask the person another way first. ' : 'Nothing proves that the email behind this comes from the address in it, so ask the person another way first. '
  const copy = about.mailInCopy === undefined ? '' : 'The email behind this is written to somebody else, and the mailbox that it came into stands only in its copy, so ask whether they do it already. '
  const came = about.cameAgain === undefined ? null : (about.cameAgain as { came: number }).came
  const again = came === null ? '' : CAME_LATER
  const day = about.wantedBy === undefined ? '' : setDay(about.wantedBy as unknown as WantedDay)
  const how = `${day}${real}${sender}${copy}${again}This needs your yes. Answer with one part "data": {"approval": "${id}", "answer": "yes"${came === null ? '' : `, "cameAgain": ${came}`}}, or {"approval": "${id}", "answer": "no", "reason": "…"}.`
  return [{ text: `${title}\n\n${how}` }, { data: { approval: id, title, ...about }, mediaType: 'application/json' }]
}

function statusOf(row: AskedTaskRow, waits: readonly RunWaitsFor[], open: Open | null, why: string | null, hasLeft: boolean): TaskStatus {
  const timestamp = row.changedAt.toISOString()
  const over = OVER[row.state]
  if (over) {
    const words = [why ?? FAILED[row.state], hasLeft ? LEFT : undefined].filter((one) => one !== undefined).join(' ')
    return { state: over, timestamp, ...(words !== '' && { message: saidBy(row, `${row.runId}.${row.state}`, [{ text: words }]) }) }
  }
  if (open?.kind === 'question') {
    const { id, title, text, form, cameAgain, wantedBy } = open
    const words = [title, text, wantedBy === undefined ? '' : setDay(wantedBy).trim(), cameAgain === undefined ? '' : CAME_LATER.trim(), wanted(form)].filter((one) => one !== '').join('\n\n')
    return { state: 'TASK_STATE_INPUT_REQUIRED', timestamp, message: saidBy(row, id, [{ text: words }, { data: { question: id, title, form, ...(cameAgain && { cameAgain }), ...(wantedBy && { wantedBy: { ...wantedBy } }) }, mediaType: 'application/json' }]) }
  }
  if (open?.kind === 'approval') return { state: 'TASK_STATE_INPUT_REQUIRED', timestamp, message: saidBy(row, open.id, approvalToAsk(open)) }
  if (row.state === 'queued') return { state: 'TASK_STATE_SUBMITTED', timestamp }
  const [first] = waits
  return { state: 'TASK_STATE_WORKING', timestamp, ...(first && { message: saidBy(row, `${row.runId}.${first.id}`, [{ text: `It waits ${WAITS_FOR[first.about]}.` }]) }) }
}

export interface HowMuch {
  artifacts: boolean
}

export async function seenTasks(runtime: Runtime, area: string, asker: Asker, rows: readonly AskedTaskRow[], { artifacts }: HowMuch): Promise<SeenTask[]> {
  const waits = await waitsOf(runtime, area, rows)
  // what the workflow says about its failure belongs to the state, so it is there each time
  const brought = await broughtBy(runtime, area, asker, rows.filter(({ state }) => (artifacts ? OVER[state] !== undefined : state === 'failed')))
  // whoever breaks it off, or hears that it failed, would take it for not done at all
  const left = await runtime.store.inArea(area, (tx) => runsWithSomethingLeft(tx, rows.filter(({ state }) => OVER[state] !== undefined && state !== 'done').map(({ runId }) => runId)), 'a2a.left')
  return await severalAtOnce(rows, async (row) => {
    const its = waits.get(row.worksIn) ?? []
    const open = await openFor(runtime, area, asker, its)
    const { artifacts: made = [], why = null } = brought.get(row.runId) ?? {}
    const status = statusOf(row, its, open, why, left.has(row.runId))
    return { row, open, state: status.state, task: { id: row.runId, contextId: row.contextId, status, ...(artifacts && made.length > 0 && { artifacts: made }) } }
  })
}

/** Each task is read alone, and a page has a hundred of them. All lists together leave connections to the database for everybody else. */
const reading = new AtOnce(6)
const severalAtOnce = <T, Made>(all: readonly T[], work: (one: T) => Promise<Made>): Promise<Made[]> => Promise.all(all.map(async (one) => {
  const end = await reading.turn()
  try {
    return await work(one)
  } finally {
    end()
  }
}))

const LARGEST_RESULT = 10_000_000
/** All of a list together: a hundred large ones at once would take the memory of the program. */
const LARGEST_RESULTS = 20_000_000
const TOO_LARGE_FOR_LIST = 'It has a result that is too large for a list. Ask for this task alone.'
/** Why a task that is over comes without its result, by what the record answers for it. */
const WITHOUT_RESULT: Partial<Record<string, string>> = {
  hidden: 'It has a result, and this caller may not read the values of this case. Whoever looks after it here can.',
  other_person: 'It has a result with data that was read for another person, and this caller may not read it.',
  conversation: 'It has a result from a conversation of another person, and this caller may not read it.',
  too_large: 'It has a result that is too large for this way. Whoever looks after it here can read it.',
  deleted: 'It had a result, and its data was deleted.',
  left: 'It had a result with an answer that the terms of a system do not allow to keep, so it left the record a day after the end.',
}

interface Brought {
  artifacts: Artifact[]
  /** Why there is no result, or why it does not come along: the words of the workflow for its failure, or ours. */
  why: string | null
}
/** What the runs that are over have brought out: the result, and the files that an agent has written. Only what this caller may read. */
async function broughtBy(runtime: Runtime, area: string, asker: Asker, rows: readonly AskedTaskRow[]): Promise<Map<string, Brought>> {
  if (rows.length === 0) return new Map()
  const ids = rows.map(({ worksIn }) => worksIn)
  const ofOne = Math.min(LARGEST_RESULT, Math.floor(LARGEST_RESULTS / rows.length))
  const { ends, files } = await runtime.store.inArea(area, async (tx) => {
    // a step can have started another workflow, whose agent has written the file
    const rootOf = new Map((await listRunsOfTasks(tx, ids, { isOpen: false })).map(({ root, id }) => [id, root]))
    return { ends: await listEndsOfRuns(tx, ids), files: Map.groupBy(await listMadeFiles(tx, [...rootOf.keys()]), ({ runId }) => rootOf.get(runId!)!) }
  }, 'a2a.results')
  return new Map(await severalAtOnce(rows, async ({ runId, worksIn, state, address, conversationId, turnId }): Promise<[string, Brought]> => {
    const end = ends.get(worksIn)
    const all: Artifact[] = []
    const made: Artifact[] = []
    for (const { id, name, type, drawn } of files.get(worksIn) ?? []) {
      const found = await givenFile(runtime, area, readerOf(asker), id)
      if (found === null || isShut(found)) continue
      made.push({ artifactId: `file-${id}`, name, ...(drawn && { description: 'A picture that a model has made. It is marked as such in its metadata too.' }), parts: [{ url: `${urlOf(runtime.settings, area, address)}/files/${id}`, filename: name, mediaType: type }] })
    }
    let why: string | null = null
    if (conversationId !== null) all.push(...(await answerOf(runtime, area, asker, conversationId, Number(turnId))))
    else if (end !== undefined) {
      const { said, hasOutput, values, output } = await readEnd(runtime, { area, run: worksIn, end, reader: readerOf(asker), mostBytes: ofOne })
      if (state !== 'done') why = said?.message ?? null
      else {
        if (values === 'shown') {
          const result = resultOf(output, said)
          if (result !== null) all.push(result)
          else if (said) {
            // the word says it alone, or stands beside the files, which say more than it
            if (made.length === 0) made.push({ artifactId: 'result', name: 'Result', parts: [{ text: said.result }] })
            for (const one of made) one.metadata = { result: said.result }
          }
        } else if (hasOutput || values === 'deleted' || values === 'left' || values === 'too_large') why = values === 'too_large' && ofOne < LARGEST_RESULT ? TOO_LARGE_FOR_LIST : (WITHOUT_RESULT[values] ?? null)
      }
    }
    return [runId, { artifacts: [...all, ...made], why }]
  }))
}

/** Behind a sentence of which nobody has found a source. Other programs read English. */
const NO_SOURCE = { said: '(no source says this)', did: '(nothing shows that this was done)', will: '(nothing shows that this is going to happen)' }

/**
 * What an agent has answered to a message of this person, and what the signs such as `[source 2]` in it stand for. Where the package wants a source for every
 * sentence, `held` says how many have one, and the text says it behind each one that has none: many callers read no data at all.
 */
async function answerOf(runtime: Runtime, area: string, { person }: Asker, conversation: string, turn: number): Promise<Artifact[]> {
  const said = person && (await answerIn(runtime, area, { person: person.id, conversation, turn }))
  if (said?.state !== 'answered') return []
  const { text, data } = partsOf(said)
  return text === '' ? [] : [{ artifactId: 'answer', name: 'Answer', parts: [{ text }, ...(data === null ? [] : [{ data, mediaType: 'application/json' }])] }]
}

type AnswerView = Extract<MessageView, { role: 'agent' }>
/** The answer to a message of this person, as it is now. Null: there is none yet, or the conversation is not theirs. */
export async function answerIn({ conversations }: Pick<Runtime, 'conversations'>, area: string, { person, conversation, turn }: { person: string; conversation: string; turn: number }): Promise<AnswerView | null> {
  const view = await conversations.messages(area, person, conversation, { after: turn - 1, limit: 1 })
  return view?.messages.find((one): one is AnswerView => one.role === 'agent' && one.turn === turn) ?? null
}

/** Its text, with a word behind each sentence that has no source, and what the signs in it stand for. */
export function partsOf(said: AnswerView): { text: string; data: JsonObject | null } {
  const held = said.parts.find((part) => part.kind === 'held')
  const answer = said.parts.flatMap((part) => (part.kind === 'text' ? [withWords(part.text, unsourcedIn(part.text, held), NO_SOURCE)] : [])).join('\n\n')
  const leftOut = leftOutIn(held)
  const text = answer === '' || leftOut.length === 0 ? answer : `${answer}\n\n(This answer says nothing about: ${leftOut.join('; ')})`
  const sources = said.parts.flatMap((part) => (part.kind === 'source' ? [(({ kind: _, ...source }) => source)(part)] : []))
  const data = { ...(sources.length > 0 && { sources }), ...(held && { held: heldOf(held) }) }
  return { text, data: Object.keys(data).length === 0 ? null : (data as unknown as JsonObject) }
}

const heldOf = ({ claims, held, percent, least, became, deeds, asks }: HeldPart): object => ({ claims, held, percent, least, became, ...(deeds !== undefined && { deeds }), ...(asks !== undefined && { asks }) })

/**
 * What the workflow gives as data, and as a text the sentence with which it ended: many callers read no data at all. Without a sentence it is the one
 * text that came out. The word for this end, such as "refused", stands beside it for programs. Null: the word is all there is.
 */
function resultOf(output: Json, said: Said | null): Artifact | null {
  const fields = typeof output === 'object' && output !== null ? Object.values(output) : []
  const only = typeof output === 'string' ? output : fields.length === 1 && typeof fields[0] === 'string' ? fields[0] : null
  const hasData = typeof output !== 'string' && output !== null && (typeof output !== 'object' || fields.length > 0)
  const text = said?.message ?? only
  const parts: Part[] = [...(text === null ? [] : [{ text }]), ...(hasData ? [{ data: output, mediaType: 'application/json' }] : [])]
  return parts.length === 0 ? null : { artifactId: 'result', name: 'Result', parts, ...(said && { metadata: { result: said.result } }) }
}
