/** Markdown, as GitHub reads it in a comment, becomes the tree: a new line in it is a new line. */
import type { Token, Tokens } from 'marked'
import { asMeant } from '../file-templates/as-meant.ts'
import { Footnotes } from '../file-templates/footnotes.ts'
import { FreeTokenizer, isBrokenByProgram, type OwnToken } from '../file-templates/free-text.ts'
import type { Letters } from '../file-templates/markdown.ts'
import { attributeOfTag, codeInHtml, markdownOfHtml, pairsOfTags, saysTag, type TagSays, withoutEntities } from '../file-templates/html-words.ts'
import { CarefulLexer, CarefulTokenizer } from './careful-lexer.ts'
import { type Block, type Has, type Inline, inlineOf, joined, littleAsLetters, type ListItem, type Look, lookOf, PART, plainOf, SEPARATOR, type Tone, TONES } from './tree.ts'

/** Marked reads HTML entities as text too, and gives some of them back as they were written. */
const NAMED: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' }
const meant = (text: string): string =>
  text.replace(/&(?:(amp|lt|gt|quot|apos|nbsp)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g, (all, name?: string, decimal?: string, hex?: string) => {
    if (name !== undefined) return NAMED[name]!
    const code = decimal === undefined ? Number.parseInt(hex!, 16) : Number(decimal)
    return code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0 ? '\ufffd' : String.fromCodePoint(code) || all
  })
/** Signs that no form can hold: XML forbids them, and nobody sees them. */
const withoutControls = (text: string): string => text.replace(/[\ue000\ue001\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')

/** A paragraph with more signs for bold and italic, or with more links that nothing closes, is a drawing or an attack, and takes marked seconds. It stays as typed. */
const MOST_SIGNS = 400
/** Of bold and italic at once: each of them is tried with each other. */
const MOST_BOTH = 200
const hasTooMany = (text: string): boolean =>
  (text.match(/[*_~]+/g)?.length ?? 0) > MOST_SIGNS || (text.match(/[*_]{3,}/g)?.length ?? 0) > MOST_BOTH || /[*_~]{400}/.test(text) || text.split('](').slice(1).filter((behind) => !behind.includes(')')).length > MOST_SIGNS

export const treeOf = (markdown: string, has: Has = {}): Block[] => blocksIn(clean(markdown), has, null)

/** `joinsLines`: a program broke the lines of a paragraph, because each has room for so many letters. Then they are one. */
export interface Meant { joinsLines?: boolean }
interface Free extends Meant {
  notes: Footnotes
  /** What was HTML is read only once. */
  isInHtml: boolean
}
/**
 * What a model has written without looking at the rules: formulas, footnotes, tags, `•` before the items of a list, a table without the line under its heads,
 * and `2*3*4`. Whatever `markdownOf` has written is the same tree for both of them, so nothing that somebody typed in a text over there becomes a sign.
 */
export function meantTree(markdown: string, has: Has = {}, how: Meant = {}): Block[] {
  const notes = new Footnotes(asMeant(clean(markdown)))
  const free: Free = { ...how, notes, isInHtml: false }
  const blocks = blocksIn(notes.text, has, free)
  const said = notes.all.map(({ number, text }): Block => ({
    kind: 'paragraph', inside: joined([{ kind: 'text', text: String(number), sup: true }, { kind: 'text', text: ' ' }, ...inlineOf(blocksIn(text, has, free))]),
  }))
  const all: Block[] = said.length === 0 ? blocks : [...blocks, { kind: 'line' }, ...said]
  return has.littleAsLetters ? littleAsLetters(all) : all
}

const clean = (markdown: string): string => withoutControls(markdown).replace(/\r\n?/g, '\n')
function blocksIn(text: string, has: Has, free: Free | null): Block[] {
  const lexer = new CarefulLexer(free ? new FreeTokenizer() : new CarefulTokenizer())
  lexer.blockTokens(text, lexer.tokens)
  const codes: string[] = []
  for (const { src, tokens } of lexer.inlineQueue) {
    const kept = withoutCodes(free?.joinsLines && isBrokenByProgram(src) ? src.replace(/\s*\n\s*/g, ' ') : src, codes, free !== null)
    if (hasTooMany(kept)) tokens.push({ type: 'text', raw: kept, text: kept })
    else lexer.inlineTokens(kept, tokens)
  }
  return new Reader(codes, has, free).blocks(lexer.tokens)
}

/** Two letters that no language has. Between them stands the number of a code, so that marked does not take a "*" or a "\\" in it for a sign. */
const [CODE_FROM, CODE_TO] = ['\ue000', '\ue001']
const CODE_OR_PART = new RegExp(`\\\\[\\s\\S]|\`+|${PART.source}`, 'g')
const CODE = /\ue000(\d+)\ue001/g

/** `withParts`: the names of parts stand for something else too, so that `x^2` in one is no sign. */
function withoutCodes(src: string, codes: string[], withParts: boolean): string {
  let text = ''
  let at = 0
  /** Runs of so many signs that nothing closes. */
  const open = new Set<number>()
  for (const { 0: found, index } of src.matchAll(withParts ? CODE_OR_PART : /\\[\s\S]|`+/g)) {
    if (index < at || found.startsWith('\\')) continue
    if (found.startsWith('[')) {
      // its brackets stay: what stands beside them decides whether "**" is a sign
      text += `${src.slice(at, index)}[${CODE_FROM}${codes.push(found.slice(1, -1)) - 1}${CODE_TO}]`
      at = index + found.length
      continue
    }
    if (open.has(found.length)) continue
    const from = index + found.length
    const end = new RegExp(`(?<!\`)${found}(?!\`)`, 'g')
    end.lastIndex = from
    const to = end.exec(src)?.index
    if (to === undefined) {
      open.add(found.length)
      continue
    }
    const inside = src.slice(from, to).replaceAll('\n', ' ')
    text += `${src.slice(at, index)}\`${CODE_FROM}${codes.push(/^ .* $/.test(inside) && inside.trim() !== '' ? inside.slice(1, -1) : inside) - 1}${CODE_TO}\``
    at = to + found.length
  }
  return text + src.slice(at)
}

class Reader {
  private readonly codes: readonly string[]
  private readonly has: Has
  private readonly free: Free | null
  constructor(codes: readonly string[], has: Has, free: Free | null) {
    this.codes = codes
    this.has = has
    this.free = free
  }

  /** With the codes back in their places. */
  private said(text: string): string {
    return text.replace(CODE, (_, number: string) => this.codes[Number(number)]!)
  }
  /** With the letters for which others stand, such as "&amp;". */
  private meant(text: string): string {
    return this.said((this.free ? withoutEntities : meant)(text))
  }

  /** What stands between `<details>` and `</details>` is one part that opens. One that nothing closes is what somebody typed. */
  blocks(tokens: readonly Token[]): Block[] {
    const all: Block[] = []
    const folds = this.has.boxes ? foldsIn(tokens) : null
    for (let at = 0; at < tokens.length; at++) {
      const fold = folds?.get(at)
      if (!fold) {
        for (const block of this.block(tokens[at]!)) all.push(block)
        continue
      }
      all.push({ kind: 'quote', box: { kind: 'fold', title: this.meant(fold.title).trim() }, blocks: this.blocks(tokens.slice(at + 1, fold.end)) })
      at = fold.end
    }
    return all
  }

  private block(token: Token): Block[] {
    switch (token.type) {
      case 'space':
      case 'checkbox': return []
      // "[Note]: please call" is no address for a link, but what somebody says
      case 'def': return isAddress((token as Tokens.Def).href) ? [] : paragraphOf(partsIn(this.meant(token.raw), {}))
      case 'heading': return [{ kind: 'heading', level: (token as Tokens.Heading).depth as 1, inside: withoutBreaks(this.inlines(token.tokens!)) }]
      case 'code': {
        const { text, lang } = token as Tokens.Code
        const language = meant(lang ?? '').trim().split(/\s/)[0]!
        return [{ kind: 'code', text, language: language === '' ? null : language }]
      }
      case 'blockquote': {
        const { tokens } = token as Tokens.Blockquote
        const typed = tokens[0]?.raw ?? ''
        return [this.free ? freeQuote(this.blocks(tokens), typed, this.has) : quoteOf(this.blocks(tokens), this.has.boxes ? typed : '')]
      }
      case 'hr': return [{ kind: 'line' }]
      case 'table': {
        const { header, rows, align } = token as Tokens.Table
        const cells = (row: Tokens.TableCell[]) => row.map((cell) => joined(this.inlines(cell.tokens)))
        const head = cells(header)
        return [{ kind: 'table', sides: align, head: head.every((cell) => cell.length === 0) ? null : head, rows: rows.map(cells) }]
      }
      case 'list': {
        const { items, ordered, start } = token as Tokens.List
        return [{ kind: 'list', isNumbered: ordered, from: ordered ? Number(start) : 1, items: items.map((item) => this.item(item)) }]
      }
      case 'html': return this.html((token as Tokens.HTML).text)
      default: return paragraphOf(this.inlines('tokens' in token && token.tokens ? token.tokens : [token]))
    }
  }

  /** A line that begins with a tag stays as it was typed, if nobody meant something else. */
  private html(typed: string): Block[] {
    const { free } = this
    if (free) {
      const code = codeInHtml(typed)
      if (code !== null) return [{ kind: 'code', text: code, language: null }]
      const markdown = free.isInHtml ? null : markdownOfHtml(typed)
      if (markdown !== null) return blocksIn(markdown, this.has, { ...free, isInHtml: true })
    }
    return paragraphOf(free ? this.inlines([{ type: 'html', raw: typed.trimEnd(), text: typed.trimEnd() }]) : inLines(typed.replace(/\n+$/, ''), {}))
  }

  private item({ tokens, task, checked }: Tokens.ListItem): ListItem {
    const blocks = this.blocks(tokens)
    const first = blocks[0]?.kind === 'paragraph' ? blocks[0].inside[0] : undefined
    // marked forgets the box in the words of some entries that hold more than a paragraph
    if (task && first?.kind === 'text') first.text = first.text.replace(/^\[[ xX]\] +/, '')
    return { blocks, done: task ? checked === true : null }
  }

  private inlines(tokens: readonly Token[], outer: Look = {}): Inline[] {
    let look = outer
    const tags = this.free && tokens.map((token) => (token.type === 'html' ? saysTag(token.raw) : null))
    const pairs = tags && pairsOfTags(tags)
    /** Where the last tag that closes something stands. */
    const ends = new Map(this.free ? [] : tokens.flatMap((token, at) => (token.type === 'html' ? [[(token as Tokens.HTML).text.toLowerCase(), at] as const] : [])))
    /** How letters look outside of the tags that are open. */
    const outside: Look[] = []
    return tokens.flatMap((token, index): Inline[] => {
      const tag = tags?.[index]
      if (tag?.is === 'begin' && pairs!.has(index)) {
        outside.push(look)
        look = { ...look, ...lookOfTag(tag), ...(tag.name === 'a' && this.leadsTo(attributeOfTag(token.raw, 'href') ?? '')) }
        return []
      }
      if (tag?.is === 'end' && pairs!.has(index)) {
        look = outside.pop()!
        return []
      }
      if (tag?.is === 'picture') return this.link({ type: 'image', raw: token.raw, href: attributeOfTag(token.raw, 'src') ?? '', text: attributeOfTag(token.raw, 'alt') ?? '', title: null, tokens: [] }, look)
      const inside = 'tokens' in token && token.tokens ? token.tokens : null
      switch (token.type) {
        case 'strong': return this.inlines(inside!, { ...look, strong: true })
        case 'em': return this.inlines(inside!, { ...look, em: true })
        case 'del': return this.inlines(inside!, { ...look, struck: true })
        case 'codespan': return [{ kind: 'text', ...look, code: true, text: this.said((token as Tokens.Codespan).text) }]
        case 'br': return [{ kind: 'break' }]
        case 'link':
        case 'image': return this.link(token as Tokens.Link | Tokens.Image, look)
        case 'html': {
          const { text } = token as Tokens.HTML
          if (tag?.is === 'break' || /^<br\s*\/?>$/i.test(text)) return [{ kind: 'break' }]
          if (tag?.is === 'nothing' || text === SEPARATOR) return []
          if (this.free) return inLines(this.said(text), look)
          const [, end, name = ''] = /^<(\/?)(\w+)>$/.exec(text) ?? []
          const called = TAGS[name.toLowerCase()]
          if (called !== undefined && end === '' && (ends.get(`</${name.toLowerCase()}>`) ?? 0) > index) {
            look = { ...look, [called]: true }
            return []
          }
          if (called !== undefined && end === '/' && look[called] && !outer[called]) {
            const { [called]: _, ...rest } = look
            look = rest
            return []
          }
          return inLines(this.said(text), look)
        }
        case 'escape': return [{ kind: 'text', ...look, text: (token as Tokens.Escape).text }]
        case 'words': return (token as unknown as OwnToken).words.flatMap(({ text, ...letters }) => inLines(this.said(text), { ...look, ...lookOfLetters(letters) }))
        default: return inside ? this.inlines(inside, look) : this.words(this.meant('text' in token && typeof token.text === 'string' ? token.text : token.raw), look)
      }
    })
  }

  /** Words with the numbers of the footnotes that the text has. */
  private words(text: string, look: Look): Inline[] {
    const all: Inline[] = []
    let at = 0
    for (const { 0: raw, 1: name, index } of this.free ? text.matchAll(/\[\^([^\]\s]{1,60})\]/g) : []) {
      const number = this.free!.notes.numberOf(name!)
      if (number === null) continue
      // two of them beside each other would be one number
      if (index === at && at > 0) all.push({ kind: 'text', ...look, text: '\u202f' })
      else all.push(...partsIn(text.slice(at, index), look))
      all.push({ kind: 'text', ...look, text: String(number), sup: true })
      at = index + raw.length
    }
    return [...all, ...partsIn(text.slice(at), look)]
  }

  private leadsTo(href: string): Look {
    const link = this.meant(href).trim()
    return isAddress(link) ? { link } : {}
  }

  private link(token: Tokens.Link | Tokens.Image, look: Look): Inline[] {
    const href = this.meant(token.href).trim()
    if (token.type === 'image' && this.has.pictures) return [{ kind: 'text', ...lookOf(look), text: this.meant(token.text).trim(), picture: isAddress(href) ? href : unescaped(href) }]
    if (token.type === 'image') {
      const words = this.meant(token.text).trim() || href
      return [{ kind: 'text', ...lookOf(look), text: words, ...(isAddress(href) && look.link === undefined && { link: href }) }]
    }
    const { tokens, text } = token as Tokens.Link
    const id = MENTION.exec(href)?.[1]
    if (id !== undefined) return [{ kind: 'mention', id: unescaped(id), name: plainOf(this.inlines(tokens)).replace(/^@/, '') || unescaped(id) }]
    if (isAddress(href)) return this.inlines(tokens, { ...look, link: href })
    const words = this.inlines(tokens, look)
    return href === '' || this.meant(text).trim() === href ? words : [...words, { kind: 'text', ...look, text: ` (${href})` }]
  }
}

function paragraphOf(pieces: readonly Inline[]): Block[] {
  const inside = joined(pieces)
  if (inside.length === 0) return []
  return [inside.length === 1 && inside[0]!.kind === 'part' ? inside[0] : { kind: 'paragraph', inside }]
}
const withoutBreaks = (inside: readonly Inline[]): Inline[] => joined(inside.map((piece) => (piece.kind === 'break' ? { kind: 'text', text: ' ' } : piece)))

/** `[!NOTE] Title` in the first line of a quote makes a box of it. `typed`: that line as it is typed, because "\\[!NOTE]" is a word like others. */
function quoteOf(blocks: Block[], typed: string): Block {
  const tone = NOTICE.exec(typed)?.[1]!.toLowerCase() as Tone | undefined
  const first = blocks[0]
  if (tone === undefined || first?.kind !== 'paragraph') return { kind: 'quote', blocks }
  const end = first.inside.findIndex((piece) => piece.kind === 'break')
  const line = end === -1 ? first.inside : first.inside.slice(0, end)
  const inside = end === -1 ? [] : joined(first.inside.slice(end + 1))
  return { kind: 'quote', box: { kind: 'notice', tone, title: plainOf(line).replace(NOTICE, '').trim() || null }, blocks: [...(inside.length === 0 ? [] : [{ kind: 'paragraph' as const, inside }]), ...blocks.slice(1)] }
}
/** What a model calls them beside the five names. */
const CALLED: Readonly<Record<string, Tone>> = { hint: 'tip', success: 'tip', danger: 'caution', error: 'caution', attention: 'warning' }
/** For a system without such boxes, the sign says it in every language. */
const SIGN: Readonly<Record<Tone, string>> = { note: 'ℹ', tip: '💡', important: '❗', warning: '⚠', caution: '⛔' }
function freeQuote(blocks: Block[], typed: string, has: Has): Block {
  const [line, name] = /^\[!([a-z]{2,12})\][+-]?[ \t]*/i.exec(typed) ?? []
  const first = blocks[0]
  if (line === undefined || first?.kind !== 'paragraph' || first.inside[0]?.kind !== 'text') return { kind: 'quote', blocks }
  const called = name!.toLowerCase() as Tone
  const tone = TONES.includes(called) ? called : (CALLED[called] ?? 'note')
  const words = joined([{ ...first.inside[0], text: first.inside[0].text.slice(line.trimEnd().length).trimStart() }, ...first.inside.slice(1)])
  const rest = words.length === 0 ? blocks.slice(1) : [{ ...first, inside: words }, ...blocks.slice(1)]
  if (has.boxes) return quoteOf([{ ...first, inside: [{ kind: 'text', text: `[!${tone}] ` }, ...(first.inside[1]?.kind === 'break' && words[0] !== first.inside[1] && first.inside[0].text.trim() === line.trim() ? [{ kind: 'break' as const }] : []), ...words] }, ...blocks.slice(1)], `[!${tone}]`)
  const begin = rest[0]
  const sign: Inline = { kind: 'text', text: `${SIGN[tone]} ` }
  return { kind: 'quote', blocks: begin?.kind === 'paragraph' ? [{ ...begin, inside: joined([sign, ...begin.inside]) }, ...rest.slice(1)] : [{ kind: 'paragraph', inside: [{ kind: 'text', text: SIGN[tone] }] }, ...rest] }
}
const NOTICE = new RegExp(`^\\[!(${TONES.join('|')})\\][ \\t]*`, 'i')
const FOLD = /^\s*<details>\s*<summary>([^]*?)<\/summary>\s*$/i
const foldTitle = (token: Token): string | null => (token.type === 'html' ? (FOLD.exec((token as Tokens.HTML).text)?.[1] ?? null) : null)
/** More of them inside each other than this are a mistake or an attack. */
const MOST_FOLDS = 20
/** Where each part begins that opens, and where it ends. */
function foldsIn(tokens: readonly Token[]): Map<number, { title: string; end: number }> {
  const all = new Map<number, { title: string; end: number }>()
  const open: Array<{ at: number; title: string }> = []
  tokens.forEach((token, at) => {
    const title = foldTitle(token)
    if (title !== null) open.push({ at, title })
    else if (token.type === 'html' && /^\s*<\/details>\s*$/i.test((token as Tokens.HTML).text)) {
      const from = open.pop()
      if (from && open.length < MOST_FOLDS) all.set(from.at, { title: from.title, end: at })
    }
  })
  return all
}

const MENTION = /^mention:([^\s]{1,400})$/
/** The only places to which a link of a text may lead. Another one, such as "javascript:", stays as words. */
export const isAddress = (href: string): boolean => /^(?:https?:\/\/[^\s]|mailto:[^\s])/i.test(href)
/** The few tags that say what Markdown cannot. Every other one is a text, and stands there as it was typed. */
const lookOfLetters = ({ bold, italic, struck, underlined, code, up, down }: Letters): Look =>
  lookOf({ ...(bold && { strong: true }), ...(italic && { em: true }), ...(struck && { struck: true }), ...(underlined && { underlined: true }), ...(code && { code: true }), ...(up && { sup: true }), ...(down && { sub: true }) })
const lookOfTag = (tag: TagSays): Look => ('letters' in tag ? lookOfLetters(tag.letters) : {})
const TAGS: Readonly<Record<string, 'underlined' | 'sub' | 'sup'>> = { u: 'underlined', sub: 'sub', sup: 'sup' }

function unescaped(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** The names of parts in a text, and what stands between them. */
function partsIn(text: string, look: Look): Inline[] {
  const all: Inline[] = []
  let at = 0
  for (const found of text.matchAll(PART)) {
    all.push(...inLines(text.slice(at, found.index), look), { kind: 'part', what: found[1]!, id: found[2]! })
    at = found.index + found[0].length
  }
  return [...all, ...inLines(text.slice(at), look)]
}
const inLines = (text: string, look: Look): Inline[] => text.split(/(?:(?<![ \t])[ \t]+)?\n[ \t]*/).flatMap((line, index): Inline[] => [...(index > 0 ? [{ kind: 'break' as const }] : []), ...(line === '' ? [] : [{ kind: 'text' as const, ...look, text: line }])])
