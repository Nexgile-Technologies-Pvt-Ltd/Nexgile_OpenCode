/**
 * Words about a PDF in the PDF itself: its metadata, as XMP (ISO 32000-2, 14.3.2). They are written behind the end of the file, as every program does that
 * adds something to a PDF (7.5.6), so not one byte of what somebody reads changes. The objects are found in both ways in which a PDF can list them.
 */
import { unzlibSync } from 'fflate'

/** `xmp`: gets the packet that the file has, or null, and gives the new one. Null: this is no PDF that can be read here, or it is locked. */
export function withPacket(bytes: Uint8Array, xmp: (before: string | null) => string): Uint8Array | null {
  try {
    const file = new PdfFile(bytes)
    return file.isLocked ? null : file.with(xmp)
  } catch (error) {
    if (error instanceof NotRead) return null
    throw error
  }
}

class NotRead extends Error {}

/** One sign for each byte, so that a place in the text is the same place in the file. */
export function signsOf(bytes: Uint8Array, from = 0, to = bytes.length): string {
  let text = ''
  for (let at = from; at < to; at += 8_192) text += String.fromCharCode(...bytes.subarray(at, Math.min(at + 8_192, to)))
  return text
}
const bytesOf = (text: string): Uint8Array => Uint8Array.from(text, (sign) => sign.charCodeAt(0))

type Place = { at: number } | { in: number; nth: number }
/** So much behind a place is looked at for a dictionary. That of a catalog has some hundred signs. */
const MOST_OF_A_DICTIONARY = 200_000

class PdfFile {
  private readonly places = new Map<number, Place>()
  /** The dictionary of the newest list. */
  private readonly newest: string
  private readonly start: number
  private readonly isStream: boolean
  readonly isLocked: boolean
  private readonly bytes: Uint8Array

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    const end = signsOf(bytes, Math.max(0, bytes.length - 2_048))
    const start = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(end)?.[1]
    if (start === undefined) throw new NotRead()
    this.start = Number(start)
    const read = this.list(this.start)
    this.newest = read.dictionary
    this.isStream = read.isStream
    const seen = new Set([this.start])
    for (let before = numberIn(read.dictionary, 'Prev'); before !== null && !seen.has(before); ) {
      seen.add(before)
      before = numberIn(this.list(before).dictionary, 'Prev')
    }
    this.isLocked = /\/Encrypt\b/.test(this.newest)
  }

  with(xmp: (before: string | null) => string): Uint8Array {
    const root = /\/Root\s+(\d+)\s+(\d+)\s+R/.exec(this.newest)
    const size = numberIn(this.newest, 'Size')
    if (!root || size === null) throw new NotRead()
    const [number, generation] = [Number(root[1]), Number(root[2])]
    const catalog = this.dictionaryOf(number)
    const known = /\/Metadata\s+(\d+)\s+\d+\s+R/.exec(catalog)
    const packet = new TextEncoder().encode(xmp(known ? new TextDecoder().decode(this.streamOf(Number(known[1]))) : null))
    const own = known ? Number(known[1]) : size
    const gap = this.bytes.at(-1) === 10 ? '' : '\n'
    const at = this.bytes.length + gap.length
    const metadata = [bytesOf(`${own} 0 obj\n<</Type/Metadata/Subtype/XML/Length ${packet.length}>>\nstream\n`), packet, bytesOf('\nendstream\nendobj\n')]
    const parts = [this.bytes, bytesOf(gap), ...metadata]
    const places = new Map([[own, at]])
    if (!known) {
      places.set(number, at + lengthOf(metadata))
      parts.push(bytesOf(`${number} ${generation} obj\n${catalog.replace(/>>\s*$/, '')}/Metadata ${own} 0 R>>\nendobj\n`))
    }
    return joined([...parts, this.listOf(places, generation, number, Math.max(size, own + 1), lengthOf(parts))])
  }

  /** The list of what is new, in the form that the file has already: a program need not read both in one file. */
  private listOf(places: ReadonlyMap<number, number>, generation: number, root: number, size: number, at: number): Uint8Array {
    const said = ['Root', 'Info', 'ID'].flatMap((name) => {
      const value = new RegExp(`/${name}\\s*(\\[[^\\]]*\\]|\\d+\\s+\\d+\\s+R)`).exec(this.newest)?.[1]
      return value === undefined ? [] : [`/${name} ${value}`]
    }).join('')
    const generationOf = (number: number): number => (number === root ? generation : 0)
    if (!this.isStream) {
      const rows = [...places].sort(([a], [b]) => a - b).map(([number, to]) => `${number} 1\n${String(to).padStart(10, '0')} ${String(generationOf(number)).padStart(5, '0')} n \n`)
      return bytesOf(`xref\n${rows.join('')}trailer\n<</Size ${size}${said}/Prev ${this.start}>>\nstartxref\n${at}\n%%EOF\n`)
    }
    // the list is an object itself, and stands in itself
    const all = [...places, [size, at] as const].sort(([a], [b]) => a - b)
    const rows = Uint8Array.from(all.flatMap(([number, to]) => [1, (to / 2 ** 24) & 255, (to >> 16) & 255, (to >> 8) & 255, to & 255, generationOf(number) >> 8, generationOf(number) & 255]))
    const head = `${size} 0 obj\n<</Type/XRef/Size ${size + 1}/W[1 4 2]/Index[${all.map(([number]) => `${number} 1`).join(' ')}]${said}/Prev ${this.start}/Length ${rows.length}>>\nstream\n`
    return joined([bytesOf(head), rows, bytesOf(`\nendstream\nendobj\nstartxref\n${at}\n%%EOF\n`)])
  }

  /** Reads one list. What a newer one has said of an object holds. */
  private list(start: number): { dictionary: string; isStream: boolean } {
    const text = signsOf(this.bytes, start, Math.min(this.bytes.length, start + 40))
    if (!/^\s*xref\b/.test(text)) return { dictionary: this.listFromStream(start), isStream: true }
    let at = start + text.indexOf('xref') + 4
    for (;;) {
      const head = /^\s*(\d+)\s+(\d+)[ \r\n]+/.exec(signsOf(this.bytes, at, at + 60))
      if (!head) break
      at += head[0].length
      const [first, count] = [Number(head[1]), Number(head[2])]
      const rows = signsOf(this.bytes, at, at + count * 20)
      for (let nth = 0; nth < count; nth++) {
        const row = /^(\d{10}) \d{5} ([nf])/.exec(rows.slice(nth * 20, nth * 20 + 20))
        if (!row) throw new NotRead()
        if (row[2] === 'n' && !this.places.has(first + nth)) this.places.set(first + nth, { at: Number(row[1]) })
      }
      at += count * 20
    }
    return { dictionary: this.dictionaryAt(at, 'trailer').text, isStream: false }
  }

  private listFromStream(start: number): string {
    const { text, rows } = this.streamAt(start)
    const widths = numbersIn(text, 'W')
    const index = numbersIn(text, 'Index')
    if (widths.length !== 3) throw new NotRead()
    const sections = index.length > 0 ? index : [0, numberIn(text, 'Size') ?? 0]
    let at = 0
    const next = (width: number, usual: number): number => {
      if (width === 0) return usual
      let value = 0
      for (let nth = 0; nth < width; nth++) value = value * 256 + (rows[at++] ?? 0)
      return value
    }
    for (let section = 0; section < sections.length; section += 2) {
      for (let nth = 0; nth < sections[section + 1]!; nth++) {
        const [kind, one, two] = [next(widths[0]!, 1), next(widths[1]!, 0), next(widths[2]!, 0)]
        const number = sections[section]! + nth
        if (kind !== 0 && !this.places.has(number)) this.places.set(number, kind === 1 ? { at: one } : { in: one, nth: two })
      }
    }
    return text
  }

  /** The dictionary with both its ends. */
  private dictionaryOf(number: number): string {
    const place = this.places.get(number)
    if (!place) throw new NotRead()
    if ('at' in place) return this.dictionaryAt(place.at, 'obj').text
    const { text, rows } = this.streamAt(this.placeOf(place.in))
    const all = signsOf(rows)
    const first = numberIn(text, 'First') ?? 0
    const starts = all.slice(0, first).trim().split(/\s+/).map(Number)
    const from = first + (starts[place.nth * 2 + 1] ?? Number.NaN)
    const found = dictionaryIn(all, all.indexOf('<<', from))
    if (found === null) throw new NotRead()
    return found
  }
  private placeOf(number: number): number {
    const place = this.places.get(number)
    if (!place || !('at' in place)) throw new NotRead()
    return place.at
  }
  private streamOf = (number: number): Uint8Array => this.streamAt(this.placeOf(number)).rows

  private dictionaryAt(at: number, behind: 'obj' | 'trailer'): { text: string; end: number } {
    const text = signsOf(this.bytes, at, Math.min(this.bytes.length, at + MOST_OF_A_DICTIONARY))
    const word = text.indexOf(behind)
    const from = text.indexOf('<<', word)
    const found = word < 0 || word > 40 ? null : dictionaryIn(text, from)
    if (found === null) throw new NotRead()
    return { text: found, end: at + from + found.length }
  }

  private streamAt(at: number): { text: string; rows: Uint8Array } {
    const { text, end } = this.dictionaryAt(at, 'obj')
    const begin = /^\s*stream\r?\n/.exec(signsOf(this.bytes, end, end + 40))
    const length = this.lengthIn(text)
    if (!begin || length === null) throw new NotRead()
    const raw = this.bytes.subarray(end + begin[0].length, end + begin[0].length + length)
    if (!/\/Filter\b/.test(text)) return { text, rows: raw }
    if (!/\/Filter\s*\[?\s*\/FlateDecode\s*\]?/.test(text)) throw new NotRead()
    let rows: Uint8Array
    try {
      rows = unzlibSync(raw)
    } catch {
      throw new NotRead()
    }
    const predictor = numberIn(text, 'Predictor') ?? 1
    if (predictor === 1) return { text, rows }
    if (predictor < 10) throw new NotRead()
    return { text, rows: withoutPredictor(rows, numberIn(text, 'Columns') ?? 1) }
  }

  /** Some programs write it as an object of its own, behind the stream. */
  private lengthIn(dictionary: string): number | null {
    const other = /\/Length\s+(\d+)\s+\d+\s+R/.exec(dictionary)?.[1]
    if (other === undefined) return numberIn(dictionary, 'Length')
    const at = this.placeOf(Number(other))
    const found = /^\s*\d+\s+\d+\s+obj\s+(\d+)/.exec(signsOf(this.bytes, at, at + 60))?.[1]
    return found === undefined ? null : Number(found)
  }
}

/** Each row says in its first byte how the others were written (the filters of PNG, for one byte for each sign). */
function withoutPredictor(rows: Uint8Array, columns: number): Uint8Array {
  const count = Math.floor(rows.length / (columns + 1))
  const made = new Uint8Array(count * columns)
  for (let row = 0; row < count; row++) {
    const how = rows[row * (columns + 1)]!
    for (let column = 0; column < columns; column++) {
      const to = row * columns + column
      const [left, up, corner] = [column > 0 ? made[to - 1]! : 0, row > 0 ? made[to - columns]! : 0, column > 0 && row > 0 ? made[to - columns - 1]! : 0]
      const near = left + up - corner
      const [a, b, c] = [Math.abs(near - left), Math.abs(near - up), Math.abs(near - corner)]
      const guess = how === 0 ? 0 : how === 1 ? left : how === 2 ? up : how === 3 ? (left + up) >> 1 : a <= b && a <= c ? left : b <= c ? up : corner
      made[to] = rows[row * (columns + 1) + 1 + column]! + guess
    }
  }
  return made
}

/** From `<<` to the `>>` that belongs to it. What stands in a text in brackets is no end. */
function dictionaryIn(text: string, from: number): string | null {
  if (from < 0) return null
  let depth = 0
  for (let at = from; at < text.length; at++) {
    const two = text.slice(at, at + 2)
    if (two === '<<') [depth, at] = [depth + 1, at + 1]
    else if (two === '>>') {
      at++
      if (--depth === 0) return text.slice(from, at + 1)
    } else if (text[at] === '(') {
      let open = 1
      for (at++; at < text.length && open > 0; at++) {
        if (text[at] === '\\') at++
        else if (text[at] === '(') open++
        else if (text[at] === ')') open--
      }
      at--
    }
  }
  return null
}

function numberIn(dictionary: string, name: string): number | null {
  const found = new RegExp(`/${name}\\s+(\\d+)(?!\\s+\\d+\\s+R)`).exec(dictionary)?.[1]
  return found === undefined ? null : Number(found)
}
const numbersIn = (dictionary: string, name: string): number[] => (new RegExp(`/${name}\\s*\\[([\\d\\s]*)\\]`).exec(dictionary)?.[1] ?? '').trim().split(/\s+/).filter(Boolean).map(Number)

const lengthOf = (parts: readonly Uint8Array[]): number => parts.reduce((sum, part) => sum + part.length, 0)
function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(lengthOf(parts))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
