/**
 * AUT-4: what goes to a script of the workspace and what it says (`packages/shared/src/automations/run-check.ts` runs it there). The answer comes from a program in
 * a workspace: nothing of it is believed but its shape, and it does no more than let the task start or not.
 */
import { TASK_CHECK_ANSWERS, TASK_CHECK_LIMITS, TASK_CHECK_PROBLEMS, type TaskCheckAnswer } from '@nexgile/platform-client'
import { TASK_CHECK_FIELDS_TOTAL_MAX, TASK_CHECKS_PER_CALL, type TaskCheckRun, type TaskCheckSaid, type TaskStartCheck } from '@nexgile/shared/threads/task-starts'
import { cutTo, type Content } from '../task-starts/message.ts'
import { iso } from '../task-starts/store.ts'
import { failed, type Verdict } from './ask.ts'
import { reasonOf } from './question.ts'

export type ScriptRun = TaskCheckRun
export const SCRIPTS_PER_CALL = TASK_CHECKS_PER_CALL
/** Of the events of one call; a single one may be larger. */
export const SCRIPT_BYTES_PER_CALL = 512 * 1024

/** The event as a script reads it: the same names as in the instructions of a task. A text is `{"text": …}`, and a message without anything `{}`. */
export const eventJson = (content: Content): string => JSON.stringify(content.kind === 'text' ? { text: content.value } : (content.value ?? {}))

export const scriptRun = (m: { id: string; taskId: string; number: number; receivedAt: Date; title: string | null; event: string | null }, content: Content, script: { path: string; network: boolean }): ScriptRun => ({
  id: m.id,
  taskId: m.taskId,
  number: m.number,
  kind: m.event ?? 'address',
  at: iso(m.receivedAt),
  ...(m.title ? { title: m.title } : {}),
  script: script.path,
  network: script.network,
  event: eventJson(content),
})

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The values that a script worked out, as many as a run gets of them. */
function resultOf(value: unknown): Record<string, string> | null {
  if (!isObject(value)) return null
  const kept: Array<[string, string]> = []
  let room = TASK_CHECK_FIELDS_TOTAL_MAX
  for (const [name, said] of Object.entries(value)) {
    if (typeof said !== 'string' || name === '' || name.length > 200 || kept.length === TASK_CHECK_LIMITS.results) continue
    const text = cutTo(said.toWellFormed().replaceAll('\0', ''), Math.min(TASK_CHECK_LIMITS.resultChars, Math.max(0, room - name.length)))
    room -= name.length + text.length
    if (room < 0) break
    kept.push([name.toWellFormed().replaceAll('\0', ''), text])
  }
  return kept.length === 0 ? null : Object.fromEntries(kept)
}

export function verdictOf(said: Partial<Record<keyof TaskCheckSaid, unknown>>): Verdict {
  const answer = TASK_CHECK_ANSWERS.find((one) => one === said.answer)
  if (answer === undefined) return failed('not_started')
  const reason = reasonOf(said.reason)
  if (answer === 'failed') return failed(TASK_CHECK_PROBLEMS.find((one) => one === said.problem) ?? 'not_started', 0, reason)
  return { answer, reason, problem: null, result: resultOf(said.result), usd: 0 }
}

/** What the workspace answered, by message. */
export function readAnswer(value: unknown): Map<string, Verdict> {
  const said = isObject(value) && Array.isArray(value.results) ? value.results : []
  return new Map(said.slice(0, SCRIPTS_PER_CALL).flatMap((one) => (isObject(one) && typeof one.id === 'string' ? [[one.id, verdictOf(one)] as const] : [])))
}

const WORDS: Readonly<Record<TaskCheckAnswer, TaskStartCheck['answer']>> = { yes: 'yes', no: 'no', unsure: 'not sure', failed: 'failed' }

/** What the run hears of the check of its message; null when none looked at it. */
export function checkedBy(m: { checkAnswer: string | null; checkReason: string | null; checkResult: unknown; checkBy: string | null; againBy?: string | null }): TaskStartCheck | null {
  const answer = TASK_CHECK_ANSWERS.find((one) => one === m.checkAnswer)
  if (answer === undefined) return null
  const by = m.checkBy ?? m.againBy
  return {
    answer: WORDS[answer],
    ...(m.checkReason ? { reason: m.checkReason } : {}),
    ...(by ? { by } : {}),
    fields: Object.entries(resultOf(m.checkResult) ?? {}).map(([name, value]) => ({ name, value })),
  }
}
