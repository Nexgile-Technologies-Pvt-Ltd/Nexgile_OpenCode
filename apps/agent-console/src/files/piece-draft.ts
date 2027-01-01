/** What a person writes when they put right something that was found on a page (BLD-4): the fields for each kind of thing, and what comes out of them. */
import type { PieceContent } from '@nexgile/agent-runtime/recognition'
import type { Language } from '../i18n/index.ts'

export type Draft =
  | { is: 'text'; text: string; /** Of a note by hand alone. */ isCrossedOut: boolean | null }
  | { is: 'stamp'; text: string; /** `2027-01-11`, or nothing. */ day: string }
  | { is: 'signature'; isThere: boolean | null }
  | { is: 'tick'; isOn: boolean; text: string }
  /** A table, or the values of a chart. `head`: the names of the colours of a chart, and `title` what stands above it. */
  | { is: 'grid'; title: string | null; head: string[] | null; rows: string[][] }

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()
/** As the Runtime cleans it, so that the page knows its own words again when they come back. */
const lines = (text: string): string => text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/[^\S\n]+/g, ' ').trim()).join('\n').trim()

const widest = (rows: ReadonlyArray<readonly unknown[]>): number => rows.reduce((most, row) => Math.max(most, row.length), 0)
const filled = (row: readonly string[], width: number): string[] => Array.from({ length: width }, (_, at) => row[at] ?? '')

const signOf = (language: Language): string => (language === 'de' ? ',' : '.')

export function draftOf(content: PieceContent, language: Language): Draft {
  switch (content.kind) {
    case 'print':
    case 'picture':
      return { is: 'text', text: content.text, isCrossedOut: null }
    case 'handwriting':
      return { is: 'text', text: content.text, isCrossedOut: content.isCrossedOut === true }
    case 'formula':
      return { is: 'text', text: content.latex, isCrossedOut: null }
    case 'stamp':
      return { is: 'stamp', text: content.text, day: content.day ?? '' }
    case 'signature':
      return { is: 'signature', isThere: content.isThere }
    case 'tick':
      return { is: 'tick', isOn: content.isOn, text: content.text }
    case 'table': {
      const width = Math.max(1, widest(content.rows))
      return { is: 'grid', title: null, head: null, rows: content.rows.map((row) => filled(row, width)) }
    }
    case 'chart': {
      const { title, series, rows } = content.chart
      return { is: 'grid', title, head: [...series], rows: rows.map(({ name, values }) => [name, ...values.map((value) => (value === null ? '' : String(value).replace('.', signOf(language))))]) }
    }
  }
}

/** A number as people write it: `12,5` is twelve and a half everywhere, and `1.250` is a thousand and more in German, and one and a quarter in English. Null: it is none. */
export function numberIn(written: string, language: Language): number | null {
  const [, minus, text] = /^([-+−]?)(.*)$/.exec(written.replace(/[\s'’%]/g, ''))!
  const digits = plainDigits(text!, signOf(language))
  return digits === null ? null : Number(digits) * (minus === '-' || minus === '−' ? -1 : 1)
}
const IN_THOUSANDS = /^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/
function plainDigits(text: string, sign: string): string | null {
  if (/^\d+$/.test(text)) return text
  const signs = text.match(/[.,]/g) ?? []
  if (IN_THOUSANDS.test(text) && (signs.length > 1 || signs[0] !== sign)) return text.replace(/[.,]/g, '')
  const last = Math.max(text.lastIndexOf('.'), text.lastIndexOf(','))
  const [whole, part] = [text.slice(0, last), text.slice(last + 1)]
  const isWhole = /^\d+$/.test(whole) || (IN_THOUSANDS.test(whole) && !whole.includes(text[last]!))
  return last > 0 && isWhole && /^\d+$/.test(part) ? `${whole.replace(/[.,]/g, '')}.${part}` : null
}

/** `row` and `column`: the cell of a chart that is no number. */
export type DraftDone = { is: 'content'; content: PieceContent } | { is: 'empty' } | { is: 'no_number'; row: number; column: number }

/** What the person says that stands there. `was`: what was found, whose kind stays. */
export function contentOfDraft(draft: Draft, was: PieceContent, language: Language): DraftDone {
  const done = (content: PieceContent): DraftDone => ({ is: 'content', content })
  if (draft.is === 'signature') return draft.isThere === null ? { is: 'empty' } : done({ kind: 'signature', isThere: draft.isThere })
  if (draft.is === 'tick') return done({ kind: 'tick', isOn: draft.isOn, text: lines(draft.text) })
  if (draft.is === 'stamp') return done({ kind: 'stamp', text: lines(draft.text), day: draft.day === '' ? null : draft.day })
  if (draft.is === 'text') {
    const text = lines(draft.text)
    if (was.kind === 'picture') return done({ kind: 'picture', text })
    if (text === '') return { is: 'empty' }
    if (was.kind === 'formula') return done({ kind: 'formula', latex: text })
    return done(draft.isCrossedOut === null ? { kind: 'print', text } : { kind: 'handwriting', text, ...(draft.isCrossedOut && { isCrossedOut: true }) })
  }
  const rows = draft.rows.map((row) => row.map(oneLine)).filter((row) => row.some((cell) => cell !== ''))
  if (rows.length === 0) return { is: 'empty' }
  if (was.kind !== 'chart') {
    const used = rows[0]!.map((_, at) => rows.some((row) => row[at] !== ''))
    return done({ kind: 'table', rows: rows.map((row) => row.filter((_, at) => used[at])) })
  }
  const head = (draft.head ?? []).map(oneLine)
  // a colour without a name and without a value is one that the person has taken away
  const used = head.map((name, at) => name !== '' || rows.some((row) => row[at + 1] !== ''))
  const values: Array<{ name: string; values: Array<number | null> }> = []
  for (const [index, [name = '', ...cells]] of rows.entries()) {
    const wrong = cells.findIndex((cell) => cell !== '' && cell !== '?' && numberIn(cell, language) === null)
    if (wrong >= 0) return { is: 'no_number', row: draft.rows.findIndex((row) => row.map(oneLine).join('\n') === rows[index]!.join('\n')), column: wrong + 1 }
    values.push({ name, values: cells.filter((_, at) => used[at]).map((cell) => numberIn(cell, language)) })
  }
  return done({ kind: 'chart', chart: { ...was.chart, title: oneLine(draft.title ?? ''), series: head.filter((_, at) => used[at]), rows: values } })
}

/** The same whatever the order in which the fields came. */
export function isSameContent(one: PieceContent, other: PieceContent): boolean {
  const plain = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(plain) : typeof value === 'object' && value !== null ? Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([name, inside]) => [name, plain(inside)]) : value
  return JSON.stringify(plain(one)) === JSON.stringify(plain(other))
}
