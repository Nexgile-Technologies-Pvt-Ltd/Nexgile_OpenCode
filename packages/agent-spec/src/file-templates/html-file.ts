/**
 * A template of HTML with places (BLD-5). It is made harmless first (../html), then read into tags, texts and marks, and written with the values: each value
 * as the text of its element or of its attribute, whatever is in it. What comes out goes through the same list once more, so that no value can bring in what a
 * template cannot.
 */
import { Parser } from 'htmlparser2'
import { cleanHtml, type CleanedPage, escapedText, escapedValue, type Script, type TakenOut } from '../html/index.ts'
import type { HtmlRules, Level, Writing } from './data.ts'
import { type Hand, Room, writePieces } from './fill.ts'
import { blocksInHtml, finished, caught, Pictures, rulesOfFile, wordsInHtml, type WrittenPage } from './html-page.ts'
import { blocksOf, plainLines, runsLeft, type Block } from './markdown.ts'
import { type Mark, marksIn, sayMark } from './marks.ts'
import { type MarkAt, pairsOf, type PairOfMarks, type Piece, Problems, shortly, type TemplateProblem } from './pieces.ts'

/** What a value has to be at its place. */
export type InHtml =
  /** Between tags. `keepsLines`: in `pre`, where a new line is one. */
  | { as: 'text'; keepsLines: boolean; blocks: null }
  /** The same where a text of a model has room for headings, lists and tables. The tag is that of a paragraph around the place, which is written for each paragraph. */
  | { as: 'text'; keepsLines: false; blocks: string }
  /** An attribute, the title of the page, or the words of a drawing. */
  | { as: 'words' }
  /** `isFirst`: nothing stands before it, so the value is the address. `isHost`: it stands where the name of a server belongs. */
  | { as: 'address'; isFirst: boolean; isHost: boolean }
  | { as: 'picture' }

type Token =
  | { is: 'text'; text: string; in: number }
  | { is: 'mark'; mark: Mark; in: number }
  | { is: 'open'; name: string; attributes: Array<[string, string]>; in: number; end: number }
  | { is: 'close'; name: string; in: number }

export interface HtmlTemplate {
  pieces: Array<Piece<InHtml>>
  title: Array<Piece<InHtml>>
  page: CleanedPage
  scripts: ReadonlySet<string>
}

const keyOf = (script: Script): string => ('text' in script ? script.text : `${script.attribute}=${script.value}`)
/** An address with places in it is looked at when their values are there. What begins like a script is one, whatever comes behind it. */
const PLACE = /\{\{[^{}]*\}\}/
const isOpen = (address: string): boolean => PLACE.test(address) && !/^(?:javascript|vbscript|data):/i.test(address.replace(/[\s\u0000-\u0020]/g, ''))

/** What of a template stays, and what is taken out before anybody fills it. */
export function cleanTemplate(source: string, rules: HtmlRules): { page: CleanedPage; scripts: ReadonlySet<string> } {
  const files = rulesOfFile(rules)
  const scripts = new Set<string>()
  const page = cleanHtml(source, {
    wordsForPictures: true,
    link: (address) => (isOpen(address) ? address : files.link!(address)),
    picture: (address) => (isOpen(address) ? address : files.picture!(address)),
    ...(rules.scripts && { script: (script) => { scripts.add(keyOf(script)); return true } }),
  })
  return { page, scripts }
}

/** Reads what is clean already. It has no comments, and all of its tags are closed. */
function tokensOf(html: string): Token[] {
  const tokens: Token[] = []
  const open: number[] = []
  let [text, isScript] = ['', false]
  const flush = (): void => {
    if (text === '') return
    const inside = open.at(-1) ?? -1
    let at = 0
    for (const mark of isScript ? [] : marksIn(text).marks) {
      if (mark.from > at) tokens.push({ is: 'text', text: text.slice(at, mark.from), in: inside })
      tokens.push({ is: 'mark', mark, in: inside })
      at = mark.to
    }
    if (at < text.length) tokens.push({ is: 'text', text: text.slice(at), in: inside })
    text = ''
  }
  const parser = new Parser({
    onopentag(name, attributes) {
      flush()
      isScript = name === 'script'
      open.push(tokens.push({ is: 'open', name, attributes: Object.entries(attributes), in: open.at(-1) ?? -1, end: -1 }) - 1)
    },
    ontext: (part) => void (text += part),
    onclosetag(name) {
      flush()
      isScript = false
      const at = open.pop()!
      const begun = tokens[at] as Extract<Token, { is: 'open' }>
      begun.end = tokens.push({ is: 'close', name, in: begun.in }) - 1
    },
  }, { lowerCaseTags: false, lowerCaseAttributeNames: false, decodeEntities: true, recognizeSelfClosing: true })
  parser.end(html)
  flush()
  return tokens
}

const EMPTY = new Set(['br', 'hr', 'wbr', 'img', 'col'])
/** Where blocks of their own have room. */
const HOLDS_BLOCKS = new Set(['body', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'td', 'th', 'li', 'dd', 'blockquote', 'figure', 'figcaption', 'details', 'center'])
/** One of them is not cut in two: what stands in two of its cells belongs to all of it. */
const WHOLE = new Set(['tr'])
const isBlank = (text: string): boolean => text.replace(/[\s\u00a0\u200b]/g, '') === ''

export function readHtmlTemplate(source: string, rules: HtmlRules, problems: Problems): HtmlTemplate {
  const { page, scripts } = cleanTemplate(source, rules)
  for (const [, style] of page.head.matchAll(/<style>([\s\S]*?)<\/style>/g)) if (PLACE.test(style!)) problems.add('the style of the page', 'A value cannot stand in a style. Write a class for each look, and put marks such as {{#sale}} … {{/sale}} around the element that has it.')
  for (const script of scripts) if (PLACE.test(script)) problems.add('a script', 'A value cannot stand in a script: it could change what the script does. Put it into an attribute such as data-price="{{price}}", and let the script read it there.')
  const tokens = tokensOf(`${page.bodyTag}${page.body}</body>`)
  return { pieces: new Reader(tokens, problems).pieces(), title: piecesOfText(page.title ?? '', () => ({ as: 'words' }), escapedText, 'the title', problems), page, scripts }
}

/** The places in one text, such as an attribute, with parts that begin and end in it. */
function piecesOfText(text: string, spotOf: (mark: Mark) => InHtml, escape: (text: string) => string, where: string, problems: Problems): Array<Piece<InHtml>> {
  const { marks, wrong } = marksIn(text)
  problems.wrong(where, wrong)
  const placed = marks.map((mark): MarkAt<Mark> => ({ mark, spot: mark, where }))
  const ends = new Map(pairsOf(placed, problems).map(({ begin, end }) => [begin, end]))
  const between = (from: number, to: number, some: ReadonlyArray<MarkAt<Mark>>): Array<Piece<InHtml>> => {
    const pieces: Array<Piece<InHtml>> = []
    let at = from
    for (let index = 0; index < some.length; index++) {
      const one = some[index]!
      const { mark: { kind, way, from: begins, to: stops } } = one
      if (kind === 'end') continue
      if (begins > at) pieces.push(escape(text.slice(at, begins)))
      at = stops
      if (kind !== 'begin' && kind !== 'without') {
        const spot = spotOf(one.mark)
        pieces.push({ is: kind, way, where, ...(spot.as === 'picture' && { isPicture: true as const }), at: spot })
        continue
      }
      const end = ends.get(one)
      if (!end) continue
      const last = some.indexOf(end)
      pieces.push({ is: 'part', way, isWithout: kind === 'without', where, body: between(stops, end.mark.from, some.slice(index + 1, last)) })
      at = end.mark.to
      index = last
    }
    if (to > at) pieces.push(escape(text.slice(at, to)))
    return pieces
  }
  return between(0, text.length, placed)
}

/** A part of the page that is there for each entry: the tokens from the one, up to and without the other. */
interface Part extends PairOfMarks<number> {
  from: number
  to: number
}

class Reader {
  /** They are written for nobody: the marks of the parts, and the paragraphs and rows in which nothing else stands. */
  private readonly gone = new Set<number>()
  private readonly paragraphs = new Map<number, string>()
  private readonly tokens: readonly Token[]
  private readonly problems: Problems
  constructor(tokens: readonly Token[], problems: Problems) {
    this.tokens = tokens
    this.problems = problems
  }

  pieces(): Array<Piece<InHtml>> {
    const { tokens, problems } = this
    const placed: Array<MarkAt<number>> = []
    tokens.forEach((token, at) => {
      if (token.is === 'mark') placed.push({ mark: token.mark, spot: at, where: this.where(at) })
      if (token.is === 'text') problems.wrong(this.where(at), marksIn(token.text).wrong)
    })
    const parts = pairsOf(placed, problems).map((pair) => this.part(pair)).filter((part) => part !== null)
    parts.sort((one, other) => one.begin.spot - other.begin.spot)
    for (const [index, one] of parts.entries()) {
      for (const other of parts.slice(index + 1)) {
        if (other.from >= one.to || (other.from >= one.from && other.to <= one.to)) continue
        problems.add(other.begin.where, `${sayMark(other.begin.mark)} and ${sayMark(one.begin.mark)} cross each other: the elements around their marks do not stand in each other. Put both marks of a part into the same element.`)
      }
    }
    for (const { mark, spot } of placed) if (mark.kind === 'free') this.paragraph(spot)
    // of a template with a mistake only its places are of use, and it is never filled
    return this.write(0, tokens.length, problems.all.length > 0 ? [] : parts)
  }

  private parentsOf(at: number): number[] {
    const parents: number[] = []
    for (let one = this.tokens[at]!.in; one >= 0; one = this.tokens[one]!.in) parents.unshift(one)
    return parents
  }

  /** The words around a mark, for a person: those of the smallest element with some. */
  private where(at: number): string {
    for (const parent of this.parentsOf(at).toReversed()) {
      const { name, end } = this.tokens[parent] as Extract<Token, { is: 'open' }>
      const text = this.tokens.slice(parent, end).map((token) => (token.is === 'text' ? token.text : token.is === 'mark' ? sayMark(token.mark) : ' ')).join('')
      if (!isBlank(text)) return shortly(text, Math.max(0, text.indexOf(sayMark((this.tokens[at] as Extract<Token, { is: 'mark' }>).mark ?? { kind: 'value', way: [] })))) || `<${name}>`
    }
    return 'the page'
  }

  /** From which element to which one a part goes, when its marks stand in two of them. */
  private part(pair: PairOfMarks<number>): Part | null {
    const { tokens, gone, problems } = this
    const [begin, end] = [pair.begin.spot, pair.end.spot]
    gone.add(begin).add(end)
    const [before, behind] = [this.parentsOf(begin), this.parentsOf(end)]
    let depth = 0
    while (depth < before.length && before[depth] === behind[depth]) depth++
    if (depth === before.length && depth === behind.length) return { ...pair, from: begin + 1, to: end }
    const around = tokens[before[depth - 1]!] as Extract<Token, { is: 'open' }>
    if (WHOLE.has(around.name)) return { ...pair, from: before[depth - 1]!, to: around.end + 1 }
    const from = depth === before.length ? begin + 1 : this.edge(before[depth]!, begin, 'before')
    const to = depth === behind.length ? end : this.edge(behind[depth]!, end, 'behind')
    if (from !== null && to !== null) return { ...pair, from, to }
    problems.add(from === null ? pair.begin.where : pair.end.where, `${sayMark((from === null ? pair.begin : pair.end).mark)} stands in the middle of an element, and ${sayMark((from === null ? pair.end : pair.begin).mark)} in another one. Put both of them into the same element, or each into a line of its own.`)
    return null
  }

  /** Where the part begins, or ends, for a mark in an element that the other mark is not in. Null: words stand before it, or behind it. */
  private edge(element: number, mark: number, side: 'before' | 'behind'): number | null {
    const { tokens, gone } = this
    const { end } = tokens[element] as Extract<Token, { is: 'open' }>
    const saysSomething = (at: number): boolean => {
      const token = tokens[at]!
      return token.is === 'text' ? !isBlank(token.text) : token.is === 'mark' ? !(token.mark.kind === 'begin' || token.mark.kind === 'without' || token.mark.kind === 'end') : token.is === 'open' && EMPTY.has(token.name) && token.name !== 'br'
    }
    const range = (from: number, to: number): number[] => Array.from({ length: Math.max(0, to - from) }, (_, index) => from + index)
    if (!range(element, end).some(saysSomething)) {
      for (const at of range(element, end + 1)) gone.add(at)
      return side === 'before' ? end + 1 : element
    }
    const beside = side === 'before' ? range(element + 1, mark) : range(mark + 1, end)
    if (beside.some((at) => saysSomething(at) || (side === 'before' ? tokens[at]!.is === 'close' : tokens[at]!.is === 'open'))) return null
    return side === 'before' ? element : end + 1
  }

  private write(from: number, to: number, parts: readonly Part[]): Array<Piece<InHtml>> {
    const pieces: Array<Piece<InHtml>> = []
    let left = parts
    for (let at = from; ; ) {
      // of several that begin here, the one whose mark stands first is around the others
      const outer = left.find((part) => part.from === at)
      if (outer) {
        const { begin: { spot, where, mark: { kind, way } } } = outer
        const inner = left.filter((part) => part.begin.spot > spot && part.from >= at && part.to <= outer.to)
        pieces.push({ is: 'part', way, isWithout: kind === 'without', where, body: this.write(at, outer.to, inner) })
        left = left.filter((part) => part !== outer && !inner.includes(part))
        at = outer.to
        continue
      }
      if (at >= to) return pieces
      for (const piece of this.one(at)) {
        if (typeof piece === 'string' && typeof pieces.at(-1) === 'string') pieces[pieces.length - 1] += piece
        else pieces.push(piece)
      }
      at++
    }
  }

  private one(at: number): Array<Piece<InHtml>> {
    if (this.gone.has(at)) return []
    const token = this.tokens[at]!
    if (token.is === 'text') return [this.nameAround(token) === 'script' ? token.text : escapedText(token.text)]
    if (token.is === 'close') return EMPTY.has(token.name) ? [] : [`</${token.name}>`]
    return token.is === 'mark' ? this.place(token.mark, at) : this.tag(token)
  }

  private nameAround(token: Token): string {
    return token.in < 0 ? '' : (this.tokens[token.in] as Extract<Token, { is: 'open' }>).name
  }

  private place({ kind, way }: Mark, at: number): Array<Piece<InHtml>> {
    if (kind !== 'value' && kind !== 'count' && kind !== 'free') return []
    const parents = this.parentsOf(at).map((one) => (this.tokens[one] as Extract<Token, { is: 'open' }>).name)
    const spot: InHtml = parents.includes('svg') ? { as: 'words' } : parents.includes('pre') ? { as: 'text', keepsLines: true, blocks: null } : { as: 'text', keepsLines: false, blocks: kind === 'free' ? this.roomAt(at) : null }
    return [{ is: kind, way, where: this.where(at), at: spot }]
  }

  /** The tag of a paragraph where a text of a model has room for blocks. Null: beside other words there is no room for a list. */
  private roomAt(at: number): string | null {
    const paragraph = this.paragraphs.get(at)
    if (paragraph !== undefined) return paragraph
    const inside = this.tokens[at]!.in
    const { name, end } = this.tokens[inside] as Extract<Token, { is: 'open' }>
    return HOLDS_BLOCKS.has(name) && this.isAlone(at, inside, end) ? '<p>' : null
  }

  /** A paragraph in which nothing stands but a text of a model: its tags are written again for each paragraph of that text. */
  private paragraph(at: number): void {
    const inside = this.tokens[at]!.in
    const { name, end, attributes } = this.tokens[inside] as Extract<Token, { is: 'open' }>
    if (name !== 'p' || attributes.some(([, value]) => PLACE.test(value))) return
    for (let one = inside + 1; one < end; one++) {
      const token = this.tokens[one]!
      if (one !== at && !this.gone.has(one) && !(token.is === 'text' && isBlank(token.text))) return
    }
    this.gone.add(inside).add(end)
    this.paragraphs.set(at, `<p${attributes.map(([key, value]) => ` ${key}="${escapedValue(value)}"`).join('')}>`)
  }

  /** Whether no words stand in the same line of the element, between the blocks before it and behind it. */
  private isAlone(at: number, inside: number, end: number): boolean {
    const isLine = (step: 1 | -1): boolean => {
      for (let one = at + step; one > inside && one < end; one += step) {
        const token = this.tokens[one]!
        if (token.is === 'text') { if (!isBlank(token.text)) return false } else if (token.is === 'open' || token.is === 'close') return !INLINE.has(token.name)
        else if (token.mark.kind === 'value' || token.mark.kind === 'count') return false
      }
      return true
    }
    return isLine(1) && isLine(-1)
  }

  private tag({ name, attributes }: Extract<Token, { is: 'open' }>): Array<Piece<InHtml>> {
    const pieces: Array<Piece<InHtml>> = [`<${name}`]
    for (const [key, value] of attributes) {
      const where = `${key}="${shortly(value)}"`
      if (!value.includes('{{')) { pieces.push(` ${key}="${escapedValue(value)}"`); continue }
      if (key === 'style') this.problems.add(where, 'A value cannot stand in a style. Write a class for each look, and put marks such as {{#sale}} … {{/sale}} around the element that has it.')
      if (/^on[a-z]+$/.test(key)) this.problems.add(where, 'A value cannot stand in a script: it could change what the script does. Put it into an attribute such as data-price="{{price}}", and let the script read it there.')
      const isAddress = (key === 'href' && name === 'a') || (key === 'src' && name === 'img')
      const isAlone = /^\s*\{\{[^{}]*\}\}\s*$/.test(value)
      const spot = (mark: Mark): InHtml => {
        if (!isAddress) return { as: 'words' }
        if (key === 'src' && isAlone) return { as: 'picture' }
        const before = value.slice(0, mark.from).replace(/\{\{[^{}]*\}\}/g, 'x')
        return { as: 'address', isFirst: before.trim() === '', isHost: /^[^/]*\/\/[^/?#]*$/.test(before) }
      }
      pieces.push(` ${key}="`, ...piecesOfText(value, spot, escapedValue, where, this.problems), '"')
    }
    pieces.push('>')
    return pieces
  }
}
const INLINE = new Set('a span b strong i em u s small sub sup code kbd samp var abbr dfn time data mark cite q bdi bdo img br wbr del ins font ruby rt rp'.split(' '))

/** The template with these data in it. */
export function fillHtml({ pieces, title, page, scripts }: HtmlTemplate, levels: readonly Level[], writing: Writing, room: Room, name: string): WrittenPage {
  return caught(() => {
    const pictures = new Pictures(writing.pictures)
    const hand: Hand<InHtml> = {
      value(text, at) {
        if (at.as === 'words') return escapedValue(text.replace(/\s*\n\s*/g, ' '))
        if (at.as === 'picture') return escapedValue(pictures.take(text, ''))
        if (at.as === 'address') return escapedValue(at.isFirst ? text : inAddress(text, at.isHost))
        const written = at.keepsLines ? escapedText(text) : escapedText(text).replaceAll(/\r?\n/g, '<br>')
        // a word that runs from right to left would take the signs beside it along
        return runsLeft(text) ? `<bdi>${written}</bdi>` : written
      },
      free(markdown, at) {
        const blocks = blocksOf(markdown, { isFree: true })
        if (at.as !== 'text' || at.keepsLines) return escapedValue(plainLines(blocks).replace(/\s*\n\s*/g, at.as === 'text' ? '\n' : ' '))
        return at.blocks === null ? inOneLine(blocks) : blocksInHtml(blocks, null, at.blocks)
      },
      ownNumber: () => 0,
    }
    const inside = writePieces(pieces, levels, writing, hand, room)
    // it is escaped already, and is escaped again where it is written
    const says = writePieces(title, levels, writing, { ...hand, value: (text) => text, free: (markdown) => plainLines(blocksOf(markdown, { isFree: true })) }, room).replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/\s+/g, ' ').trim()
    return finished({
      title: says || name, language: page.language ?? writing.language ?? 'en', direction: page.direction, head: page.head, inside, rules: writing.html ?? {}, mark: writing.mark,
    }, pictures, writing.html?.scripts ? (script) => scripts.has(keyOf(script)) : undefined, page.out)
  })
}

/** Between other words there is no room for a heading or a list: only their words are left. */
const inOneLine = (blocks: readonly Block[]): string =>
  blocks.flatMap((block) => (block.kind === 'line' ? [] : [wordsInHtml('words' in block ? block.words : [{ text: plainLines([block]) }], null)])).join('<br>')

/** A value in the middle of an address says nothing about where it leads. A "/" of a path stays one. */
const inAddress = (text: string, isHost: boolean): string => {
  const safe = encodeURIComponent(text.replace(/\s+/g, ' ').trim().toWellFormed())
  return isHost ? safe : safe.replaceAll('%2F', '/')
}

/** What a template loses with these rules, and in which lines a picture has no words for whoever cannot see it: for the check of a package and for whoever looks at the template. */
export function lossesOf(source: string, rules: HtmlRules = {}): { out: TakenOut[]; withoutWords: number[]; problems: TemplateProblem[] } {
  const problems = new Problems()
  const { page: { out, withoutWords } } = readHtmlTemplate(source, rules, problems)
  return { out, withoutWords, problems: problems.all }
}
