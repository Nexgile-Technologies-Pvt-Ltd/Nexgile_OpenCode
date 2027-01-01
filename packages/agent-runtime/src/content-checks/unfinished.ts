/**
 * Whether a pattern could still fit when a text goes on. A model writes its answer piece by piece (CHT-2), and `4111 11` at the end of what it has
 * written so far is no card number yet, but may become one.
 *
 * From a pattern this makes another one, in which each part may also stand behind the end of the text: `ab{2}` becomes `(?:a|$)(?:b|$){2}`. It fits
 * from the first place at which the pattern could begin up to the end of the text. It never misses one. It may name a place at which nothing
 * begins in the end, so what the pattern forbids behind itself does not count.
 *
 * An answer is looked at many times a second while it is written, with a hundred of these patterns. So each one tells beforehand where it is not
 * worth a try: a value without a space in it lies in the last word, and any other begins with the characters that the pattern begins with.
 */

/** What may stand directly behind a value and say that it is none, such as `,50` behind `+1234567`: no word ends here, so it is not known yet. */
const TAIL = String.raw`[^\s\p{Lo}]{0,12}`

/** What has been read of a pattern. */
interface Part {
  /** The part of the other pattern. */
  whole: string
  /** With what it begins, for a quick look: it fits at least wherever `whole` does. */
  start: string
  /** What comes next in the pattern stands directly behind `start`. */
  isWhole: boolean
}
const NOTHING: Part = { whole: '', start: '', isWhole: true }

/** Everything that `\s` is. */
const SPACES = [...'\t\n\v\f\r \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff']
/** A part that comes so many times or fewer is written out in `start`. */
const WRITTEN_OUT = 3

class Reader {
  private at = 0
  /** Some part of the pattern fits a space. */
  fitsSpace = false

  constructor(private readonly source: string, private readonly flags: string) {}

  read(): Part {
    const all = this.oneOf()
    if (this.at < this.source.length) throw new Error(`This pattern cannot be read: ${this.source}`)
    return all
  }

  private oneOf(): Part {
    const parts = [this.sequence()]
    while (this.source[this.at] === '|') {
      this.at++
      parts.push(this.sequence())
    }
    return { whole: parts.map(({ whole }) => whole).join('|'), start: parts.map(({ start }) => start).join('|'), isWhole: parts.every(({ isWhole }) => isWhole) }
  }

  private sequence(): Part {
    const all = { ...NOTHING }
    while (this.at < this.source.length && this.source[this.at] !== '|' && this.source[this.at] !== ')') {
      const next = this.part()
      all.whole += next.whole
      if (all.isWhole) {
        all.start += next.start
        all.isWhole = next.isWhole
      }
    }
    return all
  }

  private part(): Part {
    const { source } = this
    const from = this.at
    const char = source[from]!
    if (char === '(') return this.bracket()
    if (char === '^' || char === '$') {
      this.at++
      return { ...NOTHING, whole: orEnd(char) }
    }
    if (char === '[') {
      for (this.at++; source[this.at] !== ']'; this.at++) if (source[this.at] === '\\') this.at++
      this.at++
    } else if (char === '\\') {
      this.at += /^\\(?:[pP]\{[^}]*\}|u\{[^}]*\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|k<[^>]*>|\d+|.)/s.exec(source.slice(from))![0].length
    } else this.at += source.codePointAt(from)! > 0xffff ? 2 : 1
    const one = source.slice(from, this.at)
    if (one === String.raw`\b` || one === String.raw`\B`) return { ...NOTHING, whole: orEnd(one) }
    const isAgain = /^\\(?:k<|[1-9])/.test(one)
    this.fitsSpace ||= isAgain || SPACES.some((space) => new RegExp(`^${one}$`, this.flags).test(space))
    return this.repeated(orEnd(one), isAgain ? { start: '', isWhole: false } : { start: orEnd(one), isWhole: true })
  }

  private bracket(): Part {
    const [open] = /^\((?:\?(?:[:=!]|<[=!]|<[^>]*>))?/.exec(this.source.slice(this.at))!
    this.at += open.length
    const from = this.at
    const inner = this.oneOf()
    const asItIs = this.source.slice(from, this.at)
    this.at++
    // what stands before a place is there already, what stands behind it is not
    if (open.startsWith('(?<=') || open.startsWith('(?<!')) return { ...NOTHING, whole: orEnd(`${open}${asItIs})`) }
    if (open === '(?!') return NOTHING
    if (open === '(?=') return { ...NOTHING, whole: `(?=${inner.whole})` }
    return this.repeated(`${open}${inner.whole})`, { start: `(?:${inner.start})`, isWhole: inner.isWhole })
  }

  /** What stands behind a part says how many times it comes. */
  private repeated(whole: string, once: Pick<Part, 'start' | 'isWhole'>): Part {
    const [repeats, sign, least, isRange, most] = /^(?:([*+?])|\{(\d+)(,(\d*))?\})?\??/.exec(this.source.slice(this.at))!
    this.at += repeats.length
    const all = whole + repeats
    if (repeats === '') return { whole, ...once }
    const from = sign ? Number(sign === '+') : Number(least)
    const to = sign ? (sign === '?' ? 1 : Infinity) : isRange ? (most ? Number(most) : Infinity) : from
    if (from === 0) return to === 1 && once.isWhole ? { whole: all, start: `(?:${once.start})?`, isWhole: true } : { whole: all, start: '', isWhole: false }
    return from === to && to <= WRITTEN_OUT && once.isWhole ? { whole: all, start: once.start.repeat(to), isWhole: true } : { whole: all, start: once.start, isWhole: false }
  }
}

const orEnd = (part: string): string => `(?:${part}|$)`

export interface Unfinished {
  /** Fits at the place where the pattern could begin and reach the end of the text. */
  whole: RegExp
  /** Finds every place that is worth a try. Null: each one is. */
  start: RegExp | null
  /** A value holds no space, so it lies in the last word. */
  isInWord: boolean
}

/** The pattern that finds where `pattern` could begin and reach the end of the text. */
export function unfinished({ source, flags }: RegExp): Unfinished {
  if (/[msv]/.test(flags)) throw new Error('A pattern with these flags cannot be read')
  const read = flags.includes('i') ? 'iu' : 'u'
  const reader = new Reader(source, read)
  const { whole, start } = reader.read()
  const quick = new RegExp(start, `${read}g`)
  return { whole: new RegExp(`(?:${whole})${TAIL}$`, `${read}y`), start: fitsAnywhere(quick) ? null : quick, isInWord: !reader.fitsSpace }
}

/** It fits before a character that no value has, so it says nothing. */
function fitsAnywhere(start: RegExp): boolean {
  start.lastIndex = 0
  return start.exec('\u0007\u0007')?.index !== 2
}

/** Where in `text`, not before `from`, an unfinished pattern begins. The length of the text: nowhere. `from` never lies in the middle of a word. */
export function openAt({ whole, start, isInWord }: Unfinished, text: string, from: number): number {
  const beside = Math.max(0, from - BEFORE)
  const part = beside === 0 ? text : text.slice(beside)
  for (let at = isInWord ? lastWordIn(part) : 0; at < part.length; at += part.codePointAt(at)! > 0xffff ? 2 : 1) {
    if (start) {
      start.lastIndex = at
      at = start.exec(part)?.index ?? part.length
    }
    whole.lastIndex = at
    if (at < part.length && whole.test(part)) return Math.max(from, beside + at)
  }
  return text.length
}
/** So much of the text before `from` is there for what a pattern asks about the characters before it. */
const BEFORE = 4

function lastWordIn(text: string): number {
  let at = text.length
  while (at > 0 && !/\s/.test(text[at - 1]!)) at--
  return at
}
