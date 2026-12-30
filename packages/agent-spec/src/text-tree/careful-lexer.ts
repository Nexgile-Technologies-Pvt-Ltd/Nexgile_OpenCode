/**
 * The tokens of a Markdown text, in a time that grows with its length. For each sign of bold, italic or struck text that nothing closes, marked reads
 * the rest of its paragraph: 16 KB of "**a " held a program for five seconds. And a line that begins with thousands of ">" ended it.
 */
import { Lexer, Tokenizer, type TokensList } from 'marked'

/** So many letters may be read again in one text to find where a sign ends. After that a sign stays a letter, as it was typed. */
const MOST_READ = 5_000_000

class CarefulTokenizer extends Tokenizer {
  private read = 0

  override emStrong(src: string, maskedSrc: string, prevChar?: string): ReturnType<Tokenizer['emStrong']> {
    return this.within(src, /^[*_]/, () => super.emStrong(src, maskedSrc, prevChar))
  }

  override del(src: string, maskedSrc: string, prevChar?: string): ReturnType<Tokenizer['del']> {
    return this.within(src, /^~/, () => super.del(src, maskedSrc, prevChar))
  }

  private within<T extends { raw: string }>(src: string, sign: RegExp, look: () => T | undefined): T | undefined {
    if (!sign.test(src)) return undefined
    if (this.read > MOST_READ) return undefined
    const found = look()
    this.read += (found?.raw ?? src).length
    return found
  }
}

/** Fifty quotes and lists inside each other, on one line, and the sign of the next one. */
const TOO_DEEP = /^((?:[ \t]{0,4}(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t]))){50}[ \t]*)(\d{0,9})(?=[>*+.)-])/gm

export const markdownTokens = (text: string): TokensList =>
  new Lexer({ gfm: true, breaks: false, tokenizer: new CarefulTokenizer() }).lex(text.replace(TOO_DEEP, '$1$2\\'))
