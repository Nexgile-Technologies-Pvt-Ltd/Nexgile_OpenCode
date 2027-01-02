/**
 * The knowledge bases of the area (KBS-2, docs/agents/knowledge-bases.md), for a read with `search` whose connection is of the kind `knowledge`.
 * They stand in the database of the Runtime, so there is no address, no account and no network here. What is in them is a text from outside all
 * the same: it passes the checks of the content like every other answer, and gives no right.
 *
 * - A run searches in the version that answered when its work began, also after a newer one has come.
 * - Who may search: the package, by the list of the base; and with `access: person` also the person, by their roles. Then they get only the
 *   documents that they may read. Without a person, only those that everybody in the base may read.
 * - A base that is not there, and one that is not for this work, give the same answer.
 * - For a decision, only a version that the owner of the base has approved gives a text. Of another one the documents are named, and no more.
 * - How it is searched stands in the settings of that version (KBS-4). What the read of the package says itself wins, but for the conditions: both hold.
 * - A base can be searched in an index that the company has already (KBS-7). That one has no versions here, and nobody has approved it.
 * - A connection can name several bases, or a label. They are searched as one (`group.ts`).
 */
import { ageAsked, searchWords } from '@nexgile/agent-spec/documents'
import type { ClassDesk } from '../../classes/index.ts'
import type { Clock, DocumentPart, FoundDocument, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { askBase } from '../../knowledge-bases/ask.ts'
import type { Drafts } from '../../knowledge-bases/drafts.ts'
import type { FactQuestions } from '../../knowledge-facts/ask.ts'
import { choose, documentsIn, idsIn } from '../../knowledge-bases/for-decision.ts'
import { BaseChooser } from '../../knowledge-bases/group/chooser.ts'
import { isInGroup } from '../../knowledge-bases/group/place.ts'
import type { RecordsInSearch } from '../../document-records/index.ts'
import { ONLY_HERE, readAsThere, type RightsThere } from '../../knowledge-bases/there.ts'
import type { DocumentSearch, OutsideOfBases } from '../../search/index.ts'
import { IndexAway, StoreProblem } from '../../search/stores/index.ts'
import { type FoundDocumentRow, getBase, getBaseDocument, readDocumentParts, type Store } from '../../store/index.ts'
import { CallFailure, outcomeOf, SIGN_IN_NEEDED } from '../failure.ts'
import { foundOf, type ReadDocument } from '../found-documents.ts'
import { type AboutRow, fromIndex, heldParts, MOST_LEFT, notesOf, openingsOf } from '../from-index.ts'
import { howItWent, isAllUnder, nothingFits } from '../how-it-went.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { heldOnIn, operationOf, questionOf } from '../search.ts'
import { baseOfAccount, baseOfNumber, groupOfAccount, KNOWLEDGE, numberOfDocument } from './account.ts'
import { factsAsked, notesOnFacts, rowsOfFacts } from './facts.ts'
import { createGroupReader, type GroupReaderParts } from './group.ts'
import { aboutOf, type AddressOf, approvedOf, type Asking, notAsked, type Open, openBases, whyNotApproved } from './open.ts'
import { ONLY_BEGINS, recordsBeside } from './records.ts'
import { conditionsOf, newerFirst, whichDocuments } from './where.ts'

export interface KnowledgeConnectorParts {
  store: Store
  clock: Clock
  /** It knows by itself which base is searched in an index of the company. */
  search: Pick<DocumentSearch, 'ask'>
  /** That index of a base. Null: its documents lie here. */
  outside?: Pick<OutsideOfBases, 'of'> & { search: Pick<OutsideOfBases['search'], 'one'> }
  /** Who may read the documents that come from another system with their rights. Left out: there are none. */
  there?: RightsThere
  /** Without it, no model writes drafts for the search here. */
  drafts?: Pick<Drafts, 'of'>
  /** Which bases are asked where a connection names several (KNW-8), and who reads the best parts of all of them again. Left out: nobody does either, and as many as possible are asked. */
  group?: GroupReaderParts['group']
  /** Who answers questions over the facts of the bases of an area. Null: that is switched off there. */
  factsOf?(areaId: string): Pick<FactQuestions, 'ask' | 'asksThere'> | null
  /** Where a person reads a document of a base in a version. */
  addressOf: AddressOf
  /** Which records of the business map the documents name (USE-11). Left out: nobody looks for any here. */
  records?: RecordsInSearch
  /** What the work may not find because of the class of a document, and what follows from what it has found (GRD-3). Left out: no document has a class. */
  classes?: Pick<ClassDesk, 'forWork' | 'tookDocuments' | 'tookFromBase'>
}

/** So much sooner ends the time of an index of the company than that of the whole read: what says then which system gave no answer is still heard. */
const TO_SAY_IT_MS = 100

const noModel = (): never => { throw new Error('No model chooses here.') }
const NOBODY_CHOOSES: GroupReaderParts['group'] = { chooser: new BaseChooser({ modelOf: () => null, questions: { of: noModel }, cards: { of: noModel } }), again: null }

export function createKnowledgeConnector({ store, clock, search, outside, there = ONLY_HERE, drafts, group = NOBODY_CHOOSES, factsOf = () => null, addressOf, records, classes }: KnowledgeConnectorParts): ToolConnector {
  const readGroup = createGroupReader({ store, clock, search, group, addressOf, ...(records && { records }), ...(classes && { classes }), ...(outside && { outside }), ...(drafts && { drafts }) })
  /** The base as this work may see it. Throws when it is not there, or not for this work. */
  const open = async (asking: Asking & { connection: string }, page: string | null = null): Promise<Open> => {
    // of several bases a document says in which one it stands
    const [group, id] = [groupOfAccount(asking.connection), baseOfAccount(asking.connection) ?? (page === null ? null : baseOfNumber(page))]
    const [one] = await openBases({ store, clock, ...(outside && { outside }) }, asking, async (tx) => {
      const base = id === null ? null : await getBase(tx, id)
      return base && (group === null || isInGroup(group, base)) ? [base] : []
    }, `There is no knowledge base "${id ?? asking.connection}" in this area in which this work may search.`)
    return one!
  }

  /** A question over the facts of the base. They explain: nobody has approved what several of them say together. */
  const askFacts = async (call: Parameters<ToolConnector['read']>[0], ends: number, signal: AbortSignal): Promise<ToolOutcome> => {
    const { question, limit } = factsAsked(call)
    if (searchWords(question).length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is asked.')
    if (call.onlyPages !== undefined) throw new CallFailure('refused', 'only_explains', 'The facts of a knowledge base explain, and nothing is decided by them.')
    const facts = factsOf(call.areaId)
    if (facts === null) throw new CallFailure('refused', 'no_facts', 'The facts of knowledge bases are switched off in this area.')
    const schema = outputSchemaOf(call.outputSchema)
    const at = clock.now().toISOString()
    const here = await open(call)
    const { base, version, reader, day } = here
    const system = `the knowledge base "${base.id}"`
    // a graph of the company answers for a base that has no document yet
    if (version === null && !facts.asksThere(call.areaId, base.id)) return { kind: 'done', at, version: null, more: false, output: fitted(schema, [], system), documents: [], notes: [`There are no facts in ${system}. Say that you do not know.`] }
    const answer = await facts.ask({ areaId: call.areaId, base, version: version?.number ?? 0, reader, question, limit, day, signal, withinMs: Math.max(1, ends - performance.now()), ...(call.from?.release !== undefined && { forRelease: call.from.release }) })
    if (version !== null) await classes?.tookFromBase(call.areaId, { shelf: base.shelf, version: version.number, names: [...new Set(answer.facts.flatMap(({ document }) => (document === null ? [] : [document.name])))] })
    const aboutRow = aboutOf(addressOf, call.areaId, here)
    const known = new Map(answer.facts.flatMap(({ document }) => (document === null ? [] : [[document.name, { ...aboutRow({ name: document.name, about: document.about as unknown as FoundDocumentRow['about'] }), title: document.title, parts: [] } satisfies ReadDocument] as const])))
    const places = new Map([...known].map(([name, document]) => [document, [...new Set(answer.facts.flatMap((fact) => (fact.document?.name === name && fact.place !== '' ? [fact.place] : [])))]]))
    return {
      kind: 'done', at, version: version && `${base.id} ${version.number}`, more: answer.more, output: fitted(schema, rowsOfFacts(answer, ({ document }) => known.get(document!.name)!, schema), system),
      documents: [...known.values()].map((document) => foundOf(document, null, [], { places, texts: new Map() })),
      notes: [...(version ? [`Asked in version ${version.number} of ${system}.`] : []), ...notesOnFacts(answer)],
    }
  }

  const answered = async <T>(work: () => T | Promise<T>, outer: AbortSignal | undefined, signal: AbortSignal): Promise<T | Exclude<ToolOutcome, { kind: 'done' }>> => {
    try {
      return await work()
    } catch (error) {
      if (error instanceof CallFailure) return outcomeOf(error, 'read') as Exclude<ToolOutcome, { kind: 'done' }>
      if (outer?.aborted) return { kind: 'not_known', code: 'canceled', message: 'The search was ended.' }
      // whoever works for this search hears only that it is over. That nobody has ended it, and that its time was over, is known here
      const isOver = signal.aborted && !(error instanceof StoreProblem) && !(error instanceof IndexAway && error.code !== 'canceled')
      if (isOver) return { kind: 'not_known', code: 'timeout', message: 'The search in the knowledge base took too long.' }
      if (error instanceof IndexAway || error instanceof StoreProblem) return withoutIndex(error)
      throw error
    }
  }

  const connector: ToolConnector & Required<Pick<ToolConnector, 'document'>> = {
    kind: KNOWLEDGE,
    read(call, outer) {
      const several = groupOfAccount(call.connection)
      if (several !== null) {
        const signal = AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(outer ? [outer] : [])])
        const ends = performance.now() + call.timeoutMs - TO_SAY_IT_MS
        return answered(() => {
          if ('ask_facts' in call.operation) throw new CallFailure('refused', 'one_base', 'Facts are asked in one knowledge base, and this connection names several.')
          return readGroup(call, several, ends, signal)
        }, outer, signal)
      }
      if ('ask_facts' in call.operation) {
        const signal = AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(outer ? [outer] : [])])
        return answered(() => askFacts(call, performance.now() + call.timeoutMs - TO_SAY_IT_MS, signal), outer, signal)
      }
      const schema = outputSchemaOf(call.outputSchema)
      const { search: searched, where = [], ...own } = operationOf(call.operation)
      const signal = AbortSignal.any([AbortSignal.timeout(call.timeoutMs), ...(outer ? [outer] : [])])
      const ends = performance.now() + call.timeoutMs - TO_SAY_IT_MS
      const isForDecision = call.onlyPages !== undefined
      return answered(async (): Promise<ToolOutcome> => {
        const question = questionOf(searched, call)
        if (searchWords(question).length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
        const at = clock.now().toISOString()
        const on = heldOnIn(call.operation, call)
        const now = await open(call)
        // what was approved for that day counts, and not what is approved today
        const here = on === null ? now : { ...now, day: on }
        const { base, index, version, settings, reader, day, timeZone } = here
        const system = `the knowledge base "${base.id}"`
        const nothing = `Nothing was found in ${system}.`
        if (version === null && index === null) return { kind: 'done', at, version: null, more: false, output: fitted(schema, [], system), documents: [], notes: [`There is no document in ${system} yet, so nothing was found. Say that you do not know.`] }
        const approved = approvedOf(here)
        const beside = await recordsBeside({ records, call, bases: [{ id: base.id, version: version?.number ?? null }], ends, signal })
        const only = conditionsOf(where, day)
        const { answer: asked, by, limit, notDrafted } = await askBase({ search, ...(drafts && { drafts }) }, { areaId: call.areaId, base: base.id, version: version?.number ?? 0, settings, withinMs: Math.max(1, ends - performance.now()), reader, question, day: now.day, on, timeZone, ...own, where: only, ...(beside.only && { marks: beside.only.marks }), isForDecision, ...(call.from?.release !== undefined && { forRelease: call.from.release }), signal })
        const all = asked?.begins && !isForDecision ? { ...asked, parts: asked.begins, said: [...(asked.said ?? []), ONLY_BEGINS] } : asked
        const byDay = on === null || all === null ? null : heldParts(all.parts, on, index === null ? await openingsOf(store, call.areaId, all.parts) : new Map())
        const answer = byDay === null || all === null ? all : { ...all, parts: byDay.parts }
        const isHeld = isForDecision && !approved
        const { chosen, left } = isHeld ? { chosen: [], left: documentsIn(answer) } : choose(answer, limit, isForDecision, on !== null)
        const ofOthers = byDay?.left.slice(0, MOST_LEFT) ?? []
        await classes?.tookDocuments(call.areaId, index === null ? idsIn(chosen, [...left, ...ofOthers]) : [])
        const openings = index === null ? await openingsOf(store, call.areaId, chosen) : new Map<string, string>()
        const about = (row: FoundDocumentRow): AboutRow => ({ ...aboutOf(addressOf, call.areaId, here)(row), ...(openings.has(row.id) && { opening: openings.get(row.id)! }) })
        const names = await beside.of(index === null ? chosen : [])
        // there is nothing to look for again: none of it may be used
        const found = fromIndex(chosen, !isHeld && answer !== null && (answer.more || answer.parts.length > chosen.length), schema, about, names.of)
        const partsOf = new Map(Map.groupBy(answer?.parts ?? [], ({ of }) => about(of).page).entries().map(([page, parts]) => [page, parts.map(({ place, text }): DocumentPart => ({ place, text }))]))
        const why = isHeld ? whyNotApproved(here) : 'no_room'
        const said = (one: ReadDocument, why: FoundDocument['why']): FoundDocument => ({ ...foundOf(one, why, isForDecision && !isHeld ? (partsOf.get(one.page) ?? []) : [], found), ...(approved && { approved }) })
        return {
          kind: 'done', at, version: version && `${base.id} ${version.number}`, output: fitted(schema, found.output, system), more: found.more,
          notes: [
            version ? `Read in version ${version.number} of ${system}.` : `Read in the index "${index!.index}" of ${index!.title}, where the company keeps ${system}.`,
            ...(answer?.said ?? []),
            ...(answer?.notAsked ?? []).map(notAsked),
            ...names.notes,
            ...(left.length + ofOthers.length > 0 && chosen.length === 0 ? [] : isAllUnder(answer) ? [nothingFits(system, settings!.least)] : notesOf(nothing, by, answer, found)),
            ...whichDocuments([...(settings?.where ?? []), ...where].map(({ field }) => field), system),
            ...(chosen.length > 0 ? newerFirst([ageAsked(own.age, settings?.age ?? null)]) : []),
            ...(answer ? howItWent(answer, { least: settings?.least ?? 0, notDrafted }) : []),
          ],
          documents: [...[...found.shown].map((one) => said(one as ReadDocument, null)), ...left.map((of) => said({ ...about(of), title: of.title, parts: [] }, why)), ...ofOthers.map((of) => said({ ...about(of), title: of.title, parts: [] }, 'not_now'))],
        }
      }, outer, signal)
    },
    async document({ page, withText, timeoutMs, ...asking }, outer) {
      const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(outer ? [outer] : [])])
      const ends = performance.now() + timeoutMs - TO_SAY_IT_MS
      return answered(async () => {
        const at = clock.now().toISOString()
        const here = await open(asking, page)
        const { base, index, version, reader } = here
        const before = numberOfDocument(base.id, '')
        if (index !== null) {
          const one = page.startsWith(before) ? await outside!.search.one(index, { areaId: asking.areaId, id: page.slice(before.length), reader, signal, withinMs: Math.max(1, ends - performance.now()) }) : null
          if (!one) return { kind: 'done' as const, at, document: null, notes: [] }
          return { kind: 'done' as const, at, document: foundOf({ ...aboutOf(addressOf, asking.areaId, here)(one.of), title: one.of.title, parts: [] }, null, withText ? [{ place: '', text: one.text }] : []), notes: [] }
        }
        const name = page.slice(before.length)
        const read = () => version === null || !page.startsWith(before) ? Promise.resolve(null) : store.inArea(asking.areaId, async (tx) => {
          const row = await getBaseDocument(tx, base.shelf, { name, edition: version.number, reader: await there.namesOf(tx, base, reader) })
          return row && { row, parts: withText ? await readDocumentParts(tx, row.id) : [] }
        }, 'bases.document')
        // the system from which it comes says first who may read it now. Work without a person finds only what is for everybody
        const { found: known, closed, gone } = await readAsThere(there, asking.areaId, base.id, read, () => (page.startsWith(before) ? [name] : []), { withinMs: Math.min(timeoutMs / 2, 5_000), signal })
        const found = closed.has(name) || gone.has(name) ? null : known
        if (!found) return { kind: 'done' as const, at, document: null, notes: [] }
        await classes?.tookDocuments(asking.areaId, [found.row.id])
        const about = aboutOf(addressOf, asking.areaId, here)(found.row)
        // also when its last day is over: whoever searched for a day before that asks whether it held then
        const approved = approvedOf({ ...here, day: '0001-01-01' })
        return { kind: 'done' as const, at, document: { ...foundOf({ ...about, title: found.row.title, parts: [] }, null, found.parts), ...(approved && { approved }) }, notes: about.notes }
      }, outer, signal)
    },
    write() {
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'A knowledge base is only read by agents and workflows. People change it.' })
    },
  }
  return classes === undefined ? connector : {
    ...connector,
    read: (call, outer) => classes.forWork(call.areaId, () => connector.read(call, outer)),
    document: (call, outer) => classes.forWork(call.areaId, () => connector.document(call, outer)),
  }
}

/** Its connection is none that the package names, so what a person has to repair there is told to the operators by whoever asked the index. */
function withoutIndex(error: IndexAway | StoreProblem): Exclude<ToolOutcome, { kind: 'done' }> {
  const mayPass = error instanceof IndexAway && error.mayPass
  return { kind: mayPass ? 'not_known' : 'refused', code: error.code === SIGN_IN_NEEDED ? 'index_sign_in_needed' : error.code, message: error.message }
}
