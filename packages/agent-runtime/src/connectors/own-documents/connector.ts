/**
 * The documents of a package (`documents/<id>.md`) and the facts out of them (`facts/<id>.yaml`), for a read with `search` or with `facts`
 * whose connection is of the kind `documents`. They came with the release and are signed with it, so there is no address, no account and no network here. What is in them is a text from outside all the same:
 * it passes the checks of the content like every other answer, and gives no right. (docs/agents/knowledge.md)
 */
import { createHash } from 'node:crypto'
import { fitting, partsOfDocument, searchWords, tellingWords } from '@nexgile/agent-spec/documents'
import type { PackageDocument, SearchWay } from '@nexgile/agent-spec/schema'
import type { ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import type { FoundDocumentRow } from '../../store/index.ts'
import type { ReleaseIndex, SearchAnswer, ShelvedDocument, WithoutMeaning } from '../../search/index.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { answerOf, answerWith, type Document, type Found, foundOf, type ReadDocument } from '../found-documents.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { operationOf, questionOf } from '../search.ts'
import { answerFacts, type FactSource } from './facts.ts'

export const OWN_DOCUMENTS = 'documents'
const SYSTEM = 'the documents of this package'

/** With whose index the meaning is compared, when a read asks for that. */
export interface OwnIndex {
  index: ReleaseIndex
  /** The digest of the release. */
  release: string
}

/** The number of a document: it stays the same when a new release brings a new text of it. */
const pageOf = (id: string): string => `${OWN_DOCUMENTS}/${id}`

export function createOwnDocuments(source: FactSource, { now = () => new Date(), searched = null }: { now?: () => Date; searched?: OwnIndex | null } = {}): ToolConnector {
  const { documents } = source
  /** The parts of each document are made at the first search and kept: what is behind a release never changes. */
  const shelf = new Map<string, Document>()
  const documentOf = (id: string): Document => {
    let found = shelf.get(id)
    if (!found) shelf.set(id, (found = documentFrom(documents[id]!)))
    return found
  }

  /** One after the other, because the first search has to cut all of them. */
  function* shelved(): Generator<ReadDocument> {
    for (const id of Object.keys(documents)) {
      const document = documentOf(id)
      if ('parts' in document) yield document
    }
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
      const schema = outputSchemaOf(call.outputSchema)
      const signal = AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(outer ? [outer] : [])])
      return answered(async () => {
        // no owner approves them one by one: what decides stands in a rule of the business map
        if (call.onlyPages !== undefined) throw new CallFailure('refused', 'only_explains', 'The documents of a package explain, and nothing is decided by them.')
        if ('facts' in call.operation) {
          const { documents: said, ...answer } = answerFacts(source, call.operation, call.input, schema, documentOf)
          return { kind: 'done', at: now().toISOString(), version: null, ...answer, output: fitted(schema, answer.output, SYSTEM), documents: said.map((id) => foundOf(documentOf(id), null)) }
        }
        const { search, by = 'words', limit } = operationOf(call.operation)
        const question = questionOf(search, call.input)
        const words = searchWords(question)
        if (words.length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
        const at = now().toISOString()
        const answer = by === 'words' || searched === null ? null : await searched.index.ask({ areaId: call.areaId, release: searched.release, question, by, limit, signal })
        const telling = tellingWords(words)
        const found = answer ? fromIndex(answer, schema) : await answerOf(telling.join(' '), await fitting(telling, shelved(), signal), limit, schema, { signal })
        return {
          kind: 'done', at, version: null, output: fitted(schema, found.output, SYSTEM), more: found.more,
          notes: notesOf(by, answer, found),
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

const NOTHING = 'Nothing was found in the documents of this package.'
const TRY_OTHER_WORDS = 'Search once more with other words for the same thing, and once with the words translated (try English), because the documents can be in another language than the question. When that finds nothing either, say that you do not know.'

const WHY_ONLY_WORDS: Record<Exclude<WithoutMeaning, 'only_codes'>, string> = {
  no_model: 'no model is set up for that',
  not_ready: 'the documents are still being read for that',
  away: 'the model that does it did not answer',
  late: 'the model that does it did not answer in time',
  kept: 'the rules of this area keep this question from the model that does it',
  no_vector: 'the model that does it gave nothing for this question',
}
/**
 * For a read that asks for the meaning, and got the words alone. Null: it got what it asked for. A number of a part means nothing but itself, so
 * nothing is missing there. Without an answer, the index has nothing of this release yet, or the search by meaning is not switched on here.
 */
function whyOnlyWords(answer: SearchAnswer | null): string | null {
  if (answer && (answer.without === null || answer.without === 'only_codes')) return null
  return `Only words were compared this time, not meanings, because ${answer?.without ? WHY_ONLY_WORDS[answer.without as keyof typeof WHY_ONLY_WORDS] : 'these documents are not read for that here'}.`
}

function notesOf(by: SearchWay, answer: SearchAnswer | null, found: Found): string[] {
  const why = by === 'words' ? null : whyOnlyWords(answer)
  if (found.shown.size > 0) return why === null ? found.notes : [...found.notes, `${why} What says the same in other words can be missing.`]
  if (by === 'words') return [`${NOTHING} The search compares words, not meanings. ${TRY_OTHER_WORDS}`]
  return [why === null ? `${NOTHING} Neither its words nor what it means are in there. Ask once more in a whole sentence and in other words. When that finds nothing either, say that you do not know.` : `${NOTHING} ${why} ${TRY_OTHER_WORDS}`]
}

/** What an answer names of a document, as it lies beside its parts in the index. */
type AboutRow = Pick<ReadDocument, 'page' | 'address' | 'version' | 'changedAt' | 'notes'>

/** The documents of a package as they go into the index. One without a text is not there, as in the search by words. */
export function* shelvedDocuments(documents: Readonly<Record<string, PackageDocument>>): Generator<ShelvedDocument> {
  for (const [id, one] of Object.entries(documents)) {
    const document = documentFrom(one)
    if (!('parts' in document)) continue
    const { page, title, address, version, changedAt, notes, parts } = document
    yield { name: id, title, about: { page, address, version, changedAt, notes } satisfies AboutRow, parts }
  }
}

function fromIndex({ parts, more }: SearchAnswer, schema: Parameters<typeof answerWith>[2]): Found {
  const known = new Map<string, ReadDocument>()
  const documentOf = ({ id, title, about }: FoundDocumentRow): ReadDocument => {
    let one = known.get(id)
    if (!one) known.set(id, (one = { ...(about as unknown as AboutRow), title, parts: [] }))
    return one
  }
  return answerWith(parts.map(({ of, alsoIn, place, text }) => ({ of: documentOf(of), alsoIn: alsoIn.map(documentOf), place, text })), more, schema)
}

function documentFrom({ id, title, source, date, body }: PackageDocument): Document {
  const about = {
    page: pageOf(id), title,
    // a person opens the address, when there is one
    address: source !== undefined && /^https?:\/\//i.test(source) && URL.canParse(source) ? source : `${OWN_DOCUMENTS}/${id}.md`,
    version: createHash('sha256').update(JSON.stringify([title, source ?? null, date ?? null, body])).digest('hex').slice(0, 12),
    changedAt: date === undefined ? null : `${date}T00:00:00Z`,
  }
  const read = partsOfDocument({ body })
  return read.parts.length > 0 ? { ...about, ...read } : { ...about, unread: 'There is no text in it.' }
}
