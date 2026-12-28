/**
 * Whether a pattern could still fit when a text goes on. A model writes its answer piece by piece (CHT-2), and `4111 11` at the end of what it has
 * written so far is no card number yet, but may become one.
 *
 * From a pattern this makes another one, in which each part may also stand behind the end of the text: `ab{2}` becomes `(?:a|$)(?:b|$){2}`. It fits
 * from the first place at which the pattern could begin up to the end of the text. It never misses one. It may name a place at which nothing
 * begins in the end, so what the pattern forbids behind itself does not count.
 */

/** What may stand directly behind a value and say that it is none, such as `,50` behind `+1234567`: no word ends here, so it is not known yet. */
const TAIL = String.raw`[^\s\p{Lo}]{0,12}`

class Reader {
  private at = 0

  constructor(private readonly source: string) {}

  read(): string {
    const all = this.oneOf()
    if (this.at < this.source.length) throw new Error(`This pattern cannot be read: ${this.source}`)
    return all
  }

  private oneOf(): string {
    const parts = [this.sequence()]
    while (this.source[this.at] === '|') {
      this.at++
      parts.push(this.sequence())
    }
    return parts.join('|')
  }

  private sequence(): string {
    let all = ''
    while (this.at < this.source.length && this.source[this.at] !== '|' && this.source[this.at] !== ')') all += this.part()
    return all
  }

  private part(): string {
    const { source } = this
    const from = this.at
    const char = source[from]!
    if (char === '(') return this.bracket()
    if (char === '^' || char === '$') {
      this.at++
      return this.orEnd(char)
    }
    if (char === '[') {
      for (this.at++; source[this.at] !== ']'; this.at++) if (source[this.at] === '\\') this.at++
      this.at++
    } else if (char === '\\') {
      this.at += /^\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|k<[^>]*>|\d+|.)/s.exec(source.slice(from))![0].length
    } else this.at += source.codePointAt(from)! > 0xffff ? 2 : 1
    const one = source.slice(from, this.at)
    return this.orEnd(one) + (one === String.raw`\b` || one === String.raw`\B` ? '' : this.repeats())
  }

  private bracket(): string {
    const [open] = /^\((?:\?(?:[:=!]|<[=!]|<[^>]*>))?/.exec(this.source.slice(this.at))!
    this.at += open.length
    const from = this.at
    const inner = this.oneOf()
    const asItIs = this.source.slice(from, this.at)
    this.at++
    // what stands before a place is there already, what stands behind it is not
    if (open.startsWith('(?<=') || open.startsWith('(?<!')) return this.orEnd(`${open}${asItIs})`)
    if (open === '(?!') return ''
    if (open === '(?=') return `(?=${inner})`
    return `${open}${inner})${this.repeats()}`
  }

  private repeats(): string {
    const [repeats] = /^(?:[*+?]|\{\d+(?:,\d*)?\})?\??/.exec(this.source.slice(this.at))!
    this.at += repeats.length
    return repeats
  }

  private readonly orEnd = (part: string): string => `(?:${part}|$)`
}

/** The pattern that finds where `pattern` could begin and reach the end of the text. */
export function unfinished({ source, flags }: RegExp): RegExp {
  if (/[msv]/.test(flags)) throw new Error('A pattern with these flags cannot be read')
  return new RegExp(`(?:${new Reader(source).read()})${TAIL}$`, flags.includes('i') ? 'iu' : 'u')
}

/** Where in `text`, not before `from`, an unfinished pattern begins. The length of the text: nowhere. `from` never lies in the middle of a word. */
export function openAt(pattern: RegExp, text: string, from: number): number {
  const beside = Math.max(0, from - BEFORE)
  const part = beside === 0 ? text : text.slice(beside)
  const at = part.search(pattern)
  return at === -1 ? text.length : Math.max(from, beside + at)
}
/** So much of the text before `from` is there for what a pattern asks about the characters before it. */
const BEFORE = 4
