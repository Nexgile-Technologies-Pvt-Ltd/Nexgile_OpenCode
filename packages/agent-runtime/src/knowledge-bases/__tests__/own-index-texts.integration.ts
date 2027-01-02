/**
 * An index of our own that holds the texts, too, because an administrator has said why (KNW-1), and one in a store that counts the requests or needs
 * hours until it finds something. On a real PostgreSQL; the store is made up. What holds for every index of our own is in `own-index.integration.ts`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { Json } from '../../contracts/index.ts'
import { DocumentSearch, OwnIndexSearch, type OwnIndexPlace, OwnIndexWriter, type SearchQuestion, VectorProblem } from '../../search/index.ts'
import { MadeUpOwn, placesOf } from '../../search/__tests__/made-up-own.ts'
import type { OwnIndex } from '../../search/stores/index.ts'
import { listOwnIndexes, listTroubles } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import type { GivenDocument } from '../index.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, RULES } from './world.ts'

const signal = new AbortController().signal
const models = madeUpModels(madeUpVectorModel({ least: null }))
/** Whoever has a name in them may not leave, and a number of an account leaves covered. */
const SECRET = 'Project Osprey'
const RULE = async (_: string, value: Json): Promise<Json | null> => {
  const words = JSON.stringify(value)
  return words.includes(SECRET) ? null : (JSON.parse(words.replace(/DE\d{10}/g, '[account]')) as Json)
}
const HANDBOOK: GivenDocument[] = [
  { key: 'refund', title: 'Refunds of nights', text: '# Refund\n\nWe reimburse at most 80 euros a night.\n\n## Time\n\nThe money is there after 14 days.' },
  { key: 'account', text: '# Account\n\nThe refund is paid from DE1234567890 each Friday.' },
  { key: 'legal', text: '# Refund of groups\n\nA large group gets 900 euros.', readers: ['role:finance-head'] },
  { key: 'secret', text: `# Plans\n\nThe refund is easy to find.\n\n## More\n\nThe refund of ${SECRET} is 5,000 euros.` },
]

let w: BasesWorld
let made: MadeUpOwn
let places: Map<string, OwnIndexPlace>
let writer: OwnIndexWriter
let search: DocumentSearch
let mayLeave: (area: string, value: Json) => Promise<Json | null>
let base = ''
let count = 0

beforeAll(async () => {
  w = await basesWorld({ models })
})
afterAll(() => w.drop())
beforeEach(async () => {
  base = `texts-${++count}`
  made = new MadeUpOwn()
  mayLeave = RULE
  put({ texts: true })
  const parts = { store: w.t.store, clock: w.clock, places: { of: (_: string, its: string) => places.get(its) ?? null, all: () => places, isIn: () => places.size > 0 }, isHeld: async () => false, mayLeave: (area: string, value: Json) => mayLeave(area, value), log: { info: () => {}, warn: () => {} } }
  writer = new OwnIndexWriter({ ...parts, areas: () => [AREA], isStopped: async () => false })
  search = new DocumentSearch({ store: w.t.store, clock: w.clock, models, forVendor: async (_, text) => text, ownIndexes: new OwnIndexSearch({ ...parts, withinMs: 1_000 }) })
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})
const put = (more: Partial<OwnIndexPlace>, own: Partial<OwnIndex<null>> = {}) => {
  places = new Map([[base, made.place(more, { ...made.own, ...own })]])
}
async function bring(put: GivenDocument[]): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put })
  for (let i = 0; i < 20; i++) {
    await w.read()
    await w.indexer.round(AREA, signal)
    if ((await w.bases.get(AREA, ADA, base)).waiting === 0) return
  }
}
const asked = (more: Partial<SearchQuestion> = {}): SearchQuestion => ({ areaId: AREA, shelf: { kind: 'base', owner: base }, edition: 1, question: 'How much is the refund from DE1234567890?', by: 'meaning', limit: 10, ...more })
const plain = (answer: Awaited<ReturnType<DocumentSearch['ask']>>) => answer?.parts.map(({ of, number, likeness, text }) => ({ name: of.name, number, likeness: likeness!.toFixed(4), text }))
/** The same as our own database, and it was the store that was asked. */
async function same(more: Partial<SearchQuestion> = {}, isAsked = true): Promise<string[]> {
  const before = made.calls.near
  const there = plain(await search.ask(asked(more)))!
  expect(there).toEqual(plain(await w.search.ask(asked(more)))!)
  expect(made.calls.near > before).toBe(isAsked)
  return there.map(({ name }) => name)
}
const rows = () => w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, base))
const over = () => [...made.indexes.values()].flatMap(({ parts }) => [...parts.values()])
const texts = () => over().map(({ text }) => text)
const troubles = async () => (await w.t.store.inArea(AREA, (tx) => listTroubles(tx))).filter(({ code, about }) => code.startsWith('index.own_') && about.base === base).map(({ message }) => message)

describe('An index with texts', () => {
  test('holds the texts and the names as the rules let them leave, is asked with the question as it may leave, and finds the same', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ state: 'ready', texts: true, wholeTo: 1, problem: null }])
    expect(over().find(({ text }) => text?.includes('80 euros'))).toMatchObject({ title: 'Refunds of nights' })
    expect(texts().filter((text) => text?.includes('[account]'))).toHaveLength(1)
    // a part that may not leave is there with its vector alone, and those beside it with their texts
    expect(texts().filter((text) => text === undefined)).toHaveLength(1)
    expect(texts().some((text) => text?.includes('easy to find'))).toBe(true)
    const all = JSON.stringify(over().map(({ vector: _, ...one }) => one))
    for (const word of [SECRET, 'DE1234567890', 'finance-head']) expect([word, all.includes(word)]).toEqual([word, false]) // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(await same()).toContain('secret')
    expect(await same({ reader: ['role:clerk'] })).not.toContain('legal')
    expect(new Set(made.questions.slice(-2))).toEqual(new Set(['How much is the refund from [account]?']))
    expect(made.mistakes).toEqual([])
  })

  test('is not asked a question that may not leave: it is answered here', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    await same({ question: `What is the refund of ${SECRET}?` }, false)
    mayLeave = () => Promise.reject(new VectorProblem('away', 'Nobody can look at it now.'))
    await same({}, false)
    expect(made.questions.join()).not.toContain(SECRET)
  })

  test('waits while nobody can say what may leave, and nothing goes there meanwhile', async () => {
    mayLeave = () => Promise.reject(new VectorProblem('away', 'Whoever looks for names in a text gives no answer.'))
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect([made.calls.put, await rows()]).toMatchObject([0, [{ state: 'fills', failures: 1, problem: 'Whoever looks for names in a text gives no answer.' }]])
    await same({}, false)
    mayLeave = RULE
    await writer.hurry(AREA, base)
    await writer.round(AREA, signal)
    expect(await rows()).toMatchObject([{ state: 'ready', failures: 0, problem: null }])
    await same()
  })

  test('its vectors are too long there: a part whose text may not leave stays here and is found all the same, also when the rule comes later', async () => {
    put({ texts: true }, { longest: 256 })
    mayLeave = async (_, value) => value
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect([texts().some((text) => text?.includes(SECRET)), (await rows())[0]!.wholeTo]).toEqual([true, 1])
    // now it may not, and the document gets other readers, so it is written once more
    mayLeave = RULE
    await bring([{ ...HANDBOOK[3]!, readers: ['role:clerk'] }])
    await writer.round(AREA, signal)
    expect([texts().some((text) => text?.includes(SECRET)), texts().every((text) => text !== undefined)]).toEqual([false, true])
    expect(await rows()).toMatchObject([{ state: 'ready', problem: null }])
    expect(await writer.now(AREA, base)).toMatchObject({ waiting: 0, parts: over().length })
    expect(await same({ edition: 2 })).toContain('secret')
    expect(await same({ edition: 2, reader: ['role:finance-head'] })).not.toContain('secret')
    expect(made.mistakes).toEqual([])
  })

  test('comes and goes with the answer of the administrator: another index, and the old one is deleted with what was in it', async () => {
    put({ texts: false })
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    const [without] = [...made.indexes.keys()]
    expect(texts().every((text) => text === undefined)).toBe(true)
    await same()
    expect(made.questions).toEqual([])
    put({ texts: true })
    await same({}, false)
    await writer.round(AREA, signal)
    expect([made.indexes.size, made.indexes.has(without!), await rows()]).toMatchObject([1, false, [{ texts: true, state: 'ready' }]])
    await same()
    put({ texts: false })
    await writer.round(AREA, signal)
    expect([made.indexes.size, texts().some((text) => text !== undefined), await rows()]).toMatchObject([1, false, [{ texts: false, state: 'ready' }]])
    await same()
    expect(made.mistakes).toEqual([])
  })
})

describe('A store that', () => {
  test('counts the requests: they come one after the other with a pause, and nothing is left out', async () => {
    const at: number[] = []
    made.before = (what) => void (what === 'put' && at.push(performance.now()))
    put({}, { atOnce: 5, perMinute: 300 })
    await bring([{ key: 'long', text: Array.from({ length: 24 }, (_, i) => `## Rule ${i}\n\nNumber ${i} of the rules says what holds there.`).join('\n\n') }])
    await writer.round(AREA, signal)
    expect(at.length).toBeGreaterThanOrEqual(5)
    for (const [i, time] of at.slice(1).entries()) expect(time - at[i]!).toBeGreaterThan(190)
    expect(await rows()).toMatchObject([{ state: 'ready' }])
    await same()
  })

  test('needs hours until it finds something: that is no failure for a day, the searches are answered here, and then somebody hears of it', async () => {
    put({}, { takesLong: true })
    made.answers = () => []
    // the minute in which it is asked again and again goes by at once
    const early = made.before
    made.before = (what) => void (what === 'near' && w.later(61_000))
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect([await rows(), await troubles()]).toMatchObject([[{ state: 'fills', failures: 0, problem: expect.stringMatching(/does not find them yet\. That can take some hours there\./) }], []])
    expect(await writer.now(AREA, base)).toMatchObject({ state: 'settles', problem: null, waiting: 0, parts: over().length })
    await same({}, false)
    const puts = made.calls.put
    w.later(24 * 3_600_000)
    await writer.round(AREA, signal)
    w.later(6_000)
    await writer.round(AREA, signal)
    expect([(await rows())[0]!.failures > 0, await troubles()]).toEqual([true, [expect.stringContaining('does not find them yet')]])
    made.answers = null
    made.before = early
    await writer.hurry(AREA, base)
    await writer.round(AREA, signal)
    expect([await rows(), made.calls.put, await troubles()]).toMatchObject([[{ state: 'ready', failures: 0, problem: null }], puts, []])
    await same()
  })
})
