/**
 * The connector for documents in SharePoint (KDL-2), and for the files of one folder there (FIL-5, `files.ts`). A person asks, and gets the parts of documents that fit, from the sites that the
 * settings name and only as far as this person may read them now. Nothing is kept: not a document, not a result, not a list of rights. So a
 * right that ends counts at the next question. (docs/agents/sharepoint.md)
 *
 * For a decision (`onlyPages`), only pages that their owner has approved give a text, in exactly the approved version. The others are named.
 */
import { searchWords } from '@nexgile/agent-spec/documents'
import type { ApprovedVersion, FoundDocument, JsonObject, LeftOut, ToolConnector } from '../../contracts/index.ts'
import { createDocumentReader, type DocumentReader } from '../../documents/index.ts'
import { USUAL_PARTS } from '../../search/index.ts'
import { CallFailure, NO_PERSON_ACCESS, SETTINGS_AWAY } from '../failure.ts'
import { fileCallsOf } from '../file-places/index.ts'
import { HttpWay, type HttpWayOptions, type OpenSystem } from '../http/way.ts'
import { answerOf, bestParts, type Document, foundOf, isHeldOn } from '../found-documents.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { FolderFiles, Libraries } from './files.ts'
import { Graph, type Hit } from './graph.ts'
import { heldOnIn, operationOf, questionOf } from '../search.ts'
import { queryOf } from './query.ts'
import { numberOf, readDocument, readNumbered, UNKNOWN, type Reading } from './read.ts'
import { type SharePointSettings, SharePointSettingsSchema } from './settings.ts'
import { Sites } from './sites.ts'
import { testSharePoint } from './test.ts'

export interface SharePointConnectorOptions extends HttpWayOptions {
  reader?: DocumentReader
  /** The area reads Excel, PowerPoint, emails and more too (FIL-3). */
  readsEveryKind?(areaId: string): boolean
}

/** So many documents are read for one question. The search puts the best ones first. */
const MOST_DOCUMENTS = 10
/** For a decision, a document with a new version gives nothing, and the next one takes its place. But not without end. */
const MOST_LOOKS = 30
/** Some hits are folders, or lie in a site below a named one. */
const SEARCH_SIZE = 25
/** The most that Microsoft gives at once: an approved page can stand behind a hundred old ones. */
const SEARCH_SIZE_FOR_A_DECISION = 500
const DOCUMENTS_AT_ONCE = 4
/** After this part of the time no more is read: what is there then is better than nothing. */
const READING_ENDS_AT = 0.8

/** Those end the call. Others say something about one document only. */
const ENDS_THE_CALL: readonly string[] = [NO_PERSON_ACCESS, 'sign_in_needed', 'too_many_calls', 'proxy_refused', 'host_refused', 'no_settings', SETTINGS_AWAY, 'bad_connection']

export function createSharePointConnector({ reader = createDocumentReader(), readsEveryKind = () => false, ...options }: SharePointConnectorOptions): ToolConnector & Required<Pick<ToolConnector, 'test'>> {
  const way = new HttpWay(SharePointSettingsSchema, options)
  const { now = () => new Date() } = options
  const libraries = new Libraries(now)
  const files = fileCallsOf<OpenSystem<SharePointSettings>>({
    run: (kind, call, work, signal) => way.run(kind, call, work, signal),
    keeperOf: ({ areaId, connection }, system, { changes }) => FolderFiles.open(system, new Graph(system), libraries, JSON.stringify([areaId, connection]), { changes }),
    now,
  })

  /** `isNeeded`: when one of them cannot be read, there is no answer at all, because it may say something else than the others. */
  async function readAll(hits: readonly Hit[], { graph, sites, everyKind, signal, forMs, system, withText = true, isNeeded = false }: Pick<Reading, 'graph' | 'sites' | 'everyKind' | 'signal'> & { forMs: number; system: string; withText?: boolean; isNeeded?: boolean }): Promise<{ documents: Document[]; notes: string[] }> {
    const late = new AbortController()
    const timer = setTimeout(() => late.abort(new Error('The time for reading is over.')), forMs)
    // when one ends the call, the others stop
    const failed = new AbortController()
    const until = AbortSignal.any([signal, late.signal, failed.signal])
    const reading = { graph: graph.until(until), sites, reader, everyKind, signal: until }
    const results: Array<Document | null | CallFailure> = hits.map(() => null)
    let next = 0
    let lateOnes = 0
    const worker = async () => {
      while (next < hits.length) {
        const at = next++
        try {
          results[at] = await readDocument(hits[at]!, reading, { withText })
        } catch (error) {
          if (error instanceof CallFailure && !isNeeded && !ENDS_THE_CALL.includes(error.code)) results[at] = error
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
    if (isNeeded && lateOnes > 0) throw new CallFailure('not_known', 'timeout', `${system} did not give out all approved documents in time.`)
    // nothing at all is no answer: an agent would take it for "there is no such document"
    if (withText && documents.length === 0 && failures.length > 0) throw failures[0]!
    if (withText && documents.length === 0 && lateOnes > 0) throw new CallFailure('not_known', 'timeout', `${system} found documents and did not give out one of them in time.`)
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
    test: (asked) => testSharePoint(options, asked),
    opens: files.opens,
    async read(call, outer) {
      const ofFiles = files.read(call, outer)
      if (ofFiles) return ofFiles
      const { search, limit = USUAL_PARTS } = operationOf(call.operation)
      const schema = outputSchemaOf(call.outputSchema)
      const begun = performance.now()
      return way.run('read', call, async (system) => {
        const question = questionOf(search, call)
        const words = searchWords(question)
        if (words.length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
        const at = now()
        const graph = new Graph(system)
        const sites = new Sites(system.settings.sites)
        const { hits, more } = await searched(graph, words, sites, call.onlyPages === undefined ? { size: SEARCH_SIZE, enough: MOST_DOCUMENTS } : { size: SEARCH_SIZE_FOR_A_DECISION, enough: Infinity })
        const reading = () => ({ graph, sites, everyKind: readsEveryKind(call.areaId), signal: system.signal, forMs: call.timeoutMs * READING_ENDS_AT - (performance.now() - begun), system: system.name })
        const result = { kind: 'done' as const, at: at.toISOString(), version: null }
        const on = heldOnIn(call.operation, call)
        const isHeld = (one: Document): boolean => isHeldOn(one, on)
        if (call.onlyPages === undefined) {
          const { documents, notes } = await readAll(hits.slice(0, MOST_DOCUMENTS), reading())
          // in place of those that do not hold on that day, the next ones are read
          for (let looked = MOST_DOCUMENTS; on !== null && looked < Math.min(hits.length, MOST_LOOKS); ) {
            const room = MOST_DOCUMENTS - documents.filter(isHeld).length
            if (room <= 0 || documents.length === 0) break
            const next = await readAll(hits.slice(looked, looked + room), reading()).catch((error: unknown) => {
              if (error instanceof CallFailure && !ENDS_THE_CALL.includes(error.code)) return null
              throw error
            })
            if (next === null) break
            documents.push(...next.documents)
            notes.push(...next.notes)
            looked += room
          }
          const held = documents.filter(isHeld)
          const found = await answerOf(question, held, limit, schema, { signal: system.signal })
          const why = (one: Document): LeftOut | null => (!held.includes(one) ? 'not_now' : 'unread' in one ? 'not_read' : found.shown.has(one) ? null : 'no_room')
          return { ...result, output: fitted(schema, found.output, system.name), more: found.more || more, notes: [...found.notes, ...notes], documents: documents.map((one) => foundOf(one, why(one), [], found)) }
        }

        const versions = new Map(call.onlyPages.map(({ page, version }) => [page, version]))
        const isUsable = (one: Document) => !one.isDraft && one.version !== UNKNOWN && versions.get(one.page) === one.version
        const approved = hits.filter((hit) => versions.has(numberOf(hit, sites)))
        const documents: Document[] = []
        let looked = 0
        for (let room = MOST_DOCUMENTS; room > 0 && looked < Math.min(approved.length, MOST_LOOKS); room = MOST_DOCUMENTS - documents.filter((one) => isUsable(one) && isHeld(one)).length) {
          documents.push(...(await readAll(approved.slice(looked, looked + room), { ...reading(), isNeeded: true })).documents)
          looked += room
        }
        const usable = documents.filter((one) => isUsable(one) && isHeld(one))
        const found = await answerOf(question, usable, limit, schema, { isForDecision: true, signal: system.signal })
        // one that has every word can say something else, so whoever decides has to know that it was not read
        const unread = approved.slice(looked).filter((hit) => hit.hasEveryWord)
        const waiting = await readAll(unread.slice(0, MOST_DOCUMENTS), { ...reading(), withText: false, isNeeded: true })
        // a name of the others is good to have, and no more
        const taken = new Set([...approved.slice(0, looked), ...unread])
        const others = hits.filter((hit) => !taken.has(hit)).slice(0, MOST_DOCUMENTS)
        const named = await readAll(others, { ...reading(), withText: false }).catch((error: unknown) => {
          if (error instanceof CallFailure && !ENDS_THE_CALL.includes(error.code)) return { documents: [], notes: [] }
          throw error
        })
        const why = (one: Document): LeftOut | null => {
          if (one.isDraft) return 'draft'
          if (!isUsable(one)) return versions.has(one.page) ? 'other_version' : 'not_approved'
          // of one that was not read, its title says it at most
          if (!isHeld(one)) return 'not_now'
          return 'unread' in one ? 'not_read' : found.shown.has(one) ? null : 'no_room'
        }
        const read: FoundDocument[] = []
        for (const one of documents) read.push(foundOf(one, why(one), usable.includes(one) && 'parts' in one ? await bestParts(question, one, system.signal) : [], found))
        return {
          ...result, output: fitted(schema, found.output, system.name), more: found.more || more || approved.length > looked, notes: found.notes,
          documents: [
            ...read,
            // one that could be used and has only some of the words fits less than those that were read: `more` says that there are such
            ...[...waiting.documents, ...named.documents.filter((one) => !isUsable(one))].map((one) => foundOf(one, why(one))),
          ],
        }
      }, outer)
    },
    async document({ page, withText, ...call }, outer) {
      const outcome = await way.run('read', call, async (system) => {
        const at = now()
        const document = await readNumbered(page, { graph: new Graph(system), sites: new Sites(system.settings.sites), reader, everyKind: readsEveryKind(call.areaId), signal: system.signal }, { withText })
        const [notes, parts] = document === null || 'unread' in document ? [[], []] : [document.notes, document.parts]
        return { kind: 'done', output: null, at: at.toISOString(), version: null, more: false, notes, documents: document === null ? [] : [foundOf(document, document.isDraft ? 'draft' : 'unread' in document ? 'not_read' : null, parts)] }
      }, outer)
      if (outcome.kind !== 'done') return outcome
      return { kind: 'done', at: outcome.at, document: outcome.documents![0] ?? null, notes: outcome.notes }
    },
    async write(call, outer) {
      const ofFiles = files.write(call, outer)
      if (ofFiles) return ofFiles
      operationOf(call.operation)
      return { kind: 'refused', code: 'read_only', message: 'A search changes nothing in SharePoint. An action puts a file there: { put: "${input.file}", into: Claims }.' }
    },
    findWrite: async (call, outer) => files.findWrite(call, outer),
  }
}

/**
 * First the documents that have every word, then those that have some of them, until there are `enough`. `more`: others have every word, too.
 */
async function searched(graph: Graph, words: readonly string[], sites: Sites, { size, enough }: { size: number; enough: number }): Promise<{ hits: Array<Hit & { hasEveryWord: boolean }>; more: boolean }> {
  const found = new Map<string, Hit & { hasEveryWord: boolean }>()
  let more = false
  for (const how of ['all', 'any'] as const) {
    if (how === 'any' && (words.length === 1 || found.size >= enough)) break
    const answer = await graph.search(queryOf(words, how, sites.addresses), size)
    if (how === 'all') more = answer.more
    for (const hit of answer.hits) {
      const key = JSON.stringify([hit.driveId, hit.id])
      if (sites.mayHold(hit.address) && !found.has(key)) found.set(key, { ...hit, hasEveryWord: how === 'all' })
    }
    if (how === 'all') more ||= found.size > enough
  }
  return { hits: [...found.values()], more }
}
