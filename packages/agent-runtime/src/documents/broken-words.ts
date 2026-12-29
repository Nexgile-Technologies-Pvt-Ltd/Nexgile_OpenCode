/**
 * Words that a PDF breaks at the end of a line. The file has a stroke there and does not say whether it belongs to the word: "middle-income" keeps it,
 * "infor-mation" does not. What else the document says decides:
 *
 * - the word stands somewhere else, in one of both ways
 * - a number, a name or an address on either side keeps the stroke: "covid-19", "2024-25", "example.test/open-hours"
 * - a program that breaks words by itself breaks many of them
 * - and else the language: some join two words with a stroke, others write them as one
 */

/** PDFium writes one of these two in place of the stroke. */
const BREAK = /[\u0002\uFFFE]\n?/g
const isBroken = (text: string): boolean => /[\u0002\uFFFE]/.test(text)
/** Longer words than this are none. */
const MOST_WORD = 60
/** The two halves of the word that is broken at this place. */
function halvesOf(text: string, at: number, end: number): [before: string, after: string] {
  return [/[\p{L}\p{M}\p{N}]*$/u.exec(text.slice(Math.max(0, at - MOST_WORD), at))![0], /^[\p{L}\p{M}\p{N}]*/u.exec(text.slice(end, end + MOST_WORD))![0]]
}

/** More broken words than this in a hundred lines, and a program has broken them. */
const BY_ITSELF = 0.03
const FEW = 3
/** Frequent words of English, French, Portuguese and Russian, which have many words with a stroke in them. Every tenth word is one of them. */
const WITH_STROKES: ReadonlySet<string> = new Set(['the', 'of', 'and', 'to', 'is', 'les', 'des', 'est', 'une', 'du', 'não', 'uma', 'dos', 'são', 'и', 'в', 'на', 'не', 'по'])
const OFTEN = 0.04

/** The words of the document whole again. `texts`: all of its text, in pieces. */
export function mended(texts: readonly string[]): string[] {
  if (!texts.some(isBroken)) return [...texts]
  const [joined, stroked] = [new Map<string, number>(), new Map<string, number>()]
  let breaks = 0
  for (const text of texts) for (const { 0: sign, index } of text.matchAll(BREAK)) {
    const [before, after] = halvesOf(text, index, index + sign.length)
    breaks++
    joined.set(`${before}${after}`.toLowerCase(), 0)
    stroked.set(`${before}-${after}`.toLowerCase(), 0)
  }
  let [words, lines, often] = [0, 0, 0]
  for (const text of texts) {
    lines += text.split('\n').length
    let last = ''
    for (const { 0: found, index } of text.toLowerCase().matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
      words++
      if (WITH_STROKES.has(found)) often++
      // the halves of a broken word are no words
      if (!isBroken(text[index - 1] ?? '') && !isBroken(text[index + found.length] ?? '')) add(joined, found)
      if (last !== '' && text[index - 1] === '-') add(stroked, `${last}-${found}`)
      last = found
    }
  }
  const saysWhole = [...joined.values()].filter((count) => count > 0).length
  const saysStroke = [...stroked.values()].filter((count) => count > 0).length
  const isByItself = saysWhole > 2 * saysStroke || (breaks >= FEW && breaks > lines * BY_ITSELF)
  const isUsual = isByItself || (saysStroke <= saysWhole && often < words * OFTEN)
  return texts.map((text) => (isBroken(text) ? text.replace(BREAK, (sign, at: number) => {
    const [before, after] = halvesOf(text, at, at + sign.length)
    const found = joined.get(`${before}${after}`.toLowerCase())! - stroked.get(`${before}-${after}`.toLowerCase())!
    const isAddress = !isByItself && /(?:\/|@|www\.)\S*$/.test(text.slice(Math.max(0, at - MOST_ADDRESS), at))
    const isWhole = !hasStroke(before, after) && (found === 0 ? isUsual && !isAddress : found > 0)
    return isWhole ? '' : '-'
  }) : text))
}
const add = (counts: Map<string, number>, word: string): void => {
  const count = counts.get(word)
  if (count !== undefined) counts.set(word, count + 1)
}

const MOST_ADDRESS = 200
/** Whatever the document says elsewhere, a program breaks no number, and no word in front of a capital: "Online-Bestellung", but "INFOR-MATION". */
const hasStroke = (before: string, after: string): boolean =>
  before === '' || after === '' || /\p{N}$/u.test(before) || /^\p{N}/u.test(after) || (/^\p{Lu}/u.test(after) && !/^\p{Lu}+$/u.test(before))
