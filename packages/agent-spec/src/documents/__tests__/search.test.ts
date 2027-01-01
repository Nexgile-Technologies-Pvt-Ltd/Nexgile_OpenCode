/** The search in the documents of a package, as Studio shows it to a person who tries a question. What the Runtime does with it is tested there. */
import { describe, expect, test } from 'bun:test'
import { chooseParts, likeness, partsOfDocument, searchDocuments, type Shelved, startOf, tellingWords, wordsOf } from '../index.ts'

const shelved = (title: string, body: string): Shelved => ({ title, ...partsOfDocument({ body }) })
const SHOP = [
  shelved('Returns of the shop', '# Returns\n\n## Time\n\nA lamp can be returned within 30 days.\n\n## Exceptions\n\nCandles are not taken back.\n'),
  shelved('Parcels', '# Parcels\n\nA parcel to Austria costs 7.90 euros.\n'),
  shelved('Rücknahme', '# Rücknahme\n\nGeräte nehmen wir 14 Tage zurück.\n'),
  shelved('配送', '# 配送\n\n送到北京需要三天。\n'),
  shelved('Empty', '\n\n'),
]
const ask = (question: string, limit = 3) => searchDocuments(question, SHOP, limit)
const places = async (question: string) => (await ask(question)).chosen.map(({ of, place }) => `${of.title}: ${place}`)

describe('a question', () => {
  test.each([
    ['How many days do I have to return a lamp?', 'Returns of the shop: Returns > Time'],
    ['Wie lange nehmen Sie Geräte zurück?', 'Rücknahme: Rücknahme'],
    ['PARCEL AUSTRIA', 'Parcels: Parcels'],
    ['北京', '配送: 配送'],
  ])('%s', async (question, place) => expect((await places(question))[0]).toBe(place))

  test('of which nothing stands in the documents finds nothing', async () => {
    expect(await ask('helicopter insurance')).toEqual({ words: ['helicopter', 'insurance'], chosen: [], more: false })
  })
  test.each(['', '   ', '?!…', '\u0000\uD800', '👍👍'])('without a word: %j', async (question) => expect(await ask(question)).toEqual({ words: [], chosen: [], more: false }))
  test('of common words alone searches them, because nothing else is there', async () => {
    expect((await ask('is the')).words.length).toBeGreaterThan(0)
  })
  test('gives no more parts than asked for, and says that there are others', async () => {
    const { chosen, more } = await ask('returns parcels candles lamp', 1)
    expect([chosen.length, more]).toEqual([1, true])
  })
  test('is ended by its signal', async () => {
    const large = Array.from({ length: 40 }, (_, i) => shelved(`Book ${i}`, `# Chapter\n\n${'A sentence about nothing much. '.repeat(20_000)}`))
    const stop = new AbortController()
    const search = searchDocuments('lantern', large, 3, stop.signal)
    stop.abort(new Error('enough'))
    await expect(search).rejects.toThrow('enough')
  })
})

describe('for an index that finds the parts first (#1994)', () => {
  /** Beginnings and endings from all over the list of endings, some of them inside of others. */
  const STEMS = ['a', 'day', 'retu', 'return', 'deliver', 'rechn', 'über', 'widerruf', 'kündig', 'station', 'mention', 'x9', '2027', '配送']
  const TAILS = ['', 's', 'es', 'ed', 'er', 'ing', 'y', 'ies', 'ion', 'ions', 'ation', 'ations', 'ment', 'ments', 'n', 'en', 'em', 'r', 't', 'te', 'ten', 'ung', 'ungen', 'ungens', 'xyz', 'sfrist', 'able']
  const WORDS = [...new Set(STEMS.flatMap((stem) => TAILS.map((tail) => stem + tail)))]

  test('every form of a word begins with its start, so none of them is missed', () => {
    const missed = WORDS.flatMap((word) => WORDS.filter((other) => likeness(word, other) > 0 && !other.startsWith(startOf(word))).map((other) => `${word} (${startOf(word)}): ${other}`))
    expect(missed).toEqual([])
    expect(WORDS.filter((word) => !word.startsWith(startOf(word)))).toEqual([])
  })
  test.each([['returns', 'retu'], ['returned', 'retu'], ['day', 'day'], ['', ''], ['days', 'days'], ['widerrufsfrist', 'widerrufsf']])('the start of "%s" is "%s"', (word, start) => {
    // a longer one would miss a form, and a shorter one finds more than it has to
    expect(startOf(word).startsWith(start) || start.startsWith(startOf(word))).toBe(true)
    expect(startOf(word).length).toBeGreaterThanOrEqual(Math.min(4, word.length))
  })

  const parts = SHOP.flatMap((of) => of.parts.map((part) => ({ of, part })))
  /** What an index knows of all parts. */
  const counted = (question: string) => {
    const texts = parts.map(({ part }) => wordsOf(part.text))
    const words = [...new Set(wordsOf(question))]
    return { parts: texts.length, words: texts.reduce((sum, { length }) => sum + length, 0), having: words.map((word) => texts.filter((text) => text.some((other) => likeness(word, other) > 0)).length) }
  }
  test.each(['returned lamp days', 'parcel Austria', 'Geräte zurück', 'candles taken back'])('%s: the parts that it finds get the order that they have among all of them', async (question) => {
    const words = tellingWords(wordsOf(question)).join(' ')
    const whole = await chooseParts(words, SHOP.map((of) => ({ of, parts: of.parts })), 10)
    const found = SHOP.map((of) => ({ of, parts: of.parts.filter(({ text, place }) => wordsOf(`${of.title} ${place} ${text}`).some((word) => wordsOf(words).some((asked) => likeness(asked, word) > 0))) })).filter((one) => one.parts.length > 0)
    const some = await chooseParts(words, found, 10, { among: counted(words) })
    const told = ({ chosen }: { chosen: Array<{ of: Shelved; place: string }> }) => chosen.map(({ of, place }) => `${of.title}: ${place}`)
    expect(some.chosen.length).toBeGreaterThan(0)
    expect(told(some)).toEqual(told(whole).slice(0, some.chosen.length))
  })
  test('a document without a word of the question is not there, because the index did not find it by its words', async () => {
    const all = SHOP.map((of) => ({ of, parts: of.parts }))
    expect((await chooseParts('helicopter', all, 5)).chosen.length).toBeGreaterThan(0)
    expect(await chooseParts('helicopter', all, 5, { among: { parts: 900, words: 90_000 } })).toEqual({ chosen: [], more: false })
  })
  test('whatever else stands beside a part comes back with it', async () => {
    const { chosen } = await chooseParts('lamp', [{ of: { title: 'Returns' }, parts: [{ place: 'Time', text: 'A lamp.', id: 17 }] }], 1, { among: { parts: 5, words: 100, having: [0] } })
    expect(chosen).toEqual([{ of: { title: 'Returns' }, place: 'Time', text: 'A lamp.', id: 17 }])
  })
})
