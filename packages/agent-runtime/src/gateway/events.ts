/**
 * What the gateway writes into the run record. A request begins with `action.asked`. What an attempt became is written by the
 * ledger in the transaction that changes the attempt (`attemptEvents`), so that one is never there without the other; the
 * end of a request without an attempt is written here.
 */
import { type ActionRequest, type Actor, isBusy, type Json, type JsonObject, type Problem, recordedProblem, type RunEvent, type RunScope } from '../contracts/index.ts'
import type { LedgerAttempt, LedgerOptions } from '../ledger/index.ts'
import type { StoredRunRecord } from '../record/index.ts'
import type { AttemptRow, Store, UsedPapers } from '../store/index.ts'

/** What the gateway leaves beside an attempt, for whoever goes on with it: another worker after a restart, or the sweep. */
export type AttemptNote = {
  by: Actor
  /** The agents above `by.calledBy`, when a team has several levels: a stop of each of them holds what is left to do. */
  askedBy?: string[]
  forPerson: string | null
  /** The person of the run, when the action speaks of them and `forPerson` is somebody else: in a channel, and of what an operator takes back. */
  worksFor?: string
  allowedBy: string[]
  /** The approval that holds what its system had shown before (`ApprovalRequest.shows`). Whoever sends the call once more sends exactly that. */
  agreedIn?: string
  /** The version that the record must still have. */
  version: string | null
  /** The observations with which this version was seen. Absent in the notes of older programs. */
  versionOf?: string[]
  /** The scan of a pile out of which its values are (#2215), with all papers in it and those of this action, by their pages. */
  papers?: UsedPapers
  /** The digest of the input as it was asked. The attempt itself keeps the input with signs in place of hidden values. */
  asked: string
  /** The connections of the area that stood behind those of the package. A later look asks the same account, whatever became of the identity. */
  accounts: Record<string, string>
  /** `ActionRequest.retries`, when there is one: with it, what the system asked back is found again. */
  retries?: number
  /** `ToolCall.aiWords`: also whoever sends the call once more says so. */
  aiWords?: true
  /** `ToolCall.below`: the same words stand below it when it is sent once more. */
  below?: string
  /** The restore after which it was found that this was done already. Nothing was called for this attempt. */
  foundAfter?: string
  /** What the connector has written down about a call of several requests (`CallMemory`). The ledger writes it there while the attempt is open. */
  memory?: JsonObject
}

/** Why a call never left although its key was taken: the gateway writes the refusal itself. */
export const BY_GATEWAY = { by: 'gateway' } as const
/** The business system said no. */
export const BY_SYSTEM = { by: 'system' } as const
/** The call was not proven, and a stop kept it from being sent again. Then a look showed that nothing had happened. */
export const BY_STOP = { by: 'stop' } as const
export const saidBy = (problem: Problem | null): Json => (typeof problem?.details === 'object' && problem.details !== null && !Array.isArray(problem.details) ? (problem.details.by ?? null) : null)

const SAID_BY_RUNTIME: ReadonlySet<string> = new Set(['not_shown', 'cannot_look', 'release_gone', 'not_written'])
/**
 * Whether the reason why nobody knows what became of an action can hold a word of the system that was asked for it, with the `check` of the
 * action. When this read uses the own access of a person, such a word is for this person and for auditors.
 */
export const mayQuoteSystem = ({ code }: Pick<Problem, 'code'>): boolean => !SAID_BY_RUNTIME.has(code)

const FOUND = 'The database came back from a backup, and the business system shows that this was done before.'

/** Names the event of a request within its run. */
export const askedKey = (requestKey: string): string => `${requestKey}/asked`

export const askedEvent = (request: Pick<ActionRequest, 'requestKey' | 'tool' | 'agentId' | 'forPerson'>, input: ActionRequest['input'], undoes: string | null): RunEvent => ({
  type: 'action.asked',
  v: 1,
  requestKey: request.requestKey,
  step: stepOf(request),
  tool: request.tool,
  agentId: request.agentId,
  forPerson: request.forPerson,
  input,
  undoes,
})

/** A step of a workflow asks once and with its own key; an agent asks often, and the last part of the key counts its calls. */
export const stepOf = ({ agentId, requestKey }: Pick<ActionRequest, 'agentId' | 'requestKey'>): string => (agentId === null ? requestKey : requestKey.slice(0, requestKey.lastIndexOf('/')) || requestKey)

/** What the reader has to know about the answer. What the company has below an email stands there too, however it came out that the email went: a look at the mailbox does not know it. */
export const notesOf = ({ notes, note: { below } }: { notes: string[]; note: Partial<AttemptNote> }): string[] => (below === undefined ? notes : [`Below it stands what the company has below each of its emails: ${below.replace(/\s*\n\s*/g, ' · ')}`, ...notes])

/** How an attempt ended, for the request with this key. Null while nobody knows. `before`: another request with the same key had made it. */
export function endOf(requestKey: string, a: Pick<LedgerAttempt, 'attemptId' | 'state' | 'output' | 'notes' | 'otherwise' | 'problem' | 'settledBy'> & { note: Partial<AttemptNote> }, before = false): RunEvent | null {
  const problem = a.problem ?? { code: 'not_known', message: 'Nobody knows why.' }
  const { allowedBy = [] } = a.note
  switch (a.state) {
    case 'done':
      return { type: 'action.done', ...(a.otherwise.length > 0 ? { v: 8, otherwise: a.otherwise.map(({ now: _, ...field }) => field) } : { v: 7 }), requestKey, receipt: a.attemptId, output: a.output, allowedBy, saw: a.settledBy?.saw ?? (a.note.foundAfter === undefined ? null : FOUND), notes: notesOf(a), documents: [], used: null, before, leaves: null }
    case 'unknown':
      return { type: 'action.unknown', v: 2, requestKey, attemptId: a.attemptId, problem: recordedProblem(problem), allowedBy }
    case 'failed':
      return saidBy(a.problem) === 'system'
        ? { type: 'action.refused', v: 2, requestKey, problem: recordedProblem(problem), allowedBy }
        : { type: 'action.failed', v: 2, requestKey, attemptId: a.attemptId, problem: recordedProblem(problem), saw: a.settledBy?.saw ?? null, allowedBy }
    default:
      return null
  }
}

/** Names the end of an attempt within its run: written once, whoever writes it. */
export const endKey = (requestKey: string, attemptId: string, state: string): string => `${requestKey}/${state}/${attemptId}`
/** While a system takes no more calls, the same request makes an attempt every minute. The record says it once, and once more when it is for the whole day. */
const busyKey = (requestKey: string, code: string): string => `${requestKey}/failed/${code}`

/**
 * The `onChange` of the ledger: the beginning and the end of an attempt, and the word of a person who could not tell, are in one transaction
 * with their events. A request that waited for something before it took the key has its `action.asked` already, and then this one is not
 * written again.
 */
export function attemptEvents(record: Pick<StoredRunRecord, 'appendIn'>, store: Pick<Store, 'load'>): NonNullable<LedgerOptions['onChange']> {
  return async (tx, change) => {
    const { what, attempt: row } = change
    const scope: RunScope = { areaId: tx.area, runId: row.runId, caseId: row.caseId, releaseDigest: row.releaseDigest }
    if (what === 'looked_for') {
      const { person, where, words } = change.said
      const event: RunEvent = { type: 'action.looked_for', v: 1, requestKey: row.requestKey, attemptId: row.id, person, where, words }
      // somebody can look again later, and that is another event
      await record.appendIn(tx, { scope, eventKey: `${row.requestKey}/looked_for/${row.id}/${change.at.toISOString()}/${person}`, actor: { kind: 'person', id: person }, event })
      return
    }
    const { by, forPerson = null } = row.note as Partial<AttemptNote>
    if (what === 'claimed' && by) {
      const input = (await store.load(tx.area, row.input)) as ActionRequest['input']
      const event = askedEvent({ requestKey: row.requestKey, tool: { kind: 'action', id: row.action }, agentId: by.kind === 'agent' ? by.id : null, forPerson }, input, row.undoes)
      await record.appendIn(tx, { scope, eventKey: askedKey(row.requestKey), actor: by, event })
    }
    if (what !== 'ended' || saidBy(row.problem) === 'gateway') return
    const event = endOf(row.requestKey, { attemptId: row.id, state: row.state, output: row.output && row.state === 'done' ? await store.load(tx.area, row.output) : null, notes: row.notes, otherwise: row.otherwise ?? [], problem: row.problem, settledBy: row.said, note: row.note as Partial<AttemptNote> })
    if (event) await record.appendIn(tx, { scope, eventKey: row.problem && isBusy(row.problem.code) ? busyKey(row.requestKey, row.problem.code) : endKey(row.requestKey, row.id, row.state), actor: actorOf(row), event })
  }
}

const actorOf = (row: AttemptRow): Actor => row.said?.actor ?? (row.note as Partial<AttemptNote>).by ?? { kind: 'system' }

/** Of one refusal. An action can rest on many records. */
export const MOST_CHANGES = 200

/** The receipts of the data that has changed, when this is why something was refused. Null: it is about more than it names. */
export function changedData({ code, details }: Pick<Problem, 'code' | 'details'>): string[] | null {
  if (code !== 'data_changed') return []
  const changes = typeof details === 'object' && details !== null && !Array.isArray(details) ? details.changes : null
  if (!Array.isArray(changes) || changes.length >= MOST_CHANGES) return null
  return changes.flatMap((change) => (typeof change === 'object' && change !== null && !Array.isArray(change) && typeof change.observationId === 'string' ? [change.observationId] : []))
}

/** What a system has found changed in the last moment (`restsOn`), in the details of the problem of its attempt. */
export const changesOf = (restsOn: readonly string[]): Json => restsOn.map((observationId) => ({ observationId, record: null, field: null, isGone: false }))
/** The same, read back. Null: the system has named none, and has not said that there is none. */
export const restsOnOf = (details: Json | undefined): string[] | null =>
  typeof details === 'object' && details !== null && !Array.isArray(details) && Array.isArray(details.changes) ? changedData({ code: 'data_changed', details }) : null
