/** How a corpus of the RAG Engine is asked, whoever has filled it. Where each thing was read about is in `rag-engine.ts`. */
import type { JsonObject } from '../../contracts/index.ts'
import { askGoogle, everyPage, pages, RAG } from './google.ts'
import { cosineFrom, type HttpLine, type IndexHit, type IndexLook, inRange, loose, numberOf, StoreProblem, textOf, theList } from './store.ts'

const { title: TITLE } = RAG
/** Only the second version knows how many files a corpus has, the fields of files, and a file that is sent by itself. */
export const V = '/v1beta1'
export const AT_ONCE = '100'

/** What every file has. No field of a customer can have a bracket in its name. */
export const FIELDS = { text: '(text)', title: '(title)', address: '(address)' } as const

/** Google gives each corpus a number. Any other name is one of nobody. */
export function pathOf({ home }: Pick<HttpLine, 'home'>, index: string): string {
  if (!/^\d{1,40}$/.test(index)) throw new StoreProblem('no_index', `${TITLE} has no corpus with this name. It has a number there, such as "4611686018427387904", which stands in the console of Google beside its name.`)
  return `${home}/ragCorpora/${index}`
}

/** What came back for a question, the best first. */
function hitsIn(answer: unknown, { about }: Pick<IndexLook, 'about'>, most: number): IndexHit[] {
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

export const listFrom = (line: HttpLine, path: string, list: string, most: number, signal: AbortSignal): Promise<Array<Record<string, unknown>>> =>
  everyPage(async (token) => (await askGoogle(RAG, line, { method: 'GET', path: `${V}/${path}`, query: { pageSize: AT_ONCE, ...(token !== null && { pageToken: token }) } }, signal)).answer, list, most)

export async function retrieve(line: HttpLine, { index, look }: { index: string; look: Pick<IndexLook, 'about'> }, question: string, most: number, signal: AbortSignal, more: { filter?: string; files?: string[] } = {}): Promise<IndexHit[]> {
  const body: JsonObject = {
    vertexRagStore: { ragResources: [{ ragCorpus: pathOf(line, index), ...(more.files && { ragFileIds: more.files }) }] },
    query: { text: question, ragRetrievalConfig: { topK: most, ...(more.filter !== undefined && { filter: { metadataFilter: more.filter } }) } },
  }
  return hitsIn((await askGoogle(RAG, line, { method: 'POST', path: `${V}/${line.home}:retrieveContexts`, body }, signal)).answer, look, most)
}

export const idOf = ({ name }: Record<string, unknown>): string => String(name).split('/').at(-1)!
