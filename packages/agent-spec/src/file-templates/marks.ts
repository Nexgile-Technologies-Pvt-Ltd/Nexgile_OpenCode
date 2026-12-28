/**
 * What people write into a template: `{{invoice.number}}` for a value, `{{#lines}} … {{/lines}}` for a part that is there for each entry of a
 * list, or only when something is there, `{{^lines}} … {{/lines}}` for the opposite, and `{{free letter}}` for the place in which a model may
 * write what it wants. docs/agents/written-files.md is the page.
 */
import { closest } from '../expr/problem.ts'
import { FIELD_NAME_PATTERN } from '../schema/text.ts'

/** `begin` and `without` open a part, and `end` closes it. `count`: the number of the entry in its list, from 1. */
export type MarkKind = 'value' | 'free' | 'begin' | 'without' | 'end' | 'count'

export interface Mark {
  kind: MarkKind
  /** `['invoice', 'number']`. Empty for `{{.}}`, which is the entry itself, and for `count`. */
  way: readonly string[]
  /** Where it stands in its text. */
  from: number
  to: number
}

/** Something between two braces that is no place. */
export interface WrongMark {
  text: string
  message: string
}

const HOW = 'A place is the name of a value, such as {{invoice.number}}.'
const COUNT = '@number'

const wayOf = (text: string): string[] | null => {
  if (text === '.') return []
  const way = text.split('.')
  return way.every((name) => FIELD_NAME_PATTERN.test(name)) ? way : null
}

function markOf(inside: string): Pick<Mark, 'kind' | 'way'> | string {
  // Word puts a space at which no line breaks where people type one, and other quotes
  const text = inside.replace(/[\s\u00a0\u200b]+/g, ' ').trim()
  if (text === '') return `Between {{ and }} stands nothing. ${HOW}`
  if (text === COUNT) return { kind: 'count', way: [] }
  if (text.startsWith('@')) return `{{${text}}} is no place. {{${COUNT}}} is the number of an entry in its list.`
  const sign = text[0]!
  if (sign === '#' || sign === '^' || sign === '/') {
    const name = text.slice(1).trim()
    const way = wayOf(name)
    if (way === null || way.length === 0) return `Behind "${sign}" stands the name of a list or of a value, such as {{${sign}lines}}.`
    return { kind: sign === '#' ? 'begin' : sign === '^' ? 'without' : 'end', way }
  }
  const [first = '', ...others] = text.split(' ')
  if (others.length > 0) {
    const way = first.toLowerCase() === 'free' && others.length === 1 ? wayOf(others[0]!) : null
    if (way !== null && way.length > 0) return { kind: 'free', way }
    const calculates = /[()$+*/"']/.test(text) ? ' Nothing is calculated in a template: do it in the step, and give the result a name.' : ''
    return `{{${text}}} is no place. A name has no spaces, only letters a to z, digits and underscores.${calculates}`
  }
  const way = wayOf(text)
  return way === null ? `{{${text}}} is no place. A name has only letters a to z, digits and underscores, and points between the names: {{invoice.number}}.` : { kind: 'value', way }
}

/** The places in a text, in their order, and what looks like one and is none. */
export function marksIn(text: string): { marks: Mark[]; wrong: WrongMark[] } {
  const [marks, wrong]: [Mark[], WrongMark[]] = [[], []]
  for (let at = text.indexOf('{{'); at >= 0; ) {
    const end = text.indexOf('}}', at + 2)
    const next = text.indexOf('{{', at + 2)
    if (end < 0 || (next >= 0 && next < end)) {
      wrong.push({ text: text.slice(at, at + 40), message: 'This place begins with {{ and does not end in the same line. Write }} behind its name.' })
      at = next
      continue
    }
    const mark = markOf(text.slice(at + 2, end))
    if (typeof mark === 'string') wrong.push({ text: text.slice(at, end + 2), message: mark })
    else marks.push({ ...mark, from: at, to: end + 2 })
    at = text.indexOf('{{', end + 2)
  }
  return { marks, wrong }
}

/** As a person writes it. */
export function sayMark({ kind, way }: Pick<Mark, 'kind' | 'way'>): string {
  const name = way.length === 0 ? '.' : way.join('.')
  return `{{${kind === 'count' ? COUNT : `${{ value: '', free: 'free ', begin: '#', without: '^', end: '/' }[kind]}${name}`}}}`
}

/** The name that was probably meant, or null. */
export const likeName = (name: string, names: readonly string[]): string | null => closest(name, names)
