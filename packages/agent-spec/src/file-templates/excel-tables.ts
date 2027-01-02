/** Tables and pivot tables of Excel: they know cells of the sheet by heart, and a place stands there as it does in the cell. */
import { lettersOf, numberOf } from './excel-rows.ts'
import { NotWritten } from './data.ts'
import type { TableToWork } from './excel-results.ts'
import { A_PLACE, type OfficeFile, sayLost } from './office-file.ts'
import type { Problems } from './pieces.ts'
import { attributeIn, elementsNamed, escapeXml, mapXml } from './xml-map.ts'

/** The row with the names of the columns of a table. */
export interface Head {
  /** The part of the file. */
  part: string
  row: number
  first: number
  /** As they stand in the template. */
  names: string[]
  hasPlaces: boolean
  isHead(row: number, column: number): boolean
}

type Area = { first: number; from: number; last: number; to: number }
function areaOf(range: string | null): Area | null {
  const [, first, from, last = first, to = from] = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/.exec(range ?? '') ?? []
  return first === undefined ? null : { first: numberOf(first), from: Number(from), last: numberOf(last!), to: Number(to) }
}

/** The tables of a sheet as they stand in the file now, for the formulas that name them. */
export function tablesOf(file: OfficeFile, sheet: string, name: string): TableToWork[] {
  return file.relationsOf(sheet).flatMap(({ kind, target, isOutside }) => {
    const xml = kind === 'table' && !isOutside ? file.text(target) : ''
    const root = xml === '' ? null : mapXml(xml)
    const area = root && areaOf(attributeIn(xml, root, 'ref'))
    const called = root && (attributeIn(xml, root, 'displayName') ?? attributeIn(xml, root, 'name'))
    if (!root || !area || !called) return []
    return [{
      name: called, sheet: name, from: [area.from, area.first] as const, to: [area.to, area.last] as const,
      hasHead: attributeIn(xml, root, 'headerRowCount') !== '0', hasTotals: Number(attributeIn(xml, root, 'totalsRowCount') ?? 0) > 0,
      columns: elementsNamed(root, 'tableColumn').map((column) => (attributeIn(xml, column, 'name') ?? '').replaceAll('_x000a_', '\n')),
    }]
  })
}
export type Inside = (row: number, column: number) => boolean

export function headsOf(file: OfficeFile, sheet: string, problems: Problems): Head[] {
  return file.relationsOf(sheet).flatMap(({ kind, target, isOutside }) => {
    const xml = kind === 'table' && !isOutside ? file.text(target) : ''
    const root = xml === '' ? null : mapXml(xml)
    const area = root && areaOf(attributeIn(xml, root, 'ref'))
    if (!root || !area || attributeIn(xml, root, 'headerRowCount') === '0') return []
    const names = elementsNamed(root, 'tableColumn').map((column) => attributeIn(xml, column, 'name') ?? '')
    const hasPlaces = names.some((name) => name.includes('{{'))
    const [lost] = hasPlaces ? (A_PLACE.exec(xml.replace(/<tableColumn\b[^>]*>/g, '')) ?? []) : []
    if (lost) sayLost(lost, target, problems)
    return [{ part: target, row: area.from, first: area.first, names, hasPlaces, isHead: (row, column) => row === area.from && column >= area.first && column <= area.last }]
  })
}

/** What the columns are called now: a name with a place is that of its cell, or Excel would repair the file. */
export const columnNames = ({ first, names }: Head, textOf: (column: number) => unknown): string[] => names.map((name, index) => (name.includes('{{') ? String(textOf(first + index) ?? '') : name))

export function tableNames(xml: string, names: readonly string[], sheet: string, { first, row }: Head): string {
  const seen = new Set<string>()
  for (const [index, name] of names.entries()) {
    const where = `${sheet}!${lettersOf(first + index)}${row}`
    if (name === '') throw new NotWritten(`The column of the table at ${where} would have no name, and Excel needs one.`)
    if (seen.has(name.toLowerCase())) throw new NotWritten(`Two columns of the table at ${where} would have the name “${name}”, and Excel allows each name once.`)
    seen.add(name.toLowerCase())
  }
  let index = 0
  return xml.replace(/<tableColumn\b[^>]*>/g, (column) => {
    const name = names[index++]!
    return column.replace(/(\sname=")[^"]*"/, (_, open: string) => `${open}${escapeXml(name).replace(/\r?\n/g, '_x000a_')}"`)
  })
}

const IN_PIVOT = /<s\b[^>]*\sv="[^"]*\{\{/
/** Where a pivot table stands that counts rows with places. Excel makes it anew when it opens the file, and until then nothing stands there: the numbers are those of the template. */
export function pivotsOf(file: OfficeFile, sheet: string): Inside[] {
  return file.relationsOf(sheet).flatMap(({ kind, target }) => {
    if (kind !== 'pivotTable') return []
    const caches = file.relationsOf(target).filter((one) => one.kind === 'pivotCacheDefinition')
    const parts = caches.flatMap((cache) => [cache.target, ...file.relationsOf(cache.target).filter((one) => one.kind === 'pivotCacheRecords').map((records) => records.target)])
    const area = areaOf(/<location\b[^>]*\sref="([^"]*)"/.exec(file.text(target))?.[1] ?? null)
    return area && parts.some((part) => IN_PIVOT.test(file.text(part))) ? [(row, column) => row >= area.from && row <= area.to && column >= area.first && column <= area.last] : []
  })
}
/** What the pivot tables remember of such rows loses its braces and keeps its numbers, by which the tables name it. */
export function forgetPivots(file: OfficeFile): void {
  for (const name of file.names) {
    if (!/\/pivotCache\/[^/]*\.xml$/.test(name) || !IN_PIVOT.test(file.text(name))) continue
    file.write(name, file.text(name).replace(/(<s\b[^>]*\sv=")([^"]*)"/g, (_, open: string, text: string) => `${open}${text.replace(/\{\{[#^/][^{}]*\}\}|\{\{|\}\}/g, '')}"`))
  }
}
