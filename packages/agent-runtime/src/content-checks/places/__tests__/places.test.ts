/**
 * GRD-7: how much is found of towns, countries, regions, organisations and jobs, and what is taken for one by mistake. `bun test places` prints the table of
 * the guide. The first three sets were read while the model was made, so they say what it must not lose. The fourth one was written before this model was there
 * and was read when it was ready. What it found then is the number to believe for texts that nobody has read: 194 of 202 towns, 202 of 202 countries, 184 of 202
 * regions, 183 of 202 organisations and 186 of 204 jobs, and 8, 1, 6, 4 and 4 of 200 texts with one that is none. After that `houses.ts` was written, the names
 * of people went before towns, and a field in the middle of a line was read; so whoever makes the next model needs a fifth set.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { readWeights } from '../../meaning/model.ts'
import { MODEL_FILE } from '../../meaning/worker.ts'
import { findPlaces, PLACE_KINDS, type PlaceKind } from '../find-places.ts'
import { PLACES_FILE, readPlaceWeights } from '../model.ts'
import { placeTexts, textsWithNothing } from './place-texts.ts'
import { lastTexts, lastWithNothing, newestTexts, newestWithNothing, unseenTexts, unseenWithNothing } from './unseen-texts.ts'

const weights = readPlaceWeights(readFileSync(PLACES_FILE))
const { lists } = readWeights(readFileSync(MODEL_FILE))
const found = (text: string) => findPlaces(text, weights, lists)
const wordsOf = (text: string, ...kinds: PlaceKind[]): string[] => [...new Set(found(text).filter(({ kind }) => kinds.length === 0 || kinds.includes(kind)).map(({ start, end }) => text.slice(start, end)))]

/** Whether the rule for this kind alone would hide the value, but for its article and its title. */
const hides = (text: string, kind: PlaceKind, value: { start: number; end: number }): boolean => {
  const hits = found(text).filter((hit) => hit.kind === kind)
  return [...text.slice(value.start, value.end).matchAll(/[\p{L}\p{N}]/gu)].every((sign) => hits.some((hit) => hit.start <= value.start + sign.index && value.start + sign.index < hit.end))
}

/** `few`: how much of the texts without any may have one. The third set has 100 of each kind, the others 200. */
const SETS = [
  { name: 'the first set', texts: placeTexts, nothing: textsWithNothing, least: 200, found: 0.95, few: 0.02 },
  { name: 'the second set', texts: unseenTexts, nothing: unseenWithNothing, least: 200, found: 0.95, few: 0.02 },
  { name: 'the third set', texts: lastTexts, nothing: lastWithNothing, least: 100, found: 0.95, few: 0.03 },
  { name: 'the fourth set', texts: newestTexts, nothing: newestWithNothing, least: 200, found: 0.91, few: 0.03 },
] as const

describe.each([...SETS])('$name', ({ texts, nothing, least, ...floor }) => {
  const [all, none] = [texts(), nothing()]
  const read = none.map((one) => ({ ...one, hits: found(one.text) }))

  test.each([...PLACE_KINDS])('%s: enough is found, and little is taken for one by mistake', (kind) => {
    const mine = all.filter((one) => one.kind === kind)
    const missed = mine.filter(({ text, value }) => !hides(text, kind, value))
    const wrong = read.filter(({ hits }) => hits.some((hit) => hit.kind === kind))
    const of = (language: string) => {
      const count = (some: ReadonlyArray<{ language: string }>) => some.filter((one) => one.language === language).length
      return `${language} ${count(mine) - count(missed)} of ${count(mine)}, wrongly ${count(wrong)} of ${count(none)}`
    }
    console.log(`${kind}: ${of('en')}; ${of('de')}`)
    if (process.env.SHOW) console.log([...missed.map(({ text }) => `  missed: ${text}`), ...wrong.map(({ text }) => `  wrong: ${text}`)].join('\n'))
    expect([mine.length >= least, none.length >= least]).toEqual([true, true])
    expect(missed.length <= mine.length * (1 - floor.found) ? 'enough' : missed.map(({ text }) => text)).toEqual('enough')
    expect(wrong.length < none.length * floor.few ? 'few' : wrong.map(({ text }) => text)).toEqual('few')
  })
})

test('no text is there twice, in one set or in two', () => {
  const all = SETS.flatMap(({ texts, nothing }) => [...new Set(texts().map(({ text }) => text)), ...nothing().map(({ text }) => text)])
  expect(all.filter((text, at) => all.indexOf(text) !== at)).toEqual([])
})

describe('the sentence says what a word is', () => {
  test.each([
    ['I moved to Reading on 3 May, but I like reading.', ['Reading']],
    ['Paris Hilton lives in Paris.', ['Paris']],
    ['Das Essen in Essen war gut.', ['Essen']],
    ['Herr Hamburger wohnt in Hamburg.', ['Hamburg']],
    ['Nice to meet you. We met in Nice.', ['Nice']],
    ['Frau Frankfurt hat angerufen.', []],
    ['Bei Regen fällt der Termin aus.', []],
  ])('%s', (text, towns) => {
    expect(found(text).filter(({ kind }) => kind === 'town').map(({ start, end }) => [start, text.slice(start, end)])).toEqual(towns.map((town) => [text.lastIndexOf(town), town]))
  })

  test.each([
    ['Meine Tante putzt in der Grundschule am Wall.', 'Grundschule am Wall'],
    ['Bitte an die Rettungswache Barmen geben.', 'Rettungswache Barmen'],
    ['I saw it in the window of Jubilee Employment Agency.', 'Jubilee Employment Agency'],
  ])('%s: a word of the name says what kind of house it is', (text, name) => expect(wordsOf(text, 'organisation')).toEqual([name]))

  test('three words that were found once are hidden wherever they stand, also in a field where they look like something else', () => {
    const text = 'Deadline: September 13, 2023\nProduct: Everyday Saver Account\nStatus: open\n\nI wish to cancel my order for the Everyday Saver Account. Please refund it.'
    const at = [text.indexOf('Everyday'), text.lastIndexOf('Everyday')]
    expect(found(text).filter(({ start, end }) => text.slice(start, end) === 'Everyday Saver Account').map(({ start }) => start)).toEqual(at)
    // alone in the field it is a product
    expect(found(text.slice(0, text.indexOf('\n\n')))).toEqual([])
  })

  test('a word for a house makes no organisation out of a sentence, a job or a kind of house', () => {
    for (const text of ['Unser Café war gestern voll.', 'The library was closed and the hotel too.', 'Der Verein sucht Leute, die Schule auch.']) expect([text, wordsOf(text, 'organisation')]).toEqual([text, []])
    expect(wordsOf('Betreff: Lärm. Der Hausmeister der Wohnbau Mitte war da.', 'job')).toEqual(['Hausmeister'])
  })

  test('who does something is somebody, although a town has that name too', () => {
    expect(wordsOf('Florence was a wonderful hostess, as always.', 'town', 'region')).toEqual([])
    expect(wordsOf('We spent two days in Florence.', 'town')).toEqual(['Florence'])
  })

  test('who leads something is named by that in German, and a pipe is nobody', () => {
    expect(wordsOf('Kim ist Einkaufsleitung bei uns, Aylin war Projektleitung.', 'job')).toEqual(['Einkaufsleitung', 'Projektleitung'])
    expect(wordsOf('Das hier ist Wasserleitung, das dort ist Gebrauchsanleitung.', 'job')).toEqual([])
  })

  test('the head of a column says what is below it, whatever the word looks like', () => {
    expect(wordsOf('| Name | City | Country |\n| --- | --- | --- |\n| Kim Berg | medium | Blue |\n| Tom Alt | Quorve | Hammer |', 'town')).toEqual(['medium', 'Quorve'])
    expect(wordsOf('| Name | Size | Colour |\n| --- | --- | --- |\n| Kim Berg | medium | Blue |', 'town')).toEqual([])
  })

  test('fields one behind the other in one line', () => {
    expect(wordsOf('Box 7. Last occupation: signalwoman. Town: Leeds, Country: Wales; Employer: Hart and Sons', 'job', 'organisation')).toEqual(['signalwoman', 'Hart and Sons'])
  })

  test('a name of a town is found in a table and in small letters', () => {
    expect(wordsOf('| Name | Ort |\n| --- | --- |\n| Aylin Demirci | Kassel |\n| Tom Berg | Gera |', 'town')).toEqual(['Kassel', 'Gera'])
    expect(wordsOf('ich wohne jetzt in leipzig und arbeite als bäcker', 'town', 'job')).toEqual(['leipzig', 'bäcker'])
  })
})
