/** What is special about ArangoDB: its versions, its index over the vectors, which learns once, and documents whose form nobody has written down. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { type IndexFake, startArango } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { type HttpLine, type IndexStore, NO_END, type OwnPart } from '../../../search/stores/index.ts'
import { CompanyIndexLines, type CompanyIndexSettings } from '../index.ts'
import { handbook, question, vectorAt } from './handbook.ts'
import { OWNERS, sender } from './owners.ts'

const headers = { authorization: `Basic ${btoa('reader:made-up-word')}` }
const near = (line: HttpLine, store: IndexStore<HttpLine>, signal: AbortSignal, readers: string[] | null) => store.own!.near(line, 'nexgile_many', { vector: vectorAt(0, 3), most: 5, version: 1, readers, documents: null, signal })
async function at<T>({ url }: Pick<IndexFake, 'url'>, work: (store: IndexStore<HttpLine>, line: HttpLine, signal: AbortSignal) => Promise<T>): Promise<T> {
  const settings = { base: 'handbook', use: 'write', store: 'arangodb', sign_in: 'password', user: 'reader', url, database: 'handbooks' } as CompanyIndexSettings
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings, secret: 'made-up-word' }) })
  try {
    return await lines.with('arangodb', { areaId: 'support', connection: 'index-handbook', timeoutMs: 20_000, mayWrite: true }, work as never) as T
  } finally {
    lines.close()
  }
}
const said = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)

describe('ArangoDB', () => {
  let fake: IndexFake
  const send = (method: string, path: string, body?: unknown) => sender({ url: fake.url, headers })(method, `/_db/handbooks/_api/${path}`, body)
  const indexes = async (): Promise<string[]> => ((await send('GET', 'index?collection=nexgile_many')).indexes as Array<{ name: string; type: string }>).filter(({ type }) => type === 'vector').map(({ name }) => name)
  beforeAll(async () => {
    fake = await startArango()
    await sender({ url: fake.url, headers })('POST', '/_db/_system/_api/database', { name: 'handbooks' })
  })
  afterAll(() => fake.close())

  test('a version whose index cannot do what is needed is refused before anything is asked of it', async () => {
    const old = await startArango({ version: '3.12.9' })
    const message = 'This is ArangoDB 3.12.9, whose index over vectors cannot do what is needed here. The version 3.12.10 or a later one is needed.'
    try {
      await sender({ url: old.url, headers })('POST', '/_db/_system/_api/database', { name: 'handbooks' })
      const before = old.called()
      expect(await said(at(old, (store, line, signal) => store.look(line, 'handbook', signal)))).toMatchObject({ code: 'cannot', message })
      expect(await said(at(old, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 3, signal)))).toMatchObject({ code: 'cannot', message })
      expect(old.called() - before).toBe(2)
    } finally {
      await old.close()
    }
  })
  test('a program that was started without such an index says it when a base moves there, and what to do', async () => {
    const without = await startArango({ hasVectors: false })
    try {
      await sender({ url: without.url, headers })('POST', '/_db/_system/_api/database', { name: 'handbooks' })
      expect(await said(at(without, ({ own }, line, signal) => own!.make(line, 'nexgile_x', 3, signal)))).toMatchObject({ code: 'cannot', message: 'This ArangoDB was started without an index over vectors. Whoever runs it adds "--vector-index true" to its start.' })
    } finally {
      await without.close()
    }
  })
  test('a database that is not there', async () => {
    const empty = await startArango()
    expect(await said(at(empty, (store, line, signal) => store.look(line, 'handbook', signal)))).toMatchObject({ code: 'no_index', message: 'ArangoDB has no such database, or this account may not see it.' })
    await empty.close()
  })

  test('few parts are compared one by one; many get an index, which is made anew when they are four times as many', async () => {
    const part = (n: number): OwnPart => ({ id: `part-${n}`, document: `document-${n % 100}`, number: n, vector: vectorAt(n % 60, 3), since: 1, until: NO_END, readers: [n % 2_000 === 0 ? 'legal' : 'everyone'] })
    const parts = Array.from({ length: 40_500 }, (_, n) => part(n))
    await at(fake, async (store, line, signal) => {
      const own = store.own!
      await own.make(line, 'nexgile_many', 3, signal)
      expect(await indexes()).toEqual([])
      await own.put(line, 'nexgile_many', parts.slice(0, 10_000), signal)
      expect(await indexes()).toEqual([])
      await own.put(line, 'nexgile_many', parts.slice(10_000, 10_500), signal)
      expect(await indexes()).toEqual(['near_0'])
      expect((await near(line, store, signal, null)).map(({ likeness }) => likeness)).toEqual([1, 1, 1, 1, 1])
      // the older one stays until the new one is there
      await own.put(line, 'nexgile_many', parts.slice(10_500), signal)
      expect(await indexes()).toEqual(['near_0', 'near_1'])
      await own.put(line, 'nexgile_many', parts.slice(0, 1), signal)
      expect(await indexes()).toEqual(['near_1'])
      // a person who may see only a few of them gets the nearest of these, however many others are nearer
      expect((await near(line, store, signal, ['legal'])).map(({ number }) => number)).toEqual([0, 6_000, 12_000, 18_000, 24_000])
      await own.drop(line, 'nexgile_many', signal)
    })
  }, 60_000)

  test('a word in a view with another analyzer, a field that no view knows, and a list of numbers without an index', async () => {
    await OWNERS.arangodb!({ url: fake.url, headers }, { name: 'plain', parts: handbook(12, 40), size: 40, element: 'float32' })
    await send('DELETE', 'index/plain/near')
    await send('DELETE', 'view/plain_words')
    await send('POST', 'view', { name: 'exactly', type: 'arangosearch', links: { plain: { fields: { text: { analyzers: ['identity'] }, title: { analyzers: ['identity', 'text_de'] } } } } })
    await at(fake, async (store, line, signal) => {
      const look = await store.look(line, 'plain', signal)
      const about = (name: string) => look.fields.find((one) => one.name === name)
      expect([about('text')!.words, about('title')!.words, about('title')!.by]).toEqual([false, true, '["exactly","text_de"]'])
      expect(about('vector')).toMatchObject({ kind: 'vector', size: 40, measure: 'cosine' })
      const place = { index: 'plain', fields: { text: 'text', vector: 'vector' }, also: [], look }
      expect(store.can(place)).toEqual({ words: null, meaning: true, write: true })
      expect(await store.byMeaning(line, place, { vector: question(40), most: 3, filter: null, signal })).toHaveLength(3)
    })
  })
})
