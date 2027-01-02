/**
 * Blocks as Markdown again. A text that a model wrote goes between words that somebody else wrote only in this form: a fence without an end or the
 * address of a picture would otherwise change what stands behind it, or let a program that shows the file ask an outside server.
 */
import { asPlainMarkdown, type Block, blocksOf, type Letters, plainWords, trimmed, type Words } from './markdown.ts'

/** Where the words stand. In a cell and in a heading there is only one line. */
type Room = 'lines' | 'line' | 'cell'

export function markdownOf(blocks: readonly Block[]): string {
  const written: string[] = []
  /** How far the lists that are open push their entries to the right, from the outside to the inside. */
  let open: Array<{ list: number; indent: number; sign: string }> = []
  const counts = new Map<number, number>()
  let isAfterEntry = false
  const under = (indent: number, text: string) => text.split('\n').map((line) => (line === '' ? '' : `${' '.repeat(indent)}${line}`)).join('\n')
  for (const block of blocks) {
    if (block.kind === 'entry') {
      const outside = open.slice(0, block.depth)
      const indent = outside.at(-1)?.indent ?? 0
      const last = open[outside.length]
      // two lists behind each other would be one, so the next one gets another sign
      const others = block.isNumbered ? ['.', ')'] : ['-', '*']
      const sign = last?.list === block.list ? last.sign : last && others[0] === last.sign ? others[1]! : others[0]!
      const count = counts.get(block.list) ?? block.from
      counts.set(block.list, count + 1)
      const mark = block.isNumbered ? `${count}${sign} ` : `${sign} `
      // an entry without words has nothing under it, and makes a heading of the words before it
      const words = under(mark.length, inMarkdown(block.words, 'lines')).trimStart() || '&nbsp;'
      // right behind other words, a list that does not begin with 1 is none
      if (!isAfterEntry || (last ? last.list !== block.list : block.isNumbered && count !== 1)) written.push('')
      open = [...outside, { list: block.list, indent: indent + mark.length, sign }]
      written.push(under(indent, `${mark}${words}`))
      isAfterEntry = true
      continue
    }
    isAfterEntry = false
    if (block.kind === 'paragraph') {
      open = open.slice(0, block.depth)
      const quote = '> '.repeat(block.quoted)
      written.push('', under(open.at(-1)?.indent ?? 0, inMarkdown(block.words, 'lines').split('\n').map((line) => `${quote}${line}`).join('\n')))
      continue
    }
    open = open.slice(0, 'depth' in block ? block.depth : 0)
    const inside = (text: string) => under(open.at(-1)?.indent ?? 0, text)
    if (block.kind === 'heading') written.push('', `${'#'.repeat(block.level)} ${inMarkdown(block.words, 'line')}`)
    else if (block.kind === 'line') written.push('', '---')
    else if (block.kind === 'code') {
      const fence = '`'.repeat(Math.max(3, longest(block.text) + 1))
      written.push('', inside(`${fence}\n${block.text}\n${fence}`))
    } else {
      const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`
      const words = (cells: ReadonlyArray<readonly Words[]>) => row(block.sides.map((_, index) => inMarkdown(cells[index] ?? [], 'cell')))
      written.push('', inside([words(block.head), row(block.sides.map((side) => ({ left: '---', center: ':-:', right: '--:' })[side])), ...block.rows.map(words)].join('\n')))
    }
  }
  return written.join('\n').replace(/^\n+/, '')
}

const longest = (text: string): number => Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length))

const BREAK_IN_CELL = '<br>'

/** Words that are read again as the same words. Where the letters cannot be written so that they are, the words stand there without them. */
export function inMarkdown(words: readonly Words[], room: Room): string {
  const ofRoom = words.map((one) => ({ ...one, text: room === 'line' ? one.text.replace(/\s*\n\s*/g, ' ') : one.text }))
  // a cell has only one line in Markdown
  const newLine = room === 'cell' ? BREAK_IN_CELL : '\\\n'
  const plain = lineByLine(plainWords(ofRoom), newLine)
  if (!ofRoom.some((one) => lettersOf(one) !== '')) return plain
  const lettered = withLetters(joined(ofRoom), newLine).trim()
  const [read] = blocksOf(room === 'cell' ? `| ${lettered} |\n| --- |` : lettered)
  const again = read?.kind === 'paragraph' ? read.words : read?.kind === 'table' && read.head.length === 1 ? read.head[0]! : null
  return again !== null && signs(again) === signs(ofRoom) ? lettered : plain
}

const lineByLine = (text: string, newLine: string): string => text.trim().split(/(?<![^\S\n])[^\S\n]*\n\s*/).map((line) => asPlainMarkdown(line)).join(newLine)

/** Markdown has no signs for the last ones, and all its programs know the tags. What is inside of another one comes later. */
const SIGNS: ReadonlyArray<readonly [is: 'bold' | 'italic' | 'struck' | 'underlined' | 'up' | 'down', begin: string, end: string]> = [
  ['bold', '**', '**'], ['italic', '*', '*'], ['struck', '~~', '~~'], ['underlined', '<u>', '</u>'], ['up', '<sup>', '</sup>'], ['down', '<sub>', '</sub>'],
]

/** What goes on for the longest stands outside: `**CO<sub>2</sub> of a year**`. */
function withLetters(words: readonly Words[], newLine: string): string {
  let written = ''
  for (let from = 0; from < words.length;) {
    const all = SIGNS.filter(([is]) => words[from]![is]).map((sign) => {
      let to = from + 1
      while (words[to]?.[sign[0]]) to++
      return { sign, to }
    })
    if (all.length === 0) {
      const { text, code } = words[from++]!
      written += code ? inCode(text, newLine) : spaced(text, newLine, (inside) => inside.split('\n').map((line) => asPlainMarkdown(line)).join(newLine))
      continue
    }
    const { sign: [is, begin, end], to } = all.reduce((longest, one) => (one.to > longest.to ? one : longest))
    const group = words.slice(from, to).map((one) => ({ ...one, [is]: undefined }))
    written += spaced(group.map(({ text }) => text).join(''), newLine, () => `${begin}${withLetters(trimmed(group), newLine)}${end}`)
    from = to
  }
  return written
}
/** Letters that begin or end with a space are none, so the space stands outside of their signs. */
function spaced(text: string, newLine: string, write: (inside: string) => string): string {
  const [, before, inside, behind] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!
  return `${before!.replaceAll('\n', newLine)}${inside === '' ? '' : write(inside!)}${behind!.replaceAll('\n', newLine)}`
}
function inCode(text: string, newLine: string): string {
  return spaced(text, newLine, (inside) => {
    const fence = '`'.repeat(longest(inside) + 1)
    const written = `${fence}${/^`|`$/.test(inside) ? ` ${inside} ` : inside}${fence}`
    return newLine === BREAK_IN_CELL ? written.replaceAll('|', '\\|') : written
  })
}

const lettersOf = ({ bold, italic, struck, underlined, code, up, down }: Letters): string => `${bold ? 'b' : ''}${italic ? 'i' : ''}${struck ? 's' : ''}${underlined ? 'u' : ''}${code ? 'c' : ''}${up ? '^' : ''}${down ? '_' : ''}`

function joined(words: readonly Words[]): Words[] {
  const all: Words[] = []
  for (const one of words) {
    const last = all.at(-1)
    if (last && lettersOf(last) === lettersOf(one)) all[all.length - 1] = { ...last, text: last.text + one.text }
    else all.push(one)
  }
  return all
}

/** Every sign with its letters, without spaces: nobody sees whether a space is bold. */
const signs = (words: readonly Words[]): string => joined(words.map((one) => ({ ...one, text: one.text.replace(/\s+/g, '') })).filter(({ text }) => text !== '')).map((one) => `${lettersOf(one)}:${one.text}`).join('\n')
