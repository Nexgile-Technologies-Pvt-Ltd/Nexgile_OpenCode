/**
 * The conditions of a search in the RAG Engine: one text in the Common Expression Language. Read on 30 December 2026:
 * - what it filters by: https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/use-metadata-search
 * - the language: https://github.com/google/cel-spec/blob/master/doc/langdef.md
 */
import { amongWhole, type Filter, type Sign, type Value, written } from './filter.ts'
import { RAG } from './google.ts'
import { type IndexField, StoreProblem } from './store.ts'

const { title: TITLE } = RAG

/** A text of JSON is one of this language, too: both write a quote, a stroke and a line in the same way. */
const quoted = (text: string): string => JSON.stringify(text)
function nameOf({ name }: IndexField): string {
  if (/^[a-z_]\w*$/i.test(name)) return name
  throw new StoreProblem('cannot', `${TITLE} cannot compare the field "${name}": a name in a condition has only letters, digits and "_" there.`)
}
/** It keeps whole numbers apart from others, and compares only two of one kind. */
const isWhole = ({ type }: IndexField): boolean => type === 'INTEGER'
const number = (field: IndexField, value: number): string => (isWhole(field) || !Number.isInteger(value) ? String(value) : value.toFixed(1))
const moment = (day: string): string => `timestamp(${quoted(/T/.test(day) ? day : `${day}T00:00:00Z`)})`

const SIGNS: Readonly<Record<Sign, string>> = { less: '<', at_most: '<=', more: '>', at_least: '>=' }
const joined = (word: '&&' | '||', none: 'true' | 'false') => (parts: string[]): string => (parts.length === 0 ? none : parts.length === 1 ? parts[0]! : `(${parts.join(` ${word} `)})`)
const either = joined('||', 'false')

const literal = (field: IndexField, value: Value): string[] => (typeof value === 'string' ? [quoted(value)] : typeof value === 'boolean' ? [String(value)] : isWhole(field) && !Number.isInteger(value) ? [] : [number(field, value)])

export const ragFilterText = (filter: Filter): string => written<string>(filter, TITLE, {
  all: joined('&&', 'true'),
  any: either,
  not: (part) => `!(${part})`,
  in(field, values) {
    const those = values.flatMap((one) => literal(field, one))
    return either(those.map((one) => (field.kind === 'texts' ? `${one} in ${nameOf(field)}` : `${nameOf(field)} == ${one}`)))
  },
  is(field, sign, value) {
    const asked = isWhole(field) ? amongWhole(sign, value) : { sign, value }
    const other = typeof asked.value === 'number' ? number(field, asked.value) : field.kind === 'day' ? moment(asked.value) : quoted(asked.value)
    return `${nameOf(field)} ${SIGNS[asked.sign]} ${other}`
  },
})
