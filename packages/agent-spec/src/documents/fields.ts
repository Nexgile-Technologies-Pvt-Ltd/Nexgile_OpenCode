/**
 * What is known about a document beside its text: its country, its language, the day from which it holds. A Markdown file says it in its head, or
 * a person sets it. A read of a knowledge base takes only the documents whose fields fit (docs/agents/knowledge-bases.md).
 *
 * PostgreSQL decides the same for the Runtime (`fitting` in packages/agent-runtime/src/store/search.ts), and a test compares the two. So both get names
 * and values in one form (`comparable`), and nothing here depends on a language or a clock.
 */
import type { ConditionKind } from '../schema/index.ts'

/** Each field with its values. A field without a value is not there. */
export type DocumentFields = Readonly<Record<string, readonly string[]>>

/** With fixed values: what is asked of the documents once the case and the day are known. */
export interface FixedCondition {
  field: string
  is: ConditionKind
  /** One of them is enough. Empty for `is_empty` and `is_not_empty`. */
  values: readonly string[]
  /** A document that does not have the field fits, too. */
  orEmpty: boolean
}

export const FIELD_LIMITS = { fields: 30, values: 50, name: 60, value: 200 } as const
/** "country", "valid from", "gültig_ab". */
export const DOCUMENT_FIELD = /^\p{L}[\p{L}\p{M}\p{N} _.-]*$/u
export const isFieldName = (name: string): boolean => name.length <= FIELD_LIMITS.name && name.trim() === name && DOCUMENT_FIELD.test(name)

/** "DE", "de" and " De" are the same value, and "Valid From" is the field "valid from". */
export const comparable = (text: string): string => text.normalize('NFKC').toLowerCase().normalize('NFKC').replace(/\s+/gu, ' ').trim()

/** As they are compared. Two names that are the same then are one field with the values of both. */
export function comparableFields(fields: DocumentFields): Record<string, string[]> {
  const all = new Map<string, Set<string>>()
  for (const [name, values] of Object.entries(fields)) {
    const known = all.get(comparable(name)) ?? new Set<string>()
    for (const value of values) if (comparable(value) !== '') known.add(comparable(value))
    all.set(comparable(name), known)
  }
  return Object.fromEntries([...all].filter(([, values]) => values.size > 0).map(([name, values]) => [name, [...values]]))
}
export const comparableConditions = (conditions: readonly FixedCondition[]): FixedCondition[] => conditions.map(({ field, is, values, orEmpty }) => ({ field: comparable(field), is, orEmpty, values: [...new Set(values.map(comparable))] }))

const NUMBER = /^-?[0-9]{1,30}([.][0-9]{1,30})?$/
/** A day, with or without a time behind it. */
const DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(t| |$)/

/** Below 0: `a` is smaller. Null: the two cannot be put in an order. */
function order(a: string, b: string): number | null {
  if (NUMBER.test(a) && NUMBER.test(b)) {
    const behind = Math.max(...[a, b].map((text) => (text.split('.')[1] ?? '').length))
    const [one, other] = [a, b].map((text) => BigInt(`${text.replace('.', '')}${'0'.repeat(behind - (text.split('.')[1] ?? '').length)}`))
    return one! < other! ? -1 : one! > other! ? 1 : 0
  }
  if (DAY.test(a) && DAY.test(b)) {
    const [one, other] = [a.slice(0, 10), b.slice(0, 10)]
    return one < other ? -1 : one > other ? 1 : 0
  }
  return null
}
const ORDERED: Partial<Record<ConditionKind, (sign: number) => boolean>> = {
  less: (sign) => sign < 0, at_most: (sign) => sign <= 0, more: (sign) => sign > 0, at_least: (sign) => sign >= 0,
}

/** Whether all conditions are true for a document. Both have to be comparable already. */
export const fitsAll = (fields: DocumentFields, conditions: readonly FixedCondition[]): boolean =>
  conditions.every(({ field, is, values, orEmpty }) => {
    const has = Object.hasOwn(fields, field) ? fields[field]! : []
    if (has.length === 0) return is === 'is_empty' || orEmpty
    switch (is) {
      case 'is_empty':
        return false
      case 'is_not_empty':
        return true
      case 'equals':
      case 'one_of':
        return has.some((one) => values.includes(one))
      case 'not_equals':
        return !has.some((one) => values.includes(one))
      case 'begins_with':
        return has.some((one) => values.some((value) => one.startsWith(value)))
      default:
        return has.some((one) =>
          values.some((value) => {
            const sign = order(one, value)
            return sign !== null && ORDERED[is]!(sign)
          }),
        )
    }
  })

const plain = (value: unknown): string | null => (typeof value === 'string' ? value : typeof value === 'number' && Number.isFinite(value) ? decimal(value) : typeof value === 'boolean' ? String(value) : null)
/** 1e21 is written with all of its digits, as a person writes it. */
const decimal = (value: number): string => (/e/.test(String(value)) ? value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 20 }) : String(value))
/** A value of a package or of a case as texts. Null: it is nothing that a field can have, such as an object. An empty text is no value. */
export function valuesOf(value: unknown): string[] | null {
  const all = (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]).map(plain)
  return all.includes(null) ? null : (all as string[]).filter((one) => comparable(one) !== '')
}
