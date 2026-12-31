/** Markdown, as GitHub reads it in a comment, becomes the tree: a new line in it is a new line. */
import { Lexer, type Token, type Tokens } from 'marked'
import { type Block, type Has, type Inline, joined, type ListItem, type Look, lookOf, PART, plainOf, SEPARATOR, type Tone, TONES } from './tree.ts'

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

/** A paragraph with more signs for bold and italic than this is a drawing or an attack, and takes marked seconds. It stays as it was typed. */
const MOST_SIGNS = 400

export function treeOf(markdown: string, has: Has = {}): Block[] {
  const lexer = new Lexer({ gfm: true })
  lexer.blockTokens(withoutControls(markdown).replace(/\r\n?/g, '\n'), lexer.tokens)
  const codes: string[] = []
  for (const { src, tokens } of lexer.inlineQueue) {
    const kept = withoutCodes(src, codes)
    if ((kept.match(/[*_~]+/g)?.length ?? 0) > MOST_SIGNS) tokens.push({ type: 'text', raw: kept, text: kept })
    else lexer.inlineTokens(kept, tokens)
  }
  return new Reader(codes, has).blocks(lexer.tokens)
}

/** Two letters that no language has. Between them stands the number of a code, so that marked does not take a "*" or a "\\" in it for a sign. */
const [CODE_FROM, CODE_TO] = ['\ue000', '\ue001']
const CODE = /\ue000(\d+)\ue001/g

function withoutCodes(src: string, codes: string[]): string {
  let text = ''
  let at = 0
  /** Runs of so many signs that nothing closes. */
  const open = new Set<number>()
  for (const { 0: found, index } of src.matchAll(/\\[\s\S]|`+/g)) {
    if (index < at || found.startsWith('\\') || open.has(found.length)) continue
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
  constructor(codes: readonly string[], has: Has) {
    this.codes = codes
    this.has = has
  }

  /** With the codes back in their places. */
  private said(text: string): string {
    return text.replace(CODE, (_, number: string) => this.codes[Number(number)]!)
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
      all.push({ kind: 'quote', box: { kind: 'fold', title: this.said(meant(fold.title)).trim() }, blocks: this.blocks(tokens.slice(at + 1, fold.end)) })
      at = fold.end
    }
    return all
  }

  private block(token: Token): Block[] {
    switch (token.type) {
      case 'space':
      case 'checkbox': return []
      // "[Note]: please call" is no address for a link, but what somebody says
      case 'def': return isAddress((token as Tokens.Def).href) ? [] : paragraphOf(partsIn(this.said(meant(token.raw)), {}))
      case 'heading': return [{ kind: 'heading', level: (token as Tokens.Heading).depth as 1, inside: withoutBreaks(this.inlines(token.tokens!)) }]
      case 'code': {
        const { text, lang } = token as Tokens.Code
        const language = meant(lang ?? '').trim().split(/\s/)[0]!
        return [{ kind: 'code', text, language: language === '' ? null : language }]
      }
      case 'blockquote': {
        const { tokens } = token as Tokens.Blockquote
        return [quoteOf(this.blocks(tokens), this.has.boxes ? (tokens[0]?.raw ?? '') : '')]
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
      // a line that begins with a tag stays as it was typed
      case 'html': return paragraphOf(inLines((token as Tokens.HTML).text.replace(/\n+$/, ''), {}))
      default: return paragraphOf(this.inlines('tokens' in token && token.tokens ? token.tokens : [token]))
    }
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
    return tokens.flatMap((token, index): Inline[] => {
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
          if (/^<br\s*\/?>$/i.test(text)) return [{ kind: 'break' }]
          if (text === SEPARATOR) return []
          const [, end, name = ''] = /^<(\/?)(\w+)>$/.exec(text) ?? []
          const tag = TAGS[name.toLowerCase()]
          if (tag !== undefined && end === '' && tokens.slice(index + 1).some((one) => one.type === 'html' && (one as Tokens.HTML).text.toLowerCase() === `</${name.toLowerCase()}>`)) {
            look = { ...look, [tag]: true }
            return []
          }
          if (tag !== undefined && end === '/' && look[tag] && !outer[tag]) {
            const { [tag]: _, ...rest } = look
            look = rest
            return []
          }
          return inLines(this.said(text), look)
        }
        case 'escape': return [{ kind: 'text', ...look, text: (token as Tokens.Escape).text }]
        default: return inside ? this.inlines(inside, look) : partsIn(this.said(meant('text' in token && typeof token.text === 'string' ? token.text : token.raw)), look)
      }
    })
  }

  private link(token: Tokens.Link | Tokens.Image, look: Look): Inline[] {
    const href = this.said(meant(token.href)).trim()
    if (token.type === 'image' && this.has.pictures) return [{ kind: 'text', ...lookOf(look), text: this.said(meant(token.text)).trim(), picture: isAddress(href) ? href : unescaped(href) }]
    if (token.type === 'image') {
      const words = this.said(meant(token.text)).trim() || href
      return [{ kind: 'text', ...lookOf(look), text: words, ...(isAddress(href) && look.link === undefined && { link: href }) }]
    }
    const { tokens, text } = token as Tokens.Link
    const id = MENTION.exec(href)?.[1]
    if (id !== undefined) return [{ kind: 'mention', id: unescaped(id), name: plainOf(this.inlines(tokens)).replace(/^@/, '') || unescaped(id) }]
    if (isAddress(href)) return this.inlines(tokens, { ...look, link: href })
    const words = this.inlines(tokens, look)
    return href === '' || this.said(meant(text)).trim() === href ? words : [...words, { kind: 'text', ...look, text: ` (${href})` }]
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
