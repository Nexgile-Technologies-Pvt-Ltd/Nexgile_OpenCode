/**
 * Documents of a package in place of a knowledge base of the area (`test_documents` of its connection): whoever tries a draft shall not search in
 * the real base, and has none of their own. Only words are compared, as in a package whose documents nobody has read for the index. Pure.
 */
import { ageAsked, comparableFields, dayAt, dayOfField, fitsAll, fitting, partsOfDocument, searchWords, tellingWords, valuesOf, valuesOfField, weightAt } from '@nexgile/agent-spec/documents'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import type { ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { CallFailure, outcomeOf } from '../failure.ts'
import { answerOf, bestParts, type Document, foundOf, isHeldOn, type ReadDocument } from '../found-documents.ts'
import { MOST_LEFT, notesOf } from '../from-index.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { USUAL_PARTS } from '../../search/settings.ts'
import { heldOnIn, operationOf, questionOf } from '../search.ts'
import { KNOWLEDGE, numberOfDocument } from './account.ts'
import { recordsBeside } from './records.ts'
import { conditionsOf, newerFirst, whichDocuments } from './where.ts'

/** Nobody has to approve them: whoever tries a draft wants to see what it does with an approved text. */
const AS_LONG_AS = '9999-12-31'
const NONE = { named: [], open: [] }

export function createStandIn({ base, isOneOfMany = false, documents, owner }: { base: string; /** The connection names several, and these documents stand for all of them. */ isOneOfMany?: boolean; documents: readonly PackageDocument[]; /** A role that stands for them. */ owner: string }): ToolConnector {
  const system = `the documents that stand in for ${isOneOfMany ? 'the knowledge bases of this connection' : `the knowledge base "${base}"`} in a try`
  const approved = { owner, until: AS_LONG_AS }
  let read: Document[] | null = null
  const all = (): Document[] => (read ??= documents.map(({ id, title, date, body }): Document => {
    const about = { page: numberOfDocument(base, id), ...(isOneOfMany && { base }), title, address: `documents/${id}.md`, version: '1', changedAt: date === undefined ? null : `${date}T00:00:00Z`, fields: fields.get(numberOfDocument(base, id))! }
    const text = partsOfDocument({ body })
    return text.parts.length > 0 ? { ...about, ...text } : { ...about, unread: 'There is no text in it.' }
  }))
  const readable = (): ReadDocument[] => all().flatMap((one) => ('parts' in one ? [one] : []))
  const fields = new Map(documents.map((one) => [numberOfDocument(base, one.id), comparableFields(Object.fromEntries(Object.entries(one.fields ?? {}).map(([name, value]) => [name, valuesOf(value) ?? []])))]))
  return {
    kind: KNOWLEDGE,
    async read(call, outer): Promise<ToolOutcome> {
      const signal = AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(outer ? [outer] : [])])
      const schema = outputSchemaOf(call.outputSchema)
      if ('ask_facts' in call.operation) {
        return { kind: 'done', at: new Date().toISOString(), version: null, output: fitted(schema, [], system), more: false, documents: [], notes: [`Read in ${system}. They have no facts, so nothing can be asked in this try. Say that you could not look it up.`] }
      }
      const { search, by = 'words', where = [], age: asked, limit = USUAL_PARTS } = operationOf(call.operation)
      try {
        const at = new Date().toISOString()
        const today = at.slice(0, 10)
        const on = heldOnIn(call.operation, call)
        const only = conditionsOf(where, on ?? today)
        const age = ageAsked(asked, null)
        // a document of a package says when it was changed, and not when it was made
        const dayOf = ({ page, changedAt }: Pick<Document, 'page' | 'changedAt'>): string | null => (age!.day === 'field' ? dayOfField(valuesOfField(fields.get(page)!, age!.field!), on ?? today) : age!.day === 'changed' ? dayAt(changedAt ?? '') : null)
        const words = searchWords(questionOf(search, call))
        if (words.length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
        // nobody compares them with a source: whoever asks for the documents of one customer hears that, and not that there are none
        const beside = await recordsBeside({ records: undefined, call, bases: [], ends: 0, signal }).then(({ of }) => of([]))
        const telling = tellingWords(words)
        const question = telling.join(' ')
        const all = await fitting(telling, readable().filter(({ page }) => fitsAll(fields.get(page)!, only)), signal)
        const [fits, left] = [all.filter((one) => isHeldOn(one, on)), all.filter((one) => !isHeldOn(one, on))]
        // a search that was ended has looked at a part of them, and must not say that it found nothing
        signal.throwIfAborted()
        const isForDecision = call.onlyPages !== undefined
        const found = await answerOf(question, fits, limit, schema, { isForDecision, signal, ...(beside.of && { about: NONE }), ...(age && { weighs: (one) => weightAt(dayOf(one), on ?? today, age) }) })
        const told = await Promise.all((isForDecision ? fits : [...found.shown]).map(async (one) => ({ ...foundOf(one, found.shown.has(one) ? null : 'no_room', isForDecision ? await bestParts(question, one as ReadDocument, signal) : [], found), approved })))
        return {
          kind: 'done', at, version: null, output: fitted(schema, found.output, system), more: found.more, documents: [...told, ...left.slice(0, MOST_LEFT).map((one) => ({ ...foundOf(one, 'not_now'), approved }))],
          notes: [`Read in ${system}.`, ...beside.notes, ...(left.length > 0 && found.shown.size === 0 ? [] : notesOf(`Nothing was found in ${system}.`, by, null, found)), ...whichDocuments(where.map(({ field }) => field), system), ...(found.shown.size > 0 ? newerFirst([age]) : [])],
        }
      } catch (error) {
        if (error instanceof CallFailure) return outcomeOf(error, 'read')
        if (outer?.aborted) return { kind: 'not_known', code: 'canceled', message: 'The search was ended.' }
        if (signal.aborted) return { kind: 'not_known', code: 'timeout', message: `The search in ${system} took too long.` }
        throw error
      }
    },
    async document({ page, withText }) {
      const document = all().find((one) => one.page === page) ?? null
      const [notes, parts] = document === null || 'unread' in document ? [[], []] : [document.notes, document.parts]
      return { kind: 'done', at: new Date().toISOString(), document: document && { ...foundOf(document, 'unread' in document ? 'not_read' : null, withText ? parts : []), approved }, notes }
    },
    write() {
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'A knowledge base is only read by agents and workflows. People change it.' })
    },
  }
}
