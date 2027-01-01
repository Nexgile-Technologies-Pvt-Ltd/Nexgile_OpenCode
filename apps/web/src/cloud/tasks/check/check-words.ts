/** AUT-4: what the check of a task said, in words. No React, no window. The reason is the word of a model or of a script, and stands as it was written. */
import { TASK_CHECK_ANSWERS, TASK_CHECK_LIMITS, type TaskCheckAnswer, type TaskCheckFailed, type TaskCheckProblem, type TaskCheckTried, type TaskCheckUnsure, type TaskMessage, type TaskMessageReason } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../../format'
import type { Tone } from '../task-words'

export type Translate = (key: string, values?: Record<string, unknown>) => string

export const ANSWERS: Readonly<Record<TaskCheckAnswer, { key: string; tone: Tone; with: string; without: string; count: string }>> = {
  yes: { key: 'cloud.taskStarts.check.answer.yes', tone: 'success', with: 'cloud.taskStarts.check.said.yes', without: 'cloud.taskStarts.check.said.yesOnly', count: 'cloud.taskStarts.check.count.yes' },
  no: { key: 'cloud.taskStarts.check.answer.no', tone: 'default', with: 'cloud.taskStarts.check.said.no', without: 'cloud.taskStarts.check.said.noOnly', count: 'cloud.taskStarts.check.count.no' },
  unsure: { key: 'cloud.taskStarts.check.answer.unsure', tone: 'warning', with: 'cloud.taskStarts.check.said.unsure', without: 'cloud.taskStarts.check.said.unsureOnly', count: 'cloud.taskStarts.check.count.unsure' },
  failed: { key: 'cloud.taskStarts.check.answer.failed', tone: 'destructive', with: 'cloud.taskStarts.check.said.failedWith', without: 'cloud.taskStarts.check.said.failed', count: 'cloud.taskStarts.check.count.failed' },
}

export const PROBLEMS: Readonly<Record<TaskCheckProblem, string>> = {
  no_model: 'cloud.taskStarts.check.problem.noModel',
  model_refused: 'cloud.taskStarts.check.problem.modelRefused',
  model_away: 'cloud.taskStarts.check.problem.modelAway',
  other_answer: 'cloud.taskStarts.check.problem.otherAnswer',
  month: 'cloud.taskStarts.check.problem.month',
  no_script: 'cloud.taskStarts.check.problem.noScript',
  too_slow: 'cloud.taskStarts.check.problem.tooSlow',
  script_error: 'cloud.taskStarts.check.problem.scriptError',
  no_disk: 'cloud.taskStarts.check.problem.noDisk',
  not_started: 'cloud.taskStarts.check.problem.notStarted',
}

export const NOT_SURE: Readonly<Record<TaskCheckUnsure, { choice: string; says: string }>> = {
  run: { choice: 'cloud.taskStarts.check.notSure.run', says: 'cloud.taskStarts.check.notSure.runs' },
  skip: { choice: 'cloud.taskStarts.check.notSure.skip', says: 'cloud.taskStarts.check.notSure.skips' },
  ask: { choice: 'cloud.taskStarts.check.notSure.ask', says: 'cloud.taskStarts.check.notSure.asks' },
}
export const FAILED: Readonly<Record<TaskCheckFailed, { choice: string; says: string }>> = {
  skip: { choice: 'cloud.taskStarts.check.notSure.skip', says: 'cloud.taskStarts.check.failed.skips' },
  ask: { choice: 'cloud.taskStarts.check.notSure.ask', says: 'cloud.taskStarts.check.failed.asks' },
}

/** "no: customers can buy", "the check failed: the file is not there". */
export function saidWords({ answer, reason, problem }: { answer: TaskCheckAnswer; reason: string | null; problem: TaskCheckProblem | null }, t: Translate): string {
  const words = ANSWERS[answer]
  const failed = problem ? t(PROBLEMS[problem], { seconds: TASK_CHECK_LIMITS.scriptSeconds }) : t(PROBLEMS.not_started)
  return t(reason ? words.with : words.without, { ...(reason ? { reason } : {}), ...(answer === 'failed' ? { problem: failed } : {}) })
}

/** What the words of the check say already, so that the reason of the message does not say it again. */
const SAID: ReadonlySet<TaskMessageReason> = new Set(['check_no', 'check_unsure', 'check_failed', 'person_no'])
export const isSaid = ({ reason, check }: Pick<TaskMessage, 'reason' | 'check'>): boolean => check !== null && reason !== null && SAID.has(reason)

/** The check skipped it, and no person did. */
export const isByCheck = (reason: TaskMessageReason | null): boolean => reason === 'check_no' || reason === 'check_unsure' || reason === 'check_failed' || reason === 'questions_full'

/** What a message's line says of its check: what it answered, and who decided otherwise or in its place. */
export function checkedWords({ check, reason, state }: Pick<TaskMessage, 'check' | 'reason' | 'state'>, t: Translate): string[] {
  if (!check) return []
  const said = saidWords(check, t)
  if (check.decidedAt === null) return [said]
  const name = check.decidedBy?.name || t('cloud.taskStarts.triggers.somebody')
  return [said, t(state === 'skipped' && isByCheck(reason) ? 'cloud.taskStarts.check.decided.anyway' : reason === 'person_no' ? 'cloud.taskStarts.check.decided.no' : 'cloud.taskStarts.check.decided.yes', { name })]
}

/** "2 yes, 7 no and 1 not sure" */
export const countedWords = (results: ReadonlyArray<{ answer: TaskCheckAnswer }>, t: Translate): string =>
  formatList(TASK_CHECK_ANSWERS.flatMap((answer) => {
    const count = results.filter((one) => one.answer === answer).length
    return count > 0 ? [t(ANSWERS[answer].count, { number: formatNumber(count) })] : []
  }))

export function triedWords({ from, results, left }: Pick<TaskCheckTried, 'from' | 'results' | 'left'>, t: Translate): string {
  if (results.length === 0) return t('cloud.taskStarts.check.tried.nothing')
  const said = t(from === 'messages' ? 'cloud.taskStarts.check.tried.messages' : 'cloud.taskStarts.check.tried.examples', { count: results.length, answers: countedWords(results, t) })
  return left === 0 ? said : `${said} ${t('cloud.taskStarts.check.tried.left', { count: left })}`
}

/** A script to begin with; it is a program, so it is the same in every language. */
export const EXAMPLE_FILE = 'checks/severity.ts'
export const EXAMPLE_SCRIPT = `const event = await Bun.stdin.json()
const severity = Number(event.severity ?? 0)
console.log(JSON.stringify({ reason: \`severity \${severity}\`, severity }))
process.exit(severity >= 3 ? 0 : 10)`
