/** The conditions of a search in Vertex AI Search. Read on 30 December 2026: https://docs.cloud.google.com/generative-ai-app-builder/docs/filter-search-metadata */
import { type Filter, type Sign, written } from './filter.ts'
import { VERTEX } from './google.ts'
import { type IndexField, sameKind, StoreProblem } from './store.ts'

const { title: TITLE } = VERTEX
/** A longer beginning would be compared only up to here. */
const LONGEST_BEGINNING = 12

const quoted = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&')}"`
function nameOf({ name }: IndexField): string {
  if (/^[\w-]+(\.[\w-]+)*$/.test(name)) return name
  throw new StoreProblem('cannot', `${TITLE} cannot compare the field "${name}": a name in a condition has only letters, digits, "_" and "-" there.`)
}
const SIGNS: Readonly<Record<Sign, string>> = { less: '<', at_most: '<=', more: '>', at_least: '>=' }
const joined = (word: 'AND' | 'OR') => (parts: string[]): string => (parts.length === 1 ? parts[0]! : `(${parts.join(` ${word} `)})`)
export const filterText = (filter: Filter): string => written<string>(filter, TITLE, {
  all: joined('AND'),
  any: joined('OR'),
  not: (part) => `NOT (${part})`,
  in(field, values) {
    const { texts, numbers: some, yes } = sameKind(values)
    return joined('OR')([...(texts.length > 0 ? [`${nameOf(field)}: ANY(${texts.map(quoted).join(', ')})`] : []), ...some.map((one) => `${nameOf(field)} = ${one}`), ...yes.map((one) => `${nameOf(field)} = "${one}"`)])
  },
  is(field, sign, value) {
    if (typeof value === 'string' && field.kind !== 'day') throw new StoreProblem('cannot', `${TITLE} compares numbers and times by their size, and the field "${field.name}" is a text there. Whoever looks after the data store can make it a "datetime" in its schema.`)
    return `${nameOf(field)} ${SIGNS[sign]} ${typeof value === 'number' ? value : quoted(value)}`
  },
  begins(field, text) {
    if ([...text].length > LONGEST_BEGINNING) throw new StoreProblem('cannot', `${TITLE} compares only the first ${LONGEST_BEGINNING} letters of a beginning, and a condition for the field "${field.name}" has more. Take a shorter one.`)
    return `${nameOf(field)}: STARTS_WITH(${quoted(text)})`
  },
  isThere: (field) => `${nameOf(field)}: EXISTS`,
})
