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
import { askGoogle, RAG } from './google.ts'
import { heldAtGoogle } from './google-rights.ts'
import { AT_ONCE, FIELDS, idOf, listFrom, pathOf, retrieve, V } from './rag-corpus.ts'
import { ownRagEngine } from './rag-engine-own.ts'
import { ragFilterText } from './rag-filter.ts'
import { type FieldKind, type HttpLine, type IndexField, type IndexHit, type IndexNote, type IndexStore, loose, numberOf, StoreProblem, textOf, theList } from './store.ts'

const { title: TITLE } = RAG
const KINDS: Readonly<Record<string, FieldKind>> = { INTEGER: 'number', FLOAT: 'number', STRING: 'text', DATETIME: 'day', BOOLEAN: 'yes' }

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

export const ragEngine: IndexStore<HttpLine> = {
  title: TITLE,
  can: () => ({ words: null, meaning: false, question: true, write: true }),
  tooMuch: (line, use, signal) => heldAtGoogle(line, use === 'write' ? [] : ['aiplatform.ragCorpora.delete', 'aiplatform.ragFiles.delete', 'aiplatform.ragFiles.upload'], signal),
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
  ownFiles: ownRagEngine,
}
