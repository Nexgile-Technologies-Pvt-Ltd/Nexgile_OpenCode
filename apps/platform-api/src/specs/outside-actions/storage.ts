/**
 * NXT-1: one sentence of a page of Confluence, in its storage format. Only the words that differ are written over, and only when they
 * stand in one piece of text: every form, macro, picture and table of the page stays as it is, byte for byte.
 *
 * - The sentence is looked for as a person reads it: entities are their signs, and spaces and the ends of lines one space.
 * - It has to stand there once. What is in a macro's settings or in code is not looked at.
 * - A new paragraph goes behind the block that has the sentence, in a list as a point of its own.
 *
 * Pure.
 */
import { visibleLine } from '@nexgile/spec-model/outside-text'

export type PassageProblem = 'passage_gone' | 'passage_formatted'

interface Piece {
  /** Where the sign starts and ends in the storage. */
  from: number
  to: number
  /** It is the end of a line, which is a tag. */
  isEnd: boolean
}
interface TextBlock {
  /** As a person reads it, one sign for each `piece`. */
  text: string
  pieces: Piece[]
  tag: string
  /** Behind its closing tag. */
  end: number
  within: readonly string[]
}

/** What nothing closes goes to the end, and a tag holds no `<`: else each `<` of a page that is cut off is looked after to its end. */
const TOKEN = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<[^<>]*>|[^<]+/g
const BLOCKS: ReadonlySet<string> = new Set(['p', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'div', 'blockquote', 'pre', 'ac:task-body', 'ac:rich-text-body', 'ac:layout-cell'])
const SILENT: ReadonlySet<string> = new Set(['ac:parameter', 'ac:plain-text-body', 'ac:plain-text-link-body', 'ac:task-id', 'ac:task-status', 'ac:task-uuid', 'ac:placeholder'])
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß', euro: '€', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bdquo: '„', sbquo: '‚', laquo: '«', raquo: '»', hellip: '…', middot: '·', bull: '•', deg: '°', sect: '§', times: '×', eacute: 'é', egrave: 'è', ecirc: 'ê', agrave: 'à', aacute: 'á', acirc: 'â', ccedil: 'ç', ntilde: 'ñ', oacute: 'ó', ocirc: 'ô', iacute: 'í', uacute: 'ú', oslash: 'ø', aring: 'å', aelig: 'æ', copy: '©', reg: '®', trade: '™', frac12: '½', plusmn: '±', le: '≤', ge: '≥', ne: '≠', rarr: '→', larr: '←' }

const entity = (name: string): string | null => {
  if (!name.startsWith('#')) return NAMED[name] ?? null
  const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : null
}

/** The page's blocks, each with the text that is in it and in no block of its own. */
function blocksOf(storage: string): TextBlock[] {
  const all: TextBlock[] = []
  const open: Array<{ tag: string; block: TextBlock | null }> = []
  let silent = 0
  const ground: TextBlock = { text: '', pieces: [], tag: '', end: storage.length, within: [] }
  all.push(ground)
  const here = () => open.findLast((o) => o.block)?.block ?? ground
  for (const { 0: token, index } of storage.matchAll(TOKEN)) {
    if (token.startsWith('<!')) continue
    if (token.startsWith('<')) {
      const [, closes, name = ''] = /^<(\/?)\s*([A-Za-z][\w:.-]*)/.exec(token) ?? []
      const tag = name.toLowerCase()
      if (!tag || token.endsWith('/>')) {
        if (tag === 'br' && silent === 0) add(here(), ' ', index, index + token.length, true)
        continue
      }
      if (closes) {
        const at = open.findLastIndex((o) => o.tag === tag)
        if (at === -1) continue
        for (const left of open.splice(at)) {
          if (left.block) left.block.end = index + token.length
          if (SILENT.has(left.tag)) silent--
        }
        continue
      }
      const block: TextBlock | null = BLOCKS.has(tag) ? { text: '', pieces: [], tag, end: storage.length, within: open.map((o) => o.tag) } : null
      if (block) all.push(block)
      if (SILENT.has(tag)) silent++
      open.push({ tag, block })
      continue
    }
    if (silent > 0) continue
    const block = here()
    for (const part of token.matchAll(/&(#x?[0-9a-f]{1,6}|[a-z][a-z0-9]{1,30});|[\s\S]/giu)) {
      const sign = part[1] === undefined ? part[0] : (entity(part[1]) ?? part[0])
      const from = index + part.index
      const seen = /^\s$/u.test(sign) ? ' ' : visibleLine(sign)
      for (const unit of seen === '' && sign !== ' ' ? '' : seen) add(block, unit, from, from + part[0].length, false)
    }
  }
  return all
}
/** One space for several, as `visibleLine` writes a line; `sign` may be two units, for one that is beyond the first plane. */
function add(block: TextBlock, sign: string, from: number, to: number, isEnd: boolean): void {
  if (sign === ' ' && (block.text === '' || block.text.endsWith(' '))) return
  for (const unit of sign.split('')) block.pieces.push({ from, to, isEnd }), (block.text += unit)
}

const escaped = (words: string) => words.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
/** Words as the inside of a paragraph: the end of a line is one there too. */
const asInside = (words: string) => words.split('\n').map(escaped).join('<br/>')

function onlyOne(storage: string, words: string): { block: TextBlock; at: number } | null {
  let found: { block: TextBlock; at: number } | null = null
  for (const block of blocksOf(storage)) {
    for (let at = block.text.indexOf(words); at !== -1; at = block.text.indexOf(words, at + 1)) {
      if (found) return null
      found = { block, at }
    }
  }
  return found
}

/** How often these words stand in the page, as a person reads it. */
export const timesIn = (storage: string, words: string): number => blocksOf(storage).reduce((n, b) => n + b.text.split(visibleLine(words)).length - 1, 0)

/** How many signs two texts have in common at their starts, never half of one. */
function common(a: string, b: string): number {
  let n = 0
  while (n < a.length && n < b.length && a[n] === b[n]) n++
  return n > 0 && /[\ud800-\udbff]/.test(a[n - 1]!) ? n - 1 : n
}

/** The page with `now` in place of `was`. */
export function withPassage(storage: string, said: string, now: string): { storage: string } | PassageProblem {
  const was = visibleLine(said)
  const found = onlyOne(storage, was)
  if (!found) return 'passage_gone'
  const next = now.split('\n').map(visibleLine).join('\n')
  const start = common(was, next)
  let end = 0
  while (end < was.length - start && end < next.length - start && was[was.length - 1 - end] === next[next.length - 1 - end]) end++
  if (end > 0 && /[\udc00-\udfff]/.test(was[was.length - end]!)) end--
  const { block, at } = found
  const words = next.slice(start, next.length - end)
  const gone = block.pieces.slice(at + start, at + was.length - end)
  if (gone.length > 0) {
    const [from, to] = [gone[0]!.from, gone.at(-1)!.to]
    // a tag between them says that a part has a form; the end of a line has none
    if (/<(?!br\s*\/?>)/i.test(storage.slice(from, to))) return 'passage_formatted'
    return { storage: storage.slice(0, from) + asInside(words) + storage.slice(to) }
  }
  // only new words: behind the sign before them, else before the first one
  const before = start > 0 ? block.pieces[at + start - 1]! : null
  const after = block.pieces[at + start]
  const place = before && !before.isEnd ? before.to : after && !after.isEnd ? after.from : null
  return place === null ? 'passage_formatted' : { storage: storage.slice(0, place) + asInside(words) + storage.slice(place) }
}

/** The page with a new paragraph behind the block that has `after`. */
export function withParagraph(storage: string, after: string, words: string): { storage: string } | PassageProblem {
  const found = onlyOne(storage, after)
  if (!found) return 'passage_gone'
  const { tag, end } = found.block
  const inside = words.split(/\n\n+/).map((p) => asInside(p.split('\n').map(visibleLine).join('\n')))
  if (tag === 'li') return { storage: storage.slice(0, end) + `<li>${inside.join('<br/>')}</li>` + storage.slice(end) }
  // a cell of a table has no place behind it, and the text of a page without any block has none that is known
  if (!/^(p|h[1-6]|blockquote|pre)$/.test(tag)) return 'passage_formatted'
  return { storage: storage.slice(0, end) + inside.map((p) => `<p>${p}</p>`).join('') + storage.slice(end) }
}

/** The page without the paragraphs that `withParagraph` put there. */
export function withoutParagraph(storage: string, after: string, words: string): { storage: string } | PassageProblem {
  const found = onlyOne(storage, after)
  if (!found) return 'passage_gone'
  const put = withParagraph('<p>x</p>', 'x', words) as { storage: string }
  const point = withParagraph('<ul><li>x</li></ul>', 'x', words) as { storage: string }
  const added = found.block.tag === 'li' ? point.storage.slice('<ul><li>x</li>'.length, -'</ul>'.length) : put.storage.slice('<p>x</p>'.length)
  // the other system may write its own ids into the tags
  const pattern = new RegExp(`^\\s*${added.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/<(p|li)>/g, '<$1(?: [^>]*)?>').replace(/<br\/>/g, '<br\\s*/?>')}`)
  const there = pattern.exec(storage.slice(found.block.end))
  return there ? { storage: storage.slice(0, found.block.end) + storage.slice(found.block.end + there[0].length) } : 'passage_gone'
}
