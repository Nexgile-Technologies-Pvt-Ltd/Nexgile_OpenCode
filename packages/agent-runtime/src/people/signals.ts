/**
 * Tells a run how its approval or question ended, once that is written. When the process stops in between, or the engine does not answer,
 * the row still says that a signal is due, and the clockwork sends it. The engine knows a signal by its id, so twice is once.
 */
import { isYes } from '@nexgile/agent-spec/mails'
import { approvalSignal, questionSignal, type AskedOutside, type Json, type JsonObject, type Question, type QuestionRequest, type SaidOutside } from '../contracts/index.ts'
import { orLater } from '../engine/outage.ts'
import { endSignal, getApproval, getQuestion, type InboxKind, listOutside, listOutsideWords, outsideIdOf, type QuestionRow } from '../store/index.ts'
import { type PeopleDeps, scopeOf } from './deps.ts'
import { personAt, standsOf } from './outside/invite.ts'

/**
 * True when there is nothing left to tell. The answer of the person is written down before, so a database that is away now makes this only late:
 * nobody may hear "it was not done" of what holds.
 */
export async function tellRun(deps: PeopleDeps, areaId: string, kind: InboxKind, id: string): Promise<boolean> {
  let isTold = false
  if (await orLater(async () => void (isTold = await tell(deps, areaId, kind, id)))) return isTold
  deps.log.warn('people.signal_failed', { about: kind, id, error: 'database_away' })
  return false
}

async function tell(deps: PeopleDeps, areaId: string, kind: InboxKind, id: string): Promise<boolean> {
  const signal = await deps.store.inArea(areaId, async (tx): Promise<{ runId: string; name: string; state: string; value: Json } | null> => {
    if (kind === 'approval') {
      const row = await getApproval(tx, id)
      if (!row?.signalDue) return null
      // It may be used already: then the run went on by itself, and the signal is only late
      const state = row.state === 'used' ? 'given' : row.state
      return { runId: row.runId, name: approvalSignal(id), state, value: state }
    }
    const row = await getQuestion(tx, { id })
    return row?.signalDue ? { runId: row.runId, name: questionSignal(id), state: row.state, value: null } : null
  }, 'inbox.signal')
  if (signal === null) return true
  try {
    const value = kind === 'question' ? ((await toQuestion(deps, areaId, id)) as unknown as Json) : signal.value
    await deps.engine.signal({ runId: signal.runId, name: signal.name, signalId: `${signal.name}:${signal.state}`, value })
  } catch (error) {
    // An action that a person started without a run of the engine, such as an undo: there is nobody to tell
    if (!(error instanceof Error) || error.name !== 'UnknownRun') {
      deps.log.warn('people.signal_failed', { about: kind, id, error: error instanceof Error ? error.name : 'unknown' })
      return false
    }
  }
  await deps.store.inArea(areaId, tx => endSignal(tx, kind, id, signal.state), 'inbox.signal')
  return true
}

/** What an approver asked back says nothing of `people`. */
type Asked = Pick<QuestionRequest, 'title' | 'text' | 'form' | 'details' | 'same' | 'mail' | 'outside' | 'system'> & Partial<Pick<QuestionRequest, 'people'>>

/** What the person reads. The request never changes. */
export async function askedIn(deps: Pick<PeopleDeps, 'store'>, areaId: string, row: Pick<QuestionRow, 'request'>): Promise<Asked> {
  const { fields = [], ...asked } = (await deps.store.load(areaId, row.request)) as unknown as Asked & { fields?: string[] }
  const { properties } = asked.form as { properties?: JsonObject }
  if (!properties || fields.length === 0) return asked
  // jsonb forgets the order of the fields, and a person fills them in from the top to the bottom
  return { ...asked, form: { ...asked.form, properties: Object.fromEntries(fields.flatMap((name) => (Object.hasOwn(properties, name) ? [[name, properties[name]!]] : []))) } }
}

/** What each of several people outside has said to an answered question, and whether enough have said yes. Whoever answers here answers for all of them. */
async function saidOutside(deps: Pick<PeopleDeps, 'store'>, areaId: string, row: QuestionRow, outside: AskedOutside, answer: Json): Promise<NonNullable<Question['outside']>> {
  const { words, stands } = await deps.store.inArea(areaId, async tx => ({
    words: await listOutsideWords(tx, 'question', row.id, row.runId), stands: standsOf(await listOutside(tx, 'question', row.id)),
  }), 'outside.words')
  const answers = await Promise.all(words.map(async ({ said, at, answer: kept, ...one }): Promise<SaidOutside> => {
    const { name, group } = personAt(outside, one)
    const { answer, reason } = (await deps.store.load(areaId, kept)) as { answer: JsonObject | null; reason: string | null }
    return { ...(name !== null && { name }), ...(group !== undefined && { group }), yes: said === 'yes', at: at.toISOString(), ...(reason !== null && { reason }), ...(answer !== null && { answer }) }
  }))
  const isByOutside = row.answeredBy !== null && outsideIdOf(row.answeredBy.id) !== null
  return { reached: isByOutside ? stands?.how.kind === 'reached' : isYes(outside.yes, answer), answers }
}

/** A question as the contract has it. What an approver asked back has no request of a step: it is made from the row. */
export async function toQuestion(deps: Pick<PeopleDeps, 'store'>, areaId: string, questionId: string): Promise<Question | null> {
  const found = await deps.store.inArea(areaId, async tx => {
    const row = await getQuestion(tx, { id: questionId })
    return row && { row, scope: scopeOf(tx, row) }
  }, 'questions.get')
  if (found === null) return null
  const { row, scope } = found
  const { title, text, form, details, same, mail, outside, system } = await askedIn(deps, areaId, row)
  const answer = row.answer === undefined ? null : await deps.store.load(areaId, row.answer)
  return {
    questionId,
    request: {
      scope, requestKey: row.requestKey, title, text, form, ...(details && { details }), ...(same !== undefined && { same }), ...(mail && { mail }), ...(outside && { outside }), ...(system !== undefined && { system }),
      people: { role: row.role ?? '', standInRole: row.standIn, deadline: row.deadlineAt.toISOString(), end: row.endsAt.toISOString() },
    },
    state: row.state,
    answer,
    answeredBy: row.answeredBy?.id ?? null,
    ...(outside?.enough !== undefined && row.state === 'answered' && { outside: await saidOutside(deps, areaId, row, outside, answer) }),
    ...(row.isLookedAt && { isLookedAt: true }),
  }
}

