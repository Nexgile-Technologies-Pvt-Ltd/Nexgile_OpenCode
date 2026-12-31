/** The value of the setting `connectionChoices.<package>_<connection>` as the page changes it: one choice at a time, and everything else stays. */
import type { Answer } from '../api/client.ts'
import type { Setting } from '../settings/words.ts'

export type AllChoices = Answer<'connection_choices.list'>
export type NameWithChoices = AllChoices['names'][number]
export type Possible = AllChoices['possible'][number]

export interface ChoiceValue {
  title?: string
  connection: string
  for?: { roles?: string[]; keys?: string[] }
}
export interface ChoicesValue {
  title?: string
  usual?: string
  starts?: Record<string, string>
  choices: Record<string, ChoiceValue>
}

export const settingOf = ({ package: from, connection }: { package: string; connection: string }): string => `connectionChoices.${from}_${connection}`

export const valueIn = (setting: Pick<Setting, 'value' | 'file'> | null): ChoicesValue => ((setting?.value ?? setting?.file ?? { choices: {} }) as ChoicesValue)

/** Whether a dialog about this choice, or about a new one, would show the same in both. */
export function isSameFor(choice: string | null, before: ChoicesValue, now: ChoicesValue): boolean {
  const shown = ({ title, usual, starts, choices }: ChoicesValue): string => JSON.stringify([title, usual, Object.entries(starts ?? {}).sort(), choice === null ? null : choices[choice]])
  return shown(before) === shown(now)
}

export interface ChoiceDraft {
  key: string
  title: string
  connection: string
  /** False: everybody who may start it. */
  isForSome: boolean
  roles: readonly string[]
  /** One that the area does not know yet, as the person writes it. */
  otherRole: string
  keys: readonly string[]
  isUsual: boolean
  /** Starts at which nobody can say it, and which go to this one. */
  starts: readonly string[]
  /** What the form of a start asks: it belongs to the name, and so to all of its choices. */
  asks: string
}

export function draftOf(value: ChoicesValue, key: string | null): ChoiceDraft {
  const one = key === null ? undefined : value.choices[key]
  return {
    key: key ?? '', title: one?.title ?? '', connection: one?.connection ?? '', isForSome: one?.for !== undefined, roles: one?.for?.roles ?? [], otherRole: '', keys: one?.for?.keys ?? [],
    isUsual: key !== null && value.usual === key, starts: Object.entries(value.starts ?? {}).flatMap(([start, to]) => (to === key ? [start] : [])), asks: value.title ?? '',
  }
}

/** `South, Germany` becomes `south-germany`: what a program sends, before the person writes another one. */
export const keyFrom = (title: string): string =>
  title.normalize('NFKD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+/, '').slice(0, 63).replace(/-+$/, '')

export type Problem = 'key' | 'taken' | 'connection' | 'nobody' | 'role'
const KEY = /^[a-z0-9][a-z0-9-]{0,62}$/
const ROLE = /^[a-z0-9][a-z0-9-]{0,63}$/

/** With the one that was written, if there is one. */
const rolesIn = ({ roles, otherRole }: ChoiceDraft): string[] => [...new Set([...roles, ...(otherRole.trim() === '' ? [] : [otherRole.trim()])])]

/** By the field that it is about. */
export function problemsOf(value: ChoicesValue, before: string | null, draft: ChoiceDraft): Partial<Record<'key' | 'connection' | 'for' | 'otherRole', Problem>> {
  return {
    ...(!KEY.test(draft.key) ? { key: 'key' as const } : draft.key !== before && Object.hasOwn(value.choices, draft.key) ? { key: 'taken' as const } : {}),
    ...(draft.connection === '' && { connection: 'connection' as const }),
    ...(draft.isForSome && rolesIn(draft).length + draft.keys.length === 0 && { for: 'nobody' as const }),
    ...(draft.isForSome && draft.otherRole.trim() !== '' && !ROLE.test(draft.otherRole.trim()) && { otherRole: 'role' as const }),
  }
}

/** Without what is empty, because the settings know it by leaving it out. */
function put({ title, usual, starts = {}, choices }: ChoicesValue): ChoicesValue {
  return { ...(title && { title }), ...(usual !== undefined && { usual }), ...(Object.keys(starts).length > 0 && { starts }), choices }
}

export function withChoice(value: ChoicesValue, draft: ChoiceDraft): ChoicesValue {
  const { key, title, connection, isForSome, keys, isUsual, starts, asks } = draft
  const roles = rolesIn(draft)
  const { usual, starts: before = {} } = value
  const nextUsual = isUsual ? key : usual === key ? undefined : usual
  return put({
    ...(asks.trim() !== '' && { title: asks.trim() }), ...(nextUsual !== undefined && { usual: nextUsual }),
    starts: { ...Object.fromEntries(Object.entries(before).filter(([, to]) => to !== key)), ...Object.fromEntries(starts.map((start) => [start, key])) },
    choices: {
      ...value.choices,
      [key]: { ...(title.trim() !== '' && { title: title.trim() }), connection, ...(isForSome && { for: { ...(roles.length > 0 && { roles }), ...(keys.length > 0 && { keys: [...keys] }) } }) },
    },
  })
}

/** Null: nothing is left to choose, so the setting goes. */
export function withoutChoice(value: ChoicesValue, key: string): ChoicesValue | null {
  const { [key]: _, ...choices } = value.choices
  if (Object.keys(choices).length === 0) return null
  return put({
    ...(value.title && { title: value.title }), ...(value.usual !== undefined && value.usual !== key && { usual: value.usual }),
    starts: Object.fromEntries(Object.entries(value.starts ?? {}).filter(([, to]) => to !== key)), choices,
  })
}
