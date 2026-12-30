/**
 * An index of our own in Vertex AI Search (KNW-1): a data store of rows, one for each part. How it is read, and where each thing was read about, is
 * in `vertex-ai-search.ts`. Read on 30 December 2026 beside that:
 * - making one with its schema: https://docs.cloud.google.com/generative-ai-app-builder/docs/reference/rest/v1/projects.locations.collections.dataStores/create
 * - bringing a row: https://docs.cloud.google.com/generative-ai-app-builder/docs/reference/rest/v1/projects.locations.collections.dataStores.branches.documents/patch
 * - how often each of it may be asked: https://docs.cloud.google.com/generative-ai-app-builder/quotas
 *
 * It takes a hundred rows in one request, too. That begins work that ends later, nobody says when, and one that is still on its way could write over
 * what came after it. A row by itself is there when the answer is.
 */
import type { JsonObject } from '../../contracts/index.ts'
import { askGoogle, eachByItself, finished, pathOf, VERTEX } from './google.ts'
import { type HttpLine, type IndexField, inRange, listOf, loose, mayRead, numberOf, numbers, type OwnIndex, StoreProblem, theList } from './store.ts'
import { filterText } from './vertex-ai-filter.ts'

const { title: TITLE } = VERTEX
/** The most numbers of a vector that somebody brings. */
const LARGEST = 768
/** Answers in one page. */
const PAGE = 100
/** Rows that are written together. Also when each of them takes five seconds, they are there before the time of a request is over. */
const AT_ONCE = 40

const shown = { retrievable: true, indexable: true }
const schemaFor = (size: number, hasTexts: boolean): JsonObject => ({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  properties: {
    document: { type: 'string', ...shown }, number: { type: 'integer', ...shown }, since: { type: 'integer', indexable: true }, until: { type: 'integer', indexable: true },
    readers: { type: 'array', items: { type: 'string', indexable: true } },
    ...(size <= LARGEST && { vector: { type: 'array', keyPropertyMapping: 'embedding_vector', dimension: size, items: { type: 'number' } } }),
    ...(hasTexts && { title: { type: 'string', keyPropertyMapping: 'title', searchable: true }, text: { type: 'string', searchable: true } }),
  },
})
const fits = ({ length }: ArrayLike<number>): boolean => length <= LARGEST
const rowAt = (line: HttpLine, index: string, id: string): string => `/v1/${pathOf(line, index)}/branches/default_branch/documents/${encodeURIComponent(id)}`
const field = (name: string, kind: IndexField['kind']): IndexField => ({ name, kind, filters: true, words: false, shows: true })

export const ownVertexAiSearch: OwnIndex<HttpLine> = {
  atOnce: AT_ONCE,
  names: { begins: 'nexgile', between: '-' },
  texts: 'may',
  longest: LARGEST,
  // a project may write 12,000 rows in a minute, and others may need some of them
  perMinute: 9_000 / AT_ONCE,
  takesLong: true,
  async make(line, index, size, signal, _, hasTexts = false) {
    if (size > LARGEST && !hasTexts) throw new StoreProblem('cannot', `${TITLE} takes vectors with ${LARGEST} numbers at most, and the model of this area makes ${size}. Take another model, or allow that the texts lie there, too: then it finds them by what they mean without our vectors.`)
    const { status, answer } = await askGoogle(VERTEX, line, {
      method: 'POST', path: `/v1/${line.home}/collections/default_collection/dataStores`, query: { dataStoreId: index }, writes: true, takes: [409],
      body: { displayName: index, industryVertical: 'GENERIC', solutionTypes: ['SOLUTION_TYPE_SEARCH'], contentConfig: 'NO_CONTENT', startingSchema: { structSchema: schemaFor(size, hasTexts) } },
    }, signal)
    if (status === 409) return 'there'
    await finished(VERTEX, line, 'v1', answer, 'make the data store', signal)
    return 'made'
  },
  async put(line, index, parts, signal) {
    await eachByItself(parts, async ({ id, vector, readers, text, ...one }) => {
      const structData = { ...one, readers: [...readers], ...(text !== undefined && { text }), ...(fits(vector) && { vector: numbers(vector) }) }
      const { status } = await askGoogle(VERTEX, line, { method: 'PATCH', path: rowAt(line, index, id), query: { allowMissing: 'true' }, writes: true, takes: [400], body: { id, structData } }, signal)
      if (status === 400) throw new StoreProblem('strange', `${TITLE} did not take a part that the Runtime wrote (HTTP 400).`)
    })
  },
  async remove(line, index, ids, signal) {
    await eachByItself(ids, async (id) => void (await askGoogle(VERTEX, line, { method: 'DELETE', path: rowAt(line, index, id), writes: true, takes: [404] }, signal)))
  },
  async drop(line, index, signal) {
    const { status, answer } = await askGoogle(VERTEX, line, { method: 'DELETE', path: `/v1/${pathOf(line, index)}`, writes: true, takes: [404] }, signal)
    if (status !== 404) await finished(VERTEX, line, 'v1', answer, 'delete the data store', signal)
  },
  async near(line, index, { vector, most, version, readers, documents, question = '', signal }) {
    const reader = mayRead(readers)
    const filter = filterText({ all: [
      { is: 'at_most', field: field('since', 'number'), value: version }, { is: 'more', field: field('until', 'number'), value: version },
      ...(reader ? [{ in: reader, field: field('readers', 'texts') }] : []), ...(documents ? [{ in: [...documents], field: field('document', 'text') }] : []),
    ] })
    // with vectors only they decide, as in our own database. The threshold of Google would leave out what says it in other words
    const how = fits(vector) ? { embeddingSpec: { embeddingVectors: [{ fieldPath: 'vector', vector: numbers(vector) }] }, rankingExpression: '1.0 * dotProduct(vector)' } : {}
    const page = async (offset: number) => loose((await askGoogle(VERTEX, line, { method: 'POST', path: `/v1beta/${pathOf(line, index)}/servingConfigs/default_search:search`, body: { query: question, pageSize: Math.min(PAGE, most - offset), offset, filter, relevanceThreshold: 'LOWEST', ...how } }, signal)).answer)
    const found: Array<{ document: string; number: number; likeness: number }> = []
    for (let offset = 0; offset < most; offset += PAGE) {
      const { results } = await page(offset)
      const its = results === undefined ? [] : theList(results, TITLE, 'list "results"').map(loose)
      for (const { document, modelScores } of its) {
        const { document: name, number } = loose(loose(document).structData)
        const [score] = Object.entries(loose(modelScores)).flatMap(([what, value]) => (what.startsWith('dotProduct(') ? listOf(loose(value).values ?? value) : []))
        found.push({ document: String(name), number: Number(number), likeness: inRange(numberOf(score) ?? 0) ?? 0 })
      }
      if (its.length < Math.min(PAGE, most - offset)) break
    }
    return found
  },
}
