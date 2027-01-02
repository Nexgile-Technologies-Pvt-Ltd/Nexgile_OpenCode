/**
 * The documents of a package (`documents/<id>.md`) and the facts out of them (`facts/<id>.yaml`), for a read with `search` or with `facts`
 * whose connection is of the kind `documents`. They came with the release and are signed with it, so there is no address, no account and no network here. What is in them is a text from outside all the same:
 * it passes the checks of the content like every other answer, and gives no right. (docs/agents/knowledge.md)
 */
import { createHash } from 'node:crypto'
import { classOfDocument, highestClass, type InformationClass } from '@nexgile/agent-spec/classes'
import { fitting, partsOfDocument, searchWords, tellingWords, valuesOf } from '@nexgile/agent-spec/documents'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import type { ClassDesk } from '../../classes/index.ts'
import type { ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { type ReleaseIndex, type ShelvedDocument, USUAL_PARTS } from '../../search/index.ts'
import type { FoundDocumentRow } from '../../store/index.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { answerOf, type Document, foundOf, isHeldOn, openingOf, type ReadDocument } from '../found-documents.ts'
import { type AboutRow, fromIndex, heldParts, LOOKED_AT_FOR_A_DAY, MOST_LEFT, notesOf } from '../from-index.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { heldOnIn, operationOf, questionOf } from '../search.ts'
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

  /** The index has the parts of a document, and here lies all of it. */
  const aboutOf = ({ about }: FoundDocumentRow): AboutRow => {
    const id = Object.keys(documents).find((one) => pageOf(one) === about.page)
    return { ...(about as unknown as AboutRow), ...(id !== undefined && { opening: openingOf(documentOf(id)) }) }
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
          const { documents: said, ...answer } = answerFacts(source, call, schema, documentOf)
          return { kind: 'done', at: now().toISOString(), version: null, ...answer, output: fitted(schema, answer.output, SYSTEM), documents: said.map((id) => foundOf(documentOf(id), null)) }
        }
        const { search, by = 'words', limit = USUAL_PARTS } = operationOf(call.operation)
        const question = questionOf(search, call)
        const words = searchWords(question)
        if (words.length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
        const at = now().toISOString()
        const on = heldOnIn(call.operation, call)
        const answer = by === 'words' || searched === null ? null : await searched.index.ask({ areaId: call.areaId, release: searched.release, forRelease: searched.release, question, by, limit: on === null ? limit : Math.max(limit, LOOKED_AT_FOR_A_DAY), signal })
        const telling = tellingWords(words)
        const fits = answer ? [] : await fitting(telling, shelved(), signal)
        const held = answer && on !== null ? heldParts(answer.parts, on, new Map(answer.parts.flatMap(({ of, alsoIn }) => [of, ...alsoIn]).map((row) => [row.id, aboutOf(row).opening ?? '']))) : { parts: answer?.parts ?? [], left: [] }
        const left: Document[] = answer ? held.left.map((row) => ({ ...aboutOf(row), title: row.title, parts: [] })) : fits.filter((one) => !isHeldOn(one, on))
        const found = answer ? fromIndex(held.parts.slice(0, limit), answer.more || held.parts.length > limit, schema, aboutOf) : await answerOf(telling.join(' '), fits.filter((one) => isHeldOn(one, on)), limit, schema, { signal })
        return {
          kind: 'done', at, version: null, output: fitted(schema, found.output, SYSTEM), more: found.more,
          notes: left.length > 0 && found.shown.size === 0 ? [] : notesOf(NOTHING, by, answer, found),
          documents: [...[...found.shown].map((one) => foundOf(one, null, [], found)), ...left.slice(0, MOST_LEFT).map((one) => foundOf(one, 'not_now'))],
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

/**
 * The same for work that may not have every document because of its class (GRD-3): what is not for it is not there, neither its text nor a fact out of it. The case gets the class of
 * what was found before anybody hands it on.
 */
export function ownDocumentsFor(source: FactSource, classes: Pick<ClassDesk, 'forWork' | 'tookClasses'>, options: Parameters<typeof createOwnDocuments>[1] = {}): ToolConnector {
  const classesOf = new Map(Object.values(source.documents).map((one) => [one.id, classOfDocument(one)] as const))
  const whole = createOwnDocuments(source, options)
  if (![...classesOf.values()].some((one) => one !== null)) return whole
  const seen = new Map<string, ToolConnector>()
  const without = (hidden: ReadonlyArray<InformationClass | null>): ToolConnector => {
    const isThere = ([id]: readonly [string, unknown]): boolean => !hidden.includes(classesOf.get(id) ?? null)
    if (hidden.length === 0 || [...classesOf].every(isThere)) return whole
    const key = hidden.join(' ')
    let made = seen.get(key)
    if (!made) {
      const [documents, facts] = [Object.fromEntries(Object.entries(source.documents).filter(isThere)), Object.fromEntries(Object.entries(source.facts).filter(isThere))]
      seen.set(key, (made = createOwnDocuments({ ...source, documents, facts }, options)))
    }
    return made
  }
  const took = async (areaId: string, documents: ReadonlyArray<{ page: string }>): Promise<void> => {
    for (const { page } of documents) await classes.tookClasses(areaId, [classesOf.get(page.slice(OWN_DOCUMENTS.length + 1)) ?? null], page)
  }
  return {
    ...whole,
    read: (call, outer) => classes.forWork(call.areaId, async (hidden) => {
      const outcome = await without(hidden).read(call, outer)
      if (outcome.kind === 'done') await took(call.areaId, outcome.documents ?? [])
      return outcome
    }),
    document: (call, outer) => classes.forWork(call.areaId, async (hidden) => {
      const outcome = await without(hidden).document!(call, outer)
      if (outcome.kind === 'done' && outcome.document) await took(call.areaId, [outcome.document])
      return outcome
    }),
  }
}

const NOTHING = 'Nothing was found in the documents of this package.'

/** The documents of a package as they go into the index. One without a text is not there, as in the search by words. */
export function* shelvedDocuments(documents: Readonly<Record<string, PackageDocument>>): Generator<ShelvedDocument> {
  for (const [id, one] of Object.entries(documents)) {
    const document = documentFrom(one)
    if (!('parts' in document)) continue
    const { page, title, address, version, changedAt, notes, parts } = document
    yield { name: id, title, about: { page, address, version, changedAt, notes } satisfies AboutRow, parts, ...(one.class !== undefined && { class: one.class }) }
  }
}

function documentFrom({ id, title, source, date, fields, body }: PackageDocument): Document {
  const about = {
    page: pageOf(id), title,
    // a person opens the address, when there is one
    address: source !== undefined && /^https?:\/\//i.test(source) && URL.canParse(source) ? source : `${OWN_DOCUMENTS}/${id}.md`,
    version: createHash('sha256').update(JSON.stringify([title, source ?? null, date ?? null, body])).digest('hex').slice(0, 12),
    changedAt: date === undefined ? null : `${date}T00:00:00Z`,
    ...(fields && { fields: Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, valuesOf(value) ?? []])) }),
  }
  const read = partsOfDocument({ body })
  return read.parts.length > 0 ? { ...about, ...read } : { ...about, unread: 'There is no text in it.' }
}
