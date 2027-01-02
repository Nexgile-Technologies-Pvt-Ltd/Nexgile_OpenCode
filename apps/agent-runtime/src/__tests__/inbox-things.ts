/** What waits in an inbox, made through the parts of the program as a run makes it: approvals, questions, and results that nobody knows. */
import type { ApprovalRequest, JsonObject, Problem, QuestionRequest, RunEvent } from '@nexgile/agent-runtime/contracts'
import type { KeptThere } from '@nexgile/agent-runtime/ledger'
import { approvalDigest, namedIn } from '@nexgile/agent-runtime/people'
import { addObservation, countCameAgain, tellAskedOfCase } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson } from './callers.ts'
import { addEvents, recordedRun, scopeOf, type RecordedOptions } from './recorded-run.ts'

const HOUR = 3_600_000
const ago = (program: Program, ms: number) => new Date(program.runtime.clock.now().getTime() + ms).toISOString()

/** An open run with its first event. */
export const openRun = (program: Program, options: RecordedOptions = {}): Promise<string> => {
  const startedBy = options.startedBy ?? { kind: 'event' as const, id: 'trigger-1' }
  return recordedRun(program, { isOver: false, events: [{ type: 'run.started', v: 1, workflow: 'refund', startedBy, input: { customer: 'Ada Example' } }], ...options, startedBy })
}

/** Something else comes over another system for the case of this run, as a start keeps it (docs/agents/came-again.md). Returns its number. */
export async function comesLater(program: Program, runId: string, input: JsonObject, area = 'finance'): Promise<number> {
  const { store, record } = program.runtime
  const scope = await scopeOf(program, runId, area)
  return await store.inArea(area, async (tx) => {
    const number = (await countCameAgain(tx, scope.caseId))!
    const startedBy = { kind: 'event' as const, id: `event-${number}` }
    await record.appendIn(tx, { scope, eventKey: `case.came_again:${number}`, actor: { kind: 'system' }, event: { type: 'case.came_again', v: 1, number, start: 'refund.letter', startedBy, input, changed: Object.keys(input), waits: false } })
    await tellAskedOfCase(tx, scope.caseId)
    return number
  }, 'test')
}

export interface ReadOptions {
  tool?: string
  input?: JsonObject
  forPerson?: string | null
  receipt?: string
  /** The step that reads it. */
  step?: string
  area?: string | undefined
}

/** A run asked a system, and the answer stands in its record. In the name of a person, it also has its row, as the gateway writes one. Returns the receipt. */
export async function readBefore(program: Program, run: string, output: JsonObject, { tool = 'get-invoice', input = { invoiceId: 'INV-1' }, forPerson = null, receipt = `seen-${crypto.randomUUID()}`, step = 'read', area }: ReadOptions = {}): Promise<string> {
  const requestKey = `read/${receipt}`
  const scope = await scopeOf(program, run, area)
  const at = program.runtime.clock.now()
  if (forPerson !== null) await program.runtime.store.inArea(scope.areaId, (tx) => addObservation(tx, { id: receipt, runId: run, tool: { kind: 'read', id: tool }, input, forPerson, at, version: null, digest: 'a'.repeat(64), kept: { digest: 'b'.repeat(64), size: 1, keyId: null, until: at } }))
  await addEvents(program, scope, [
    { type: 'action.asked', v: 1, requestKey, step, tool: { kind: 'read', id: tool }, agentId: null, forPerson, input, undoes: null },
    { type: 'action.done', v: 1, requestKey, receipt, output, allowedBy: [], saw: null },
  ] satisfies RunEvent[])
  return receipt
}

export interface AskOptions extends Partial<Omit<ApprovalRequest, 'scope' | 'digest' | 'people'>> {
  run?: string
  area?: string
  role?: string
  standIn?: string | null
  /** Hours until the stand-in is asked, or until it is over. */
  hours?: number
  /** The email addresses of whom it is about, as the package takes them out of the data: they must not decide. */
  never?: string[]
}

/** `book-refund` over 800.00 EUR, which waits for `role`. Returns its id. */
export async function askApproval(program: Program, { run, area = 'finance', role = 'approver', standIn = null, hours = 48, never, ...more }: AskOptions = {}): Promise<string> {
  const scope = await scopeOf(program, run ?? (await openRun(program, { area })), area)
  const request = {
    requestKey: 'book', actionId: 'book-refund', input: { invoice_id: 'INV-1', amount: '800.00', currency: 'EUR' }, title: 'Book the refund', amount: { value: '800.00', currency: 'EUR' }, effect: 'final' as const,
    observationIds: [], limits: [{ counter: 'refunds/book-refund/0/all', amount: '800.00', max: '5000.00', currency: 'EUR', per: 'day' as const, timeZone: 'Europe/Berlin' }], askedBy: 'action:book-refund', because: 'decimal(${input.amount}) > 500',
    excluded: [], twoPeople: false, together: null, ...more,
  } satisfies Omit<ApprovalRequest, 'scope' | 'digest' | 'people'>
  const digest = approvalDigest({ scope, actionId: request.actionId, input: request.input, amount: request.amount, seen: request.observationIds })
  const people = { role: `role:${role}`, standInRole: standIn && `role:${standIn}`, deadline: ago(program, hours * HOUR), end: ago(program, (standIn ? 2 : 1) * hours * HOUR), ...(never && { never }) }
  return (await program.runtime.approvals.ask({ ...request, ...namedIn(request.input), scope, digest, people })).approvalId
}

export const ADDRESS_FORM: JsonObject = {
  type: 'object',
  properties: {
    address: { type: 'string', enum: ['old', 'new'], title: 'Which address is right?' },
    from: { type: 'string', format: 'date', title: 'From when?' },
    letter: { type: 'string', format: 'file', title: 'The letter' },
  },
  required: ['address'],
}

export async function askQuestion(program: Program, { run, area = 'finance', role = 'approver', standIn = null, hours = 48, ours, never, ...more }: { run?: string; area?: string; role?: string; standIn?: string | null; hours?: number; ours?: true; never?: string[] } & Partial<Omit<QuestionRequest, 'scope'>> = {}): Promise<string> {
  const scope = await scopeOf(program, run ?? (await openRun(program, { area })), area)
  const people = { role: `role:${role}`, standInRole: standIn && `role:${standIn}`, deadline: ago(program, hours * HOUR), end: ago(program, (standIn ? 2 : 1) * hours * HOUR), ...(ours && { ours }), ...(never && { never }) }
  return (await program.runtime.questions.ask({ scope, requestKey: 'ask', title: 'Which address is right?', text: 'The letter of the customer has another address than the master data.', form: ADDRESS_FORM, people, ...more })).questionId
}

/** An approver has answered the question with a letter. Returns the id of the file. */
export async function letterGiven(program: Program): Promise<string> {
  const { questions } = program.runtime
  const answered = { areaId: 'finance', questionId: await askQuestion(program), person: (await addPerson(program, 'Mia', { finance: ['approver'] })).id }
  const added = await questions.addFile({ ...answered, field: 'letter', name: 'letter.txt', type: 'text/plain', bytes: new TextEncoder().encode('We have moved.') })
  if (added.kind !== 'taken') throw new Error(`The letter was not taken: ${added.kind}`)
  const { kind } = await questions.answer({ ...answered, answer: { address: 'new', letter: added.file.id } })
  if (kind !== 'taken') throw new Error(`The answer was not taken: ${kind}`)
  return added.file.id
}

export interface UnknownOptions {
  area?: string
  run?: string
  action?: string
  input?: JsonObject
  problem?: Problem
  /** With whose access it was sent. Then the record of the run has it too, as the gateway writes it. */
  forPerson?: string
  /** A person said no, and it shows that it did happen. */
  loud?: boolean
  /** What the system shows then. */
  output?: JsonObject
  /** It was done, and something else stands there. */
  kept?: KeptThere
}

/** A refund was sent, and nobody knows whether it happened. */
export async function unknownResult(program: Program, { area = 'finance', run, action = 'book-refund', input = { invoice_id: 'INV-1', amount: '800.00' }, problem = { code: 'timeout', message: 'No answer for 60 seconds.' }, forPerson, loud = false, output = { refund: 'R-9' }, kept }: UnknownOptions = {}): Promise<string> {
  const { ledger } = program.runtime
  const scope = await scopeOf(program, run ?? (await openRun(program, { area })), area)
  const claimed = await ledger.claim({ scope, requestKey: 'book', actionId: action, key: [crypto.randomUUID()], input, keyIsSent: true, limits: [] }, forPerson === undefined ? {} : { note: { by: { kind: 'system' }, forPerson } })
  if (claimed.kind !== 'claimed') throw new Error(claimed.kind)
  const { attemptId } = claimed.attempt
  await ledger.send(area, attemptId)
  if (kept) {
    await ledger.saw(area, attemptId, { saw: 'happened', output, otherwise: kept }, 'check')
    return attemptId
  }
  await ledger.settle(area, attemptId, { state: 'unknown', problem })
  if (loud) {
    await ledger.answer(area, attemptId, { person: 'person-1', saw: 'not_happened', where: 'the list of refunds', words: 'It is not there.' })
    await ledger.saw(area, attemptId, { saw: 'happened', output }, 'check')
  }
  return attemptId
}
