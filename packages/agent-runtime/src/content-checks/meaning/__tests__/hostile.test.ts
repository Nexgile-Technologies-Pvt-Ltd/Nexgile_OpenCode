/**
 * SAF-3: the time that the small model needs grows with the length of a text and not faster, whatever the text is made of, so that nobody
 * holds up the checks of all cases with one letter. Four times the length may take eight times as long.
 */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { findMeanings } from '../find-meanings.ts'
import { readWeights } from '../model.ts'

const weights = readWeights(readFileSync(join(import.meta.dir, '../model.bin')))
function time(text: string): number {
  let best = Infinity
  for (let i = 0; i < 2; i++) {
    const start = performance.now()
    findMeanings(text, weights)
    best = Math.min(best, performance.now() - start)
  }
  return best
}

const PIECES: Readonly<Record<string, string>> = {
  'letters with an accent of their own': 'é\u0301',
  apostrophes: "O'",
  hyphens: 'Klein-',
  'one word': 'a',
  'one word in capitals': 'A',
  titles: 'Frau Dr. ',
  'small words of names': 'von ',
  'first letters': 'M. ',
  streets: 'Straße 5, ',
  towns: '10117 ',
  'names on lines': 'Petra\n',
  labels: 'name: ',
  'user names': '@a ',
  'signs of a person': '[person 1 kfzqt] ',
  cells: '| ',
  'line ends': '\n',
}
/** 25,000 characters are more than one window, so that both lengths are cut. */
const SHORT = 25_000
for (const [name, piece] of Object.entries(PIECES)) {
  test(`${name}: four times the length takes about four times as long`, () => {
    const of = (length: number) => piece.repeat(Math.ceil(length / piece.length)).slice(0, length)
    time(of(2_000))
    const short = time(of(SHORT))
    const long = time(of(4 * SHORT))
    expect(long, `${short.toFixed(0)} ms and ${long.toFixed(0)} ms`).toBeLessThan(Math.max(8 * short, 200))
    // 50 to 400 milliseconds were measured for 100,000 characters
    expect(long).toBeLessThan(2_000)
  }, 60_000)
}

/** Every name that was found is looked for in the rest of the text. */
const letters = (i: number) => i.toString(26).replace(/\d/g, (digit) => 'qrstuvwxyz'[Number(digit)]!)
for (const [name, of] of Object.entries({
  'different names': (i: number) => `${['Petra', 'Jonas', 'Olga', 'Luc'][i % 4]!} Zor${letters(i)}`,
  'names that begin with the same two words': (i: number) => `Petra Maria Zor${letters(i)}`,
})) {
  test(`${name}: four times as many take about four times as long, and all are found`, () => {
    const text = (count: number) => Array.from({ length: count }, (_, i) => `Frau ${of(i)} hat geschrieben. `).join('')
    const [short, long] = [time(text(3_000)), time(text(12_000))]
    expect(long, `${short.toFixed(0)} ms and ${long.toFixed(0)} ms`).toBeLessThan(8 * short)
    expect(findMeanings(text(3_000), weights).filter(({ kind }) => kind === 'name').length).toBe(3_000)
  }, 60_000)
}
