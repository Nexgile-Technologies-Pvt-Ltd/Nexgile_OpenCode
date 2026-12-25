/** Files that are text already: how their signs are written, and where the headings of Markdown and the first line of a table are. */
import { Blocks, unreadable, type Converted } from './blocks.ts'

const GUESSED = 'The file does not say how its signs are written. Some of them may be wrong.'

/** The text, or null when these bytes are none. `named`: what the file or the system says about its signs. */
export function decoded(bytes: Uint8Array, named?: string): { text: string; isGuessed: boolean } | null {
  const [a, b, c] = bytes
  const marked = a === 0xef && b === 0xbb && c === 0xbf ? 'utf-8' : a === 0xff && b === 0xfe ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : null
  if (marked === null && bytes.subarray(0, 10_000).includes(0)) return null
  for (const label of [marked, 'utf-8', named]) {
    if (!label) continue
    try {
      return { text: new TextDecoder(label as 'utf-8', { fatal: true }).decode(bytes), isGuessed: false }
    } catch {
      // another way to write signs, or a name that nobody knows
    }
  }
  return { text: new TextDecoder('windows-1252').decode(bytes), isGuessed: true }
}

/** `markdown`: a line with `#` is a heading. `table`: the first line belongs to every other one. */
export function convertPlain(bytes: Uint8Array, form: 'text' | 'markdown' | 'table'): Converted {
  const read = decoded(bytes)
  if (!read) return unreadable('damaged')
  const lines = read.text.split(/\r\n|\r|\n/)
  const blocks = new Blocks()
  if (form === 'table') {
    const first = lines.findIndex((line) => line.trim() !== '')
    for (const [i, line] of lines.entries()) if (i > first) blocks.add({ text: line, line: i + 1 })
    const head = lines[first]?.trim() ?? ''
    const hasLines = blocks.all.length > 0
    if (!hasLines) blocks.add({ text: head, line: first + 1 })
    const result = blocks.result(read.isGuessed ? [GUESSED] : [])
    return result.kind === 'text' && hasLines ? { ...result, head } : result
  }
  let from = 0
  let paragraph: string[] = []
  let isCode = false
  const flush = () => {
    blocks.add({ text: paragraph.join('\n'), line: from + 1 })
    paragraph = []
  }
  for (const [i, line] of lines.entries()) {
    if (form === 'markdown' && /^\s*(?:```|~~~)/.test(line)) isCode = !isCode
    const heading = form === 'markdown' && !isCode ? /^(#{1,6})\s+(.+?)\s*#*$/.exec(line) : null
    if (heading || (line.trim() === '' && !isCode)) flush()
    if (heading) blocks.add({ text: heading[2]!, level: heading[1]!.length, line: i + 1 })
    else if (line.trim() !== '') {
      if (paragraph.length === 0) from = i
      paragraph.push(line)
    }
  }
  flush()
  return blocks.result(read.isGuessed ? [GUESSED] : [])
}
