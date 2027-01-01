/**
 * What the Runtime has opened with a key stands in the run as a sign, such as `[opened 1 kfzqt]` (STP-1). A value can be handed on with it. To calculate
 * with it, a place has to know the true value: a step `data`, a condition, a rule and a script do.
 */
import type { ExprField, ExprType } from './types.ts'

type How = 'opened' | 'readable'

/** The sign itself, wherever a value of another kind should stand, such as a day. A step that decides or calculates gets the value before (`../../agent-runtime`). */
export const isOpenedSign = (json: unknown): json is string => typeof json === 'string' && /^\[(?:opened|readable) \d{1,9} [a-z]{1,20}\]$/.test(json)

/** `how`: what a value at this path is. The names of the fields from the outside to the inside, without the lists on the way. */
export function hiddenType(type: ExprType, how: (path: readonly string[]) => How = () => 'opened', path: readonly string[] = []): ExprType {
  switch (type.kind) {
    case 'unknown':
      return type
    case 'list':
      return { ...type, of: hiddenType(type.of, how, path) }
    case 'object':
      return { kind: 'object', fields: Object.fromEntries(Object.entries(type.fields).map(([name, field]): [string, ExprField] => [name, { ...field, type: hiddenType(field.type, how, [...path, name]) }])) }
    default:
      return { ...type, isHidden: how(path) }
  }
}

/** What was made out of opened values: what is handed on stays what it is, and everything else counts as opened. */
export function madeOfHidden(type: ExprType): ExprType {
  switch (type.kind) {
    case 'unknown':
      return type
    case 'list':
      return { ...type, of: madeOfHidden(type.of) }
    case 'object':
      return { kind: 'object', fields: Object.fromEntries(Object.entries(type.fields).map(([name, field]): [string, ExprField] => [name, { ...field, type: madeOfHidden(field.type) }])) }
    default:
      return type.isHidden ? type : { ...type, isHidden: 'opened' }
  }
}

const known = new WeakMap<ExprType, boolean>()
/** Whether a value of this type is one that was opened, or holds one. */
export function hidesSomething(type: ExprType): boolean {
  if (type.kind === 'unknown') return false
  if (type.kind !== 'list' && type.kind !== 'object') return type.isHidden !== undefined
  let hides = known.get(type)
  if (hides === undefined) known.set(type, (hides = type.kind === 'list' ? hidesSomething(type.of) : Object.values(type.fields).some((field) => hidesSomething(field.type))))
  return hides
}

/** The values of a type that were opened, by the path of their fields. */
export function* hiddenIn(type: ExprType, path: readonly string[] = []): Generator<{ path: readonly string[]; how: How; isFile: boolean }> {
  if (!hidesSomething(type) || type.kind === 'unknown') return
  if (type.kind === 'list') yield* hiddenIn(type.of, path)
  else if (type.kind === 'object') for (const [name, field] of Object.entries(type.fields)) yield* hiddenIn(field.type, [...path, name])
  else yield { path, how: type.isHidden!, isFile: type.kind === 'text' && type.isFile === true }
}

/** The functions that only hand on what they get, or that ask nothing about it. */
const HAND_ON: ReadonlySet<string> = new Set(['is_missing', 'first', 'pick', 'flatten', 'chunk', 'join', 'keys', 'values'])
export const isHandedOnBy = (name: string): boolean => HAND_ON.has(name)
export const handsOn = (name: string, type: ExprType): boolean => HAND_ON.has(name) || (name === 'len' && type.kind === 'list')
/** One value that was put together out of others: agents may read it when they may read all of them. */
export function ofHidden(type: Exclude<ExprType, { kind: 'unknown' | 'list' | 'object' }>, from: ExprType | null): ExprType {
  const ways = from ? [...hiddenIn(from)] : []
  return ways.length === 0 ? type : { ...type, isHidden: ways.every(({ how }) => how === 'readable') ? 'readable' : 'opened' }
}
