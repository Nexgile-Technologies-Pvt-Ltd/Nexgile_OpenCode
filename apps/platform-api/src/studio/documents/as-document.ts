/**
 * From the text of a file to a document of a package: with the pages in its headings, because an answer names the heading as its place, and
 * without the signs that nobody sees.
 */
import { strangeIn, withoutStrange } from '@nexgile/agent-spec/signs'

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const HEADING = /^( {0,3}#{1,6})[ \t]+(?![ \t])(|.*?(?!##|[ \t]).)[ \t]*(?:#+[ \t]*)?$/
const ROW = /^\s*\|/

/** `starts`: where each page begins in the text. With one page, or none, nobody needs its number. */
export function withPages(text: string, starts: readonly number[]): string {
  if (starts.length < 2) return text
  const lines: string[] = []
  let [at, page, said] = [0, 0, 0]
  let fence: string | null = null
  for (const line of text.split('\n')) {
    while (page < starts.length && starts[page]! <= at) page++
    const mark = FENCE.exec(line)?.[1] ?? null
    const heading = fence === null ? HEADING.exec(line) : null
    if (heading?.[2]) {
      lines.push(`${heading[1]!.trim()} ${heading[2]} (page ${page})`)
      said = page
    } else {
      // rows of one table stay together, so that each of them keeps the names of its columns
      const isInside = fence !== null || (ROW.test(line) && ROW.test(lines.at(-1) ?? ''))
      if (page > said && !isInside && line.trim() !== '') {
        lines.push(...(lines.length === 0 ? [] : ['']), `###### Page ${page}`, '')
        said = page
      }
      lines.push(line)
    }
    if (mark !== null) {
      if (fence === null) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null
    }
    at += line.length + 1
  }
  return lines.join('\n')
}

/** The first heading as people read it. */
export function titleIn(text: string): string | null {
  let fence: string | null = null
  for (const line of text.split('\n')) {
    const mark = FENCE.exec(line)?.[1] ?? null
    if (mark !== null) {
      if (fence === null) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null
      continue
    }
    const heading = fence === null ? HEADING.exec(line)?.[2] : undefined
    const title = heading?.replace(/!?\[([^[\]]*)\]\((?:(?!\]\()[^)])*\)/g, '$1').replace(/<[^<>]*>/g, '').replace(/\\([\\`*_{}[\]()#+.!|~-])/g, '$1').replace(/(\*\*|__|~~|`)/g, '').replace(/\s+/g, ' ').trim()
    if (title && /[\p{L}\p{N}]/u.test(title)) return [...title].slice(0, 200).join('').trim()
  }
  return null
}

export interface AsDocument {
  title: string | null
  text: string
  /** Signs that nobody sees and that are not in the text any more. */
  unseen: number
}

export function asDocument(written: string, starts: readonly number[]): AsDocument {
  // the converter writes the pages of a PDF with one kind of line end, and `starts` counts in them
  const text = starts.length > 0 ? written : written.replace(/\r\n?/g, '\n')
  const title = titleIn(withoutStrange(text))
  return { title, text: `${withoutStrange(withPages(text, starts)).trim()}\n`, unseen: strangeIn(text).length }
}
