/**
 * The markup in which a Jira Data Center keeps descriptions and comments.
 * https://confluence.atlassian.com/adminjiraserver/wiki-renderer, https://confluence.atlassian.com/doc/confluence-wiki-markup-251003035.html
 *
 * It has no way to write a text with every sign as it is, so what could mean something gets a "\" before it, and a "\" itself its number: two of them
 * are a new line.
 */
import { inlineOf, joined, type Look } from '@nexgile/agent-spec/text-tree'
import { type Block, inBold, type Inline, type ListItem, type Parts, rawOf, There } from './there.ts'

// ── From Jira ──────────────────────────────────────────────────────────────

const ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: '\u00a0' }
const meant = (text: string): string => text.replace(/&(?:(amp|lt|gt|quot|nbsp)|#(\d{1,6}));/g, (all, name?: string, code?: string) => (name !== undefined ? ENTITIES[name]! : Number(code) > 31 ? String.fromCodePoint(Number(code)) : all))

export function readWiki(text: string | null | undefined): { blocks: Block[]; there: There<string> } {
  const there = new There<string>()
  return { blocks: blocksIn((text ?? '').replace(/\r\n?/g, '\n'), there), there }
}

/** A macro that holds text: from "{name…}" to the next "{name}". */
const HOLDS = /^\{(code|noformat|quote|panel)(?::([^}\n]*))?\}/

/** Lists, quotes and boxes that lie so deep in each other are words: nobody writes them, and "# # # #" thousands of times would be as many. */
const DEEPEST = 50

function blocksIn(text: string, there: There<string>, deep = 0): Block[] {
  const isWords = deep >= DEEPEST
  const blocks: Block[] = []
  let rest = text
  let lines: string[] = []
  const end = () => {
    const inside = joined(lines.flatMap((line, index): Inline[] => [...(index > 0 ? [{ kind: 'break' as const }] : []), ...inlinesIn(line, there)]))
    if (inside.length > 0) blocks.push(inside.length === 1 && inside[0]!.kind === 'part' && !there.parts.get(inside[0]!.id)!.isLine ? inside[0]! : { kind: 'paragraph', inside })
    lines = []
  }
  while (rest !== '') {
    const [line] = /^[^\n]*/.exec(rest)!
    const bare = trimmed(line)
    const next = () => { rest = rest.slice(line.length + 1) }
    const macro = !isWords && /^\s*\{/.test(line) ? heldIn(rest.trimStart()) : null
    if (macro) {
      end()
      rest = macro.after
      blocks.push(...held(macro, there, deep))
      continue
    }
    const heading = /^h([1-6])\.\s+(.*)$/.exec(bare)
    const quote = /^bq\.\s+(.*)$/.exec(bare)
    if (bare === '') {
      end()
      next()
    } else if (heading) {
      end()
      const inside = joined(inlinesIn(heading[2]!, there)).map((piece): Inline => (piece.kind === 'break' ? { kind: 'text', text: ' ' } : piece))
      if (inside.length > 0) blocks.push({ kind: 'heading', level: Number(heading[1]) as 1, inside })
      next()
    } else if (!isWords && quote) {
      end()
      blocks.push({ kind: 'quote', blocks: blocksIn(quote[1]!, there, deep + 1) })
      next()
    } else if (/^-{4,}$/.test(bare)) {
      end()
      blocks.push({ kind: 'line' })
      next()
    } else if (!isWords && LIST.test(bare)) {
      end()
      const list = listIn(rest, there, deep)
      blocks.push(...list.blocks)
      rest = list.after
    } else if (!isWords && bare.startsWith('|')) {
      end()
      const table = tableIn(rest, there, deep)
      blocks.push(table.block)
      rest = table.after
    } else {
      lines.push(line)
      next()
    }
  }
  end()
  return blocks
}

interface Held { name: string; about: string; inside: string; after: string; raw: string }
function heldIn(text: string): Held | null {
  const start = HOLDS.exec(text)
  if (!start) return null
  const [open, name = '', about = ''] = start
  const to = text.indexOf(`{${name}}`, open.length)
  if (to < 0) return null
  const after = to + name.length + 2
  return { name, about, inside: text.slice(open.length, to), after: text.slice(after).replace(/^[ \t]*\n/, ''), raw: text.slice(0, after) }
}
function held({ name, about, inside }: Held, there: There<string>, deep: number): Block[] {
  const facts = about.split('|')
  if (name === 'code' || name === 'noformat') {
    const [first = ''] = facts
    const language = name === 'noformat' || first.includes('=') ? (facts.find((one) => one.startsWith('language='))?.slice('language='.length) ?? '') : first
    return [{ kind: 'code', text: inside.replace(/^[ \t]*\n/, '').replace(/\n$/, ''), language: language === '' ? null : language }]
  }
  const blocks = blocksIn(inside, there, deep + 1)
  if (name === 'quote') return [{ kind: 'quote', blocks }]
  there.lost.add('coloured boxes')
  const title = facts.find((one) => one.startsWith('title='))?.slice('title='.length)
  return [{ kind: 'quote', blocks: [...(title ? [{ kind: 'paragraph' as const, inside: [{ kind: 'text' as const, text: title, strong: true as const }] }] : []), ...blocks] }]
}

const LIST = /^([*#]{1,50}|-{1,50})[ \t]+(?=[^ \t\n])/
/** Without the room at both ends. A room that somebody made with a sign of its own stays. */
const trimmed = (text: string): string => text.replace(/^[ \t\n]+|(?<![ \t\n])[ \t\n]+$/g, '')

/** All entries that stand below each other. Lines without a sign belong to the entry before, until one is empty. */
function listIn(text: string, there: There<string>, deep: number): { blocks: Block[]; after: string } {
  const entries: Array<{ signs: string; text: string }> = []
  let rest = text
  /** Up to here no code of the last entry is open. Behind one that nothing closes, nobody looks for another. */
  let seen = 0
  const unclosed = new Set<string>()
  while (rest !== '') {
    const [line] = /^[^\n]*/.exec(rest)!
    const found = LIST.exec(trimmed(line))
    if (found && !/^-{4,}$/.test(trimmed(line))) {
      entries.push({ signs: found[1]!, text: trimmed(line).slice(found[0].length) })
      seen = 0
    } else if (trimmed(line) === '' || /^\s*(?:h[1-6]\.\s|bq\.\s|\||-{4,}\s*$)/.test(line)) break
    else entries.at(-1)!.text += `\n${line}`
    // a code goes on over empty lines
    const last = entries.at(-1)!
    const open = [...last.text.slice(seen).matchAll(/\{(code|noformat)(?::[^}\n]*)?\}[\s\S]*?(\{\1\}|$)/g)].find((code) => code[2] === '')?.[1]
    rest = rest.slice(line.length + 1)
    if (open !== undefined) {
      const to = unclosed.has(open) ? -1 : rest.indexOf(`{${open}}`)
      if (to < 0) {
        unclosed.add(open)
        seen = Infinity
      } else {
        const until = to + open.length + 2
        last.text += `\n${rest.slice(0, until)}`
        rest = rest.slice(until)
        if (rest.startsWith('\n')) rest = rest.slice(1)
      }
    }
    seen = Math.max(seen, last.text.length)
  }
  const build = (some: typeof entries, depth: number): Block[] => {
    const lists: Array<Extract<Block, { kind: 'list' }>> = []
    for (let at = 0; at < some.length;) {
      const { signs, text: words } = some[at]!
      let to = at + 1
      while (to < some.length && some[to]!.signs.length > depth) to++
      const isNumbered = signs[depth - 1] === '#' || (signs.length < depth && signs.at(-1) === '#')
      const inner = signs.length > depth ? some.slice(at, to) : some.slice(at + 1, to)
      const box = /^([☐☑])\s?/.exec(words)
      const blocks = [...(signs.length > depth ? [] : blocksIn(box ? words.slice(box[0].length) : words, there, deep + 1)), ...(inner.length > 0 ? build(inner, depth + 1) : [])]
      const item: ListItem = { blocks, done: box && signs.length <= depth ? box[1] === '☑' : null }
      const last = lists.at(-1)
      if (last && last.isNumbered === isNumbered) last.items.push(item)
      else lists.push({ kind: 'list', isNumbered, from: 1, items: [item] })
      at = to
    }
    return lists
  }
  return { blocks: build(entries, 1), after: rest }
}

function tableIn(text: string, there: There<string>, deep: number): { block: Block; after: string } {
  const rows: Array<{ cells: Inline[][]; heads: number }> = []
  let at = 0
  while (at < text.length && /^[ \t]*\|/.test(text.slice(at, at + 100))) {
    at += /^[ \t]*/.exec(text.slice(at))![0].length
    const cells: Inline[][] = []
    let heads = 0
    let isLine = true
    while (isLine) {
      const isHead = text.startsWith('||', at)
      const from = at + (isHead ? 2 : 1)
      const to = cellEnd(text, from)
      const inside = text.slice(from, to)
      const isLast = to >= text.length || text[to] === '\n'
      // behind the last line there is no cell, but the end of the row
      if (!(isLast && trimmed(inside) === '')) {
        if (isHead) heads++
        const blocks = blocksIn(trimmed(inside), there, deep + 1)
        if (blocks.some(({ kind }) => kind !== 'paragraph' && kind !== 'part')) there.lost.add('lists and boxes in cells')
        cells.push(inlineOf(blocks))
      }
      at = to
      isLine = !isLast
    }
    at++
    rows.push({ cells, heads })
  }
  const isHead = rows[0]!.heads > 0 && rows[0]!.heads === rows[0]!.cells.length
  if (rows.some(({ heads }, index) => heads > 0 && !(isHead && index === 0))) there.lost.add('a head at the side of a table')
  return { block: { kind: 'table', sides: [], head: isHead ? rows[0]!.cells : null, rows: (isHead ? rows.slice(1) : rows).map(({ cells }) => cells) }, after: text.slice(at) }
}
/** The next "|" that is no part of a link, a code or a picture, or the end of the row. */
function cellEnd(text: string, from: number): number {
  for (let at = from; at < text.length; at++) {
    const rest = text.slice(at, at + 2_000)
    if (text[at] === '\\') at++
    else if (text[at] === '|') return at
    // a cell goes on in the next line, unless a row begins there
    else if (text[at] === '\n' && (/^\n\s*(?:\||\n|$)/.test(rest) || at === text.length - 1)) return at
    else {
      const skipped = /^(?:\[(?:\\.|[^[\]\\\n])*\]|\{\{(?:\\.|[^\\\n])*?\}\}|\{(code|noformat)(?::[^}\n]*)?\}[\s\S]*?\{\1\}|![^\s!][^!\n]*!)/.exec(rest)?.[0]
      if (skipped) at += skipped.length - 1
    }
  }
  return text.length
}

const SIGNS: Readonly<Record<string, keyof Omit<Look, 'link'>>> = { '*': 'strong', _: 'em', '-': 'struck', '+': 'underlined', '^': 'sup', '~': 'sub', '??': 'em' }
const isWord = (sign: string | undefined): boolean => sign !== undefined && /[\p{L}\p{N}]/u.test(sign)

function inlinesIn(text: string, there: There<string>, outer: Look = {}): Inline[] {
  const all: Inline[] = []
  let words = ''
  const add = (...pieces: Inline[]) => {
    if (words !== '') all.push({ kind: 'text', ...outer, text: meant(words) })
    words = ''
    all.push(...pieces)
  }
  /** Where the next one stands, at this place or behind it. It is looked for again only once the last one is passed. */
  const next = (sign: string) => {
    let there = -1
    return (at: number): number => (there >= at ? there : (there = text.indexOf(sign, at) < 0 ? Infinity : text.indexOf(sign, at)))
  }
  const [bracket, brace, braces, line, unclosed] = [next(']'), next('}'), next('}}'), next('\n'), new Map<string, number>()]
  for (let at = 0; at < text.length;) {
    const rest = text.slice(at)
    const sign = text[at]!
    let found: RegExpExecArray | null
    if (rest.startsWith('\\\\')) {
      add({ kind: 'break' })
      at += /^\\\\ ?\n?/.exec(rest)![0].length
    } else if (sign === '\\' && /^\\[!-/:-@[-`{-~]/.test(rest)) {
      add({ kind: 'text', ...outer, text: rest[1]! })
      at += 2
    } else if (sign === '\n') {
      add({ kind: 'break' })
      at++
    } else if ((sign === '[' && bracket(at) >= line(at)) || (sign === '{' && brace(at) >= line(at))) {
      words += sign
      at++
    } else if (sign === '{' && braces(at) < line(at) && (found = /^\{\{((?:\\.|[^\\\n])+?)\}\}(?!\})/.exec(rest))) {
      add(...inlinesIn(found[1]!, there, outer).map((piece): Inline => (piece.kind === 'text' ? { ...piece, code: true } : piece)))
      at += found[0].length
    } else if ((found = /^\{color(?::[^}\n]*)?\}/.exec(rest))) {
      there.lost.add('colours')
      at += found[0].length
    } else if ((found = /^\[~([^\]\n]+)\]/.exec(rest))) {
      const id = found[1]!.replace(/^accountid:/, '')
      add({ kind: 'mention', id, name: id })
      at += found[0].length
    } else if ((found = /^\[(?:((?:\\.|[^\\\]|\n])*)\|)?([^\]|\n\s][^\]|\n]*)(?:\|[^\]\n]*)?\]/.exec(rest))) {
      const [raw, alias, target = ''] = found
      const link = meant(target.trim())
      if (/^(?:https?:\/\/|mailto:)\S+$/i.test(link)) add(...(alias === undefined || alias.trim() === '' ? [{ kind: 'text' as const, ...outer, text: link.replace(/^mailto:/i, ''), link }] : inlinesIn(alias, there, { ...outer, link })))
      else if (/^[#^]/.test(target) || alias !== undefined) add(there.part(target.startsWith('^') ? `file "${target.slice(1)}"` : `link "${alias?.trim() || target}"`, raw, true))
      else words += raw
      at += raw.length
    } else if (!isWord(text[at - 1]) && (found = /^!([^\s!|][^!|\n]*)(?:\|[^!\n]*)?!/.exec(rest))) {
      add(there.part(`file "${found[1]}"`, found[0], true))
      at += found[0].length
    } else if ((found = ADDRESS.exec(rest)) && !isWord(text[at - 1]) && outer.link === undefined) {
      const address = meant(found[0])
      add({ kind: 'text', ...outer, text: address, link: address })
      at += found[0].length
    } else {
      const phrase = phraseAt(text, at, unclosed)
      if (phrase) {
        add(...inlinesIn(phrase.inside, there, { ...outer, [phrase.look]: true }))
        at = phrase.after
      } else if ((found = /^\{[a-z][\w-]*(?::[^}\n]*)?\}/i.exec(rest))) {
        add(there.part(`macro ${found[0].slice(1, -1).split(':')[0]}`, found[0], true))
        at += found[0].length
      } else {
        words += sign
        at++
      }
    }
  }
  add()
  return joined(all)
}

/** An address in the text. It ends before a sign that is written as its number, and before what ends a sentence. */
const ADDRESS = /^https?:\/\/(?:(?!&#\d+;)[^\s|[\]{}<>"\\])*(?<![.,;:!?)'])/i

/** "*bold*" between two ends of words, or "{*}bold{*}" in the middle of one. `unclosed`: up to where nothing ends a sign, so that nobody looks for it again. */
function phraseAt(text: string, at: number, unclosed: Map<string, number>): { look: keyof Omit<Look, 'link'>; inside: string; after: number } | null {
  const [open, braced, plain] = /^(?:\{([*_+^~-]|\?\?)\}|([*_+^~-]|\?\?))/.exec(text.slice(at, at + 4)) ?? []
  if (open === undefined || at < (unclosed.get(open) ?? 0)) return null
  const sign = (braced ?? plain)!
  const from = at + open.length
  if (braced === undefined && isWord(text[at - 1])) return null
  if (text[from] === undefined || /\s/.test(text[from])) return null
  let to = from
  for (; to < text.length && text[to] !== '\n'; to++) {
    if (text[to] === '\\') {
      to++
      continue
    }
    const code = /^\{\{(?:\\.|[^\\\n])+?\}\}(?!\})/.exec(text.slice(to, to + 2_000))
    if (code) {
      to += code[0].length - 1
      continue
    }
    const address = isWord(text[to - 1]) ? undefined : ADDRESS.exec(text.slice(to, to + 2_000))?.[0]
    if (address) to += address.endsWith(sign) ? address.length - sign.length : address.length
    const isBraced = text.startsWith(`{${sign}}`, to)
    if (to > from && isBraced) return { look: SIGNS[sign]!, inside: text.slice(from, to), after: to + sign.length + 2 }
    if (braced === undefined && to > from && text.startsWith(sign, to) && !/\s/.test(text[to - 1]!) && text[to - 1] !== '{' && !isWord(text[to + sign.length])) return { look: SIGNS[sign]!, inside: text.slice(from, to), after: to + sign.length }
  }
  unclosed.set(open, to)
  return null
}

// ── To Jira ───────────────────────────────────────────────────────────────

/** `parts`: those of the text that this one takes the place of. */
export const writeWiki = (blocks: readonly Block[], parts?: Parts<string>): string => new Writer(parts).blocks(blocks)

const LOOKS = [['strong', '*'], ['em', '_'], ['struck', '-'], ['underlined', '+'], ['sup', '^'], ['sub', '~']] as const

class Writer {
  private readonly parts: Parts<string> | undefined
  constructor(parts: Parts<string> | undefined) {
    this.parts = parts
  }

  blocks(blocks: readonly Block[], isQuoted = false): string {
    return blocks.map((block) => this.block(block, isQuoted)).filter((text) => text !== '').join('\n\n')
  }

  private block(block: Block, isQuoted: boolean): string {
    switch (block.kind) {
      case 'paragraph': return this.line(block.inside, '\n')
      case 'heading': {
        const words = this.line(block.inside, ' ')
        return words === '' ? '' : `h${block.level}. ${words}`
      }
      case 'code': {
        const name = block.text.includes('{code}') ? 'noformat' : 'code'
        const text = block.text.replaceAll(`{${name}}`, `{${name[0]}\u200b${name.slice(1)}}`)
        return `{${name}${name === 'code' && /^[\w+#.-]+$/.test(block.language ?? '') ? `:${block.language}` : ''}}\n${text}\n{${name}}`
      }
      // one in the other is more than the markup knows
      case 'quote': return isQuoted ? this.blocks(block.blocks, true) : `{quote}\n${this.blocks(block.blocks, true)}\n{quote}`
      case 'list': return this.list(block, '')
      case 'table': return this.table(block)
      case 'line': return '----'
      case 'part': return rawOf(this.parts, block).raw
    }
  }

  private list({ isNumbered, items }: Extract<Block, { kind: 'list' }>, above: string): string {
    const signs = `${above}${isNumbered ? '#' : '*'}`
    return items.map(({ blocks, done }) => {
      const lists = blocks.filter((block): block is Extract<Block, { kind: 'list' }> => block.kind === 'list')
      const words = blocks.filter(({ kind }) => kind !== 'list').map((block) => {
        // an entry ends at an empty line, and only a code and lines of words fit in
        if (block.kind === 'code') return this.block(block, true)
        const inside = block.kind === 'heading' ? inBold(block.inside) : block.kind === 'part' ? [block] : inlineOf([block])
        return this.line(inside, '\n')
      }).filter((text) => text !== '').join('\n')
      return [`${signs} ${done === null ? '' : done ? '☑ ' : '☐ '}${words === '' ? '\u00a0' : words.startsWith('{') && done === null ? `\u00a0\n${words}` : words}`, ...lists.map((list) => this.list(list, signs))].join('\n')
    }).join('\n')
  }

  private table({ head, rows }: Extract<Block, { kind: 'table' }>): string {
    const width = Math.max(1, head?.length ?? 0, ...rows.map((row) => row.length))
    const line = (cells: readonly Inline[][], between: string) => `${between}${Array.from({ length: width }, (_, at) => this.line(cells[at] ?? [], '\\\\ ') || '\u00a0').join(between)}${between}`
    return [...(head ? [line(head, '||')] : []), ...rows.map((row) => line(row, '|'))].join('\n')
  }

  private line(inside: readonly Inline[], newLine: string): string {
    let text = ''
    const put = (more: string) => { text += more }
    const pieces = joined(inside)
    pieces.forEach((piece, index) => {
      if (piece.kind === 'break') put(newLine)
      else if (piece.kind === 'mention') put(`[~${piece.id}]`)
      else if (piece.kind === 'part') put(rawOf(this.parts, piece).raw)
      else put(this.words(piece, text, index === 0 || pieces[index - 1]!.kind === 'break', pieces[index + 1]))
    })
    return text.trimEnd()
  }

  private words(piece: Extract<Inline, { kind: 'text' }>, before: string, isStart: boolean, next: Inline | undefined): string {
    const { code, link } = piece
    const signs = LOOKS.filter(([name]) => piece[name] && !(code && name !== 'strong' && name !== 'em')).map(([, sign]) => sign)
    if (piece.text.trim() === '' && !code) return link === undefined ? piece.text : `[${piece.text}|${addressText(link)}]`
    // no room may stand between a sign and its first and last letter
    const words = signs.length > 0 ? piece.text.trim() : piece.text
    const left = signs.length > 0 ? /^\s*/.exec(piece.text)![0] : ''
    const right = piece.text.slice(left.length + words.length)
    const isBare = link !== undefined && !code && (words === link || `mailto:${words}` === link) && signs.length === 0
    let text = escaped(words, isStart && signs.length === 0 && !code && link === undefined && left === '', code !== true && link === undefined)
    if (code) text = `{{${text === '' ? '\u00a0' : text}}}`
    if (link !== undefined) text = isBare ? `[${addressText(link)}]` : `[${text}|${addressText(link)}]`
    if (signs.length === 0) return text
    // in the middle of a word the signs stand in braces
    const isInside = isWord([...`${before}${left}`].at(-1)) || isWord((right || (next?.kind === 'text' ? next.text : '')).at(0)) || !isWord([...words].at(0)) || !isWord([...words].at(-1)) || words.includes('://') || signs.length > 1 || code === true || link !== undefined || next?.kind === 'text'
    const wrap = (sign: string) => (isInside ? `{${sign}}` : sign)
    return `${left}${signs.map(wrap).join('')}${text}${signs.toReversed().map(wrap).join('')}${right}`
  }
}

/** Every sign that could mean something in the markup, where it could. */
function escaped(text: string, isStart: boolean, hasAddresses: boolean): string {
  const signs = text.replace(/[\\{}[\]*_+^~|!?&#-]/g, (sign, at: number) => {
    const [left, right] = [text[at - 1], text[at + 1]]
    switch (sign) {
      case '\\': return right !== undefined && /[\p{L}\p{N}\s]/u.test(right) ? sign : '&#92;'
      case '&': return /^&(?:\w+|#\d+);/.test(text.slice(at)) ? '&amp;' : sign
      case '#': return at === 0 && isStart ? '\\#' : sign
      case '?': return left === '?' || right === '?' || right === undefined ? '\\?' : sign
      case '-':
      case '+':
      case '^':
      case '~':
      case '_':
      case '*': return isWord(left) && isWord(right) ? sign : left !== undefined && right !== undefined && /\s/.test(left) && /\s/.test(right) ? sign : `\\${sign}`
      default: return `\\${sign}`
    }
  })
  // an address in a text is a link, and what stands in it stays as it is
  const line = hasAddresses ? signs.replace(/(?<![\p{L}\p{N}])https?:\/\/(?:\\[*_+^~?&#-]|[^\s|[\]{}<>"\\])+/giu, (address) => address.replaceAll('\\', '')) : signs
  return isStart ? line.replace(/^(\s*(?:h[1-6]|bq))\.(?=\s)/, '$1&#46;') : line
}
const addressText = (link: string): string => link.replace(/[\s|[\]{}]/g, encodeURIComponent)
