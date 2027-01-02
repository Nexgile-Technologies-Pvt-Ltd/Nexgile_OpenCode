/**
 * A search in several knowledge bases as in one (KNW-8, docs/agents/knowledge-bases.md, "Several bases as one"), for a read whose connection names them or a
 * label. Everything holds for each of them as when it is searched alone: who may search in it, the version that answered when the work began, its settings, and
 * whether its owner has approved it for decisions. A base in which this work may not search is not asked, and no answer names it.
 *
 * An agent takes the notes for our own words, so a base stands there with its id, which has small letters and no space.
 */
import { ageAsked, searchWords } from '@nexgile/agent-spec/documents'
import type { BasesAsOne, SearchAge } from '@nexgile/agent-spec/schema'
import type { ClassDesk } from '../../classes/index.ts'
import type { Clock, DocumentPart, FoundDocument, ToolCall, ToolOutcome } from '../../contracts/index.ts'
import type { RecordsInSearch } from '../../document-records/index.ts'
import type { Drafts } from '../../knowledge-bases/drafts.ts'
import { choose, documentsIn, idsIn } from '../../knowledge-bases/for-decision.ts'
import { askGroup, type AskedBase, type GroupAnswer, type GroupParts } from '../../knowledge-bases/group/ask.ts'
import type { NotChosen } from '../../knowledge-bases/group/chooser.ts'
import type { DocumentSearch, FoundPart } from '../../search/index.ts'
import { basesOfGroup, type FoundDocumentRow, getChoosing, USUAL_CHOOSING } from '../../store/index.ts'
import { CallFailure } from '../failure.ts'
import { foundOf, type ReadDocument } from '../found-documents.ts'
import { type AboutRow, fromIndex, heldParts, MOST_LEFT, notesOf, openingsOf, whyOnlyWords } from '../from-index.ts'
import { howItWent, inFirstOrder, nothingFits, WHY_NO_MODEL } from '../how-it-went.ts'
import { fitted, outputSchemaOf } from '../output.ts'
import { heldOnIn, operationOf, questionOf } from '../search.ts'
import { baseOfNumber } from './account.ts'
import { aboutOf, type AddressOf, approvedOf, notAsked, type Open, openBases, type OpenParts, whyNotApproved } from './open.ts'
import { ONLY_BEGINS, recordsBeside } from './records.ts'
import { conditionsOf, newerFirst, whichDocuments } from './where.ts'

export interface GroupReaderParts extends OpenParts {
  clock: Clock
  search: Pick<DocumentSearch, 'ask'>
  drafts?: Pick<Drafts, 'of'>
  group: Pick<GroupParts, 'chooser' | 'again' | 'slowerByMs'>
  addressOf: AddressOf
  records?: RecordsInSearch
  classes?: Pick<ClassDesk, 'tookDocuments'>
}

/** So many names of bases stand in a note. */
const MOST_NAMED = 12
const SYSTEM = 'these knowledge bases'
/** The same document can have the same number in two bases of the company's own indexes. */
const rowIn = (base: string, row: FoundDocumentRow): FoundDocumentRow => ({ ...row, id: `${base}/${row.id}` })
const baseOfRow = ({ id }: FoundDocumentRow): string => id.slice(0, id.indexOf('/'))

/** `ends`: by `performance.now`. */
export function createGroupReader({ search, drafts, group: { chooser, again, slowerByMs }, addressOf, records, classes, ...parts }: GroupReaderParts): (call: ToolCall, group: BasesAsOne, ends: number, signal: AbortSignal) => Promise<ToolOutcome> {
  const asks: GroupParts = { search, clock: parts.clock, chooser, again, ...(drafts && { drafts }), ...(slowerByMs !== undefined && { slowerByMs }) }
  return async (call, group, ends, signal) => {
    const { search: searched, where = [], ...own } = operationOf(call.operation)
    const schema = outputSchemaOf(call.outputSchema)
    const isForDecision = call.onlyPages !== undefined
    const question = questionOf(searched, call)
    if (searchWords(question).length === 0) throw new CallFailure('refused', 'bad_input', 'There is no word in what is searched.')
    const at = parts.clock.now().toISOString()

    let choosing = USUAL_CHOOSING
    const on = heldOnIn(call.operation, call)
    const now = await openBases(parts, call, async (tx) => {
      choosing = await getChoosing(tx)
      return await basesOfGroup(tx, group)
    }, `There is no knowledge base ${'label' in group ? `with the label "${group.label}"` : 'of this connection'} in this area in which this work may search.`)
    // what was approved for that day counts, and not what is approved today
    const all = on === null ? now : now.map((one) => ({ ...one, day: on }))
    // one without a document would only take the place of another one
    const open = new Map(all.flatMap((one) => (one.version || one.index ? [[one.base.id, one] as const] : [])))
    const { day, timeZone } = all[0]!
    if (open.size === 0) return { kind: 'done', at, version: null, more: false, output: fitted(schema, [], SYSTEM), documents: [], notes: [`There is no document in ${SYSTEM} yet, so nothing was found. Say that you do not know.`] }

    const beside = await recordsBeside({ records, call, bases: [...open.values()].map(({ base: { id }, version }) => ({ id, version: version?.number ?? null })), ends, signal })
    const only = conditionsOf(where, day)
    const among = beside.only === null ? [...open.values()] : [...open.values()].filter(({ base }) => beside.only!.bases.includes(base.id))
    const answer = await askGroup(asks, {
      areaId: call.areaId, choosing, question, day: now[0]!.day, on, timeZone, ...own, where: only, ...(beside.only && { marks: beside.only.marks }), isForDecision, withinMs: Math.max(1, ends - performance.now()), signal, ...(call.from?.release !== undefined && { forRelease: call.from.release }),
      bases: among.map(({ base: { id, title, about, examples }, version, settings, reader }) => ({ id, title, about, examples, version: version?.number ?? 0, settings, reader })),
    })
    if (answer.asked.every(({ trouble }) => trouble !== null)) throw answer.asked.find(({ trouble }) => trouble?.error)?.trouble!.error ?? new CallFailure('not_known', 'timeout', `The search in ${SYSTEM} took too long.`)

    // nothing fits in any of them: of the documents about this record, the first parts of each
    const begins = isForDecision || answer.parts.length > 0 || answer.asked.some(({ got }) => (got?.answer?.underCount ?? 0) > 0) ? []
      : answer.asked.flatMap(({ base, got }) => (got?.answer?.begins ?? []).map((part) => ({ ...part, base, alsoInBases: [] }))).sort((a, b) => a.number - b.number)
    const seen = [...answer.parts, ...begins].map((part): FoundPart => ({ ...part, of: rowIn(part.base, part.of), alsoIn: [...part.alsoIn.map((row) => rowIn(part.base, row)), ...part.alsoInBases.map(({ base, of }) => rowIn(base, of))] }))
    const isHeld = (row: FoundDocumentRow): boolean => isForDecision && !approvedOf(open.get(baseOfRow(row))!)
    // a text that stands in two bases, and that the owner of one of them has approved, is approved
    const approved = seen.flatMap((part): FoundPart[] => {
      const [of, ...alsoIn] = [part.of, ...part.alsoIn].filter((row) => !isHeld(row))
      return of ? [{ ...part, of, alsoIn, document: of.id }] : []
    })
    const isHere = (row: FoundDocumentRow): boolean => open.get(baseOfRow(row))!.index === null
    const plainRow = (row: FoundDocumentRow): FoundDocumentRow => ({ ...row, id: row.id.slice(row.id.indexOf('/') + 1) })
    const openingsIn = (all: readonly FoundPart[]) => openingsOf(parts.store, call.areaId, all.map(({ of, alsoIn }) => [of, ...alsoIn].filter(isHere).map(plainRow)).flatMap(([of, ...alsoIn]) => (of ? [{ of, alsoIn }] : [])))
    const byDay = on === null ? null : heldParts(approved, on, new Map([...(await openingsIn(approved))].flatMap(([id, text]) => [...open.keys()].map((base) => [`${base}/${id}`, text] as const))))
    const usable = byDay?.parts ?? approved
    const ofOthers = byDay?.left.slice(0, MOST_LEFT) ?? []
    const { chosen, left } = choose({ parts: usable }, answer.limit, isForDecision, on !== null)
    const held = isForDecision ? documentsIn({ parts: seen }).filter(isHeld) : []
    // what an index of the company has found says its class in its text
    const ofBases = idsIn(chosen, [...left, ...held, ...ofOthers]).filter((id) => open.get(id.slice(0, id.indexOf('/')))!.index === null).map((id) => id.slice(id.indexOf('/') + 1))
    await classes?.tookDocuments(call.areaId, ofBases)
    const openings = await openingsIn(chosen)
    const about = (row: FoundDocumentRow): AboutRow => {
      const [one, opening] = [open.get(baseOfRow(row))!, isHere(row) ? openings.get(plainRow(row).id) : undefined]
      return { ...aboutOf(addressOf, call.areaId, one)(row), base: one.base.title, ...(opening !== undefined && { opening }) }
    }
    const names = await beside.of(chosen.filter(({ of }) => open.get(baseOfRow(of))!.index === null).map((part) => ({ ...part, of: { ...part.of, id: part.of.id.slice(part.of.id.indexOf('/') + 1) } })))
    const found = fromIndex(chosen, usable.length > 0 && (answer.more || usable.length > chosen.length), schema, about, names.of && (({ of, ...part }) => names.of!({ ...part, of: { ...of, id: of.id.slice(of.id.indexOf('/') + 1) } })))
    const partsOf = new Map(Map.groupBy(usable, ({ of }) => about(of).page).entries().map(([page, those]) => [page, those.map(({ place, text }): DocumentPart => ({ place, text }))]))
    const said = (one: ReadDocument, why: FoundDocument['why'], hasParts = isForDecision): FoundDocument => {
      const approved = approvedOf(open.get(baseOfNumber(one.page)!)!)
      return { ...foundOf(one, why, hasParts ? (partsOf.get(one.page) ?? []) : [], found), ...(approved && { approved }) }
    }
    const named = (row: FoundDocumentRow): ReadDocument => ({ ...about(row), title: row.title, parts: [] })
    return {
      kind: 'done', at, version: versionsSaid(answer, open), output: fitted(schema, found.output, SYSTEM), more: found.more,
      notes: notesOn(answer, open, { found, isSilent: chosen.length === 0 && held.length + left.length + ofOthers.length > 0, conditions: where.map(({ field }) => field), age: own.age, records: [...names.notes, ...(begins.length > 0 ? [ONLY_BEGINS] : [])] }),
      documents: [...[...found.shown].map((one) => said(one as ReadDocument, null)), ...left.map((row) => said(named(row), 'no_room')), ...held.map((row) => said(named(row), whyNotApproved(open.get(baseOfRow(row))!), false)), ...ofOthers.map((row) => said(named(row), 'not_now', false))],
    }
  }
}

/** "refund-rules 3, shops 5": the bases that gave an answer, each with its version. */
function versionsSaid({ asked }: GroupAnswer, open: ReadonlyMap<string, Open>): string | null {
  const said = asked.flatMap(({ base, got }) => (got !== null && open.get(base)!.version !== null ? [`${base} ${open.get(base)!.version!.number}`] : []))
  return said.length === 0 ? null : said.sort().join(', ')
}

const namesOf = (bases: readonly string[]): string => {
  const names = bases.slice(0, MOST_NAMED).map((base) => `"${base}"`)
  if (bases.length > MOST_NAMED) return `${names.join(', ')} and ${bases.length - MOST_NAMED} more`
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}
const NOT_CHOSEN: Record<Exclude<NotChosen, 'for_decision' | 'no_vector'>, string> = { ...WHY_NO_MODEL, no_price: 'the settings name no price for the model that does it', no_money: 'the money of this area for choosing is used up for today' }
const whyNotChosen = (why: NotChosen): string => (NOT_CHOSEN as Record<string, string>)[why] ?? 'the model that does it gave nothing for this question'

interface Told {
  found: Pick<ReturnType<typeof fromIndex>, 'shown' | 'notes'>
  /** Documents were found, and none of them may give a text: they stand in the list. */
  isSilent: boolean
  /** The fields by which the read itself says which documents may be found. */
  conditions: readonly string[]
  /** What the read itself says of the age. */
  age: SearchAge | undefined
  /** What there is to know about the records that the documents name. */
  records: readonly string[]
}
/** What whoever reads the answer has to know: where it was looked, where not and why, and what did not work. */
function notesOn({ chosen, asked, alike, notSorted }: GroupAnswer, open: ReadonlyMap<string, Open>, { found, isSilent, conditions, age, records }: Told): string[] {
  const [there, inTrouble] = [asked.filter(({ got }) => got !== null), asked.filter(({ trouble }) => trouble !== null)]
  const placeOf = ({ base }: AskedBase): string => {
    const { version, index } = open.get(base)!
    return `"${base}" (${version ? `version ${version.number}` : `the index "${index!.index}" of ${index!.title}`})`
  }
  const settingsOf = (base: string) => open.get(base)!.settings
  // one of them whose meaning nobody could compare, where it should have been
  const onlyWords = there.filter(({ got }) => got!.by !== 'words' && got!.answer !== null && whyOnlyWords(got!.answer) !== null)
  const [isEmpty, under] = [found.shown.size === 0, there.some(({ got }) => (got!.answer?.underCount ?? 0) > 0)]
  const first = there.find(({ got }) => got!.by !== 'words')?.got ?? there[0]?.got ?? null
  return [
    `Read in ${there.map(placeOf).join(', ')}.`,
    ...(chosen.why !== null ? [`Nobody chose the knowledge bases that fit this question, because ${whyNotChosen(chosen.why)}. So ${chosen.left.length > 0 ? `the first ${asked.length}` : 'all of them'} were asked.`] : []),
    ...(chosen.left.length > 0 ? [`Not asked, because ${chosen.why === null ? 'they fit this question less' : 'so many are not asked at once'}: ${namesOf(chosen.left.map(({ base }) => base))}. When the answer is not here, ask once more and name what it is about.`] : []),
    ...(inTrouble.length > 0 ? [`${namesOf(inTrouble.map(({ base }) => base))} gave no answer${inTrouble.some(({ trouble }) => trouble!.why === 'late') ? ' in time' : ''}, so something can be missing. Say so.`] : []),
    ...there.flatMap(({ got }) => [...(got!.answer?.said ?? []), ...(got!.answer?.notAsked ?? []).map(notAsked)]),
    ...records,
    ...(isSilent ? [] : isEmpty && under ? [nothingFits(SYSTEM, null)] : isEmpty ? notesOf(`Nothing was found in ${SYSTEM}.`, first?.by ?? 'words', first?.answer ?? null, { ...found, more: false, output: [], places: new Map(), texts: new Map() }) : [
      ...found.notes,
      ...(onlyWords.length > 0 ? [`In ${namesOf(onlyWords.map(({ base }) => base))} only words were compared this time, not meanings. What says the same in other words can be missing.`] : []),
    ]),
    ...whichDocuments(conditions, SYSTEM),
    ...(isEmpty || isSilent ? [] : newerFirst(there.map(({ base }) => ageAsked(age, settingsOf(base)?.age ?? null)))),
    ...there.flatMap(({ base, got }) => {
      const { least = 0, where = [] } = settingsOf(base) ?? {}
      const answer = got!.answer
      return [...whichDocuments(where.map(({ field }) => field), `"${base}"`), ...(answer ? howItWent({ ...answer, alike: [], notSorted: null }, { least, notDrafted: got!.notDrafted }).map((note) => `In "${base}": ${note}`) : [])]
    }),
    ...(alike.length > 0 ? [`${alike.length === 1 ? 'One part made' : `${alike.length} parts made`} room for others because a better one says nearly the same.`] : []),
    ...inFirstOrder(notSorted),
  ]
}
