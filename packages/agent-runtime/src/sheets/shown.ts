/** A sheet as somebody reads it: the values that they may see in the place of the signs that are kept. */
import { escaped, keysOf, type SheetContent, type SheetData } from '@nexgile/agent-spec/sheets'
import { signsIn } from '../content-checks/signs.ts'
import { namesAlong, withNames } from './content.ts'

type Shown = (text: string) => Promise<string>

/** Between tags a value is a text, whatever stands in it. */
async function inTags(text: string, shown: Shown): Promise<string> {
  let all = ''
  let at = 0
  for (const { start, end, sign } of signsIn(text)) {
    const value = await shown(sign)
    all += text.slice(at, start) + (value === sign ? sign : escaped(value))
    at = end
  }
  return all + text.slice(at)
}

async function shownData(data: SheetData, shown: Shown): Promise<SheetData> {
  const read = async <Text extends string | null>(text: Text): Promise<Text> => (text !== null && text.includes('[') ? ((await shown(text)) as Text) : text)
  const columns = await Promise.all(data.columns.map(async (column) => ({ ...column, title: await read(column.title) })))
  const rows: SheetData['rows'] = []
  for (const row of data.rows) rows.push(row.some((cell) => cell?.includes('[')) ? await Promise.all(row.map(read)) : row)
  const next = { ...data, columns, rows, sources: await Promise.all(data.sources.map(async (source) => ({ ...source, title: await read(source.title) }))) }
  if (!data.byHand) return next
  // a line is named by what stands in it
  const [before, now] = [keysOf(data), keysOf(next)]
  const [keyOf, titleOf] = [new Map(before.map((key, at) => [key, now[at]!])), new Map(data.columns.map(({ title }, at) => [title, columns[at]!.title]))]
  return { ...next, byHand: await Promise.all(data.byHand.map(async ({ row, column, was, is }) => ({ row: keyOf.get(row) ?? row, column: titleOf.get(column) ?? column, was: await read(was), is: await read(is) }))) }
}

export async function shownSheet(content: SheetContent, shown: Shown): Promise<SheetContent> {
  switch (content.kind) {
    case 'page': return { ...content, html: await inTags(content.html, shown), refused: await Promise.all(content.refused.map(async (one) => ({ ...one, text: await shown(one.text) }))) }
    case 'table': return { ...content, data: await shownData(content.data, shown) }
    case 'chart': {
      const data = await shownData(content.data, shown)
      const { along, show, colours, ...chart } = content.chart
      const titleOf = new Map(content.data.columns.map(({ title }, at) => [title, data.columns[at]!.title]))
      const named = (title: string): string => titleOf.get(title) ?? title
      const [was, is] = [namesAlong(content.data, content.chart), namesAlong(data, { ...content.chart, ...(along !== undefined && { along: named(along) }) })]
      const pieces = new Map(chart.form === 'pie' ? was.map((one, at) => [one, is[at]!]) : [])
      return { ...content, data, chart: { ...chart, ...(along !== undefined && { along: named(along) }), ...(show && { show: show.map(named) }), ...(colours && { colours: withNames(colours, titleOf, pieces) }) } }
    }
    case 'diagram': return { ...content, text: await shown(content.text), drawn: content.drawn && (await inTags(content.drawn, shown)) }
    case 'picture': return { ...content, name: await shown(content.name), shows: await shown(content.shows) }
    default: return { ...content, text: await shown(content.text) }
  }
}
