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
 */
import { searchWords } from '@nexgile/agent-spec/documents'
import type { Clock, DocumentPart, FoundDocument, LeftOut, ToolConnector, ToolOutcome } from '../../contracts/index.ts'
import { approvedOn } from '../../knowledge-bases/approval.ts'
import { askBase } from '../../knowledge-bases/ask.ts'
import type { Drafts } from '../../knowledge-bases/drafts.ts'
import type { FactQuestions } from '../../knowledge-facts/ask.ts'
import { settingsOutside } from '../../knowledge-bases/allowed.ts'
import { choose, documentsIn } from '../../knowledge-bases/for-decision.ts'
import { addressOfPart } from '../../knowledge-bases/part-address.ts'
import { isOpenTo, NO_READER, readerOf, rightsOf } from '../../knowledge-bases/rights.ts'
import { ONLY_HERE, readAsThere, type RightsThere } from '../../knowledge-bases/there.ts'
import { dayOf } from '../../ledger/index.ts'
import type { DocumentSearch, OutsideIndex, OutsideOfBases } from '../../search/index.ts'
import { IndexAway, StoreProblem } from '../../search/stores/index.ts'
import { personIn } from '../../people/testers.ts'
import { type AreaTx, type BaseRow, type FoundDocumentRow, getArea, getBase, getBaseDocument, getVersion, ownVersionOf, readDocumentParts, type SearchSettings, startOfWork, type StartOfWork, type Store, versionAt, type VersionRow } from '../../store/index.ts'
import { CallFailure, outcomeOf, SIGN_IN_NEEDED } from '../failure.ts'
import { foundOf, type ReadDocument } from '../found-documents.ts'
import { type AboutRow, fromIndex, notesOf } from '../from-index.ts'
import { howItWent, isAllUnder, nothingFits } from '../how-it-went.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { operationOf, questionOf } from '../search.ts'
import { baseOfAccount, KNOWLEDGE, numberOfDocument } from './account.ts'
import { factsAsked, notesOnFacts, rowsOfFacts } from './facts.ts'
import { conditionsOf, whichDocuments } from './where.ts'

export interface KnowledgeConnectorParts {
  store: Store
  clock: Pick<Clock, 'now'>
  /** It knows by itself which base is searched in an index of the company. */
  search: Pick<DocumentSearch, 'ask'>
  /** That index of a base. Null: its documents lie here. */
  outside?: Pick<OutsideOfBases, 'of'> & { search: Pick<OutsideOfBases['search'], 'one'> }
  /** Who may read the documents that come from another system with their rights. Left out: there are none. */
  there?: RightsThere
  /** Without it, no model writes drafts for the search here. */
  drafts?: Pick<Drafts, 'of'>
  /** Who answers questions over the facts of the bases of an area. Null: that is switched off there. */
  factsOf?(areaId: string): Pick<FactQuestions, 'ask' | 'asksThere'> | null
  /** Where a person reads a document of a base in a version. */
  addressOf(place: { areaId: string; base: string; name: string; version: number }): string
}

interface Open {
  base: BaseRow
  /** The company has this index already, and the documents of the base stand there. */
  index: OutsideIndex | null
  /** How it is searched. Null: from before there were settings. */
  settings: SearchSettings | null
  /** Null: no version has ever answered, or the documents stand in an index of the company. */
  version: VersionRow | null
  reader: readonly string[]
  /** The day, in the time zone of the area. */
  day: string
}
type Asking = { areaId: string; connection: string; forPerson: string | null; from?: { runId: string } }

/** All of a work searches in the version that answered when it began, or in the one that has what the work itself has put into the base (KNW-10). */
async function versionOf(tx: AreaTx, base: string, work: StartOfWork): Promise<VersionRow | null> {
  const [began, own] = [await versionAt(tx, base, work.startedAt), await ownVersionOf(tx, base, work.id)]
  return own !== null && own > (began?.number ?? 0) ? await getVersion(tx, base, own) : began
}

/** So much sooner ends the time of an index of the company than that of the whole read: what says then which system gave no answer is still heard. */
const TO_SAY_IT_MS = 100

export function createKnowledgeConnector({ store, clock, search, outside, there = ONLY_HERE, drafts, factsOf = () => null, addressOf }: KnowledgeConnectorParts): ToolConnector {
  /** The base as this work may see it. Throws when it is not there, or not for this work. */
  const open = ({ areaId, connection, forPerson, from }: Asking): Promise<Open> =>
    store.inArea(areaId, async (tx) => {
      const id = baseOfAccount(connection)
      const base = id === null ? null : await getBase(tx, id)
      const work = from ? await startOfWork(tx, from.runId) : null
      const person = forPerson === null ? null : await personIn(tx, forPerson)
      const asker = person?.active ? { kind: 'person' as const, id: person.id, roles: new Set(person.roles) } : null
      if (!base || !work || !isOpenTo(base, work.package) || (forPerson !== null && !(asker && rightsOf(base, asker).search))) {
        throw new CallFailure('refused', 'no_base', `There is no knowledge base "${id ?? connection}" in this area in which this work may search.`)
      }
      const index = outside?.of(areaId, base.id) ?? null
      const version = index ? null : await versionOf(tx, base.id, work)
      return { base, index, version, settings: index ? await settingsOutside(tx, base) : (version?.settings ?? null), reader: asker ? readerOf(asker) : NO_READER, day: dayOf(clock.now(), (await getArea(tx))!.timeZone) }
    }, 'bases.open')

  const aboutOf = (areaId: string, { base, version }: Open) => ({ name, about }: Pick<FoundDocumentRow, 'name' | 'about'>): AboutRow => ({
    page: numberOfDocument(base.id, name), version: String(about.version), changedAt: (about.changedAt ?? null) as string | null, notes: about.notes as string[],
    ...(about.address === null || about.address === undefined ? { address: addressOf({ areaId, base: base.id, name, version: version?.number ?? 0 }) } : { address: about.address as string, addressAt: (place) => addressOfPart(about, place)! }),
  })
  /** What the owner of the base has said about this version, when that still holds. */
  const approvedOf = ({ base, version, day }: Open): FoundDocument['approved'] => {
    const until = approvedOn(base, version, day)
    return until === null ? undefined : { owner: base.owner, until }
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
    const aboutRow = aboutOf(call.areaId, here)
    const known = new Map(answer.facts.flatMap(({ document }) => (document === null ? [] : [[document.name, { ...aboutRow({ name: document.name, about: document.about as unknown as FoundDocumentRow['about'] }), title: document.title, parts: [] } satisfies ReadDocument] as const])))
    const places = new Map([...known].map(([name, document]) => [document, [...new Set(answer.facts.flatMap((fact) => (fact.document?.name === name && fact.place !== '' ? [fact.place] : [])))]]))
    return {
      kind: 'done', at, version: version && `${base.id} ${version.number}`, more: answer.more, output: fitted(schema, rowsOfFacts(answer, ({ document }) => known.get(document!.name)!, schema), system),
      documents: [...known.values()].map((document) => foundOf(document, null, [], { places })),
      notes: [...(version ? [`Asked in version ${version.number} of ${system}.`] : []), ...notesOnFacts(answer)],
    }
  }

  const answered = async <T>(work: () => Promise<T>, outer: AbortSignal | undefined, signal: AbortSignal): Promise<T | Exclude<ToolOutcome, { kind: 'done' }>> => {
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

  return {
    kind: KNOWLEDGE,
    read(call, outer) {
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
        const here = await open(call)
        const { base, index, version, settings, reader, day } = here
        const only = conditionsOf(where, day)
        const system = `the knowledge base "${base.id}"`
        const nothing = `Nothing was found in ${system}.`
        if (version === null && index === null) return { kind: 'done', at, version: null, more: false, output: fitted(schema, [], system), documents: [], notes: [`There is no document in ${system} yet, so nothing was found. Say that you do not know.`] }
        const approved = approvedOf(here)
        const { answer, by, limit, notDrafted } = await askBase({ search, ...(drafts && { drafts }) }, { areaId: call.areaId, base: base.id, version: version?.number ?? 0, settings, withinMs: Math.max(1, ends - performance.now()), reader, question, day, ...own, where: only, isForDecision, ...(call.from?.release !== undefined && { forRelease: call.from.release }), signal })
        const isHeld = isForDecision && !approved
        const { chosen, left } = isHeld ? { chosen: [], left: documentsIn(answer) } : choose(answer, limit, isForDecision)
        const about = aboutOf(call.areaId, here)
        // there is nothing to look for again: none of it may be used
        const found = fromIndex(chosen, !isHeld && answer !== null && (answer.more || answer.parts.length > chosen.length), schema, about)
        const partsOf = new Map(Map.groupBy(answer?.parts ?? [], ({ of }) => about(of).page).entries().map(([page, parts]) => [page, parts.map(({ place, text }): DocumentPart => ({ place, text }))]))
        const why = isHeld ? whyNotApproved(here) : 'no_room'
        const said = (one: ReadDocument, why: FoundDocument['why']): FoundDocument => ({ ...foundOf(one, why, isForDecision && !isHeld ? (partsOf.get(one.page) ?? []) : [], found), ...(approved && { approved }) })
        return {
          kind: 'done', at, version: version && `${base.id} ${version.number}`, output: fitted(schema, found.output, system), more: found.more,
          notes: [
            version ? `Read in version ${version.number} of ${system}.` : `Read in the index "${index!.index}" of ${index!.title}, where the company keeps ${system}.`,
            ...(answer?.said ?? []),
            ...(answer?.notAsked ?? []).map(notAsked),
            ...(left.length > 0 && chosen.length === 0 ? [] : isAllUnder(answer) ? [nothingFits(system, settings!.least)] : notesOf(nothing, by, answer, found)),
            ...whichDocuments([...(settings?.where ?? []), ...where].map(({ field }) => field), system),
            ...(answer ? howItWent(answer, { least: settings?.least ?? 0, notDrafted }) : []),
          ],
          documents: [...[...found.shown].map((one) => said(one as ReadDocument, null)), ...left.map((of) => said({ ...about(of), title: of.title, parts: [] }, why))],
        }
      }, outer, signal)
    },
    async document({ page, withText, timeoutMs, ...asking }, outer) {
      const signal = AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(outer ? [outer] : [])])
      const ends = performance.now() + timeoutMs - TO_SAY_IT_MS
      return answered(async () => {
        const at = clock.now().toISOString()
        const here = await open(asking)
        const { base, index, version, reader } = here
        const before = numberOfDocument(base.id, '')
        if (index !== null) {
          const one = page.startsWith(before) ? await outside!.search.one(index, { areaId: asking.areaId, id: page.slice(before.length), reader, signal, withinMs: Math.max(1, ends - performance.now()) }) : null
          if (!one) return { kind: 'done' as const, at, document: null, notes: [] }
          return { kind: 'done' as const, at, document: foundOf({ ...aboutOf(asking.areaId, here)(one.of), title: one.of.title, parts: [] }, null, withText ? [{ place: '', text: one.text }] : []), notes: [] }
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
        const about = aboutOf(asking.areaId, here)(found.row)
        const approved = approvedOf(here)
        return { kind: 'done' as const, at, document: { ...foundOf({ ...about, title: found.row.title, parts: [] }, null, found.parts), ...(approved && { approved }) }, notes: about.notes }
      }, outer, signal)
    },
    write() {
      return Promise.resolve({ kind: 'refused', code: 'read_only', message: 'A knowledge base is only read by agents and workflows. People change it.' })
    },
  }
}

/** Whoever hears this could read them there an hour ago. */
const notAsked = (title: string): string => `Nobody could say now who may read some documents of "${title}", so they are left out. Say that something can be missing.`

const whyNotApproved = ({ base, version }: Open): LeftOut => (base.needsApproval && version !== null && version.approvedUntil !== null ? 'not_now' : 'not_approved')

/** Its connection is none that the package names, so what a person has to repair there is told to the operators by whoever asked the index. */
function withoutIndex(error: IndexAway | StoreProblem): Exclude<ToolOutcome, { kind: 'done' }> {
  const mayPass = error instanceof IndexAway && error.mayPass
  return { kind: mayPass ? 'not_known' : 'refused', code: error.code === SIGN_IN_NEEDED ? 'index_sign_in_needed' : error.code, message: error.message }
}
