import { groupsOf } from '../../lib/copied-part'
import { tableElsewhere } from '../../lib/page-elsewhere'
import { sheetPage } from '../../lib/sheet-cell'
import type { ExportColumn } from './table-export'

/** A table for a spreadsheet, a letter or a mail: with tabs as `text`, and with its lines as `html` (`tableElsewhere`). */
export function tableToPage(columns: ExportColumn[], rows: Record<string, unknown>[]): { text: string; html: string } {
  const page = document.implementation.createHTMLDocument('')
  const table = page.createElement('table')
  const words = (value: unknown) => (value === null || value === undefined ? '' : String(value))
  const row = (tag: 'th' | 'td', cells: readonly string[]) => {
    const line = page.createElement('tr')
    for (const cell of cells) line.append(Object.assign(page.createElement(tag), { textContent: cell }))
    return line
  }
  const lines = [columns.map(({ label }) => label), ...rows.map((one) => columns.map(({ key }) => words(one[key])))]
  table.append(...lines.map((cells, i) => row(i === 0 ? 'th' : 'td', cells)))
  tableElsewhere(table, groupsOf(document))
  return { text: lines.map((cells) => cells.map((cell) => cell.replace(/\s+/g, ' ')).join('\t')).join('\n'), html: sheetPage(table.outerHTML) }
}
