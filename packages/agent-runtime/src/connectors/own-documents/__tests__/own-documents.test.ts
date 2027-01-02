/** The documents of a package: what a search finds in them, that nothing found is said as nothing found, and how long the largest package takes. */
import { describe, expect, test } from 'bun:test'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { createOwnDocuments } from '../index.ts'

const doc = (id: string, body: string, more: Partial<PackageDocument> = {}): PackageDocument => ({ id, title: id, body, ...more })
const source = (documents: Record<string, PackageDocument>) => ({ documents, facts: {}, links: {}, objects: {} })
const all = (...documents: PackageDocument[]) => Object.fromEntries(documents.map((one) => [one.id, one]))
const SHOP = all(
  doc('returns', '# Returns\n\n## Time\n\nA lamp can be returned within 30 days.\n\n## Exceptions\n\nCandles are not taken back.\n', { title: 'Returns of the shop', source: 'returns.pdf', date: '2027-01-02' }),
  doc('parcels', '# Parcels\n\nA parcel to Austria costs 7.90 euros.\n\n| Country | Fee |\n| --- | --- |\n| France | 9.90 |\n| Spain | 12.50 |\n', { title: 'Parcels', source: 'https://docs.shop.test/parcels' }),
)
const FIELDS: JsonObject = { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, address: { type: 'string' }, version: { type: 'string' }, changed_at: { type: 'string', format: 'date-time', nullable: true }, place: { type: 'string' }, text: { type: 'string' } } } }
const call = (question: string, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'shop', connection: 'papers', operation: { search: '${input.question}', limit: 3 }, input: { question }, outputSchema: FIELDS, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 30_000, ...more,
})
const NOW = () => new Date('2027-02-03T10:00:00Z')

describe('a search in the documents of a package', () => {
  const shop = createOwnDocuments(source(SHOP), { now: NOW })
  const ask = async (question: string, more?: Partial<ToolCall>) => {
    const outcome = await shop.read(call(question, more))
    if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
    return { ...outcome, output: outcome.output as Array<Record<string, string | null>> }
  }

  test('gives the part that fits, with its place, its version and its day', async () => {
    const { output, documents, notes, more } = await ask('How many days do I have to return a lamp?')
    expect(output[0]).toEqual({ title: 'Returns of the shop', address: 'documents/returns.md', version: expect.stringMatching(/^[0-9a-f]{12}$/), changed_at: '2027-01-02T00:00:00Z', place: 'Returns > Time', text: 'A lamp can be returned within 30 days.' })
    expect(documents).toEqual([{ page: 'documents/returns', title: 'Returns of the shop', address: 'documents/returns.md', version: output[0]!.version!, changedAt: '2027-01-02T00:00:00Z', why: null, parts: [], places: ['Returns > Time', 'Returns > Exceptions'] }])
    expect([notes, more]).toEqual([[], false])
  })

  test('a table keeps the names of its columns, and an address of the source is where a person opens it', async () => {
    const [first] = (await ask('fee Spain')).output
    expect(first).toMatchObject({ address: 'https://docs.shop.test/parcels', changed_at: null })
    expect(first!.text).toContain('| Country | Fee |')
    expect(first!.text).toContain('Spain')
  })

  test('nothing found is said as nothing found, also when the small words of the question stand everywhere', async () => {
    for (const question of ['Which museum is open on Sunday?', 'Wie ist das mit der Garantie?', 'zebra']) {
      const { output, documents, notes } = await ask(question)
      expect([question, output, documents]).toEqual([question, [], []])
      expect(notes).toEqual([expect.stringMatching(/^Nothing was found in the documents of this package\. .* say that you do not know\.$/)])
    }
  })

  test('other forms of a word, capital letters and another way to write the same letters', async () => {
    for (const question of ['RETURNING', 'returned lamps', 'ｌａｍｐ', 'candle']) expect([question, (await ask(question)).output[0]?.title]).toEqual([question, 'Returns of the shop'])
  })

  test('a list of texts names the document, its place and its version', async () => {
    const outcome = await shop.read(call('candles', { outputSchema: { type: 'array', items: { type: 'string' } } }))
    expect(outcome).toMatchObject({ kind: 'done', output: [expect.stringMatching(/^Returns of the shop, Returns > Exceptions\ndocuments\/returns\.md, version [0-9a-f]{12}, changed 2027-01-02T00:00:00Z\n\nCandles are not taken back\.$/)] })
  })

  test('no word, a decision, a write, and a search that is ended', async () => {
    expect(await shop.read(call('?!'))).toMatchObject({ kind: 'refused', code: 'bad_input' })
    expect(await shop.read(call('lamp', { onlyPages: [] }))).toMatchObject({ kind: 'refused', code: 'only_explains' })
    expect(await shop.write(call('lamp'), new AbortController().signal)).toMatchObject({ kind: 'refused', code: 'read_only' })
  })

  test('one document by its number, for whoever rests on it later', async () => {
    const about = { areaId: 'shop', connection: 'papers', forPerson: null, timeoutMs: 1000 }
    expect(await shop.document!({ ...about, page: 'documents/returns', withText: false })).toMatchObject({ kind: 'done', document: { page: 'documents/returns', why: null, parts: [] } })
    expect(await shop.document!({ ...about, page: 'documents/returns', withText: true })).toMatchObject({ document: { parts: [{ place: 'Returns > Time' }, { place: 'Returns > Exceptions' }] } })
    for (const page of ['documents/other', 'documents/constructor', '__proto__', '']) expect(await shop.document!({ ...about, page, withText: false })).toMatchObject({ kind: 'done', document: null })
  })

  test('another text is another version, and the same text in another package is the same one', async () => {
    const version = async (documents: Record<string, PackageDocument>) => {
      const outcome = await createOwnDocuments(source(documents)).document!({ areaId: 'a', connection: 'b', forPerson: null, timeoutMs: 1000, page: 'documents/returns', withText: false })
      return outcome.kind === 'done' && outcome.document!.version
    }
    expect(await version(SHOP)).toBe(await version({ returns: SHOP.returns! }))
    expect(await version(SHOP)).not.toBe(await version({ returns: { ...SHOP.returns!, body: `${SHOP.returns!.body} ` } }))
  })
})

test('the largest package answers in seconds, and everything else goes on meanwhile', async () => {
  const words = ['lamp', 'glass', 'order', 'invoice', 'parcel', 'customer', 'number', 'return', 'street', 'window', 'winter', 'office', 'letter', 'answer', 'doctor', 'garden']
  const text = Array.from({ length: 9_000 }, (_, i) => `${i % 40 === 0 ? `\n## Chapter ${i}\n\n` : ''}${words[(i * 7) % 16]} ${words[(i * 3) % 16]} ${words[(i * 11 + 5) % 16]} are kept with the ${words[(i * 5) % 16]} of the year ${1900 + (i % 100)}.`).join('\n')
  const many = createOwnDocuments(source(all(...Array.from({ length: 35 }, (_, i) => doc(`d${i}`, `${text}\n\nThis is number ${i}.${i === 20 ? '\n\n# Rare\n\nThe quokka lives here.' : ''}`)))))
  let longest = 0
  let last = performance.now()
  const beat = setInterval(() => { longest = Math.max(longest, performance.now() - last); last = performance.now() }, 5)
  try {
    const begun = performance.now()
    const first = await many.read(call('Where does the quokka live?'))
    const cold = performance.now() - begun
    const again = performance.now()
    const second = await many.read(call('invoice of the customer in winter 1950'))
    const warm = performance.now() - again
    expect(first).toMatchObject({ kind: 'done', output: [{ title: 'd20', place: 'Rare' }] })
    expect(second).toMatchObject({ kind: 'done', more: true })
    console.log(`${Math.round((35 * text.length) / 1e6)} MB: first ${Math.round(cold)} ms, then ${Math.round(warm)} ms, longest pause ${Math.round(longest)} ms`)
    expect(cold).toBeLessThan(15_000)
    expect(warm).toBeLessThan(8_000)
    expect(longest).toBeLessThan(500)
  } finally {
    clearInterval(beat)
  }
}, 40_000)

describe('a search for one day (#2215)', () => {
  const TERMS = all(
    doc('terms-2026', '# Terms\n\nA lamp can be returned within 30 days.\n', { title: 'Terms of sale', fields: { 'valid until': '2026-12-31' } }),
    doc('terms-2027', '# Terms\n\nValid from 1 January 2027.\n\nA lamp can be returned within 14 days.\n', { title: 'Terms of sale 2027' }),
    doc('care', '# Care\n\nA lamp that was returned is cleaned within 3 days.\n', { title: 'Care' }),
  )
  const operation = { search: '${input.question}', holds_on: '${input.day}', limit: 5 }
  const ask = async (day?: string, documents = TERMS) => {
    const outcome = await createOwnDocuments(source(documents), { now: NOW }).read(call('lamp returned within days', { operation, input: { question: 'lamp returned within days', ...(day !== undefined && { day }) } }))
    if (outcome.kind !== 'done') return outcome
    return { read: (outcome.output as Array<{ title: string }>).map(({ title }) => title).sort(), why: Object.fromEntries(outcome.documents!.map(({ title, why }) => [title, why])), notes: outcome.notes! }
  }

  test('gives what held then, and what says no day at all', async () => {
    expect(await ask('2026-12-28')).toEqual({ read: ['Care', 'Terms of sale'], why: { Care: null, 'Terms of sale': null, 'Terms of sale 2027': 'not_now' }, notes: [] })
    expect(await ask('2027-01-05T09:00:00')).toEqual({ read: ['Care', 'Terms of sale 2027'], why: { Care: null, 'Terms of sale': 'not_now', 'Terms of sale 2027': null }, notes: [] })
  })

  test('without a day it finds all of them, as before', async () => {
    for (const day of [undefined, '']) expect(await ask(day)).toMatchObject({ read: ['Care', 'Terms of sale', 'Terms of sale 2027'] })
  })

  test('a sentence of the new terms that speaks of older orders brings them back for an older order', async () => {
    const both = all(doc('terms-2027', '# Terms\n\nValid from 1 January 2027.\n\nA lamp can be returned within 14 days.\n\n## Before\n\nFor orders placed before 1 January 2027, a lamp can be returned within 30 days.\n', { title: 'Terms of sale 2027' }))
    expect(await ask('2026-12-28', both)).toMatchObject({ why: { 'Terms of sale 2027': null } })
  })

  test('when nothing held then, no note says that there is no such text, and a day that is none is refused', async () => {
    const { care: _, 'terms-2026': __, ...only } = TERMS
    expect(await ask('2026-12-28', only)).toEqual({ read: [], why: { 'Terms of sale 2027': 'not_now' }, notes: [] })
    expect(await ask('last December')).toMatchObject({ kind: 'refused', code: 'bad_input', message: expect.stringContaining('such as 2026-12-28') })
  })
})
