/**
 * What was written about a case that went wrong (QUA-5): the reasons of its judges, what a person said beside a thumb or a no, and what had to be
 * repaired. With the signs of what the area hides, as every other text for a model. It never leaves the Runtime.
 */
import type { ContentChecks, JsonObject } from '../contracts/index.ts'
import { ORDER_MARKS, type OrderMark } from '../contracts/index.ts'
import { shorten } from '../agent-step/data-text.ts'
import { marksWithWords, reasonsOf, type WordsOptions } from '../quality/words.ts'
import { openWords } from '../quality/reasons.ts'
import { readCaseKey, type StoredRunRecord } from '../record/index.ts'
import { getRun, listApprovalsOfRun, listAttempts, listDecisionsOfRun, listJudgedRuns, listSaidBeside, type WrongCaseRow } from '../store/index.ts'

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
    case 'test': return []
  }
}

async function lowScores(options: Omit<CaseWordsOptions, 'content'>, areaId: string, { runId, caseId, agent }: OfRun): Promise<string[]> {
  const { rows, beside, key } = await options.store.inArea(areaId, async (tx) => ({ rows: await listJudgedRuns(tx, { runId }), beside: await listSaidBeside(tx, runId), key: await readCaseKey(options.keys, tx, { areaId, caseId }) }), 'improve.scores')
  const isIts = (row: { agent: string }) => agent === null || row.agent === agent
  const said = await reasonsOf(options, areaId, rows.filter((row) => row.isLow && isIts(row)))
  // in rounds that somebody asked for. The same judge can have said the same in two of them
  const inRounds = await Promise.all(beside.filter((row) => row.round !== null && isIts(row)).map(async ({ round, reason, ...row }) => ({ ...row, reason: await openWords(options.store.objects, { areaId, runId }, { round: round!, agent: row.agent, judge: row.judge }, key, reason) })))
  return [...new Set([...said.flat(), ...inRounds].flatMap(({ title, result, goodFrom, reason }) => (result !== null && result < goodFrom && reason ? [`A judge found it not good, in “${title}”: ${reason}`] : [])))]
}

async function refusals({ store }: Pick<CaseWordsOptions, 'store'>, areaId: string, { runId }: OfRun): Promise<string[]> {
  const { asked, said } = await store.inArea(areaId, async (tx) => ({ asked: await listApprovalsOfRun(tx, runId), said: await listDecisionsOfRun(tx, runId) }), 'improve.decisions')
  return said.filter(({ answer }) => answer === 'no').flatMap(({ about, reason }) => {
    const approval = asked.find(({ id }) => id === about)
    return approval ? [`A person said no to “${approval.title}”${reason ? `: ${reason}` : '.'}`] : []
  })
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
