/**
 * The tokens of a Markdown text, in a time that grows with its length. For each sign of bold, italic or struck text that nothing closes, marked reads
 * the rest of its paragraph: 16 KB of "**a " held a program for five seconds. And a line that begins with thousands of ">" ended it.
 */
import { Hooks, Lexer, Tokenizer, type TokensList } from 'marked'

/** So many letters may be read again in one text to find where a sign ends. After that a sign stays a letter, as it was typed. */
const MOST_READ = 5_000_000

/** A line that ends a paragraph. */
const OTHER_BLOCK = /^(?:[ \t]*$| {0,3}(?:(?:[*+-]|\d{1,9}[.)]) |\t|>|#|`{3}|~{3})| {4})/
const MOST_LINES = 2_000
/** `at`: after so many lines, when it has not ended before. `isTitle`: a line of "=" or "-" stands under it. */
function paragraphEnds(src: string): { at: number | null; isTitle: boolean } {
  let at = src.indexOf('\n')
  for (let lines = 1; at >= 0; lines++) {
    const end = src.indexOf('\n', at + 1)
    const line = end < 0 ? src.slice(at + 1) : src.slice(at + 1, end)
    if (/^ {0,3}(?:=+|-+) *$/.test(line)) return { at: null, isTitle: true }
    if (OTHER_BLOCK.test(line)) break
    if (lines === MOST_LINES) return { at: at + 1, isTitle: false }
    at = end
  }
  return { at: null, isTitle: false }
}

export class CarefulTokenizer extends Tokenizer {
  private read = 0

  override emStrong(src: string, maskedSrc: string, prevChar?: string): ReturnType<Tokenizer['emStrong']> {
    return this.canEnd(src, maskedSrc) ? this.within(src, /^[*_]/, () => super.emStrong(src, maskedSrc, prevChar)) : undefined
  }

  override del(src: string, maskedSrc: string, prevChar?: string): ReturnType<Tokenizer['del']> {
    return this.canEnd(src, maskedSrc) ? this.within(src, /^~/, () => super.del(src, maskedSrc, prevChar)) : undefined
  }

  /** In which paragraph, and where the last stroke of each kind stands that can end something. One behind a space only begins. */
  private last = { masked: '', at: new Map<string, number>() }
  /** Whether a stroke that can end something stands behind the one that `src` begins with: without one, marked reads the whole rest for nothing. */
  private canEnd(src: string, masked: string): boolean {
    const sign = src[0]
    if (sign !== '*' && sign !== '_' && sign !== '~') return false
    if (this.last.masked !== masked) this.last = { masked, at: new Map() }
    let at = this.last.at.get(sign)
    if (at === undefined) {
      at = masked.length - 1
      while (at > 0 && !(masked[at] === sign && masked[at - 1] !== sign && /\S/.test(masked[at - 1]!))) at--
      this.last.at.set(sign, at)
    }
    return at > masked.length - src.length
  }

  override tag(src: string): ReturnType<Tokenizer['tag']> {
    return src.startsWith('<!--') ? this.within(src, /^/, () => super.tag(src)) : super.tag(src)
  }

  /** marked reads on to the next space for where the address ends, and nothing says that there is one: a row of links without any, or a long text in Chinese. */
  override link(src: string): ReturnType<Tokenizer['link']> {
    if (!/^!?\[/.test(src)) return undefined
    if (this.read > MOST_READ) return undefined
    this.read += /^\S*/.exec(src)![0].length
    return super.link(src)
  }

  /** For each sign marked looks for an "@" in the whole word that follows. Nobody has an address of 500 letters. */
  override inlineText(src: string): ReturnType<Tokenizer['inlineText']> {
    if (!/^\S{500}/.test(src)) return super.inlineText(src)
    // not in the middle of an address
    const part = src.slice(0, 500)
    const word = /(?<![\w.:/%+-])[\w.:/%+-]+$/.exec(part)?.index || 500
    return super.inlineText(part.slice(0, word).replace(/[\uD800-\uDBFF]$/, ''))
  }

  /** A title with a line of "=" or "-" under it. marked looks for it letter by letter, which takes most of the time of a long paragraph that is none. */
  override lheading(src: string): ReturnType<Tokenizer['lheading']> {
    return paragraphEnds(src).isTitle ? super.lheading(src) : undefined
  }

  /** marked never comes back from a paragraph of 60,000 lines, and takes five times as long for each line behind the first thousands. So such a one is two. */
  override paragraph(src: string): ReturnType<Tokenizer['paragraph']> {
    const { at } = paragraphEnds(src)
    return super.paragraph(at === null ? src : src.slice(0, at))
  }

  private within<T extends { raw: string }>(src: string, sign: RegExp, look: () => T | undefined): T | undefined {
    if (!sign.test(src)) return undefined
    if (this.read > MOST_READ) return undefined
    const found = look()
    this.read += (found?.raw ?? src).length
    return found
  }
}

/** An expression of marked of which `CarefulLexer` does the work. What marked looks for one by one is never there, and what it replaces everywhere still is. */
class AllAtOnce extends RegExp {
  private readonly all: RegExp
  constructor(all: RegExp) {
    super(all)
    this.all = all
  }
  override exec(): null { return null }
  override [Symbol.replace](text: string, by: string | ((part: string, ...more: any[]) => string)): string { return text.replace(this.all, by as string) }
}
/**
 * Before marked looks for bold text it hides where no sign of it can stand: a sign with a stroke before it, code and links. It writes the whole paragraph anew
 * for each of them, and for 128 KB of strokes that took five seconds. Here they are hidden in one go.
 */
export class CarefulLexer extends Lexer {
  constructor(tokenizer: Tokenizer) {
    super({ gfm: true, breaks: false, tokenizer })
    const { inline } = tokenizer.rules
    const { reflinkSearch, anyPunctuation, blockSkip } = inline
    tokenizer.rules = { ...tokenizer.rules, inline: { ...inline, reflinkSearch: new AllAtOnce(reflinkSearch), anyPunctuation: new AllAtOnce(anyPunctuation), blockSkip: new AllAtOnce(blockSkip) } }
    const hidden = (all: string, kept = 0): string => `${all.slice(0, kept)}[${'a'.repeat(all.length - kept - 2)}]`
    this.options.hooks = Object.assign(new Hooks(), {
      emStrongMask: (text: string): string => {
        const { links } = this.tokens
        const named = Object.keys(links).length === 0 ? text : text.replace(reflinkSearch, (all) => (Object.hasOwn(links, all.slice(all.lastIndexOf('[') + 1, -1)) ? hidden(all) : all))
        return named.replace(anyPunctuation, '++').replace(blockSkip, (all: string, _link: unknown, before?: string) => hidden(all, before?.length))
      },
    })
  }
}

/** Fifty quotes and lists inside each other, on one line, and the sign of the next one. */
const TOO_DEEP = /^((?:[ \t]{0,4}(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t]))){50}[ \t]*)(\d{0,9})(?=[>*+.)-])/gm

export const markdownTokens = (text: string, tokenizer = new CarefulTokenizer(), linesOf?: (words: string) => string): TokensList => {
  const lexer = new CarefulLexer(tokenizer)
  const careful = text.replace(TOO_DEEP, '$1$2\\')
  if (!linesOf) return lexer.lex(careful)
  // as `lex` does it, only that somebody looks at the lines of each paragraph before they become one
  lexer.blockTokens(careful, lexer.tokens)
  for (const { src, tokens } of lexer.inlineQueue) lexer.inlineTokens(linesOf(src), tokens)
  return lexer.tokens
}
