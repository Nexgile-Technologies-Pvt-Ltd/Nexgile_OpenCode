/** Values of settings: put in one order, compared, and told apart (CLI-10). */
import { createHash } from 'node:crypto'
import { type SettingsKind } from '@nexgile/platform-client'
import { SETTINGS_VALUES, settingsKind } from '@nexgile/platform-client/schemas/settings-kinds'
import type { z } from 'zod'
import { issuesToDetails } from '../../http/bind-routes.ts'
import { ApiError } from '../../http/errors.ts'
import type { Found } from './driver.ts'

export type Json = Record<string, unknown>

/** The same text for the same value: keys in order, and nothing for a field that is not there. */
export function sameText(value: unknown): string {
  return (
    JSON.stringify(value, (_key, v: unknown) =>
      v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
    ) ?? 'null'
  )
}

/** A list whose order says nothing comes in one order, and each entry once. */
export function inOrder(kind: SettingsKind, value: Json): Json {
  const sets = settingsKind(kind).sets
  if (!sets) return value
  return Object.fromEntries(Object.entries(value).map(([field, v]) => [field, sets.includes(field) && Array.isArray(v) ? [...new Map(v.map((x) => [sameText(x), x])).entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, x]) => x) : v]))
}

export const tagOf = (found: Found<Json>): string => `"${createHash('sha256').update(sameText([found.value, found.stamp ?? null])).digest('base64url').slice(0, 27)}"`

function refuse(error: z.ZodError): never {
  throw new ApiError('validation_failed', undefined, { details: issuesToDetails('body.value', error) })
}

/** What is asked for as a whole value, checked. */
export function wholeValue(kind: SettingsKind, given: Json): Json {
  const parsed = (SETTINGS_VALUES[kind] as z.ZodType<Json>).safeParse(inOrder(kind, given))
  return parsed.success ? inOrder(kind, parsed.data) : refuse(parsed.error)
}

/**
 * What it would be with the given fields on top, and which of them are other ones. A field that nobody gave keeps what it was, also where an older value would
 * not be taken any more today; a field that can only be written counts as another one as soon as it is given.
 */
export function changedValue(kind: SettingsKind, was: Found<Json>, given: Json): { value: Json; changed: Set<string> } {
  const { writeOnly = [], fixed = [] } = settingsKind(kind)
  const schema = SETTINGS_VALUES[kind] as unknown as z.ZodObject
  const loose = schema.partial(Object.fromEntries(writeOnly.map((f) => [f, true as const])) as Record<string, true> as never)
  const mine = inOrder(kind, given)
  // what is never read back is not in `was`, so anything that is sent for it is another one
  const isOther = (field: string, v: unknown) => sameText(v ?? null) !== sameText(was.value[field] ?? null)
  // what was read can be sent back as it is, also where such a value would not be taken any more today
  const asked = Object.entries(mine).filter(([field, v]) => v !== undefined && isOther(field, v))
  if (asked.length === 0) return { value: was.value, changed: new Set() }
  const names = asked.map(([field]) => field)
  const parsed = loose.safeParse({ ...was.value, ...Object.fromEntries(asked) })
  let fresh: Json
  if (parsed.success) fresh = parsed.data as Json
  else {
    const about = parsed.error.issues.filter((i) => i.path.length === 0 || names.includes(String(i.path[0])))
    if (about.length > 0) refuse({ issues: about } as unknown as z.ZodError)
    fresh = Object.fromEntries(names.map((f) => [f, (schema.shape[f] as z.ZodType).parse(mine[f])]))
  }
  fresh = inOrder(kind, fresh)
  const value: Json = { ...was.value }
  const changed = new Set<string>()
  for (const field of names) {
    if (!isOther(field, fresh[field])) continue
    value[field] = fresh[field]
    changed.add(field)
  }
  const stays = [...changed].filter((f) => fixed.includes(f))
  if (stays.length > 0) throw new ApiError('validation_failed', undefined, { details: stays.map((f) => ({ path: `body.value.${f}`, message: 'is set when it is made and cannot change: delete it, and make another one' })) })
  return { value, changed }
}

/** What names it for a person, or null. */
export function nameOf(kind: SettingsKind, found: Pick<Found<Json>, 'value' | 'about'>): string | null {
  const key = settingsKind(kind).key
  if (!key) return null
  const at = key.startsWith('about.') ? found.about?.[key.slice(6)] : found.value[key]
  return typeof at === 'string' ? at : null
}

/** Whether both are the same thing, by what names it: its name, or else everything that never changes about it. */
export function isTwin(kind: SettingsKind, a: Json, found: Found<Json>): boolean {
  const { key, fixed } = settingsKind(kind)
  const fields = key && !key.startsWith('about.') ? [key] : key ? [] : (fixed ?? [])
  return fields.length > 0 && fields.every((f) => sameText(a[f] ?? null).toLowerCase() === sameText(found.value[f] ?? null).toLowerCase())
}

/** A list goes on after an id. */
export const cursorOf = (after: string): string => Buffer.from(after).toString('base64url')
export function afterOf(cursor: string): string {
  const after = Buffer.from(cursor, 'base64url').toString()
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(after) || cursorOf(after) !== cursor) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that an answer gave' }] })
  return after
}
