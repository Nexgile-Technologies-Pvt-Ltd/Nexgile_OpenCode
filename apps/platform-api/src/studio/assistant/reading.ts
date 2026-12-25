/**
 * Reads the documents of a chat before the assistant answers (STU-3), with what ONT-4 made for it: the rules and the things of a written
 * procedure, each with the sentence that it comes from, and what a person has to answer about it. What was found waits beside the chat. It
 * gets into the project only as every other proposal: in a draft that the person takes.
 *
 * - Every answer of the model is kept when it comes. After a stop, a limit or a lost server the next message goes on where it was, and
 *   nothing is paid for twice.
 * - What the reading costs and how long it takes counts in the limits of the answer. Stop ends it as it ends the answer.
 */
import { throughOutage, type OrgTx } from '@nexgile/db'
import type { Find } from '@nexgile/agent-ontology/entry'
import { draftFromDocuments, emptyDocumentProgress, estimateDocuments, TooMuchText, type DocumentDrafts, type DocumentProgress, type WrittenDocument } from '@nexgile/agent-ontology/from-documents'
import type { RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { listDocuments, readDocumentTexts, type DocumentRow } from './documents.ts'
import { ReadingEnded, runnerModel } from './runner-model.ts'
import type { AssistantEnv, AssistantTurn, TurnEnd } from './service.ts'
import { isStreaming, keepReadingCost, setReading } from './store.ts'
import type { AssistantTurnsDeps } from './turns.ts'

/** What was found in the documents of a chat. */
export interface Found extends Pick<DocumentDrafts, 'without' | 'unread' | 'notCompared' | 'versions' | 'leftOut'> {
  finds: Find[]
  /** For each rule, by its id in `finds`: its sentences, and what the rule says in words. */
  rules: Array<{ id: string; sentences: string[]; says: string[] }>
}

const foundOf = ({ finds, rules, without, unread, notCompared, versions, leftOut }: DocumentDrafts): Found => ({
  finds, rules: rules.map(({ find, sentences, says }) => ({ id: find.content.id!, sentences, says })), without, unread, notCompared, versions, leftOut,
})

/** What was found in these documents, or null when they were not read to the end yet. */
export async function readFound(tx: OrgTx, chatId: string, documents: ReadonlyArray<Pick<DocumentRow, 'id'>>): Promise<Found | null> {
  const [row] = await tx.named('studio.assistant.found')<{ found: Found; foundIn: string[] }>`
    select found, found_in as "foundIn" from studio_chats where org_id = ${tx.orgId} and id = ${chatId} and found is not null and found_in = ${documents.map(({ id }) => id)}::uuid[]`
  return row?.found ?? null
}

async function writeFound(tx: OrgTx, chatId: string, documents: readonly DocumentRow[], found: Found): Promise<void> {
  await tx.named('studio.assistant.found_write')`
    update studio_chats set found = ${JSON.stringify(found)}::text::json, found_in = ${documents.map(({ id }) => id)}::uuid[] where org_id = ${tx.orgId} and id = ${chatId}`
}

type Answers = DocumentProgress['answers']

async function readAnswers(tx: OrgTx, chatId: string): Promise<Answers> {
  const rows = await tx.named('studio.assistant.reading_answers')<{ question: string; answer: string | null; model: string | null }>`
    select question, answer, model from studio_chat_readings where org_id = ${tx.orgId} and chat_id = ${chatId}`
  return Object.fromEntries(rows.map(({ question, answer, model }) => [question, answer === null ? null : { text: answer, model: model! }]))
}

async function writeAnswer(tx: OrgTx, chatId: string, question: string, answer: Answers[string], at: Date): Promise<void> {
  await tx.named('studio.assistant.reading_answer')`
    insert into studio_chat_readings (org_id, chat_id, question, answer, model, created_at)
    values (${tx.orgId}, ${chatId}, ${question}, ${answer?.text ?? null}, ${answer ? answer.model.slice(0, 200) : null}, ${at}) on conflict do nothing`
}

/** Questions to the model side by side. */
const AT_ONCE = 4

export interface ReadingRunner {
  target: RunnerCallTarget
  workspace: string
}

export interface ReadingResult {
  /** What the documents cost this answer. */
  costUsd: number
  tookMs: number
  /** How the answer ends here. Null: the assistant goes on. */
  end: TurnEnd | null
}

/** Reads what the chat has of new documents. Nothing is done when there is none. */
export async function readTheDocuments(env: AssistantEnv, deps: AssistantTurnsDeps, turn: AssistantTurn, runner: ReadingRunner, { signal, deadline }: { signal: AbortSignal; deadline: number }): Promise<ReadingResult> {
  const ids = { org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId }
  const inOrg = <T>(name: string, work: (tx: OrgTx) => Promise<T>) =>
    throughOutage(() => env.db.withOrg(turn.orgId, work, { userId: turn.userId, name: `studio.assistant.${name}` }), {
      onAway: ({ reason }) => env.logger.warn('Studio assistant: the database did not answer while documents were read; it is asked again', { event: 'studio.assistant.db_away', ...ids, reason }),
    })
  const given = await inOrg('reading_begin', async (tx) => {
    const rows = await listDocuments(tx, turn.chatId)
    if (rows.length === 0 || (await readFound(tx, turn.chatId, rows))) return null
    const texts = await readDocumentTexts(tx, rows)
    return { rows, documents: rows.map(({ name }, index): WrittenDocument => ({ name, text: texts[index]! })), answers: await readAnswers(tx, turn.chatId) }
  })
  if (!given) return { costUsd: 0, tookMs: 0, end: null }

  const began = Date.now()
  let costUsd = 0
  const model = runnerModel({
    runnerCalls: deps.runnerCalls, ...runner, userId: turn.userId, deadline, atOnce: AT_ONCE,
    leftUsd: () => turn.maxCostUsd - costUsd,
    async spent(more) {
      costUsd += more
      const all = costUsd
      await inOrg('reading_cost', (tx) => keepReadingCost(tx, turn.messageId, all))
    },
  })
  const isLost = () => model.end(new ReadingEnded('lost'))
  if (signal.aborted) isLost()
  signal.addEventListener('abort', isLost)

  // the answer can be ended by another instance, by its time, or by Studio being turned off
  let isOver = false
  const watch = async () => {
    let flagAt = Date.now()
    for (;;) {
      await Bun.sleep(Math.max(0, Math.min(deps.statusPollMs ?? 2_000, deadline - Date.now())))
      if (isOver) return
      const now = Date.now()
      if (now >= deadline) return model.end(new ReadingEnded('timeout'))
      if (now - flagAt >= (deps.flagPollMs ?? 10_000)) {
        flagAt = now
        if (!deps.enabled(turn.orgId, turn.userId)) return model.end(new ReadingEnded('feature_disabled'))
      }
      if (!(await inOrg('reading_status', (tx) => isStreaming(tx, turn.messageId)).catch(() => true))) return isLost()
    }
  }
  void watch()

  // how far it is, written one after the other
  const of = { read: 0, compare: 0 }
  const done = { read: 0, compare: 0 }
  let told: Promise<unknown> = Promise.resolve()
  const tell = (rules: number | null) => {
    const all = Math.max(expected, of.read + of.compare)
    const reading = { done: rules === null ? done.read + done.compare : all, of: all, rules }
    told = told.then(() => inOrg('reading', (tx) => setReading(tx, turn.chatId, turn.messageId, reading))).then((stands) => (stands ? undefined : isLost()), () => {})
  }

  let expected = 0
  const known = new Set(Object.keys(given.answers))
  try {
    expected = estimateDocuments(given.documents, null).modelQuestions
    env.logger.info('Studio assistant: the documents of a chat are read', { event: 'studio.assistant.reading', ...ids, documents: given.rows.length, chars: given.rows.reduce((sum, { chars }) => sum + chars, 0), questions: expected, answered: known.size })
    const drafts = await draftFromDocuments({
      documents: given.documents, model, readAt: new Date(env.now()).toISOString(), atOnce: AT_ONCE,
      progress: { ...emptyDocumentProgress(), answers: given.answers },
      async save({ answers }) {
        const added = Object.keys(answers).filter((question) => !known.has(question))
        for (const question of added) known.add(question)
        if (added.length > 0) await inOrg('reading_answer', async (tx) => { for (const question of added) await writeAnswer(tx, turn.chatId, question, answers[question]!, new Date(env.now())) })
      },
      report(step, now, all) {
        done[step] = now
        of[step] = all
        tell(null)
      },
    })
    await inOrg('found', (tx) => writeFound(tx, turn.chatId, given.rows, foundOf(drafts)))
    tell(drafts.rules.length)
    env.logger.info('Studio assistant: the documents of a chat are read', { event: 'studio.assistant.read', ...ids, rules: drafts.rules.length, finds: drafts.finds.length, unread: drafts.unread.length, not_compared: drafts.notCompared, questions: drafts.usage.questions, cost_usd: costUsd })
    return { costUsd, tookMs: Date.now() - began, end: null }
  } catch (error) {
    if (!(error instanceof ReadingEnded) && !(error instanceof TooMuchText)) throw error
    const code = error instanceof ReadingEnded ? error.code : 'context_full'
    env.logger.info('Studio assistant: the documents of a chat were not read to the end', { event: 'studio.assistant.reading_ended', ...ids, error_code: code, answered: known.size, cost_usd: costUsd })
    return { costUsd, tookMs: Date.now() - began, end: { status: code === 'feature_disabled' ? 'canceled' : 'failed', errorCode: code } }
  } finally {
    isOver = true
    signal.removeEventListener('abort', isLost)
    await model.close()
    await told
  }
}
