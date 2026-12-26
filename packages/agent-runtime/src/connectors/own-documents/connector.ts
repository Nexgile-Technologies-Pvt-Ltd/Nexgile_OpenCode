/**
 * The documents of a package (`documents/<id>.md`), for a read with `search` whose connection is of the kind `documents`. They came with the
 * release and are signed with it, so there is no address, no account and no network here. What is in them is a text from outside all the same:
 * it passes the checks of the content like every other answer, and gives no right. (docs/agents/knowledge.md)
 */
import { createHash } from 'node:crypto'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import { Turns } from '../../clock/index.ts'
import type { ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { convertPlain, cut, Finder, tellingWords, wordsOf } from '../../documents/index.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { answerOf, type Document, foundOf, type ReadDocument } from '../found-documents.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { operationOf, questionOf, searchWords } from '../search.ts'

export const OWN_DOCUMENTS = 'documents'
const SYSTEM = 'the documents of this package'

/** The number of a document: it stays the same when a new release brings a new text of it. */
const pageOf = (id: string): string => `${OWN_DOCUMENTS}/${id}`

export function createOwnDocuments(documents: Readonly<Record<string, PackageDocument>>, { now = () => new Date() }: { now?: () => Date } = {}): ToolConnector {
  /** The parts of each document are made at the first search and kept: what is behind a release never changes. */
  const shelf = new Map<string, Document>()
  const documentOf = (id: string): Document => {
    let found = shelf.get(id)
    if (!found) shelf.set(id, (found = documentFrom(documents[id]!)))
    return found
  }

  /** Those that have at least one word of the question that says something. Nothing found is an answer, and not the beginning of some document. */
  async function fitting(words: readonly string[], signal: AbortSignal): Promise<ReadDocument[]> {
    const turns = new Turns(signal)
    const finder = new Finder(words)
    const found: ReadDocument[] = []
    for (const id of Object.keys(documents)) {
      const document = documentOf(id)
      if (turns.isOver) await turns.rest()
      if (!('parts' in document)) continue
      let fits = finder.countIn(wordsOf(document.title)).size > 0
      for (const { place, text } of document.parts) {
        if (fits) break
        fits = finder.countIn(wordsOf(`${place} ${text}`)).size > 0
        if (turns.isOver) await turns.rest()
      }
      if (fits) found.push(document)
    }
    return found
  }

  const answered = async (work: () => Promise<ToolOutcome>, outer: AbortSignal | undefined, signal: AbortSignal): Promise<ToolOutcome> => {
    try {
      return await work()
    } catch (error) {
      if (error instanceof CallFailure) return outcomeOf(error, 'read')
      if (outer?.aborted) return { kind: 'not_known', code: 'canceled', message: 'The search was ended.' }
      if (signal.aborted) return { kind: 'not_known', code: 'timeout', message: 'The search in the documents of this package took too long.' }
      throw error
    }
  }

  return {
    kind: OWN_DOCUMENTS,
    read(call, outer) {
      const { search, limit } = operationOf(call.operation)
      const schema = outputSchemaOf(call.outputSchema)
      const signal = AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(outer ? [outer] : [])])
      return answered(async () => {
        // no owner approves them one by one: what decides stands in a rule of the business map
        if (call.onlyPages !== undefined) throw new CallFailure('refused', 'only_explains', 'The documents of a package explain, and nothing is decided by them.')
        const words = searchWords(questionOf(search, call.input))
        if (words.length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
        const at = now().toISOString()
        const telling = tellingWords(words)
        const found = await answerOf(telling.join(' '), await fitting(telling, signal), limit, schema, { signal })
        return {
          kind: 'done', at, version: null, output: fitted(schema, found.output, SYSTEM), more: found.more,
          notes: found.shown.size === 0 ? ['Nothing was found in the documents of this package. Search with other words, or say that you do not know.'] : found.notes,
          documents: [...found.shown].map((one) => foundOf(one, null)),
        }
      }, outer, signal)
    },
    async document({ page, withText }) {
      const id = Object.keys(documents).find((one) => pageOf(one) === page)
      const document = id === undefined ? null : documentOf(id)
      const [notes, parts] = document === null || 'unread' in document ? [[], []] : [document.notes, document.parts]
      return { kind: 'done', at: now().toISOString(), document: document && foundOf(document, 'unread' in document ? 'not_read' : null, withText ? parts : []), notes }
    },
    write() {
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'The documents of a package are only read.' })
    },
  }
}

function documentFrom({ id, title, source, date, body }: PackageDocument): Document {
  const about = {
    page: pageOf(id), title,
    // a person opens the address, when there is one
    address: source !== undefined && /^https?:\/\//i.test(source) && URL.canParse(source) ? source : `${OWN_DOCUMENTS}/${id}.md`,
    version: createHash('sha256').update(JSON.stringify([title, source ?? null, date ?? null, body])).digest('hex').slice(0, 12),
    changedAt: date === undefined ? null : `${date}T00:00:00Z`,
  }
  const read = cut(convertPlain(new TextEncoder().encode(body), 'markdown'))
  return read.kind === 'text' ? { ...about, parts: read.parts, notes: read.notes } : { ...about, unread: 'There is no text in it.' }
}
