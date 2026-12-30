/** What both the agent and a person need to make a version of a sheet: the texts of it for the checks, and what a list says of it. */
import { type Cell, type Chart, drawChart, isAmountColumn, linesOf, linesOfChart, SHEET_LIMITS, type SheetContent, type SheetData, summaryOf, viewOf, type SheetView, isFiltered } from '@nexgile/agent-spec/sheets'
import { parseExact } from '@nexgile/agent-spec/expr'
import type { Json, JsonObject } from '../contracts/index.ts'
import type { SheetHead } from './types.ts'

export const sizeOfSheet = (content: SheetContent): number => Buffer.byteLength(JSON.stringify(content))

/** The words of a page as somebody reads them, without its tags: a number that is cut in two by a tag is one here. */
export const wordsOfPage = (html: string): string =>
  html
    .replace(/<style>[\s\S]*?<\/style>/g, '')
    .replace(/<\/?(?:b|i|u|s|em|strong|span|small|mark|sub|sup|font|a|code|bdi|bdo|q|cite|abbr|var|samp|kbd|time|data|del|ins|wbr)(?: [^>]*)?>/g, '')
    .replace(/<[^>]*>/g, '\n')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&')
    .replace(/[ \t]*\n\s*/g, '\n')
    .trim()

/** What the checks of the content look at. Their answer has the same shape, and `withChecked` puts it back. */
export function textsOfSheet(title: string | null, content: SheetContent): JsonObject {
  const named: JsonObject = title === null ? {} : { title }
  switch (content.kind) {
    case 'page': return { ...named, html: content.html, words: wordsOfPage(content.html) }
    case 'chart':
    case 'table': return { ...named, columns: content.data.columns.map((column) => column.title), rows: content.data.rows as Json, ...(content.data.byHand && { byHand: content.data.byHand.map(({ was, is }) => [was, is]) as Json }), ...(content.kind === 'chart' && content.chart.along !== undefined && { along: content.chart.along }) }
    case 'picture': return { ...named, shows: content.shows }
    default: return { ...named, text: content.text }
  }
}

/** The sheet with what the checks gave back. Null: something that they have hidden stands in the page in pieces, and so nobody can take it out. */
export function withChecked(title: string | null, content: SheetContent, given: JsonObject, checked: JsonObject): { title: string | null; content: SheetContent } | null {
  const name = title === null ? null : (checked.title as string)
  switch (content.kind) {
    case 'page': {
      const html = checked.html as string
      if (checked.words !== given.words && wordsOfPage(html) !== checked.words) return null
      return { title: name, content: { ...content, html } }
    }
    case 'chart':
    case 'table': {
      const { columns, rows, byHand, along } = checked as { columns: string[]; rows: Cell[][]; byHand?: Array<[Cell, Cell]>; along?: string }
      const { data } = content
      if (Bun.deepEquals(checked, given)) return { title: name, content }
      const titles = new Map(data.columns.map((column, at) => [column.title, columns[at]!]))
      const next: SheetData = {
        ...data,
        // a sign is no number any more
        columns: data.columns.map(({ unit, ...column }, at) => (isAmountColumn(column) && rows.some((row) => row[at] !== null && parseExact(row[at]!) === null) ? { title: columns[at]!, kind: 'text' as const } : { ...column, title: columns[at]!, ...(unit !== undefined && { unit }) })),
        rows,
        ...(data.byHand && { byHand: data.byHand.map((cell, at) => ({ ...cell, column: titles.get(cell.column) ?? cell.column, was: byHand![at]![0], is: byHand![at]![1] })) }),
      }
      if (content.kind === 'table') return { title: name, content: { ...content, data: next } }
      const { chart } = content
      const [was, is] = [namesAlong(data, chart), namesAlong(next, { ...chart, ...(along !== undefined && { along }) })]
      const piecesNow = new Map(chart.form === 'pie' ? was.map((one, at) => [one, is[at]!]) : [])
      return {
        title: name,
        content: {
          ...content, data: next,
          chart: { ...chart, ...(along !== undefined && { along }), ...(chart.show && { show: chart.show.map((one) => titles.get(one) ?? one) }), ...(chart.colours && { colours: withNames(chart.colours, titles, piecesNow) }) },
        },
      }
    }
    case 'picture': return { title: name, content: { ...content, shows: checked.shows as string } }
    default: return { title: name, content: { ...content, text: checked.text as string } as SheetContent }
  }
}

/** The colours by the names that stand in the sheet now: of its columns, and in a pie of its pieces. */
export const withNames = (colours: NonNullable<Chart['colours']>, titles: ReadonlyMap<string, string>, pieces: ReadonlyMap<string, string>): NonNullable<Chart['colours']> =>
  Object.fromEntries(Object.entries(colours).map(([one, colour]) => [titles.get(one) ?? pieces.get(one) ?? one, colour]))

export function headOf(title: string | null, content: SheetContent): SheetHead {
  if (content.kind !== 'chart' && content.kind !== 'table') return { title }
  const { columns, rows, byHand } = content.data
  return {
    title, columns: columns.map((column) => ({ title: column.title, ...(column.unit !== undefined && { unit: column.unit }) })), lines: rows.length, ...(byHand?.length && { byHand: byHand.length }),
    ...(content.kind === 'chart' && { form: content.chart.form }),
  }
}

const PLAIN = { cell: (cell: Cell) => cell ?? '', tick: (value: number) => String(value), rest: 'rest' }
const WHY: Readonly<Record<Extract<ReturnType<typeof drawChart>, { ok: false }>['why'], string>> = {
  no_numbers: 'A chart needs a column with numbers, and there is none among those that it shows.',
  nothing_there: 'There is no number in the columns that the chart shows.',
  below_zero: 'A pie cannot show a number below zero. Take columns or bars.',
  no_axis: 'A chart needs a column for its axis beside the numbers.',
  other_units: 'The columns that the chart shows have different units, such as EUR and pieces, and one axis cannot show both. Show those with the same unit, or make two charts.',
}
/** What stands along the axis of a chart, line by line: in a pie each one is the name of a piece. */
export function namesAlong(data: SheetData, chart: Chart): string[] {
  const { along, rows } = linesOfChart(data, chart)
  return along === null ? [] : rows.map((row) => row[along] ?? '')
}
/** Why it cannot be drawn. Null: it can. */
export function whyNoChart(content: Extract<SheetContent, { kind: 'chart' }>): string | null {
  const { data, chart } = content
  const pieces = chart.form === 'pie' ? namesAlong(data, chart) : []
  const named = [chart.along, ...(chart.show ?? []), ...Object.keys(chart.colours ?? {}).filter((name) => !pieces.includes(name))].find((title) => title !== undefined && !data.columns.some((column) => column.title === title))
  if (named !== undefined) return `There is no column "${named}". The columns are: ${data.columns.map(({ title }) => `"${title}"`).join(', ')}.`
  const drawn = drawChart(data, chart, { width: 640, height: 360, words: PLAIN })
  return drawn.ok ? null : WHY[drawn.why]
}

const unitOf = ({ title, unit }: { title: string; unit?: string | undefined }): string => (unit === undefined ? title : `${title} (${unit})`)

/** What a program can say of a table and of what the person sees of it, so that nobody has to add up a thousand lines. */
export function aboutData(data: SheetData, view: SheetView | undefined, seen?: readonly number[]): string {
  const { rows } = linesOf(data)
  const shown = seen ?? (view && (isFiltered(view) || view.sort) ? viewOf(data, view) : rows.map((_, at) => at))
  const said = [`Its columns: ${data.columns.map(unitOf).join(', ')}. It has ${rows.length} ${rows.length === 1 ? 'line' : 'lines'}${data.leftOut ? `, and ${data.leftOut} more are not in it` : ''}.`]
  if (view && isFiltered(view)) {
    const filters = [...(view.search?.trim() ? [`"${view.search.trim()}" stands anywhere in the line`] : []), ...(view.where ?? []).map(({ column, has, from, to, is }) => `${column}: ${[has && `has "${has}" in it`, from && `from ${from}`, to && `up to ${to}`, is && `is ${is.map((one) => (one === '' ? 'empty' : `"${one}"`)).join(' or ')}`].filter(Boolean).join(', ')}`)]
    said.push(`The person has filtered it, and sees ${shown.length} of these lines: ${filters.join('; ')}.`)
  }
  if (view?.sort) said.push(`They have sorted it by ${view.sort.column}${view.sort.down ? ', the largest first' : ''}.`)
  const sums = summaryOf(data, shown)
  if (sums.length > 0 && shown.length > 0) said.push(`${view && isFiltered(view) ? 'In the lines that they see' : 'In all lines'}: ${sums.slice(0, 12).map((one) => `${unitOf(one)}: sum ${one.sum}, least ${one.least}, most ${one.most}, ${one.count} ${one.count === 1 ? 'number' : 'numbers'}`).join('; ')}.`)
  const hand = data.byHand ?? []
  if (hand.length > 0) said.push(`Changed by hand: ${hand.slice(0, 20).map(({ row, column, was, is }) => `${column} of ${namesOf(row)} is ${is ?? 'empty'} and was ${was ?? 'empty'}`).join('; ')}${hand.length > 20 ? `; and ${hand.length - 20} more` : ''}.`)
  return said.join('\n')
}
/** `keysOf` writes the names of a line as JSON. */
const namesOf = (row: string): string => {
  const [, names = '[]', times] = /^(\[.*\])(?:#(\d+))?$/s.exec(row) ?? []
  return `${(JSON.parse(names) as Cell[]).map((name) => name ?? '–').join(', ')}${times === undefined ? '' : ` (${times})`}`
}

export const isTooLargeSheet = (content: SheetContent): string | null => {
  const bytes = sizeOfSheet(content)
  return bytes > SHEET_LIMITS.bytes ? `It is too large: a sheet has at most ${SHEET_LIMITS.bytes / 1024 / 1024} MB, and this one has ${(bytes / 1024 / 1024).toFixed(1)} MB.` : null
}
