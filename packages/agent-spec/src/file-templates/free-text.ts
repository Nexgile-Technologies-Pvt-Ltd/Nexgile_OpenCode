/**
 * Markdown as a model or a person writes it when nobody looks at the rules. By them, the lines of an address are one line, `2*3*4` is "234" with a 3 in
 * italics, and `•` begins no list. Here the text is read as it was meant.
 */
import type { Tokenizer, TokensList } from 'marked'
import { CarefulTokenizer, markdownTokens } from '../text-tree/careful-lexer.ts'
import { mathAt, wordsOfMath } from './math.ts'
import type { Words } from './markdown.ts'

/** A formula, or a little sign above or below the line. */
export interface OwnToken {
  type: 'words'
  raw: string
  words: Words[]
}

/** So many letters may be looked at again for the end of a formula. After that, `$` is a sign of money. */
const MOST_LOOKED = 2_000_000
const LITTLE = [/^\^([\p{L}\p{N}+−-]{1,8})\^/u, /^\^\{([\p{L}\p{N}+−-]{1,8})\}/u, /^\^\(([\p{L}\p{N}+−-]{1,8})\)/u, /^\^([-+−]?\d{1,3})(?![\p{L}\p{N}^]|[.,]\d)/u]

class FreeTokenizer extends CarefulTokenizer {
  private looked = 0
  /** The sign that comes next stands behind a letter, a number or a bracket, so it can be one above the line. */
  private isBehindBase = false

  /** Three strokes under a text are a line across the page. A model means no heading with them, whatever the rules say. */
  override lheading(src: string): ReturnType<Tokenizer['lheading']> {
    const heading = super.lheading(src)
    return heading && /\n {0,3}-{3}[ \t]*\n*$/.test(heading.raw) && heading.text.length > 6 ? undefined : heading
  }

  /** It is asked first at each place in a line. */
  override escape(src: string): ReturnType<Tokenizer['escape']> {
    const isBehindBase = this.isBehindBase
    this.isBehindBase = false
    if (src.startsWith('^') && isBehindBase) for (const sign of LITTLE) {
      const [raw, text] = sign.exec(src) ?? []
      if (raw !== undefined) return own(raw, [{ text: text!, up: true }])
    }
    if (/^(?:\$|\\[([])/.test(src) && this.looked < MOST_LOOKED) {
      this.looked += Math.min(src.length, 2_000)
      const found = mathAt(src)
      if (found) return own(found.raw, wordsOfMath(found.latex) ?? [{ text: found.raw }])
    }
    return super.escape(src)
  }

  override inlineText(src: string): ReturnType<Tokenizer['inlineText']> {
    const token = super.inlineText(src)
    if (!token) return token
    const next = /(?!^)\$|(?<=[\p{L}\p{N})\]])\^(?=[\p{L}\p{N}+−({-])/u.exec(token.raw)
    if (!next || this.looked >= MOST_LOOKED) return token
    // what stands behind the sign is read again
    this.looked += token.raw.length
    this.isBehindBase = next[0] === '^'
    const raw = token.raw.slice(0, next.index)
    return { ...token, raw, text: raw }
  }

  /** `2*3*4` and `a*b*c` are products, and `__init__.py` is a file. */
  override emStrong(src: string, maskedSrc: string, prevChar = ''): ReturnType<Tokenizer['emStrong']> {
    const found = super.emStrong(src, maskedSrc, prevChar)
    if (!found) return found
    const next = src.slice(found.raw.length, found.raw.length + 2)
    const isProduct = found.type === 'em' && src.startsWith('*') && /[\w)]$/.test(prevChar) && /^[\w(]/.test(next)
    return isProduct || (src.startsWith('__') && /^(?:\.\w|\()/.test(next)) ? (own(found.raw, [{ text: found.raw }]) as unknown as typeof found) : found
  }

  /** Only two of them strike something out. One says "about", as in `~5 €/~6 €`, or puts a sign below the line, as in `H~2~O`. */
  override del(src: string, maskedSrc: string, prevChar = ''): ReturnType<Tokenizer['del']> {
    if (src.startsWith('~~')) return super.del(src, maskedSrc, prevChar)
    const [raw, text] = (/\p{L}$/u.test(prevChar) && /^~([\p{L}\p{N}+−-]{1,4})~(?!~)/u.exec(src)) || []
    return raw === undefined ? undefined : (own(raw, [{ text: text!, down: true }]) as unknown as ReturnType<Tokenizer['del']>)
  }
}
const own = (raw: string, words: Words[]): ReturnType<Tokenizer['escape']> => ({ type: 'words', raw, words }) as OwnToken as unknown as ReturnType<Tokenizer['escape']>

export const freeTokens = (text: string): TokensList => markdownTokens(text, new FreeTokenizer(), meantLines)

/**
 * A new line that somebody wanted, as in an address, stays one. One that a program made, because its lines have room for so many letters, does not: then no
 * line has room for the first word of the next one.
 */
function meantLines(text: string): string {
  if (!text.includes('\n')) return text
  const lines = text.split('\n')
  const widest = Math.max(...lines.slice(0, -1).map((line) => line.length))
  const isFull = (line: string, at: number) => line.length + 1 + /^\s*(\S*)/.exec(lines[at + 1]!)![1]!.length > widest
  const isByProgram = widest >= 50 && widest <= 120 && lines.slice(0, -1).every(isFull) && (lines.length > 2 || !/[.!?:;][*_]*$/.test(lines[0]!))
  return isByProgram ? text : lines.map((line) => line.replace(/(?:\\|\s+)$/, '')).join('  \n')
}

const POINT = /^([ \t]*)([•▪‣◦∙⁃●·–—])(?:[ \t]+|(?=\p{L}|\p{N}))/u
/** Of these a text can have one at the beginning of a line that is no list. */
const DASHES = '·–—'
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/

/** What stands between two fences is left alone. `rewrite` gets each other line, with the lines around it. */
export function outsideOfCode(lines: readonly string[], rewrite: (line: string, at: number) => string | null): string[] {
  const written: string[] = []
  let fence: string | null = null
  for (const [at, line] of lines.entries()) {
    const [, signs, behind = ''] = FENCE.exec(line.replace(/^(?:\s*(?:[-*+>]|\d+[.)])\s)*\s*/, '')) ?? []
    if (signs !== undefined && fence === null && !(signs.startsWith('`') && behind.includes('`'))) fence = signs
    else if (fence !== null) {
      if (signs !== undefined && signs.startsWith(fence) && behind.trim() === '') fence = null
    } else {
      const line_ = rewrite(line, at)
      if (line_ !== null) written.push(line_)
      continue
    }
    written.push(line)
  }
  return written
}

/** The text without what a model puts around it, and with the signs of Markdown where it has used others. */
export function asMeant(text: string): string {
  const lines = withoutHead(withoutFence(text)).split('\n')
  const isPoint = (line: string | undefined, sign: string) => line !== undefined && POINT.exec(line)?.[2] === sign
  // the empty and the full circle say what is done
  const hasCircles = /^[ \t]*[○◯]/m.test(text)
  let edge: number | null = null
  return outsideOfCode(lines, (line, at) => {
    const [all, room, sign] = POINT.exec(line) ?? []
    if (sign !== undefined && !(sign === '●' && hasCircles) && (!DASHES.includes(sign) || isPoint(lines[at - 1], sign) || isPoint(lines[at + 1], sign))) {
      const deep = room!.replaceAll('\t', '    ').length
      // so far in, it would be code
      edge ??= deep >= 4 ? deep : 0
      return `${' '.repeat(Math.max(0, deep - edge))}- ${line.slice(all!.length)}`
    }
    if (line.trim() !== '' && !/^\s/.test(line)) edge = null
    // what a word means, under the word
    if (/^: {1,3}\S/.test(line) && lines[at - 1]?.trim()) return line.slice(1).trimStart()
    return line.replace(/^( {0,3}#{2,6})(?=[^\s#])/, '$1 ')
  }).join('\n')
}

/** The whole text in one block of code, which says that it is Markdown. */
function withoutFence(text: string): string {
  const lines = text.trim().split('\n')
  const [, sign] = /^(`{3,}|~{3,})\s*(?:markdown|md)\s*$/i.exec(lines[0]!) ?? []
  if (sign === undefined) return text
  let isInside = false
  for (const [at, line] of lines.entries()) {
    if (at === 0) continue
    const [, signs, behind = ''] = FENCE.exec(line) ?? []
    if (!signs?.startsWith(sign)) continue
    if (behind.trim() !== '') isInside = true
    else if (isInside) isInside = false
    else return at === lines.length - 1 ? lines.slice(1, -1).join('\n') : text
  }
  // an answer that was cut has no end
  return lines.slice(1).join('\n')
}

/** What a program for websites wants to know about a page: `title: …` between two lines. */
function withoutHead(text: string): string {
  const [all, inside] = /^\s*---[ \t]*\n((?:[A-Za-z][\w -]{0,40}:(?:[ \t].*)?\n(?:(?:[ \t]+|- ).*\n)*)+)---[ \t]*(?:\n|$)/.exec(text) ?? []
  if (all === undefined) return text
  const rest = text.slice(all.length)
  const title = /^title:[ \t]*(["']?)(.+?)\1[ \t]*$/im.exec(inside!)?.[2]
  return title === undefined || /^#\s/m.test(rest) ? rest : `# ${title}\n\n${rest}`
}
