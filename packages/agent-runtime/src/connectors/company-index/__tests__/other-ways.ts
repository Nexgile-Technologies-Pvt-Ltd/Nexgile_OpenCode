/**
 * An index that its owner made in another way than most do: customers kept apart, fields that the store was never told of, one name for two indexes,
 * ids that are numbers. Against the made-up service where that knows the same, and against the program itself.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MongoClient, ObjectId } from 'mongodb'
import { filterOf, type IndexFields, type IndexPlace, readBy, StoreProblem } from '../../../search/stores/index.ts'
import { type Around, CompanyIndexLines, type CompanyIndexSettings, type StoreName } from '../index.ts'
import type { OpenedStore } from './every-store.ts'
import { handbook, type Part, question } from './handbook.ts'
import { type Owner, sender, unlessNoLineYet, until } from './owners.ts'

const SIZE = 16
const FIELDS: IndexFields = { text: 'text', title: 'title', address: 'address', rights: 'groups', date: 'changed', vector: 'vector' }
const values = ({ id: _, vector: __, ...rest }: Part): Record<string, unknown> => rest

interface Way {
  what: string
  /** `foreign`: parts that nobody may ever get here, because they are another customer's. */
  fill(owner: Owner, parts: readonly Part[], foreign: readonly Part[]): Promise<{ index: string; fields?: Partial<IndexFields> }>
  /** A name that is nearly right, and what the store says of it. */
  nearly?: { index: string; says: RegExp }
}

async function weaviate(owner: Owner, parts: readonly Part[], foreign: readonly Part[]): Promise<{ index: string }> {
  const send = sender(owner)
  await send('DELETE', '/v1/schema/Customers', undefined, [400, 404])
  const exact = { tokenization: 'field', indexSearchable: false }
  await send('POST', '/v1/schema', {
    class: 'Customers', multiTenancyConfig: { enabled: true }, vectorConfig: { vector: { vectorizer: { none: {} }, vectorIndexType: 'hnsw', vectorIndexConfig: { distance: 'cosine' } } },
    properties: [
      { name: 'text', dataType: ['text'], tokenization: 'word' }, { name: 'title', dataType: ['text'], tokenization: 'word' }, { name: 'address', dataType: ['text'], ...exact }, { name: 'groups', dataType: ['text[]'], ...exact },
      { name: 'label', dataType: ['text'], ...exact }, { name: 'year', dataType: ['int'] }, { name: 'price', dataType: ['number'] }, { name: 'changed', dataType: ['date'] }, { name: 'open', dataType: ['boolean'] }, { name: 'region', dataType: ['text'], ...exact },
    ],
  })
  await send('POST', '/v1/schema/Customers/tenants', [{ name: 'north' }, { name: 'south' }])
  for (const [tenant, some] of [['north', parts], ['south', foreign]] as const) {
    const answer = await send('POST', '/v1/batch/objects', { objects: some.map((part) => ({ class: 'Customers', tenant, id: part.id, vectors: { vector: part.vector }, properties: values(part) })) })
    expect(answer.filter((one: any) => one.result?.errors)).toEqual([])
  }
  return { index: 'Customers/north' }
}

/** Only the id, the text and the vector have a place. Everything else came along with the parts. */
async function milvus(owner: Owner, parts: readonly Part[]): Promise<{ index: string }> {
  const send = async (path: string, body: object): Promise<any> => {
    const answer = await sender(owner)('POST', `/v2/vectordb/${path}`, body)
    if (answer.code !== 0) throw new Error(`${path}: ${JSON.stringify(answer).slice(0, 500)}`)
    return answer.data
  }
  await send('collections/drop', { collectionName: 'came_along' })
  await send('collections/create', {
    collectionName: 'came_along',
    schema: {
      autoID: false, enableDynamicField: true, functions: [{ name: 'words', type: 'BM25', inputFieldNames: ['text'], outputFieldNames: ['words'], params: {} }],
      fields: [
        { fieldName: 'number', dataType: 'Int64', isPrimary: true }, { fieldName: 'text', dataType: 'VarChar', elementTypeParams: { max_length: '4096', enable_analyzer: true } },
        { fieldName: 'vector', dataType: 'FloatVector', elementTypeParams: { dim: String(SIZE) } }, { fieldName: 'words', dataType: 'SparseFloatVector' },
      ],
    },
    indexParams: [{ fieldName: 'vector', indexName: 'vector', metricType: 'COSINE', params: { index_type: 'AUTOINDEX' } }, { fieldName: 'words', indexName: 'words', metricType: 'BM25', params: { index_type: 'SPARSE_INVERTED_INDEX' } }],
  })
  await send('entities/insert', { collectionName: 'came_along', data: parts.map((part, n) => ({ number: n + 1, vector: part.vector, ...values(part) })) })
  await until(async () => (await send('entities/query', { collectionName: 'came_along', filter: '', outputFields: ['count(*)'], consistencyLevel: 'Strong' }))[0]?.['count(*)'] === parts.length, 'the handbook in Milvus')
  return { index: 'came_along' }
}

/** Half of the parts lie in each of two indexes, the second one has a field more, and the company knows both under one name. */
const lucene = (vector: object, settings: object) => async (owner: Owner, parts: readonly Part[]): Promise<{ index: string }> => {
  const send = sender(owner)
  const words = { type: 'text' }
  const exact = { type: 'keyword' }
  const known = { text: words, title: words, address: exact, groups: exact, label: exact, year: { type: 'integer' }, price: { type: 'double' }, changed: { type: 'date' }, open: { type: 'boolean' }, region: exact, vector }
  for (const [n, name] of ['help-2025', 'help-2026'].entries()) {
    await send('DELETE', `/${name}`, undefined, [404])
    await send('PUT', `/${name}`, { settings, mappings: { properties: n === 0 ? known : { ...known, language: exact } }, aliases: { 'help-all': {} } })
    const some = parts.filter((_, at) => at % 2 === n)
    const { errors } = await send('POST', `/${name}/_bulk?refresh=true`, `${some.flatMap((part) => [{ index: { _id: part.id } }, { ...values(part), vector: part.vector, ...(n === 1 && { language: 'en' }) }]).map((one) => JSON.stringify(one)).join('\n')}\n`)
    expect(errors).toBe(false)
  }
  return { index: 'help-all' }
}

/** Points with numbers in place of ids, and another name for the collection. */
async function qdrant(owner: Owner, parts: readonly Part[]): Promise<{ index: string; fields: Partial<IndexFields> }> {
  const send = sender(owner)
  await send('DELETE', '/collections/numbers')
  await send('PUT', '/collections/numbers', { vectors: { size: SIZE, distance: 'Cosine' } })
  for (const [field_name, field_schema] of Object.entries({ groups: 'keyword', label: 'keyword', year: 'integer', text: { type: 'text', tokenizer: 'word', lowercase: true } })) await send('PUT', '/collections/numbers/index?wait=true', { field_name, field_schema })
  await send('PUT', '/collections/numbers/points?wait=true', { points: parts.map((part, n) => ({ id: n + 1, vector: part.vector, payload: values(part) })) })
  await send('POST', '/collections/aliases', { actions: [{ create_alias: { collection_name: 'numbers', alias_name: 'help-now' } }] })
  return { index: 'help-now', fields: { vector: '(vector)' } }
}

/** MongoDB has given each part its id, and the index for words takes every field that comes. */
export async function mongodb(url: string, parts: readonly Part[]): Promise<{ index: string }> {
  const client = await new MongoClient(url).connect()
  try {
    const collection = client.db('handbooks').collection('own_ids')
    await collection.drop().catch(() => undefined)
    await collection.insertMany(parts.map((part, n) => ({ _id: new ObjectId((n + 1).toString(16).padStart(24, '0')), vector: part.vector, ...values(part) })))
    const make = () => collection.createSearchIndexes([
      { name: 'near', type: 'vectorSearch', definition: { fields: [{ type: 'vector', path: 'vector', numDimensions: SIZE, similarity: 'cosine' }, ...['groups', 'label', 'year'].map((path) => ({ type: 'filter', path }))] } },
      { name: 'default', type: 'search', definition: { mappings: { dynamic: true } } },
    ]).catch(unlessNoLineYet)
    await until(async () => {
      const all = (await collection.listSearchIndexes().toArray().catch(unlessNoLineYet)) as Array<{ queryable?: boolean }> | null
      if (all?.length === 0) await make()
      if (!all) return false
      if (all.length < 2 || !all.every(({ queryable }) => queryable)) return false
      const [found] = (await collection.aggregate([{ $vectorSearch: { index: 'near', path: 'vector', queryVector: parts[0]!.vector, limit: parts.length, numCandidates: parts.length * 2 } }, { $count: 'all' }]).toArray().catch(unlessNoLineYet)) ?? []
      return found?.all === parts.length
    }, 'the search indexes')
  } finally {
    await client.close()
  }
  return { index: 'handbooks.own_ids' }
}

export const WAYS: Partial<Record<StoreName, Way>> = {
  weaviate: { what: 'a collection that keeps its customers apart', fill: weaviate, nearly: { index: 'Customers', says: /keeps its customers apart/ } },
  milvus: { what: 'numbers as ids, and fields that came along with the parts', fill: milvus },
  opensearch: { what: 'one name for two indexes', fill: lucene({ type: 'knn_vector', dimension: SIZE, space_type: 'cosinesimil', method: { name: 'hnsw', engine: 'lucene' } }, { index: { knn: true, number_of_replicas: 0 } }) },
  elasticsearch: { what: 'one name for two indexes', fill: lucene({ type: 'dense_vector', dims: SIZE, index: true, similarity: 'cosine' }, { index: { number_of_replicas: 0 } }) },
  qdrant: { what: 'another name for a collection, and numbers as ids', fill: qdrant },
  'mongodb-atlas': { what: 'ids of MongoDB, and an index for words that takes every field', fill: () => Promise.reject(new Error('its owner writes over its own driver')) },
}

export function otherWay(store: StoreName, what: string, open: () => Promise<OpenedStore & { fillOther(parts: readonly Part[], foreign: readonly Part[]): Promise<{ index: string; fields?: Partial<IndexFields> }> }>): void {
  describe(`${store}, ${what}: ${WAYS[store]!.what}`, () => {
    const parts = handbook(40, SIZE)
    const foreign = parts.map((part) => ({ ...part, id: part.id.replace(/^0/, '1'), text: `Secret of the other customer. ${part.text}` }))
    let opened: Awaited<ReturnType<typeof open>>
    let lines: CompanyIndexLines
    let place: IndexPlace
    const around: Around = { areaId: 'support', connection: `index-${store}`, timeoutMs: 20_000 }
    const look = (index: string) => lines.with(store, around, (one, line, signal) => one.look(line, index, signal))

    beforeAll(async () => {
      opened = await open()
      lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'read', ...opened.settings } as CompanyIndexSettings, secret: opened.secret }) })
      const { index, fields } = await opened.fillOther(parts, foreign)
      place = { index, fields: { ...FIELDS, ...fields }, also: ['label', 'year'], look: await look(index) }
    }, 90_000)
    afterAll(async () => {
      lines?.close()
      await opened?.close?.()
    })
    const numbersOf = (hits: ReadonlyArray<{ values: Record<string, unknown> }>): number[] => hits.map((hit) => parts.findIndex(({ text }) => text === hit.values.text))

    test('it is searched by meaning, by words and by its rights, and each part is found again by its id', async () => {
      expect(place.look.parts).toBe(parts.length)
      expect(place.look.fields.map(({ name }) => name)).toEqual(expect.arrayContaining(['text', 'title', 'address', 'groups', 'label', 'year']))
      const near = (groups: string[] | null, conditions: Parameters<typeof filterOf>[0] = []) => {
        const filters = [groups && readBy('groups', groups, place.look), filterOf(conditions, place.look)].filter((one) => one !== null)
        return lines.with(store, around, (one, line, signal) => one.byMeaning(line, place, { vector: question(SIZE), most: 8, filter: filters.length === 0 ? null : { all: filters }, signal }))
      }
      const found = await near(null)
      // Elasticsearch shortens the numbers of a vector by itself, and two parts beside each other can change places
      const inOrder = (hits: typeof found) => (store === 'elasticsearch' ? numbersOf(hits).toSorted((a, b) => a - b) : numbersOf(hits))
      expect(inOrder(found)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
      expect(new Set(found.map(({ id }) => id)).size).toBe(8)
      for (const { id, values: its } of found.slice(0, 3)) expect((await lines.with(store, around, (one, line, signal) => one.one(line, place, id, signal)))?.values.text).toBe(its.text)
      expect(inOrder(await near(['legal']))).toEqual(parts.flatMap(({ groups }, n) => (groups.includes('legal') ? [n] : [])).slice(0, 8))
      expect(inOrder(await near(null, [{ field: 'year', is: 'one_of', values: ['2021', '2023'], orEmpty: false }]))).toEqual(parts.flatMap(({ year }, n) => (year === 2021 || year === 2023 ? [n] : [])).slice(0, 8))
      for (const { label } of parts.slice(0, 13)) expect([label, numbersOf(await near(null, [{ field: 'label', is: 'equals', values: [label], orEmpty: false }]))]).toEqual([label, [parts.findIndex((one) => one.label === label)]])
      const words = (some: string[], most = 40) => lines.with(store, around, (one, line, signal) => one.byWords(line, place, { words: some, most, filter: null, signal }))
      expect(numbersOf(await words(['marzipan']))).toEqual([7])
      expect(numbersOf(await words(['days'])).toSorted((a, b) => a - b)).toEqual(parts.map((_, n) => n))
      expect(await words(['secret'])).toEqual([])
      expect((await lines.with(store, around, (one, line, signal) => one.some(line, place, 10, signal))).map((one) => numbersOf([one])[0]! >= 0)).toEqual(Array(10).fill(true))
    })

    const nearly = WAYS[store]!.nearly
    if (nearly) {
      test('a name that is nearly right is answered with what is missing', async () => {
        const error = await look(nearly.index).then(() => null, (reason: unknown) => reason)
        expect(error).toBeInstanceOf(StoreProblem)
        expect((error as StoreProblem).message).toMatch(nearly.says)
      })
    }
  })
}
