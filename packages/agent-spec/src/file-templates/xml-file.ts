/**
 * A template of XML with places (BLD-5), for a program that reads no other form. The text of the package stays as it is, sign for sign; a value can only be the
 * text of an element or of an attribute, and every sign of it is escaped (docs/agents/xml.md). A file that is not well formed is never written.
 */
import { readXml } from '../xml/index.ts'
import { asXml } from '../xml/read.ts'
import { type Level, NotWritten, type Writing } from './data.ts'
import { Room, writePieces } from './fill.ts'
import { blocksOf, plainLines } from './markdown.ts'
import { type Mark, marksIn, sayMark } from './marks.ts'
import { type MarkAt, pairsOf, type Piece, Problems, shortly } from './pieces.ts'

/** Where a mark stands: which element is around it, by the place of its tag, and what it takes with it. */
interface Spot {
  in: number
  isAttribute: boolean
  from: number
  to: number
}
type InXml = Pick<Spot, 'isAttribute'>
export interface XmlTemplate {
  pieces: Array<Piece<InXml>>
}

const HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n'
/** What XML has no way to write. A sign put in its place would be another value. */
const NO_SIGN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/

export function readXmlTemplate(text: string, problems: Problems): XmlTemplate {
  const source = text.replace(/^\ufeff/, '')
  const { marks, wrong } = marksIn(source)
  problems.wrong('', wrong)
  if (/<!doctype/i.test(source)) problems.add('', 'A document type has no place in a template of XML: it could bring in other files. Take the line that begins with <!DOCTYPE out.')
  const encoding = /^<\?xml[^>]*\sencoding\s*=\s*["']([^"']*)["']/i.exec(source)?.[1]
  if (encoding !== undefined && !/^utf-?8$/i.test(encoding)) problems.add('', `The file is written as UTF-8, and its first line says "${encoding}". Write encoding="UTF-8" there.`)
  const lineOf = (mark: Mark): { from: number; to: number } => {
    const end = source.indexOf('\n', mark.to)
    return { from: source.lastIndexOf('\n', mark.from - 1) + 1, to: end < 0 ? source.length : end }
  }
  const placed: Array<MarkAt<Spot>> = []
  const walk = placesIn(source)
  for (const mark of marks) {
    const line = lineOf(mark)
    const where = shortly(source.slice(line.from, line.to), mark.from - line.from)
    const place = walk(mark.from)
    if ('what' in place) {
      problems.add(where, `${sayMark(mark)} stands in ${place.what}. A value can only be the text of an element or of an attribute.`)
      continue
    }
    // a mark of a part that stands alone in its line takes the line with it
    const isPart = mark.kind === 'begin' || mark.kind === 'without' || mark.kind === 'end'
    const isAlone = isPart && !place.isAttribute && source.slice(line.from, line.to).trim() === source.slice(mark.from, mark.to)
    placed.push({ mark, where, spot: { in: place.in, isAttribute: place.isAttribute, from: isAlone ? line.from : mark.from, to: isAlone ? Math.min(line.to + 1, source.length) : mark.to } })
  }
  const pairs = pairsOf(placed, problems)
  for (const { begin, end } of pairs) if (begin.spot.in !== end.spot.in || begin.spot.isAttribute !== end.spot.isAttribute) problems.add(begin.where, `${sayMark(begin.mark)} and ${sayMark(end.mark)} stand in two elements. Put both of them into the same one, around whole elements.`)
  const ends = new Map(pairs.map(({ begin, end }) => [begin, end]))
  const between = (from: number, to: number, some: ReadonlyArray<MarkAt<Spot>>): Array<Piece<InXml>> => {
    const pieces: Array<Piece<InXml>> = []
    let at = from
    for (let index = 0; index < some.length; index++) {
      const one = some[index]!
      const { mark: { kind, way }, spot, where } = one
      if (kind === 'end') continue
      if (spot.from > at) pieces.push(source.slice(at, spot.from))
      at = spot.to
      if (kind !== 'begin' && kind !== 'without') {
        pieces.push({ is: kind, way, where, at: { isAttribute: spot.isAttribute } })
        continue
      }
      const end = ends.get(one)
      if (!end) continue
      const last = some.indexOf(end)
      pieces.push({ is: 'part', way, isWithout: kind === 'without', where, body: between(spot.to, end.spot.from, some.slice(index + 1, last)) })
      at = end.spot.to
      index = last
    }
    if (to > at) pieces.push(source.slice(at, to))
    return pieces
  }
  const pieces = between(0, source.length, placed)
  if (problems.all.length === 0) {
    // with a word at each place it has to be XML, or it never will be
    const tried = readXml(sampleOf(pieces))
    if (!tried.ok) problems.add('', tried.why === 'too_large' ? 'The template has too many elements.' : `This is no XML that is well formed: line ${tried.line} cannot be read. Each element needs its end, "&" is written "&amp;", and there is one element around all others.`)
  }
  return { pieces }
}

/** The template with something at each place, and with each part once. Around everything stands one element or the other, and not both. */
const sampleOf = (pieces: ReadonlyArray<Piece<InXml>>, isInside = false): string =>
  pieces.map((piece) => (typeof piece === 'string' ? piece : !('body' in piece) ? 'x' : piece.isWithout && !isInside ? '' : sampleOf(piece.body, true))).join('')

/** Says for one place after the other what stands around it. */
function placesIn(source: string): (at: number) => { in: number; isAttribute: boolean } | { what: string } {
  const open: number[] = []
  let [at, tagEnds] = [0, 0]
  return (wanted) => {
    while (at < source.length) {
      const next = source.indexOf('<', at)
      if (next < 0 || next > wanted) break
      const [end, what] = source.startsWith('<!--', next) ? ['-->', 'a comment'] : source.startsWith('<![CDATA[', next) ? [']]>', 'a CDATA section'] : source.startsWith('<?', next) ? ['?>', 'the first line of the file'] : source.startsWith('<!', next) ? ['>', 'a document type'] : ['', '']
      if (end !== '') {
        const stop = source.indexOf(end, next)
        const behind = stop < 0 ? source.length : stop + end.length
        if (wanted < behind) return { what }
        at = behind
        continue
      }
      const inside = insideTag(source, next)
      tagEnds = inside.end
      if (wanted < tagEnds) {
        const attribute = inside.values.find(({ from, to }) => wanted >= from && wanted < to)
        return attribute ? { in: attribute.from, isAttribute: true } : { what: 'the tag of an element' }
      }
      if (source[next + 1] === '/') open.pop()
      else if (source[tagEnds - 2] !== '/') open.push(next)
      at = tagEnds
    }
    return { in: open.at(-1) ?? -1, isAttribute: false }
  }
}

function insideTag(source: string, from: number): { end: number; values: Array<{ from: number; to: number }> } {
  const values: Array<{ from: number; to: number }> = []
  for (let at = from + 1; at < source.length; at++) {
    const sign = source[at]!
    if (sign === '>') return { end: at + 1, values }
    if (sign !== '"' && sign !== "'") continue
    const stop = source.indexOf(sign, at + 1)
    if (stop < 0) break
    values.push({ from: at + 1, to: stop })
    at = stop
  }
  return { end: source.length, values }
}

/** `levels`: a value stands there as in the data, because a program reads it: 1234.50, 2026-12-28 and true. */
export function fillXml({ pieces }: XmlTemplate, levels: readonly Level[], writing: Writing, room: Room): Uint8Array {
  const value = (text: string): string => {
    if (NO_SIGN.test(text) || !text.isWellFormed()) throw new NotWritten('A value has a sign in it that XML cannot hold.')
    return asXml(text)
  }
  const text = writePieces(pieces, levels, writing, { value, free: (markdown) => value(plainLines(blocksOf(markdown, { isFree: true }))), ownNumber: () => 0, asInData: true }, room)
  const whole = text.startsWith('<?xml') ? text : `${HEAD}${text}`
  const read = readXml(whole)
  if (!read.ok) throw new NotWritten(read.why === 'too_large' ? 'With these values the file would have too many elements. Give it fewer entries, or write several files.' : `With these values the file would be no XML: line ${read.line} cannot be read.`)
  return new TextEncoder().encode(whole.endsWith('\n') ? whole : `${whole}\n`)
}
