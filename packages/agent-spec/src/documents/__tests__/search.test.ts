/** The search in the documents of a package, as Studio shows it to a person who tries a question. What the Runtime does with it is tested there. */
import { describe, expect, test } from 'bun:test'
import { partsOfDocument, searchDocuments, type Shelved } from '../index.ts'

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
    expect(search).rejects.toThrow('enough')
  })
})
