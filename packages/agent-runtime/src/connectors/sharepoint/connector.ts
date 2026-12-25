/**
 * The connector for documents in SharePoint (KDL-2). A person asks, and gets the parts of documents that fit, from the sites that the
 * settings name and only as far as this person may read them now. Nothing is kept: not a document, not a result, not a list of rights. So a
 * right that ends counts at the next question. (docs/agents/sharepoint.md)
 */
import { fillFromInput } from '@nexgile/agent-spec/expr'
import { SearchReadCallSchema } from '@nexgile/agent-spec/schema'
import type { JsonObject, ToolConnector } from '../../contracts/index.ts'
import { createDocumentReader, type DocumentReader } from '../../documents/index.ts'
import { CallFailure, NO_PERSON_ACCESS } from '../failure.ts'
import { HttpWay, type HttpWayOptions } from '../http/way.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { answerOf } from './answer.ts'
import { Graph, type Hit } from './graph.ts'
import { queryOf, searchWords } from './query.ts'
import { readDocument, type Document, type Reading } from './read.ts'
import { SharePointSettingsSchema } from './settings.ts'
import { Sites } from './sites.ts'

export interface SharePointConnectorOptions extends HttpWayOptions {
  reader?: DocumentReader
}

/** So many documents are read for one question. The search puts the best ones first. */
const MOST_DOCUMENTS = 10
/** Some hits are folders, or lie in a site below a named one. */
const SEARCH_SIZE = 25
const DOCUMENTS_AT_ONCE = 4
/** After this part of the time no more is read: what is there then is better than nothing. */
const READING_ENDS_AT = 0.8

/** Those end the call. Others say something about one document only. */
const ENDS_THE_CALL: readonly string[] = [NO_PERSON_ACCESS, 'sign_in_needed', 'too_many_calls', 'proxy_refused', 'no_settings', 'bad_connection']

export function createSharePointConnector({ reader = createDocumentReader(), ...options }: SharePointConnectorOptions): ToolConnector {
  const way = new HttpWay(SharePointSettingsSchema, options)
  const { now = () => new Date() } = options

  async function readAll(hits: readonly Hit[], { graph, sites, signal, forMs, system }: Pick<Reading, 'graph' | 'sites' | 'signal'> & { forMs: number; system: string }): Promise<{ documents: Document[]; notes: string[] }> {
    const late = new AbortController()
    const timer = setTimeout(() => late.abort(new Error('The time for reading is over.')), forMs)
    // when one ends the call, the others stop
    const failed = new AbortController()
    const until = AbortSignal.any([signal, late.signal, failed.signal])
    const reading = { graph: graph.until(until), sites, reader, signal: until }
    const results: Array<Document | null | CallFailure> = hits.map(() => null)
    let next = 0
    let lateOnes = 0
    const worker = async () => {
      while (next < hits.length) {
        const at = next++
        try {
          results[at] = await readDocument(hits[at]!, reading)
        } catch (error) {
          if (error instanceof CallFailure && !ENDS_THE_CALL.includes(error.code)) results[at] = error
          else if (late.signal.aborted && !signal.aborted && !failed.signal.aborted) lateOnes++
          else {
            failed.abort(error)
            throw error
          }
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: DOCUMENTS_AT_ONCE }, worker))
    } finally {
      clearTimeout(timer)
    }
    const documents = results.filter((one): one is Document => one !== null && !(one instanceof CallFailure))
    const failures = results.filter((one) => one instanceof CallFailure)
    // nothing at all is no answer: an agent would take it for "there is no such document"
    if (documents.length === 0 && failures.length > 0) throw failures[0]!
    if (documents.length === 0 && lateOnes > 0) throw new CallFailure('not_known', 'timeout', `${system} found documents and did not give out one of them in time.`)
    return {
      documents,
      notes: [
        // its message can hold words of Microsoft, and an agent takes a note for ours
        ...failures.map(({ code }) => `One more document was found, and it was not given out (${code}). Another try may bring it.`),
        ...(lateOnes > 0 ? [`${lateOnes === 1 ? 'One more document was' : `${lateOnes} more documents were`} found, and the time did not suffice to read ${lateOnes === 1 ? 'it' : 'them'}.`] : []),
      ],
    }
  }

  return {
    kind: 'sharepoint',
    async read(call, outer) {
      const { search, limit } = operationOf(call.operation)
      const schema = outputSchemaOf(call.outputSchema)
      const begun = performance.now()
      return way.run('read', call, async (system) => {
        const question = questionOf(search, call.input)
        const words = searchWords(question)
        if (words.length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
        const at = now()
        const graph = new Graph(system)
        const sites = new Sites(system.settings.sites)
        const { hits, more } = await searched(graph, words, sites)
        const { documents, notes } = await readAll(hits.slice(0, MOST_DOCUMENTS), { graph, sites, signal: system.signal, forMs: call.timeoutMs * READING_ENDS_AT - (performance.now() - begun), system: system.name })
        const found = answerOf(question, documents, limit, schema)
        return { kind: 'done', output: fitted(schema, found.output, system.name), at: at.toISOString(), version: null, more: found.more || more, notes: [...found.notes, ...notes] }
      }, outer)
    },
    write(call) {
      operationOf(call.operation)
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'SharePoint is only read. No document is changed from here.' })
    },
  }
}

function operationOf(operation: JsonObject): { search: string; limit: number } {
  const result = SearchReadCallSchema.safeParse(operation)
  if (!result.success) throw new TypeError(`The operation is no search in documents: ${result.error.issues[0]!.path.join('.')} ${result.error.issues[0]!.message}`)
  return result.data
}

function questionOf(search: string, input: JsonObject): string {
  const filled = fillFromInput(search, input)
  if (!filled.ok) throw new CallFailure('refused', 'bad_input', `What is searched cannot be made from this input: ${filled.message}`)
  return typeof filled.value === 'string' ? filled.value : JSON.stringify(filled.value)
}

/** First the documents that have every word, then those that have some of them. `more`: others have every word, too. */
async function searched(graph: Graph, words: readonly string[], sites: Sites): Promise<{ hits: Hit[]; more: boolean }> {
  const found = new Map<string, Hit>()
  let more = false
  for (const how of ['all', 'any'] as const) {
    if (how === 'any' && (words.length === 1 || found.size >= MOST_DOCUMENTS)) break
    const answer = await graph.search(queryOf(words, how, sites.addresses), SEARCH_SIZE)
    if (how === 'all') more = answer.more
    for (const hit of answer.hits) {
      const key = JSON.stringify([hit.driveId, hit.id])
      if (sites.mayHold(hit.address) && !found.has(key)) found.set(key, hit)
    }
    if (how === 'all') more ||= found.size > MOST_DOCUMENTS
  }
  return { hits: [...found.values()], more }
}
