/**
 * AUT-2: what stands in the form of a trigger and was not saved. When the sign-in ends, or the page is loaded again, the tab gets another document:
 * the form is there again with what was chosen and typed. It waits in this tab for this person and this task; a sign-out takes it away
 * (`KEPT_TYPING_PREFIX`), and so do closing the form, saving it and leaving the page.
 */
import { REPOSITORY_EVENT_FIELDS, REPOSITORY_FILTER_OPS, TASK_TRIGGER_TYPES, TRIGGER_SYSTEMS, type TaskTriggerType, type TriggerSystem } from '@nexgile/platform-client'
import { KEPT_TYPING_PREFIX } from '../../../security/clear-browser-data'
import { steadyStorage, type WordStorage } from '../../../shell/steady-storage'
import type { TaskPlace } from '../task-page'
import type { Draft } from './trigger-form'

export interface KeptForm {
  /** The trigger that is changed, with the version that the form was made from; null: a new one. */
  of: { id: string; version: number } | null
  draft: Draft
  /** The names of the ids in it. */
  names: Readonly<Record<string, string>>
}

const keyOf = (userId: string, { workspaceId, taskId }: Pick<TaskPlace, 'workspaceId' | 'taskId'>): string => `${KEPT_TYPING_PREFIX}${userId}.trigger.${workspaceId}.${taskId}`

export function keepForm(userId: string, place: TaskPlace, form: KeptForm, storage: WordStorage = steadyStorage('session')): void {
  storage.setItem(keyOf(userId, place), JSON.stringify(form))
}
export function forgetForm(userId: string, place: TaskPlace, storage: WordStorage = steadyStorage('session')): void {
  storage.removeItem(keyOf(userId, place))
}

const isRow = (one: unknown): one is Record<string, unknown> => typeof one === 'object' && one !== null && !Array.isArray(one)
const isWords = (one: unknown): one is Record<string, string> => isRow(one) && Object.values(one).every((value) => typeof value === 'string')
/** A row of a filter of a repository's event. */
const isRule = (one: unknown): boolean =>
  isRow(one) && (REPOSITORY_EVENT_FIELDS as readonly unknown[]).includes(one.field) && (REPOSITORY_FILTER_OPS as readonly unknown[]).includes(one.op) && typeof one.value === 'string'
/** A setting as a form holds it; a later version of the app may have written another one. */
const isSetting = (one: unknown): boolean =>
  ['string', 'boolean', 'number'].includes(typeof one) || (Array.isArray(one) && (one.every((word) => typeof word === 'string') || one.every(isRule))) || (isRow(one) && typeof one.ofReleases === 'boolean' && Array.isArray(one.patterns) && one.patterns.every((word) => typeof word === 'string'))

export function readForm(userId: string, place: TaskPlace, storage: WordStorage = steadyStorage('session')): KeptForm | null {
  let form: unknown
  try {
    form = JSON.parse(storage.getItem(keyOf(userId, place)) ?? 'null')
  } catch {
    return null
  }
  if (!isRow(form) || !isRow(form.draft) || !isWords(form.names)) return null
  const { of, draft, names } = form
  const { type, values, typed, system } = draft
  if (!(TASK_TRIGGER_TYPES as readonly unknown[]).includes(type) || !isRow(values) || !Object.values(values).every(isSetting) || (typed !== undefined && !isWords(typed))) return null
  if (of !== null && !(isRow(of) && typeof of.id === 'string' && typeof of.version === 'number')) return null
  const host = (TRIGGER_SYSTEMS as readonly unknown[]).includes(system) ? (system as TriggerSystem) : undefined
  return { of: of as KeptForm['of'], draft: { type: type as TaskTriggerType, values, ...(typed ? { typed } : {}), ...(host ? { system: host } : {}) }, names }
}
