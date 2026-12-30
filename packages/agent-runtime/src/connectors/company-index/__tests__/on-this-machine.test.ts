/** The made-up indexes of `agents:dev --features=knowledge,outside_index` (infra/dev/fake-indexes.ts): what their page says to type is right, for each store, with the model of the vectors and without. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { EVERYBODY, HANDBOOK_INDEX, type MadeUpStores, PARTS, startFakeIndexes } from '../../../../../../infra/dev/fake-indexes.ts'
import { readBy } from '../../../search/stores/index.ts'
import { type Around, CompanyIndexLines, type CompanyIndexSettings, IndexAway, type StoreName } from '../index.ts'

interface Page {
  hasVectors: boolean
  stores: Array<{ system: string; address: string; machine?: string; port?: string; database?: string; index?: string; key?: string; user?: string; password?: string; project?: string; region?: string; keyFile?: string; dataStores?: string[]; corpora?: { handbook: string; drive: string } }>
  fields: { text: string; title: string; address: string; whoMaySeeIt: string; lastChange: string }
}
const NAMES: Record<string, StoreName> = { Qdrant: 'qdrant', 'Azure AI Search': 'azure-ai-search', OpenSearch: 'opensearch', Neo4j: 'neo4j', SingleStore: 'singlestore', ArangoDB: 'arangodb' }
/** The nearer a part stands to the first one, the more alike. */
const VECTORS = PARTS.map((_, n) => [Math.cos(n / 10), Math.sin(n / 10), 0, 0])
const around: Around = { areaId: 'finance', connection: 'index-help', timeoutMs: 5_000 }

for (const vectors of [VECTORS, null]) {
  describe(vectors ? 'with vectors' : 'without the model there are only words', () => {
    let started: MadeUpStores
    let page: Page
    beforeAll(async () => {
      started = await startFakeIndexes({ vectors })
      page = (await (await fetch(`${started.origin}/_dev`)).json()) as Page
    })
    afterAll(() => started.stop())
    const linesTo = ({ system, address, machine, port, database, key, user, password }: Page['stores'][number]) => {
      const settings = { base: 'help', use: 'read', store: NAMES[system], ...(machine ? { host: machine, port: Number(port), tls: 'off' } : { url: address }), ...(database && { database }), sign_in: key ? 'key' : 'password', ...(user && { user }) } as unknown as CompanyIndexSettings
      return new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings, secret: (key ?? password)! }) })
    }

    for (const system of Object.keys(NAMES)) test(system, async () => {
      expect(page.hasVectors).toBe(vectors !== null)
      const store = NAMES[system]!
      const its = page.stores.find((one) => one.system === system)!
      const lines = linesTo(its)
      const index = its.index ?? HANDBOOK_INDEX
      const look = await lines.with(store, around, (one, line, signal) => one.look(line, index, signal))
      expect(look.parts).toBe(PARTS.length)
      const vector = look.fields.find(({ kind, size }) => kind === 'vector' && size === 4 && vectors !== null)?.name
      const place = { index, also: [], look, fields: { text: page.fields.text, title: page.fields.title, address: page.fields.address, rights: page.fields.whoMaySeeIt, date: page.fields.lastChange, ...(vector !== undefined && { vector }) } }
      const bonus = (who: string[]) => lines.with(store, around, (one, line, signal) => one.byWords(line, place, { words: ['bonus'], most: 5, filter: readBy(page.fields.whoMaySeeIt, [EVERYBODY, ...who], look), signal }))
      expect((await bonus(['clerk'])).length).toBe(0)
      expect((await bonus(['finance-head'])).map(({ values }) => [values.title, values.url])).toEqual([['Bonus of the sales team', 'https://help.example.test/bonus']])
      if (vectors) {
        const near = await lines.with(store, around, (one, line, signal) => one.byMeaning(line, place, { vector: vectors[0]!, most: 3, filter: readBy(page.fields.whoMaySeeIt, [EVERYBODY], look), signal }))
        expect(near.map(({ values }) => values.content)).toEqual(PARTS.slice(0, 3).map(({ text }) => text))
      }
      lines.close()
    })
  })
}

test('Vertex AI Search', async () => {
  const started = await startFakeIndexes()
  const page = (await (await fetch(started.origin)).json()) as Page
  const { address, project, region, keyFile, dataStores } = page.stores.find((one) => one.system === 'Vertex AI Search')!
  const secret = await (await fetch(keyFile!)).text()
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: 'vertex-ai-search', url: address, project, region, sign_in: 'key' } as unknown as CompanyIndexSettings, secret }) })
  const all = await lines.with('vertex-ai-search', around, (one, line, signal) => one.all!(line, 10, signal))
  expect(all.map(({ index }) => index).sort()).toEqual(dataStores!.toSorted())
  const look = await lines.with('vertex-ai-search', around, (one, line, signal) => one.look(line, 'handbook', signal))
  expect(look.documents).toBe(PARTS.length)
  const place = { index: 'handbook', also: [], look, fields: { text: '(text)', title: '(title)', rights: page.fields.whoMaySeeIt } }
  const bonus = (who: string[]) => lines.with('vertex-ai-search', around, (one, line, signal) => one.byQuestion!(line, place, { question: 'bonus', most: 5, filter: readBy('roles', [EVERYBODY, ...who], look), signal }))
  expect((await bonus(['clerk'])).length).toBe(0)
  expect((await bonus(['finance-head'])).map(({ values }) => values['(title)'])).toEqual(['Bonus of the sales team.pdf'])
  lines.close()
  await started.stop()
})

test('the RAG Engine', async () => {
  const started = await startFakeIndexes()
  const page = (await (await fetch(started.origin)).json()) as Page
  const { address, project, region, keyFile, corpora } = page.stores.find((one) => one.system === 'RAG Engine')!
  const secret = await (await fetch(keyFile!)).text()
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: 'rag-engine', url: address, project, region, sign_in: 'key' } as unknown as CompanyIndexSettings, secret }) })
  const all = await lines.with('rag-engine', around, (one, line, signal) => one.all!(line, 10, signal))
  expect(all.map(({ index }) => index)).toEqual([corpora!.handbook, corpora!.drive])
  const look = await lines.with('rag-engine', around, (one, line, signal) => one.look(line, corpora!.handbook, signal))
  expect(look.documents).toBe(PARTS.length)
  const place = { index: corpora!.handbook, also: [], look, fields: { text: '(text)', title: '(title)', rights: page.fields.whoMaySeeIt } }
  const first = async (who: string[]) => (await lines.with('rag-engine', around, (one, line, signal) => one.byQuestion!(line, place, { question: 'What is the bonus of the sales team?', most: 5, filter: readBy('roles', [EVERYBODY, ...who], look), signal })))[0]!.values['(title)']
  expect(await first(['clerk'])).not.toBe('Bonus of the sales team.pdf')
  expect(await first(['finance-head'])).toBe('Bonus of the sales team.pdf')
  lines.close()
  await started.stop()
})

test('a database is away for as long as somebody wants', async () => {
  const started = await startFakeIndexes()
  const { stores } = (await (await fetch(started.origin)).json()) as Page
  const order = (body: unknown) => fetch(`${started.origin}/_dev/faults`, { method: 'POST', body: JSON.stringify(body) })
  for (const system of ['Neo4j', 'SingleStore'] as const) {
    const store = NAMES[system]!
    const { machine, port, database, user, password, index } = stores.find((one) => one.system === system)!
    const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store, host: machine, port: Number(port), database, tls: 'off', user, sign_in: 'password' } as unknown as CompanyIndexSettings, secret: password! }) })
    const look = () => lines.with(store, { ...around, timeoutMs: 2_000 }, (one, line, signal) => one.look(line, index!, signal)).then(({ parts }) => parts, (error) => error instanceof IndexAway)
    expect(await look()).toBe(PARTS.length)
    await order({ store, fault: 'unavailable' })
    expect(await look()).toBe(true)
    await order({ store })
    expect(await look()).toBe(PARTS.length)
    lines.close()
  }
  await started.stop()
}, 20_000)

test('a store can be told to fail, and to go well again', async () => {
  const started = await startFakeIndexes()
  const page = (await (await fetch(started.origin)).json()) as Page
  const { address, key } = page.stores[0]!
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'read', store: 'qdrant', url: address, sign_in: 'key' } as unknown as CompanyIndexSettings, secret: key! }) })
  const order = async (body: unknown) => (await fetch(`${started.origin}/_dev/faults`, { method: 'POST', body: JSON.stringify(body) })).status
  const look = () => lines.with('qdrant', { ...around, timeoutMs: 1_000 }, (one, line, signal) => one.look(line, HANDBOOK_INDEX, signal)).then(({ parts }) => parts, (error) => error instanceof IndexAway)
  expect(await look()).toBe(PARTS.length)
  expect(await order({ store: 'qdrant', fault: 'unavailable', times: 100 })).toBe(200)
  expect(await look()).toBe(true)
  expect(await order({ store: 'qdrant' })).toBe(200)
  expect(await look()).toBe(PARTS.length)
  expect(await order({ store: 'nothing', fault: 'unavailable' })).toBe(400)
  expect(await order({ store: 'qdrant', fault: 'nothing' })).toBe(400)
  expect(await order(null)).toBe(400)
  lines.close()
  await started.stop()
})
