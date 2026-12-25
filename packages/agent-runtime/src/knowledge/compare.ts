/**
 * What several approved sources say about the fields of one answer, held against each other (KDL-5). A model has read each source alone and
 * gives a value with the sentence behind it; here is only code: which fields can be compared, whether two values are the same, which source
 * holds more closely, and what people have said before about two that disagree. Pure.
 */
import { compareDecimals, type DataSchema, isComparable, type ObjectData } from '@nexgile/agent-spec/schema'
import type { DocumentApproval, Json, JsonObject } from '../contracts/index.ts'
import { isCloser } from './holds.ts'

/** An approved page, or an approved rule of the business map. */
export interface Source {
  /** The same document has the same key in each run: the connection and the number of the page, or `rule:<id>`. */
  key: string
  /** Another version is another text. */
  version: string
  title: string
  /** Null for a rule of the map. */
  address: string | null
  changedAt: string | null
  owner: string
  /** The last day. Null: without an end. */
  until: string | null
  holdsFor: DocumentApproval['holdsFor']
  /** Its text, as the step has seen it. */
  parts: string[]
}

/** A field of an answer that code can compare: a number, a choice, yes or no, a day. */
export interface ComparedField {
  /** `days`, or `terms.days` for a field in a field. */
  path: string
  schema: DataSchema
  /** The answer has to have it. */
  isNeeded: boolean
}

/** The fields of an answer that sources are asked for. A free text is not one: two sentences can say the same in other words. */
export function comparedFields({ properties, required = [] }: ObjectData, before = '', isNeeded = true): ComparedField[] {
  return Object.entries(properties).flatMap(([name, schema]): ComparedField[] => {
    const path = `${before}${name}`
    const needs = isNeeded && required.includes(name) && !schema.nullable
    if (schema.type === 'object') return comparedFields(schema, `${path}.`, needs)
    return isComparable(schema) ? [{ path, schema, isNeeded: needs }] : []
  })
}

/** Undefined: it is not there. */
export function valueAt(value: Json, path: string): Json | undefined {
  let at: Json | undefined = value
  for (const name of path.split('.')) {
    if (typeof at !== 'object' || at === null || Array.isArray(at) || !Object.hasOwn(at, name)) return undefined
    at = (at as JsonObject)[name]
  }
  return at
}

/** The items of a list count in any order. */
export function isSame(a: Json, b: Json, schema: DataSchema): boolean {
  if (schema.type === 'array') {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    const left = [...b]
    return a.every((one) => {
      const at = left.findIndex((other) => isSame(one, other, schema.items))
      if (at >= 0) left.splice(at, 1)
      return at >= 0
    })
  }
  if (typeof a === 'string' && typeof b === 'string' && schema.type === 'string') {
    if (schema.format === 'decimal') return compareDecimals(a, b) === 0
    if (schema.format === 'date-time') return Date.parse(a) === Date.parse(b)
  }
  return a === b
}

/** An answer that was held to its sources, and the form that it has. */
export interface Decided {
  output: ObjectData
  answer: Json
}

/** Another answer that only repeats what was decided: it has a value that can be compared, and each of these stands in a decision under the same name. */
export function repeats(answer: Json, output: ObjectData, decisions: readonly Decided[]): boolean {
  const decided = decisions.flatMap((one) => comparedFields(one.output).map(({ path }) => ({ path, value: valueAt(one.answer, path) ?? null })))
  const given = comparedFields(output).flatMap(({ path, schema }) => ({ path, schema, value: valueAt(answer, path) ?? null })).filter(({ value }) => value !== null)
  return given.length > 0 && given.every(({ path, schema, value }) => {
    const same = decided.filter((one) => one.path === path)
    return same.length > 0 && same.every((one) => one.value !== null && isSame(value, one.value, schema))
  })
}

/** What a source says about a field, with the sentence behind it. */
export interface Statement {
  /** `Source.key` */
  source: string
  value: Json
  quote: string
}

/** What a person has said about two sources that disagree about a field. It holds as long as both have these versions. */
export interface SourceAnswer {
  field: string
  /** The keys and versions of both. */
  between: [{ key: string; version: string }, { key: string; version: string }]
  /** The key of the one that is right. Null: none of the two. */
  right: string | null
}

/** Why the value of a source is not the one of the field: another one holds more closely for this case, or a person has said that another one is right. */
export type PassedOver = 'wider' | 'other_is_right'

export type FieldResult = { field: string; passedOver: Array<Statement & { why: PassedOver }> } & (
  | { kind: 'decided'; value: Json; by: Statement[] }
  /** Two that disagree, and nobody has said yet which one is right. */
  | { kind: 'conflict'; between: [Statement, Statement]; sides: Statement[] }
  /** A person has said that none of two is right. */
  | { kind: 'none_is_right'; sides: Statement[] }
  | { kind: 'nobody'; }
)

export function compareField({ path: field, schema }: Pick<ComparedField, 'path' | 'schema'>, statements: readonly Statement[], sources: ReadonlyMap<string, Source>, answers: readonly SourceAnswer[]): FieldResult {
  const holdsOf = (one: Statement) => sources.get(one.source)!.holdsFor
  const passedOver: Array<Statement & { why: PassedOver }> = []
  const passOver = (from: Statement[], isOut: (one: Statement) => boolean, why: PassedOver): Statement[] => {
    passedOver.push(...from.filter(isOut).map((one) => ({ ...one, why })))
    return from.filter((one) => !isOut(one))
  }
  let sides = passOver([...statements], (one) => statements.some((other) => isCloser(holdsOf(other), holdsOf(one))), 'wider')
  if (sides.length === 0) return { field, kind: 'nobody', passedOver }

  const answerOf = (a: Statement, b: Statement) => answers.find((one) => one.field === field && [a, b].every(({ source }) => one.between.some(({ key, version }) => key === source && version === sources.get(source)!.version)))
  const disagree = (a: Statement, b: Statement) => !isSame(a.value, b.value, schema)
  const lost = sides.filter((one) => sides.some((other) => disagree(one, other) && answerOf(one, other)?.right === other.source))
  // answers that go around in a circle decide nothing
  if (lost.length < sides.length) sides = passOver(sides, (one) => lost.includes(one), 'other_is_right')

  let isNone = false
  for (const [at, one] of sides.entries()) {
    for (const other of sides.slice(at + 1)) {
      if (!disagree(one, other)) continue
      if (answerOf(one, other)?.right !== null) return { field, kind: 'conflict', between: [one, other], sides, passedOver }
      isNone = true
    }
  }
  return isNone ? { field, kind: 'none_is_right', sides, passedOver } : { field, kind: 'decided', value: sides[0]!.value, by: sides, passedOver }
}
