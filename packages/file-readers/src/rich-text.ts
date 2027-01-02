/**
 * Rich text (RTF) sign by sign: its groups, its control words, and its letters in the encoding of each font. What the words mean is for the listener
 * (`rich-text-page.ts`, `rich-text-words.ts`).
 */
import { isSignFont, signsIn } from '@nexgile/agent-spec/page-looks'
import { codePage } from './code-pages.ts'

export interface RichListener {
  /** A group begins: what it changes ends with it. */
  open: () => void
  close: () => void
  /**
   * A control word. `isExtra`: programs that do not know it pass over its group (`\*`). The answer `skip` passes over the rest of the group, and `own page` says
   * that its letters are in the encoding of the whole text, whatever font they have.
   */
  word: (name: string, value: number | null, isExtra: boolean) => 'skip' | 'own page' | undefined
  /** Letters, as people see them. */
  text: (words: string) => void
  /** Bytes as they are (`\bin`), such as those of a picture. */
  data?: (bytes: Uint8Array) => void
}

interface Font {
  /** Null: that of the whole text. */
  page: string | null
  name: string
}
interface Group {
  font: number | null
  /** How many signs behind `\u` are there for old programs. */
  instead: number
  isOwnPage: boolean
  isFonts: boolean
}

/** Nobody writes so many groups into each other. */
const MOST_GROUPS = 1_000

/** The character set of a font (`\fcharset`) and its code page. */
const CHARACTER_SETS: Readonly<Record<number, number>> = { 0: 1252, 77: 10000, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 }

const SIGNS: Readonly<Record<string, string>> = {
  lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', bullet: '•', endash: '–', emdash: '—', emspace: '\u2003', enspace: '\u2002', qmspace: '\u2005', '~': '\u00a0', _: '\u2011', '-': '\u00ad', zwj: '\u200d', zwnj: '\u200c', ltrmark: '\u200e', rtlmark: '\u200f',
}

const [OPEN, CLOSE, BACKSLASH, QUOTE, SPACE, MINUS, CR, LF, STAR] = [0x7b, 0x7d, 0x5c, 0x27, 0x20, 0x2d, 0x0d, 0x0a, 0x2a]
const isLetter = (byte: number | undefined): boolean => byte !== undefined && ((byte >= 0x61 && byte <= 0x7a) || (byte >= 0x41 && byte <= 0x5a))
const isDigit = (byte: number | undefined): boolean => byte !== undefined && byte >= 0x30 && byte <= 0x39
function digitOf(byte: number | undefined): number {
  if (byte === undefined) return NaN
  return isDigit(byte) ? byte - 0x30 : (byte | 0x20) >= 0x61 && (byte | 0x20) <= 0x66 ? (byte | 0x20) - 0x57 : NaN
}

export const isRich = (bytes: Uint8Array): boolean => bytes[0] === OPEN && bytes[1] === BACKSLASH && bytes[2] === 0x72 && bytes[3] === 0x74 && bytes[4] === 0x66

/** Tells the listener what is in it, from its first sign to its last. False: it ends before its end, or no program has written it. */
export function readRich(bytes: Uint8Array, listener: RichListener): boolean {
  const fonts = new Map<number, Font>()
  const groups: Group[] = []
  let group: Group = { font: null, instead: 1, isOwnPage: false, isFonts: false }
  let page: string | null = 'windows-1252'
  let first: number | null = null
  let at = 0
  let isExtra = false
  /** A group has just begun: only there `\*` says something of it. */
  let isBegin = false
  /** Signs for old programs that are still to come. */
  let passed = 0

  // ── letters: two bytes can be one letter, so they are read together ──
  let held = new Uint8Array(256)
  let count = 0
  /** A sign by its number can come in two halves, and one without the other is none. */
  let half = ''
  const hold = (byte: number): void => {
    if (count === held.length) {
      const more = new Uint8Array(count * 2)
      more.set(held)
      held = more
    }
    held[count++] = byte
    half = ''
  }
  const tell = (words: string): void => {
    if (!group.isFonts) listener.text(words)
    else if (group.font !== null) {
      const font = fonts.get(group.font)
      if (font) font.name += words
    }
  }
  const flush = (): void => {
    if (count === 0) return
    const font = group.isOwnPage || group.isFonts || group.font === null ? undefined : fonts.get(group.font)
    const own = held.subarray(0, count)
    count = 0
    const words = decoderOf(font?.page ?? page).decode(own)
    tell(font && isSignFont(font.name) ? signsIn(font.name, words) : words)
  }
  const sign = (code: number): void => {
    flush()
    const letter = String.fromCharCode(code & 0xffff)
    if (/^[\ud800-\udbff]$/.test(letter)) {
      half = letter
      return
    }
    const whole = half + letter
    half = ''
    const font = group.font === null ? undefined : fonts.get(group.font)
    tell(font && !group.isOwnPage && isSignFont(font.name) ? signsIn(font.name, whole) : whole.toWellFormed())
  }

  /** A control word and its number, from its first letter on. */
  const named = (): [string, number | null] => {
    const begin = at
    while (isLetter(bytes[at])) at++
    const name = ASCII.decode(bytes.subarray(begin, at))
    const from = at
    if (bytes[at] === MINUS && isDigit(bytes[at + 1])) at++
    while (isDigit(bytes[at])) at++
    const value = at > from ? Number(ASCII.decode(bytes.subarray(from, Math.min(at, from + 12)))) : null
    if (bytes[at] === SPACE) at++
    return [name, value]
  }
  /** To the end of this group. */
  const skip = (): void => {
    for (let depth = 0; at < bytes.length; ) {
      const byte = bytes[at]!
      if (byte === BACKSLASH) {
        at++
        if (!isLetter(bytes[at])) at++
        else {
          const [name, value] = named()
          if (name === 'bin') at += Math.max(0, value ?? 0)
        }
      } else if (byte === CLOSE && depth-- === 0) return
      else {
        if (byte === OPEN) depth++
        at++
      }
    }
  }
  /** A word of the list of fonts. */
  const ofFont = (name: string, value: number | null): void => {
    if (name === 'f' && value !== null) {
      group.font = value
      fonts.set(value, { page: null, name: '' })
      return
    }
    const font = group.font === null ? undefined : fonts.get(group.font)
    if (font && name === 'fcharset') font.page = codePage(CHARACTER_SETS[value ?? -1])
    else if (font && name === 'cpg') font.page = codePage(value) ?? font.page
  }
  const control = (name: string, value: number | null): void => {
    const extra = isExtra
    isExtra = false
    if (name === 'u' && value !== null) {
      sign(value)
      passed = group.instead
      return
    }
    passed = 0
    half = ''
    flush()
    const shown = Object.hasOwn(SIGNS, name) ? SIGNS[name] : undefined
    if (shown !== undefined) return tell(shown)
    if (group.isFonts) return extra ? skip() : ofFont(name, value)
    if (name === 'uc') group.instead = Math.max(0, value ?? 1)
    else if (name === 'ansicpg') page = codePage(value) ?? page
    else if (name === 'mac') page = 'macintosh'
    else if (name === 'deff') first = value
    else if (name === 'f') group.font = value
    else if (name === 'fonttbl') {
      group.isFonts = true
      group.font = null
    } else {
      if (name === 'plain') group.font = first
      const answer = listener.word(name, value, extra)
      if (answer === 'skip') skip()
      else if (answer === 'own page') group.isOwnPage = true
    }
  }

  if (!isRich(bytes)) return false
  while (at < bytes.length) {
    const byte = bytes[at]!
    const isFirst = isBegin
    if (byte !== CR && byte !== LF) isBegin = false
    if (byte === OPEN) {
      flush()
      passed = 0
      if (groups.length >= MOST_GROUPS) return false
      groups.push(group)
      group = { ...group }
      listener.open()
      isBegin = true
      at++
    } else if (byte === CLOSE) {
      flush()
      passed = 0
      isExtra = false
      listener.close()
      group = groups.pop()!
      at++
      // what stands behind the last one is no text
      if (groups.length === 0) return true
    } else if (byte === CR || byte === LF) at++
    else if (byte !== BACKSLASH) {
      if (passed > 0) passed--
      else hold(byte)
      at++
    } else {
      const next = bytes[++at]
      if (isLetter(next)) {
        const [name, value] = named()
        if (name === 'bin') {
          flush()
          const end = at + Math.max(0, value ?? 0)
          if (!group.isFonts) listener.data?.(bytes.subarray(at, end))
          at = end
        } else control(name, value)
        continue
      }
      at++
      if (next === QUOTE) {
        const byte = digitOf(bytes[at]) * 16 + digitOf(bytes[at + 1])
        if (Number.isNaN(byte)) continue
        at += 2
        if (passed > 0) passed--
        else hold(byte)
      } else if (next === STAR) isExtra = isFirst
      else if (next === CR || next === LF) control('par', null)
      else if (next === OPEN || next === CLOSE || next === BACKSLASH) {
        if (passed > 0) passed--
        else hold(next)
      } else if (next !== undefined) {
        if (passed > 0) passed--
        else control(String.fromCharCode(next), null)
      }
    }
  }
  flush()
  return false
}

const ASCII = new TextDecoder('latin1')
const decoders = new Map<string, TextDecoder>()
function decoderOf(page: string | null): TextDecoder {
  const name = page ?? 'windows-1252'
  const known = decoders.get(name)
  if (known) return known
  const made = new TextDecoder(name as ConstructorParameters<typeof TextDecoder>[0])
  decoders.set(name, made)
  return made
}

/** Groups that hold no words of the text: what the file says of itself, and what stands at the edge of a printed page. */
const OF_THE_FILE = new Set(
  ('stylesheet info filetbl revtbl listtable list listlevel listoverridetable listoverride lfolevel rsidtbl generator header headerl headerr headerf footer footerl footerr footerf ftnsep ftnsepc ftncn aftnsep aftnsepc aftncn ' +
    'pntxta pntxtb nonshppict nonesttables shprslt objdata objclass objname xe tc tcn rxe txe private template themedata colorschememapping datastore latentstyles comment bkmkstart bkmkend do').split(' '),
)
export const isOfTheFile = (name: string): boolean => OF_THE_FILE.has(name)
