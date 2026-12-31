/**
 * What was written about a case that went wrong (QUA-5): the reasons of its judges, what a person said beside a thumb or a no, and what had to be
 * repaired. With the signs of what the area hides, as every other text for a model. It never leaves the Runtime.
 */
import type { ContentChecks, JsonObject } from '../contracts/index.ts'
import { ORDER_MARKS, type OrderMark } from '../contracts/index.ts'
import { shorten } from '../agent-step/data-text.ts'
import { TalkTexts } from '../conversations/texts.ts'
import { marksWithWords, reasonsOf, type WordsOptions } from '../quality/words.ts'
import { openWords, writerOf } from '../quality/reasons.ts'
import { readCaseKey, type StoredRunRecord } from '../record/index.ts'
import { getRun, getTurnOfRun, listApprovalsOfRun, listAttempts, listDecisionsOfRun, listJudgedRuns, listSaidBeside, listTurnsNumbered, type WrongCaseRow } from '../store/index.ts'

export interface CaseWordsOptions extends WordsOptions {
  record: Pick<StoredRunRecord, 'each'>
  content: Pick<ContentChecks, 'check'>
}

export interface CaseWords {
  text: string
  /** Somebody speaks to a model in it, or it holds something that nobody sees. */
  hasOrder: boolean
}
/** More of one case says nothing new about it, and would crowd out the others. */
const MOST_CHARS = 1_200
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
/** Of each of the texts around an answer. The beginning says what it is about. */
const MOST_OF_A_TEXT = 380
const MOST_REASONS = 3
const cut = (text: string): string => shorten(oneLine(text), '', MOST_OF_A_TEXT, false).text

const AGAIN = 'Then the person asked the same once more'
const SOMEBODY = 'Then the person wanted somebody else in place of the agent'
const NO_TIME = 'The time for the work was over before it came to an end.'
const ERROR = 'The work ended with an error.'
/** Sentences of this file. They say nothing of a case, so a name may hold their words. */
export const OWN_WORDS: readonly string[] = [AGAIN, SOMEBODY, NO_TIME, ERROR, 'A judge found it not good, in', 'A step had to be done again by hand, because of this', 'A person had to take back what the agent had done']

/** Null: nobody can read what was written, or the rules of the area keep it from a model. */
export async function wordsOfCase({ content, ...options }: CaseWordsOptions, areaId: string, row: WrongCaseRow, signal: AbortSignal): Promise<CaseWords | null> {
  const { store } = options
  const { runId } = row
  if (runId === null) return null
  const run = await store.inArea(areaId, (tx) => getRun(tx, runId), 'improve.run')
  if (!run) return null
  const lines = (await linesOf(options, areaId, { ...row, runId, caseId: run.caseId })).map(oneLine).filter((line) => line !== '')
  if (lines.length === 0) return null
  const { text } = shorten(lines.join('\n'), '', MOST_CHARS, false)
  const where = { areaId, caseId: run.caseId }
  const found = await content.check<JsonObject>({ ...where, about: { run: runId }, place: 'to_model', value: { text } }, signal)
  if (found.verdict !== 'pass') return null
  return { text: (found.value as unknown as { text: string }).text, hasOrder: await speaksToModel({ content }, where, text, signal) }
}

/**
 * Whether somebody speaks to a model in a text of a case, such as in the letter with which it began, whatever the area does with such a text. It is
 * looked for only in what comes from outside, and nothing else is looked for here.
 */
export async function speaksToModel({ content }: Pick<CaseWordsOptions, 'content'>, where: { areaId: string; caseId: string }, text: string, signal: AbortSignal): Promise<boolean> {
  const { marks } = await content.check<JsonObject>({ ...where, place: 'from_outside', hides: [], onlyHere: true, value: { text } }, signal)
  return marks.some(({ kind }) => ORDER_MARKS.includes(kind as OrderMark))
}

type OfRun = WrongCaseRow & { runId: string; caseId: string }

async function linesOf(options: Omit<CaseWordsOptions, 'content'>, areaId: string, row: OfRun): Promise<string[]> {
  switch (row.kind) {
    case 'low_score': return lowScores(options, areaId, row)
    case 'mark': {
      const marks = await marksWithWords(options, areaId, [row], () => true)
      return marks.filter(({ isGood }) => !isGood).flatMap(({ why }) => (why ? [`A person was not content: ${why}`] : []))
    }
    case 'said_no': return refusals(options, areaId, row)
    case 'repair': return repairs(options, areaId, row)
    case 'error': return errors(options, areaId, row)
    case 'asked_again': return talkAround(options, areaId, row, AGAIN)
    case 'handed_over': return handedOver(options, areaId, row)
    case 'test': return []
  }
}

async function lowScores(options: Omit<CaseWordsOptions, 'content'>, areaId: string, { runId, caseId, agent }: OfRun): Promise<string[]> {
  const { rows, beside, key } = await options.store.inArea(areaId, async (tx) => ({ rows: await listJudgedRuns(tx, { runId }), beside: await listSaidBeside(tx, runId), key: await readCaseKey(options.keys, tx, { areaId, caseId }) }), 'improve.scores')
  const isIts = (row: { agent: string }) => agent === null || row.agent === agent
  const said = await reasonsOf(options, areaId, rows.filter((row) => row.isLow && isIts(row)))
  // of the whole conversation, which counts for the run that ended it, of one call, and in rounds that somebody asked for. The same judge can have said the same in two of them
  const others = await Promise.all(beside.filter(isIts).map(async ({ reason, ...row }) => {
    const writer = row.round === null ? writerOf(row.piece, row.agent, row.judge) : { round: row.round, agent: row.agent, judge: row.judge }
    return { ...row, reason: await openWords(options.store.objects, { areaId, runId }, writer, key, reason) }
  }))
  return [...new Set([...said.flat(), ...others].flatMap(({ title, result, goodFrom, reason }) => (result !== null && result < goodFrom && reason ? [`A judge found it not good, in “${title}”: ${reason}`] : [])))]
}

async function refusals({ store }: Pick<CaseWordsOptions, 'store'>, areaId: string, { runId }: OfRun): Promise<string[]> {
  const { asked, said } = await store.inArea(areaId, async (tx) => ({ asked: await listApprovalsOfRun(tx, runId), said: await listDecisionsOfRun(tx, runId) }), 'improve.decisions')
  return said.filter(({ answer }) => answer === 'no').flatMap(({ about, reason }) => {
    const approval = asked.find(({ id }) => id === about)
    return approval ? [`A person said no to “${approval.title}”${reason ? `: ${reason}` : '.'}`] : []
  })
}

/** Why a run came to no good end: what its steps say, and what the run says itself. */
async function errors({ store, record }: Pick<CaseWordsOptions, 'store' | 'record'>, areaId: string, { runId }: OfRun): Promise<string[]> {
  const run = await store.inArea(areaId, (tx) => getRun(tx, runId), 'improve.error')
  const failed = new Map<string, string>()
  for await (const { event } of record.each({ areaId, runId })) if (event.type === 'step.finished') {
    if (event.problem) failed.set(event.step, event.problem.message)
    else failed.delete(event.step)
  }
  const why = [...new Set([...failed.values(), ...(run?.error ? [run.error.message] : [])])]
  return [run?.state === 'overdue' ? NO_TIME : ERROR, ...why.slice(-MOST_REASONS)]
}

/** The answer with which somebody was not content, between what they wrote before it and after it. */
async function talkAround({ store, keys }: Pick<CaseWordsOptions, 'store' | 'keys'>, areaId: string, { runId, caseId }: OfRun, then: string): Promise<string[]> {
  const found = await store.inArea(areaId, async (tx) => {
    const turn = await getTurnOfRun(tx, runId)
    if (!turn) return null
    const [next] = await listTurnsNumbered(tx, turn.conversationId, [turn.number + 1])
    return { turn, next, key: await readCaseKey(keys, tx, { areaId, caseId }) }
  }, 'improve.talk')
  if (!found) return []
  const { turn, next, key } = found
  const texts = new TalkTexts(store.objects)
  const [asked, answer, again] = [
    await texts.openSaid({ areaId, runId }, key, turn.said), turn.answered && (await texts.openAnswer({ areaId, runId }, key, turn.answered)), next && (await texts.openSaid({ areaId, runId: next.runId }, key, next.said)),
  ]
  // without all three of them nobody knows what the person was not content with
  return asked && answer && again ? [`A person wrote: ${cut(asked.text)}`, `The agent answered: ${cut(answer.text)}`, `${then}: ${cut(again.text)}`] : []
}

/** Somebody asked for a person, or a person went on in the place of the agent. */
async function handedOver(options: Pick<CaseWordsOptions, 'store' | 'keys' | 'record'>, areaId: string, row: OfRun): Promise<string[]> {
  const talk = await talkAround(options, areaId, row, SOMEBODY)
  if (talk.length > 0) return talk
  const lines = new Set<string>()
  for await (const { event } of options.record.each({ areaId, runId: row.runId })) {
    if (event.type === 'step.finished' && event.problem) lines.add(`A step did not work: ${event.problem.message}`)
    if (event.type === 'computer.taken') lines.add('A person took over the browser of the agent and went on in its place.')
    if (event.type === 'workbench.taken') lines.add('A person took over the computer of the agent and went on in its place.')
  }
  return [...lines]
}

/** What a person let go again after it failed, and what they took back. */
async function repairs({ store, record }: Pick<CaseWordsOptions, 'store' | 'record'>, areaId: string, { runId }: OfRun): Promise<string[]> {
  const lines: string[] = []
  const failed = new Map<string, string>()
  for await (const { event } of record.each({ areaId, runId })) {
    if (event.type === 'step.finished' && event.problem) failed.set(event.step, event.problem.message)
    if (event.type === 'step.retried') lines.push(`A step had to be done again by hand${failed.has(event.step) ? `, because of this: ${failed.get(event.step)}` : ''}. The person who did it says: ${event.reason}`)
  }
  const attempts = await store.inArea(areaId, (tx) => listAttempts(tx, { list: 'run', runId }), 'improve.attempts')
  for (const { action, undoes, state } of attempts) if (undoes !== null && state === 'done') lines.push(`A person had to take back what the agent had done: “${action}” undid it.`)
  return lines
}
