/**
 * AUT-4: what stands in **Only when …** while somebody writes it: no React, no window. What was typed and not saved waits in this tab for this person and this
 * task, also over the end of a sign-in; a sign-out takes it away (`KEPT_TYPING_PREFIX`).
 */
import {
  TASK_CHECK_FAILED, TASK_CHECK_KINDS, TASK_CHECK_LIMITS, TASK_CHECK_UNSURE, TaskCheckSettings, type TaskCheckFailed, type TaskCheckUnsure,
} from '@nexgile/platform-client'
import { parseTypedDollars } from '@nexgile/shared/projects/usage'
import { KEPT_TYPING_PREFIX } from '../../../security/clear-browser-data'
import { invalidPaths } from '../../../shell/errors'
import { steadyStorage, type WordStorage } from '../../../shell/steady-storage'
import type { TaskPlace } from '../task-page'

export const CHECK_CHOICES = ['always', ...TASK_CHECK_KINDS] as const
export type CheckChoice = (typeof CHECK_CHOICES)[number]

/** All that the form can hold: what was typed for a sentence stays while a script is looked at. */
export interface CheckForm {
  kind: CheckChoice
  sentence: string
  script: string
  network: boolean
  /** Null: the smallest one. */
  model: string | null
  /** The money of a month, as it was typed; empty: no limit of its own. */
  month: string
  notSure: TaskCheckUnsure
  failed: TaskCheckFailed
}
/** A form that was changed, and the version of the check that it was made from; null: there was none. */
export interface KeptCheck {
  from: number | null
  form: CheckForm
}

/** Nothing starts and nothing is lost until somebody chose otherwise. */
const EMPTY: CheckForm = { kind: 'always', sentence: '', script: '', network: false, model: null, month: '', notSure: 'ask', failed: 'ask' }

export function formOf(settings: TaskCheckSettings | null): CheckForm {
  if (!settings) return EMPTY
  const { kind, notSure, failed } = settings
  const own = kind === 'sentence' ? { sentence: settings.sentence, model: settings.model, month: settings.monthUsd === null ? '' : String(settings.monthUsd) } : { script: settings.script, network: settings.network }
  return { ...EMPTY, kind, ...own, notSure, failed }
}

const FIELDS: Readonly<Record<CheckChoice, ReadonlyArray<keyof CheckForm>>> = {
  always: [],
  sentence: ['sentence', 'model', 'month', 'notSure', 'failed'],
  script: ['script', 'network', 'notSure', 'failed'],
}
/** Whether both forms would save the same. What stands in the fields of another kind makes no difference. */
export const isSame = (a: CheckForm, b: CheckForm): boolean => a.kind === b.kind && FIELDS[a.kind].every((name) => a[name] === b[name])
/** Whether both ask the same: what becomes of the answers, and what they may cost, changes none of them. */
export const asksSame = (a: CheckForm, b: CheckForm): boolean => a.kind === b.kind && FIELDS[a.kind].every((name) => ['notSure', 'failed', 'month'].includes(name) || a[name] === b[name])

export type CheckField = 'sentence' | 'script' | 'month' | 'model'
export type CheckProblems = Readonly<Partial<Record<CheckField, string>>>
const PROBLEMS: Readonly<Record<CheckField, string>> = {
  sentence: 'cloud.taskStarts.check.sentence.wrong',
  script: 'cloud.taskStarts.check.script.wrong',
  month: 'cloud.taskStarts.check.month.wrong',
  model: 'cloud.taskStarts.check.model.wrong',
}
/** The fields of the body as the form calls them. */
const NAMES: Readonly<Record<string, CheckField>> = { sentence: 'sentence', script: 'script', monthUsd: 'month', model: 'model' }
const problemsAt = (names: readonly string[]): CheckProblems | null => {
  const fields = names.flatMap((name) => NAMES[name] ?? [])
  return fields.length > 0 ? Object.fromEntries(fields.map((field) => [field, PROBLEMS[field]])) : null
}

/** What would be saved, or what is wrong and where. `always` saves no check. */
export function settingsOf({ kind, sentence, script, network, model, month, notSure, failed }: CheckForm): { check: TaskCheckSettings | null; problems?: undefined } | { check?: undefined; problems: CheckProblems } {
  if (kind === 'always') return { check: null }
  const monthUsd = month.trim() === '' ? null : parseTypedDollars(month)
  const read = TaskCheckSettings.safeParse(kind === 'sentence' ? { kind, sentence, model, monthUsd, notSure, failed } : { kind, script, network, notSure, failed })
  if (read.success) return { check: read.data }
  return { problems: problemsAt(read.error.issues.map((issue) => String(issue.path[0]))) ?? {} }
}
/** The fields that the platform refused; null: it was something else. */
export const refusedFields = (error: unknown): CheckProblems | null => problemsAt(invalidPaths(error).map((path) => path.split('.').at(-1)!))

const keyOf = (userId: string, { workspaceId, taskId }: Pick<TaskPlace, 'workspaceId' | 'taskId'>): string => `${KEPT_TYPING_PREFIX}${userId}.check.${workspaceId}.${taskId}`

export function keepCheck(userId: string, place: TaskPlace, kept: KeptCheck | null, storage: WordStorage = steadyStorage('session')): void {
  if (kept) storage.setItem(keyOf(userId, place), JSON.stringify(kept))
  else storage.removeItem(keyOf(userId, place))
}

const isOneOf = <T extends string>(values: readonly T[], one: unknown): one is T => (values as readonly unknown[]).includes(one)
const isText = (one: unknown, max: number): one is string => typeof one === 'string' && one.length <= max

/** Null: nothing waits, or another version of the app wrote it. */
export function readCheck(userId: string, place: TaskPlace, storage: WordStorage = steadyStorage('session')): KeptCheck | null {
  let read: { from?: unknown; form?: Record<string, unknown> } | null
  try {
    read = JSON.parse(storage.getItem(keyOf(userId, place)) ?? 'null')
  } catch {
    return null
  }
  if (typeof read !== 'object' || read === null || typeof read.form !== 'object' || read.form === null) return null
  const { from, form: { kind, sentence, script, network, model, month, notSure, failed } } = read
  if (from !== null && typeof from !== 'number') return null
  if (!isOneOf(CHECK_CHOICES, kind) || !isOneOf(TASK_CHECK_UNSURE, notSure) || !isOneOf(TASK_CHECK_FAILED, failed) || typeof network !== 'boolean') return null
  // longer than a field takes: no field of ours held it
  if (!isText(sentence, TASK_CHECK_LIMITS.sentence) || !isText(script, TASK_CHECK_LIMITS.script) || !isText(month, 20) || (model !== null && !isText(model, 200))) return null
  return { from, form: { kind, sentence, script, network, model, month, notSure, failed } }
}

