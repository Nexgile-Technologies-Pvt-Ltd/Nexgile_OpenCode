/**
 * A first template, made of the data of a step or an agent: each value stands in it once, a list as a table with a row for each entry, and what can be
 * missing is left out together with its words. A person opens it in Word, Excel or PowerPoint and makes their own letter of it.
 */
import type { ExprField, ExprType } from '../expr/index.ts'
import type { TemplateKind } from '../schema/written-files.ts'
import { excelFile, sheetName, textCell } from './blank.ts'
import type { Written } from './index.ts'

export interface Starter {
  kind: TemplateKind
  /** What stands above it. */
  title: string
  data: ExprType
  /** Places for texts that a model writes freely. */
  free?: readonly string[]
}

interface Single {
  heading: string
  /** The place with its label. When the value can be missing, both are left out together. */
  words(label: string): string
  /** The place alone. */
  place: string
}
interface Table {
  heading: string
  name: string
  columns: Single[]
}

/** Longer ones are for a person to write: nobody reads a letter with forty lines of data. */
const MOST = { singles: 30, columns: 8, tables: 5, deep: 2 }

const isSingle = ({ kind }: ExprType): boolean => kind !== 'list' && kind !== 'object'
/** `answer_by` and `answerBy`: Answer by. */
const headingOf = (name: string): string => {
  const words = name.replaceAll(/[_-]+/g, ' ').replaceAll(/(\p{Ll})(\p{Lu})/gu, '$1 $2').trim().toLocaleLowerCase('en')
  return words.charAt(0).toLocaleUpperCase('en') + words.slice(1)
}

/** The values that stand for themselves, those in a group with the name of the group. `lacks`: the last thing on the way to them that can be missing. */
function singlesIn(fields: Readonly<Record<string, ExprField>>, before: readonly string[] = [], lacks: string | null = null): Single[] {
  return Object.entries(fields).flatMap(([name, { type, optional }]) => {
    const way = [...before, name]
    const place = way.join('.')
    const missing = optional === true ? place : lacks
    if (type.kind === 'object') return way.length <= MOST.deep ? singlesIn(type.fields, way, missing) : []
    if (!isSingle(type)) return []
    const said = `{{${place}}}`
    return [{ heading: headingOf(way.join(' ')), place: said, words: (label) => (missing === null ? `${label}${said}` : `{{#${missing}}}${label}${said}{{/${missing}}}`) }]
  })
}

function tablesIn(fields: Readonly<Record<string, ExprField>>): Table[] {
  return Object.entries(fields).flatMap(([name, { type }]) => {
    if (type.kind !== 'list') return []
    const columns = type.of.kind === 'object' ? singlesIn(type.of.fields) : isSingle(type.of) ? [{ heading: headingOf(name), place: '{{.}}', words: (label: string) => `${label}{{.}}` }] : []
    return columns.length === 0 ? [] : [{ heading: headingOf(name), name, columns: columns.slice(0, MOST.columns) }]
  })
}

/** In Markdown, a sign of it that stands in a name is a sign of the text. */
const plain = (text: string): string => text.replaceAll(/[\\`*_[\]<>#|]/g, String.raw`\$&`).replaceAll(/\s+/g, ' ').trim()

export function writeStarter({ kind, title, data, free = [] }: Starter, writeText: (as: 'docx' | 'pptx', markdown: string) => Written): Written {
  const fields = data.kind === 'object' ? data.fields : {}
  const [singles, tables] = [singlesIn(fields).slice(0, MOST.singles), tablesIn(fields).slice(0, MOST.tables)]
  if (kind === 'xlsx') return { ok: true, bytes: workbook(title, singles, tables) }
  const lines = singles.map(({ heading, words }) => words(`${plain(heading)}: `))
  const texts = free.map((name) => `{{free ${name}}}`)
  const parts = kind === 'docx'
    ? [`# ${plain(title)}`, ...lines, ...tables.map(wordTable), ...texts]
    // each line of a slide is one entry of a list, and a line with nothing but a mark goes away
    : [`# ${plain(title)}`, lines.map((line) => `- ${line}`).join('\n'), ...tables.map(({ heading, name, columns }) => `## ${plain(heading)}\n\n- {{#${name}}}\n- ${columns.map(({ words }) => words('')).join(', ')}\n- {{/${name}}}`), ...texts]
  return writeText(kind, parts.filter((part) => part !== '').join('\n\n'))
}

const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`
function wordTable({ name, columns }: Table): string {
  const cells = columns.map(({ words }) => words(''))
  const [first, last] = [0, cells.length - 1]
  cells[first] = `{{#${name}}}${cells[first]}`
  cells[last] = `${cells[last]}{{/${name}}}`
  return [row(columns.map(({ heading }) => plain(heading))), row(columns.map(() => '---')), row(cells)].join('\n')
}

/** A cell without a value is empty, so nothing stands around a place there. */
function workbook(title: string, singles: readonly Single[], tables: readonly Table[]): Uint8Array {
  const rows: Array<Array<{ text: string; isBold?: true }>> = [[{ text: title, isBold: true }], ...singles.map(({ heading, place }) => [{ text: heading }, { text: place }])]
  for (const { name, heading, columns } of tables) {
    const cells = columns.map(({ place }) => place)
    cells[0] = `{{#${name}}}${cells[0]}`
    cells[cells.length - 1] += `{{/${name}}}`
    rows.push([], ...(tables.length > 1 ? [[{ text: heading, isBold: true as const }]] : []), columns.map((column) => ({ text: column.heading, isBold: true as const })), cells.map((text) => ({ text })))
  }
  const widest = Math.max(1, ...rows.map(({ length }) => length))
  const xml = rows.map((cells, index) => (cells.length === 0 ? '' : `<row r="${index + 1}">${cells.map(({ text, isBold }, column) => textCell(`${String.fromCharCode(65 + column)}${index + 1}`, text, isBold ? 1 : 0)).join('')}</row>`)).join('')
  const columns = `<cols>${Array.from({ length: widest }, (_, at) => `<col min="${at + 1}" max="${at + 1}" width="22" customWidth="1"/>`).join('')}</cols>`
  return excelFile([{ name: sheetName(title), head: columns, rows: xml }]).bytes()
}
