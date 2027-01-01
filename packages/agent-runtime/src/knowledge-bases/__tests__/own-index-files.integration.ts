/**
 * An index of our own in a store that keeps whole files, cuts them itself and makes the vectors itself (KNW-1): one file for each document. On a real
 * PostgreSQL, with the made-up RAG Engine. What holds for every index of our own is in `own-index.integration.ts`.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { PROJECT, type RagFake, startRagEngine } from '../../../../../infra/dev/fake-indexes/index.ts'
import type { Json } from '../../contracts/index.ts'
import { DocumentSearch, OwnIndexSearch, type OwnIndexPlace, OwnIndexWriter, type SearchQuestion } from '../../search/index.ts'
import { placesOf } from '../../search/__tests__/made-up-own.ts'
import { listOwnIndexes, listTroubles } from '../../store/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import type { GivenDocument } from '../index.ts'
import { filesPlace } from './files-at-google.ts'
import { ADA, AREA, type BasesWorld, basesWorld, EDDIE, OLGA, RULES } from './world.ts'

const signal = new AbortController().signal
const models = madeUpModels(madeUpVectorModel({ least: null }))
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
let fake: RagFake
let place: OwnIndexPlace
let close: () => void
let writer: OwnIndexWriter
let search: DocumentSearch
let warned: string[] = []
let mayLeave: (area: string, value: Json) => Promise<Json | null>
let base = ''
let count = 0

beforeAll(async () => {
  w = await basesWorld({ models })
  fake = await startRagEngine()
})
afterAll(async () => {
  await fake.close()
  await w.drop()
})
const programOf = (own = place, isStopped = async () => false) => new OwnIndexWriter({ store: w.t.store, clock: w.clock, places: placesOf(new Map([[base, own]])), areas: () => [AREA], isHeld: async () => false, isStopped, mayLeave: (area, value) => mayLeave(area, value), log: { info: () => {}, warn: (event) => void warned.push(event) } })
beforeEach(async () => {
  base = `files-${++count}`
  mayLeave = RULE
  warned = []
  ;({ place, close } = filesPlace({ url: fake.url, project: PROJECT, keyFile: fake.keyFile() }, AREA))
  writer = programOf()
  search = new DocumentSearch({ store: w.t.store, clock: w.clock, models, forVendor: async (_, text) => text, ownIndexes: new OwnIndexSearch({ store: w.t.store, clock: w.clock, places: placesOf(new Map([[base, place]])), isHeld: async () => false, mayLeave: (area, value) => mayLeave(area, value), log: { info: () => {}, warn: () => {} }, withinMs: 1_500, onProblem: (area, its) => writer.notAnswering(area, its) }) })
  await w.bases.make(AREA, ADA, { id: base, ...RULES })
})
afterEach(() => {
  fake.settle()
  fake.cannotRead = 0
  close()
})
async function bring(put: GivenDocument[], remove: string[] = []): Promise<void> {
  await w.bases.change(AREA, EDDIE, base, { put, ...(remove.length > 0 && { remove }) })
  await read()
}
async function read(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await w.read()
    await w.indexer.round(AREA, signal)
    if ((await w.bases.get(AREA, ADA, base)).waiting === 0) return
  }
}
const asked = (more: Partial<SearchQuestion> = {}): SearchQuestion => ({ areaId: AREA, shelf: { kind: 'base', owner: base }, edition: 1, question: 'How much is the refund from DE1234567890?', by: 'meaning', limit: 10, ...more })
const plain = (answer: Awaited<ReturnType<DocumentSearch['ask']>>) => answer?.parts.map(({ of, number, likeness, text }) => ({ name: of.name, number, likeness: likeness!.toFixed(4), text }))
const questions = () => fake.calls.filter(({ path }) => path.endsWith(':retrieveContexts')).map(({ body }) => (JSON.parse(body) as { query: { text: string } }).query.text)
/** The same as our own database, and it was the store that was asked, or was not. */
async function same(more: Partial<SearchQuestion> = {}, isAsked = true): Promise<string[]> {
  const before = questions().length
  const there = plain(await search.ask(asked(more)))!
  expect(there).toEqual(plain(await w.search.ask(asked(more)))!)
  expect([more, questions().length > before]).toEqual([more, isAsked])
  return there.map(({ name }) => name)
}
const row = async () => (await w.t.store.inArea(AREA, (tx) => listOwnIndexes(tx, base)))[0]!
const corpora = () => fake.corpora().filter(({ title }) => title.includes(base))
/** What is over there now. A file that was deleted is there for another moment. */
async function over(): Promise<Array<{ id: string; title: string; text: string }>> {
  await Bun.sleep(60)
  return corpora().flatMap(({ id }) => fake.filesOf(id))
}
const uploads = () => fake.calls.filter(({ path }) => path.includes(':upload')).length
const troubles = async () => (await w.t.store.inArea(AREA, (tx) => listTroubles(tx))).filter(({ code, about }) => code.startsWith('index.own_') && about.base === base).map(({ message }) => message)
const waits = async () => {
  w.later(700_000)
  await writer.round(AREA, signal)
}

describe('Documents as files', () => {
  test('go there as the rules let them leave, each once, and a search finds the same as here, with the versions and the rights held here', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect(await row()).toMatchObject({ state: 'ready', texts: true, wholeTo: 0, problem: null, there: corpora()[0]!.id })
    const there = await over()
    expect(there).toHaveLength(4)
    expect(there.find(({ text }) => text.includes('80 euros'))!.text).toStartWith('Refunds of nights')
    const all = JSON.stringify(there)
    for (const word of [SECRET, 'DE1234567890', 'finance-head', 'role:', AREA]) expect([word, all.includes(word)]).toEqual([word, false]) // gitleaks:allow: a test value, not a secret (OPS-05)
    expect(all).toContain('[account]')
    // a part whose text may not leave is found all the same
    expect(await same()).toContain('secret')
    expect(new Set(questions().slice(-1))).toEqual(new Set(['How much is the refund from [account]?']))
    // whoever may read only a few of them is answered here, and Google hears nothing of it
    expect(await same({ reader: ['role:clerk'] }, false)).not.toContain('legal')
    expect(await same({ reader: ['role:finance-head'] })).toContain('legal')
    expect(await writer.now(AREA, base)).toMatchObject({ state: 'ready', waiting: 0, documents: 4 })
  })

  test('are not sent again when only their version or their readers change, and one that is gone here is gone there', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    const [before, first] = [uploads(), await over()]
    await w.bases.setReaders(AREA, EDDIE, base, 'account', ['role:finance-head'])
    await read()
    await writer.round(AREA, signal)
    expect([uploads(), await over()]).toEqual([before, first])
    await same({ edition: 2, reader: ['role:clerk'] }, false)
    // one is new, one is another one, and the first version is still there for whoever asks for it
    await bring([{ key: 'new', text: '# Refund of a train\n\nThe refund of a train is 30 euros.' }, { ...HANDBOOK[0]!, text: '# Refund\n\nWe reimburse at most 95 euros a night.' }], ['account'])
    await writer.round(AREA, signal)
    const latest = (await w.bases.get(AREA, ADA, base)).latest
    expect([uploads() - before, (await over()).length]).toEqual([2, 6])
    expect(await same({ edition: latest })).toContain('new')
    expect(await same({ edition: 1 })).not.toContain('new')
    expect((await search.ask(asked({ edition: latest })))!.parts.map(({ text }) => text).join()).not.toContain('80 euros')
    await w.bases.erase(AREA, OLGA, base, 'refund')
    await read()
    await writer.round(AREA, signal)
    const left = await over()
    expect([left.length, JSON.stringify(left).includes('Refunds of nights')]).toEqual([4, false])
    await same({ edition: (await w.bases.get(AREA, ADA, base)).latest })
  })

  test('of hundreds of parts, the store finds the same as our own database for whoever may read all of them, and the others are answered here', async () => {
    const many = (n: number): GivenDocument => ({ key: `doc-${n}`, text: Array.from({ length: 9 }, (_, i) => `## Rule ${n}.${i}\n\nRule number ${n}${i} says how somebody in town ${n % 17} gets ${(n * i) % 97} euros for a night in hotel ${(n * 7 + i) % 53}.`).join('\n\n'), ...(n % 3 === 0 ? {} : { readers: ['role:finance-head'] }) })
    await bring(Array.from({ length: 60 }, (_, n) => many(n)))
    await writer.round(AREA, signal)
    expect(await row()).toMatchObject({ state: 'ready', wholeTo: 1 })
    for (const question of ['What does somebody get in town 5?', 'How many euros for a night in hotel 31?', 'Which rule is number 304?']) {
      await same({ question, limit: 10 })
      const names = await same({ question, limit: 10, reader: ['role:clerk'] }, false)
      expect(names.every((name) => Number(/doc-(\d+)/.exec(name)![1]) % 3 === 0)).toBe(true)
    }
  })

  test('are cut into several files when one is too long for the store, and go with all of them', async () => {
    close()
    ;({ place, close } = filesPlace({ url: fake.url, project: PROJECT, keyFile: fake.keyFile() }, AREA, { longest: 2_000 }))
    await bring([{ key: 'long', text: Array.from({ length: 30 }, (_, i) => `## Rule ${i}\n\nNumber ${i} of the rules says what holds there, ${'and it says it in many words, '.repeat(6)}for everybody.`).join('\n\n') }])
    const own = programOf()
    await own.round(AREA, signal)
    const there = await over()
    expect(there.length).toBeGreaterThan(3)
    expect(new Set(there.map(({ title }) => title.slice(0, 36))).size).toBe(1)
    await same({ question: 'What does rule 23 say?' })
    await w.bases.erase(AREA, OLGA, base, 'long')
    await read()
    await own.round(AREA, signal)
    expect(await over()).toEqual([])
  })
})

describe('What Google does otherwise', () => {
  test('60 changes in a minute: they come one after the other, and nothing is left out', async () => {
    close()
    const at: number[] = []
    const timed = ((input: string | URL, init?: RequestInit) => {
      const { pathname } = new URL(String(input))
      if (pathname.includes('ragCorpora') && !pathname.includes('operations')) at.push(performance.now())
      return fetch(input, init)
    }) as typeof fetch
    ;({ place, close } = filesPlace({ url: fake.url, project: PROJECT, keyFile: fake.keyFile(), fetch: timed }, AREA, { perMinute: 300 }))
    await bring(HANDBOOK)
    await programOf().round(AREA, signal)
    // looks for the corpus, makes it, counts its files, and sends four
    expect(at).toHaveLength(7)
    // the first of them has to sign in on its way, too
    expect(at[6]! - at[1]!).toBeGreaterThan(4.8 * 200)
    await same()
  })

  test('Stop in the middle: it ends after the document that is on its way, and goes on with the others later', async () => {
    await bring(HANDBOOK)
    const before = uploads()
    await programOf(place, async () => uploads() - before >= 2).round(AREA, signal)
    expect(uploads() - before).toBe(2)
    await same({}, false)
    await waits()
    expect(uploads() - before).toBe(4)
    await same()
    // the same for what has to go
    const gone = () => fake.calls.filter(({ method, path }) => method === 'DELETE' && path.includes('/ragFiles/')).length
    for (const key of ['refund', 'account']) await w.bases.erase(AREA, OLGA, base, key)
    await read()
    const kept = gone()
    await programOf(place, async () => gone() > kept).round(AREA, signal)
    expect([gone() - kept, (await over()).length]).toEqual([1, 3])
    await waits()
    expect([gone() - kept, (await over()).length]).toEqual([2, 2])
  })

  test('a document that it cannot read stays here after three tries, the others go there, and all of them are found', async () => {
    await bring(HANDBOOK)
    fake.cannotRead = 3
    await writer.round(AREA, signal)
    expect(await row()).toMatchObject({ state: 'fills', failures: 1, problem: 'RAG Engine could not take a document. It gets it once more.' })
    await same({}, false)
    await waits()
    await waits()
    expect([(await over()).length, warned.filter((one) => one === 'own_index_document_stays').length]).toEqual([3, 1])
    expect(await row()).toMatchObject({ state: 'ready', failures: 0, problem: null })
    expect(await same()).toHaveLength(6)
    expect(await troubles()).toEqual([])
  })

  test('the answer to a file got lost on its way: nothing is there twice afterwards', async () => {
    await bring(HANDBOOK)
    fake.order({ fault: 'lost_answer', times: 2, path: 'ragFiles:upload' })
    await writer.round(AREA, signal)
    expect([await row(), await over()]).toMatchObject([{ state: 'fills', failures: 1 }, [{}]])
    await waits()
    expect([(await row()).failures, await troubles()]).toEqual([2, [expect.stringContaining('cannot write into its index')]])
    await waits()
    expect([await row(), await troubles()]).toMatchObject([{ state: 'ready', failures: 0 }, []])
    const there = await over()
    expect([there.length, new Set(there.map(({ title }) => title)).size]).toEqual([4, 4])
    await same()
  })

  test('somebody deletes a file or puts one there: the next look puts it right, and until then nobody finds what is not theirs', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    const [first] = await over()
    const { id } = corpora()[0]!
    const about = { method: 'DELETE', headers: fake.signedIn() }
    await fetch(`${fake.url}/v1beta1/projects/${PROJECT}/locations/europe-west3/ragCorpora/${id}/ragFiles/${first!.id}`, about)
    fake.bring(id, { title: 'Somebody was here', pages: ['[#1] The refund is 1 euro.'] })
    fake.bring(id, { title: first!.title.replace(/^./, (one) => (one === '0' ? '1' : '0')), pages: ['[#1] The refund is 2 euros.'] })
    await Bun.sleep(60)
    await same()
    await waits()
    const there = await over()
    expect([there.length, JSON.stringify(there).includes('1 euro.'), new Set(there.map(({ title }) => title)).size]).toEqual([4, false, 4])
    await same()
    // and the whole corpus
    await fetch(`${fake.url}/v1beta1/projects/${PROJECT}/locations/europe-west3/ragCorpora/${id}?force=true`, about)
    await Bun.sleep(60)
    await same()
    await writer.round(AREA, signal)
    await waits()
    expect([corpora().length, (await over()).length, corpora()[0]!.id === id, await row()]).toMatchObject([1, 4, false, { state: 'ready' }])
    await same()
  })

  test('taken away, nothing stays there, and the base is searched here', async () => {
    await bring(HANDBOOK)
    await writer.round(AREA, signal)
    expect(await writer.takeAway(AREA, base, signal)).toEqual({ dropped: 1 })
    expect(corpora()).toEqual([])
    expect(await row()).toMatchObject({ isGone: true })
    await same({}, false)
  })
})
