/**
 * The RAG Engine of Google over its REST API. Read on 30 December 2026:
 * - corpora and files: https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/manage-your-rag-corpus
 * - a search: https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/models/rag-api ("Retrieval prediction")
 * - the fields of files: https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/use-metadata-search
 * - where the vectors lie: https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/vector-db-choices
 * - how often it may be asked: https://docs.cloud.google.com/gemini-enterprise-agent-platform/resources/quotas
 *
 * An index is a "corpus" there, and its documents are files. It takes the question as a text, and a model that belongs to the corpus makes the vector.
 * What somebody wrote about a file is only for finding it: it never comes back. The second version of the API has more than the first one, and only
 * there are the fields of files.
 */
import type { JsonObject } from '../../contracts/index.ts'
import { askGoogle, everyPage, pages, RAG } from './google.ts'
import { ragFilterText } from './rag-filter.ts'
import { cosineFrom, type FieldKind, type HttpLine, type IndexField, type IndexHit, type IndexLook, type IndexNote, type IndexPlace, type IndexStore, inRange, loose, numberOf, StoreProblem, textOf, theList } from './store.ts'

const { title: TITLE } = RAG
const V = '/v1beta1'
const AT_ONCE = '100'

/** What every file has. No field of a customer can have a bracket in its name. */
const FIELDS = { text: '(text)', title: '(title)', address: '(address)' } as const
const KINDS: Readonly<Record<string, FieldKind>> = { INTEGER: 'number', FLOAT: 'number', STRING: 'text', DATETIME: 'day', BOOLEAN: 'yes' }

/** Google gives each corpus a number. Any other name is one of nobody. */
function pathOf({ home }: Pick<HttpLine, 'home'>, index: string): string {
  if (!/^\d{1,40}$/.test(index)) throw new StoreProblem('no_index', `${TITLE} has no corpus with this name. It has a number there, such as "4611686018427387904", which stands in the console of Google beside its name.`)
  return `${home}/ragCorpora/${index}`
}

/** What somebody has said about the fields of files. */
function fieldIn({ key, schemaDetails }: Record<string, unknown>): IndexField[] {
  const { type, listConfig, searchStrategy } = loose(schemaDetails)
  const name = textOf(key)
  if (name === null) return []
  const kind = type === 'LIST' ? (KINDS[String(loose(loose(listConfig).valueSchema).type)] === 'text' ? 'texts' : 'other') : (KINDS[String(type)] ?? 'other')
  return [{ name, kind, type: String(type), filters: kind !== 'other' && loose(searchStrategy).searchStrategyType !== 'NO_SEARCH', words: false, shows: false, knowsEmpty: false }]
}

/** Its own database, which is the usual place, compares two vectors by their cosine. In another one, only its owner knows how. */
function likenessIn({ vectorDbConfig, ragVectorDbConfig }: Record<string, unknown>): 'cosine' | 'unknown' {
  const place = loose(vectorDbConfig ?? ragVectorDbConfig)
  return ['ragManagedVertexVectorSearch', 'weaviate', 'pinecone', 'vertexFeatureStore', 'vertexVectorSearch'].some((other) => place[other] !== undefined) ? 'unknown' : 'cosine'
}

const OWN_MODEL: IndexNote = { code: 'own_model', text: `${TITLE} compares only what is meant, with a model that belongs to this corpus, and looks for no words. So a name or a number can be missing in what it finds, and what the knowledge base sets for the weight of the words and of the meaning changes nothing here.` }
const NOT_ONE_PIECE: IndexNote = { code: 'not_one_piece', text: 'A single place of a document cannot be opened again later, because it has no number of its own there. Its address leads to the whole document.' }
const NO_FIELDS: IndexNote = { code: 'no_fields', text: 'This account may not see which fields the files have. So none of them can be chosen here to say who may see a part.' }

/** What came back for a question, the best first. */
function hitsIn(answer: unknown, { about }: IndexLook, most: number): IndexHit[] {
  const { contexts } = loose(loose(answer).contexts)
  // when nothing fits, there is no list at all
  const found = contexts === undefined ? [] : theList(contexts, TITLE, 'list "contexts"')
  return found.map(loose).slice(0, most).map(({ text, sourceUri, sourceDisplayName, score, distance, chunk }, at): IndexHit => {
    const { fileId, chunkId, pageSpan } = loose(chunk)
    const { firstPage, lastPage } = loose(pageSpan)
    const far = numberOf(distance ?? score)
    // of a file that somebody has sent by hand, only its name stands there
    const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(String(sourceUri)) ? textOf(sourceUri) : null
    return {
      id: chunkId === undefined ? `${address ?? String(sourceDisplayName)}#${at + 1}` : `${String(fileId)}/${String(chunkId)}`, likeness: far === null || about?.likeness !== 'cosine' ? null : inRange(cosineFrom.distance(far)),
      values: { [FIELDS.text]: textOf(text), [FIELDS.title]: textOf(sourceDisplayName), [FIELDS.address]: address }, ...pages(firstPage, lastPage),
    }
  })
}

const listFrom = (line: HttpLine, path: string, list: string, most: number, signal: AbortSignal): Promise<Array<Record<string, unknown>>> =>
  everyPage(async (token) => (await askGoogle(RAG, line, { method: 'GET', path: `${V}/${path}`, query: { pageSize: AT_ONCE, ...(token !== null && { pageToken: token }) } }, signal)).answer, list, most)

async function retrieve(line: HttpLine, { index, look }: Pick<IndexPlace, 'index' | 'look'>, question: string, most: number, signal: AbortSignal, more: { filter?: string; files?: string[] } = {}): Promise<IndexHit[]> {
  const body: JsonObject = {
    vertexRagStore: { ragResources: [{ ragCorpus: pathOf(line, index), ...(more.files && { ragFileIds: more.files }) }] },
    query: { text: question, ragRetrievalConfig: { topK: most, ...(more.filter !== undefined && { filter: { metadataFilter: more.filter } }) } },
  }
  return hitsIn((await askGoogle(RAG, line, { method: 'POST', path: `${V}/${line.home}:retrieveContexts`, body }, signal)).answer, look, most)
}

const idOf = ({ name }: Record<string, unknown>): string => String(name).split('/').at(-1)!

export const ragEngine: IndexStore<HttpLine> = {
  title: TITLE,
  can: () => ({ words: null, meaning: false, question: true, write: false }),
  async look(line, index, signal) {
    const path = pathOf(line, index)
    const about = loose((await askGoogle(RAG, line, { method: 'GET', path: `${V}/${path}` }, signal)).answer)
    if (loose(about.corpusStatus).state === 'ERROR') throw new StoreProblem('strange', `${TITLE} says that something is wrong with this corpus, and that nothing can be found in it. Its page in the console of Google says what.`)
    if (about.vertexAiSearchConfig !== undefined) throw new StoreProblem('cannot', `This corpus has no files of its own: it asks a data store of Vertex AI Search. Take Vertex AI Search as the store, and that data store, and nothing stands between them.`)
    // only one of the ways to run it knows fields, and not in every project
    const asked = await askGoogle(RAG, line, { method: 'GET', path: `${V}/${path}/ragDataSchemas`, query: { pageSize: AT_ONCE }, takes: [400, 403, 404, 501] }, signal)
    const own = asked.status >= 400 ? [] : [...(loose(asked.answer).nextPageToken === undefined ? theList(loose(asked.answer).ragDataSchemas ?? [], TITLE, 'list "ragDataSchemas"') : await listFrom(line, `${path}/ragDataSchemas`, 'ragDataSchemas', 1_000, signal))].map(loose).flatMap(fieldIn)
    const always = { kind: 'text' as const, filters: false, words: false, shows: true }
    return {
      parts: null, documents: numberOf(about.ragFilesCount) ?? 0, of: 'files', isWhole: true,
      fields: [...Object.values(FIELDS).map((name) => ({ name, ...always })), ...own],
      about: { likeness: likenessIn(about) }, notes: [OWN_MODEL, NOT_ONE_PIECE, ...(asked.status === 403 ? [NO_FIELDS] : [])],
    }
  },
  async all(line, most, signal) {
    const all = await listFrom(line, `${line.home}/ragCorpora`, 'ragCorpora', most, signal)
    // what an assistant remembers of people is kept in a corpus, too, and is no index of documents
    return all.filter(({ corpusTypeConfig, vertexAiSearchConfig }) => loose(corpusTypeConfig).memoryCorpus === undefined && vertexAiSearchConfig === undefined).map((one) => ({ index: idOf(one), title: textOf(one.displayName) ?? idOf(one), of: 'files', documents: null, parts: null }))
  },
  /** Parts of the first files. One that has none yet is there with its title. */
  async some(line, place, most, signal) {
    const files = await listFrom(line, `${pathOf(line, place.index)}/ragFiles`, 'ragFiles', most, signal)
    const [first] = files.flatMap(({ displayName }) => textOf(displayName) ?? [])
    if (first === undefined) return []
    const parts = await retrieve(line, place, first, most, signal, { files: files.map(idOf) })
    const others = files.filter((one) => !parts.some(({ id }) => id.startsWith(`${idOf(one)}/`))).map((one): IndexHit => ({ id: idOf(one), likeness: null, values: { [FIELDS.text]: null, [FIELDS.title]: textOf(one.displayName), [FIELDS.address]: null } }))
    return [...parts, ...others].slice(0, most)
  },
  byQuestion: (line, place, { question, most, filter, signal }) => retrieve(line, place, question, most, signal, filter ? { filter: ragFilterText(filter) } : {}),
  byWords: (line, place, { words, ...asked }) => ragEngine.byQuestion!(line, place, { ...asked, question: words.join(' ') }),
  byMeaning: () => Promise.reject(new StoreProblem('cannot', `${TITLE} takes no vector: a model that belongs to the corpus makes the one of the question.`)),
  one: () => Promise.reject(new StoreProblem('cannot', `${TITLE} does not give a single place of a document back. Open the document itself.`)),
}
