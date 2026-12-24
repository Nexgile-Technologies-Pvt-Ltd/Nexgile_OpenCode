/**
 * An Office file attached to a chat, as the Markdown the agent reads beside it (Claude cannot read the file itself).
 *
 * Read here and not by markitdown-js: it leaves out an empty cell and moves the values after it one column to the left,
 * refuses a workbook in which one sheet is empty, writes a Word table as a list of its cells, and calls a slide by the
 * number of its file, which is not its place once slides were moved. The agent then answers with the wrong amount or
 * the wrong slide and nothing says so.
 */
import { readFile } from 'fs/promises'
import { extname } from 'path'
import mammoth from 'mammoth'
import { parse, type HTMLElement } from 'node-html-parser'
// @ts-ignore turndown has no types of its own, and a declaration here would clash with the ones platform-api has
import Turndown from 'turndown'
import * as XLSX from 'xlsx'
import { pptxToSlides } from '@nexgile/shared/artifact-types/office'
import { xlsxToMarkdown } from '@nexgile/shared/artifact-types/sheet'
import { convertOfficeBytes } from './office-preview.ts'

/** What this file uses of turndown. */
interface HtmlToMarkdown {
  addRule(name: string, rule: { filter: string; replacement: (content: string, node: { getAttribute(name: string): string | null }) => string }): unknown
  turndown(html: string): string
}

/** Why a file has no text for the agent, in words for the person who attached it (they stand after "was not sent:"). */
export class OfficeTextError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'OfficeTextError'
  }
}

/** The older formats nothing here reads, and what to save such a file as. */
const OLDER: Record<string, { app: string; saveAs: string }> = {
  '.doc': { app: 'Word', saveAs: '.docx' },
  '.ppt': { app: 'PowerPoint', saveAs: '.pptx' },
}

/** The text of an Office file. Throws `OfficeTextError` when there is none to read. */
export async function officeToMarkdown(filePath: string): Promise<string> {
  const ext = extname(filePath).toLowerCase()
  const older = OLDER[ext]
  if (older) throw new OfficeTextError(`${older.app}'s older format (${ext}) cannot be read, save it as ${older.saveAs} and attach it again`)
  const text = (await converted(filePath).catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error)
    throw new OfficeTextError(/password|encrypt/i.test(reason) ? 'it is protected with a password' : 'it is damaged, or not the kind of file its name says')
  })).trim()
  if (!text) throw new OfficeTextError('there is no text in it')
  return text
}

async function converted(filePath: string): Promise<string> {
  switch (extname(filePath).toLowerCase()) {
    case '.xlsx':
      return xlsxToMarkdown(await readFile(filePath))
    case '.xls': {
      // The old binary format: the same workbook in the new one
      const workbook = XLSX.read(await readFile(filePath), { cellNF: true })
      return xlsxToMarkdown(new Uint8Array(XLSX.write(workbook, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer))
    }
    case '.docx':
      return wordHtmlToMarkdown((await mammoth.convertToHtml({ buffer: await readFile(filePath) })).value)
    default:
      return deckToMarkdown(await readFile(filePath))
  }
}

function htmlToMarkdown(): HtmlToMarkdown {
  const service: HtmlToMarkdown = new Turndown({ headingStyle: 'atx', hr: '---', bulletListMarker: '*', codeBlockStyle: 'fenced', emDelimiter: '_' })
  // A picture is its description: its bytes in the text say nothing
  service.addRule('picture', { filter: 'img', replacement: (_, node) => node.getAttribute('alt') ?? '' })
  return service
}

/** The HTML mammoth makes of a Word document. A table in a table's cell stays in that cell, as text. */
export function wordHtmlToMarkdown(html: string): string {
  const root = parse(html)
  const tables: string[] = []
  const service = htmlToMarkdown()
  for (const table of root.querySelectorAll('table')) {
    if (table.parentNode?.closest('table')) continue
    tables.push(tableMarkdown(table, service))
    table.replaceWith(`<p>NXTABLE${tables.length - 1}END</p>`)
  }
  return service.turndown(root.toString()).replace(/NXTABLE(\d+)END/g, (_, at: string) => tables[Number(at)] ?? '')
}

const spanOf = (cell: HTMLElement, name: string) => Math.min(1000, Math.max(1, Math.trunc(Number(cell.getAttribute(name))) || 1))

/** The first row is the heading row. A merged cell's text stands in each cell it covers. */
function tableMarkdown(table: HTMLElement, service: HtmlToMarkdown): string {
  const grid: string[][] = []
  const rows = table.querySelectorAll('tr').filter(row => row.closest('table') === table)
  rows.forEach((row, y) => {
    let x = 0
    for (const cell of row.childNodes as HTMLElement[]) {
      if (!/^t[dh]$/i.test(cell.tagName ?? '')) continue
      while (grid[y]?.[x] !== undefined) x += 1
      const text = service.turndown(cell.innerHTML).trim().replace(/\s*\n+\s*/g, ' / ').replace(/\|/g, '\\|')
      const [across, down] = [spanOf(cell, 'colspan'), spanOf(cell, 'rowspan')]
      for (let dy = 0; dy < down && y + dy < rows.length; dy += 1) {
        for (let dx = 0; dx < across; dx += 1) (grid[y + dy] ??= [])[x + dx] = text
      }
      x += across
    }
  })
  const width = Math.max(0, ...grid.map(row => row.length))
  if (width === 0) return ''
  const lines = grid.map(row => `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`)
  lines.splice(1, 0, `| ${Array.from({ length: width }, () => '---').join(' | ')} |`)
  return lines.join('\n')
}

/** The slides of a PowerPoint deck in the order they are shown, with their tables and what the speaker wrote below them. */
function deckToMarkdown(bytes: Uint8Array): string {
  const slides = parse(convertOfficeBytes(bytes, 'pptx').html).querySelectorAll('section.slide')
  const notes = pptxToSlides(bytes).content.slides.map(slide => slide.notes)
  const service = htmlToMarkdown()
  let withText = false
  const texts = slides.map((slide, index) => {
    const title = slide.querySelector('h2')?.text.trim()
    const blocks = slide.querySelectorAll('li, p, table').filter(block => !block.classList.contains('empty'))
    withText ||= Boolean(title || blocks.length || notes[index])
    const body = blocks.map(block => {
      if (block.tagName === 'TABLE') return `\n${tableMarkdown(block, service)}\n`
      return block.tagName === 'LI' ? `* ${block.text.trim()}` : block.text.trim()
    }).join('\n')
    return [`## Slide ${index + 1}${title ? `: ${title}` : ''}`, body, notes[index] && `Speaker notes: ${notes[index]}`].filter(Boolean).join('\n\n')
  })
  return withText ? texts.join('\n\n') : ''
}
