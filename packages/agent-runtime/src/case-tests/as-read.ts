/**
 * A text as it reads, and the way back to how it is written. A letter in HTML writes `M&uuml;ller`, an answer in JSON `M\u00fcller`, an address of a
 * page `M%C3%BCller` and an old mail `M=C3=BCller`: the same name, and it has to go from all of them. The content checks do the same for blanks,
 * digits and characters that nobody sees (`readingOf`); this comes in front of it.
 */
import { type Reading, readingOf } from '../content-checks/reading.ts'

const MARKS: Readonly<Record<string, string>> = { uml: '\u0308', acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', ring: '\u030A', caron: '\u030C' }
const NAMED: Readonly<Record<string, string>> = { szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø', amp: '&', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', lt: '<', gt: '>', hyphen: '-', ndash: '-', period: '.', lowbar: '_', sol: '/' }
/** One character of more than one byte, and in the address of a page also of one. */
const bytes = (sign: string): string => `${sign}[c-dC-D][0-9a-fA-F]${sign}[89abAB][0-9a-fA-F]|${sign}[eE][0-9a-fA-F](?:${sign}[89abAB][0-9a-fA-F]){2}`
const WRITTEN = new RegExp(`&(?:([A-Za-z])(${Object.keys(MARKS).join('|')})|(${Object.keys(NAMED).join('|')}));|\\\\{1,4}u00([a-fA-F][0-9a-fA-F])|\\\\{1,4}u(01[0-7][0-9a-fA-F])|(%[2-7][0-9a-fA-F]|${bytes('%')})|(${bytes('=')})|(=\\r?\\n)`, 'g')
const MAYBE = /[&\\%=]/

function read(match: RegExpMatchArray): string {
  const [all, letter, mark, named, low, latin, percent, quoted] = match
  if (letter !== undefined) return `${letter}${MARKS[mark!]}`.normalize('NFC')
  if (named !== undefined) return NAMED[named]!
  if (low !== undefined || latin !== undefined) return String.fromCharCode(parseInt(low ?? latin!, 16))
  const encoded = percent ?? quoted?.replaceAll('=', '%')
  if (encoded === undefined) return ''
  try {
    return decodeURIComponent(encoded)
  } catch {
    return all
  }
}

/** Every text goes through here, and most hold nothing of all this. */
export function asRead(text: string): Reading {
  if (!MAYBE.test(text)) return readingOf(text)
  let out = ''
  let at = 0
  const places: Array<{ from: number; to: number; readFrom: number; readTo: number }> = []
  for (const match of text.matchAll(WRITTEN)) {
    const as = read(match)
    if (as === match[0]) continue
    out += text.slice(at, match.index)
    const readFrom = out.length
    out += as
    at = match.index + match[0].length
    places.push({ from: match.index, to: at, readFrom, readTo: out.length })
  }
  if (places.length === 0) return readingOf(text)
  const inner = readingOf(out + text.slice(at))
  /** The last place that begins in `read` before `index`, or at it too. */
  const placeOf = (index: number, including: boolean) => {
    let [low, high] = [0, places.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (places[middle]!.readFrom < index || (including && places[middle]!.readFrom === index)) low = middle + 1
      else high = middle
    }
    return places[low - 1]
  }
  const startOf = (index: number): number => {
    const place = placeOf(index, true)
    return !place ? index : index < place.readTo ? place.from : place.to + index - place.readTo
  }
  const endOf = (index: number): number => {
    const place = placeOf(index, false)
    return !place ? index : index <= place.readTo ? place.to : place.to + index - place.readTo
  }
  return { read: inner.read, startOf: (index) => startOf(inner.startOf(index)), endOf: (index) => endOf(inner.endOf(index)) }
}
