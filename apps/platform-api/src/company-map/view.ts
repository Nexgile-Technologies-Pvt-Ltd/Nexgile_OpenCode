/**
 * One entry of the company map as somebody sees it (CMP-1, docs/cloud/company-map.md): for people who write and approve as it is written now, with what is open about it and why they cannot
 * approve it, and for everybody else the text that counts. What somebody may not see is not there, and only people who may write are told that there is more.
 */
import type { OrgTx } from '@nexgile/db'
import { checkRule, wholeRuleOf } from '@nexgile/agent-spec/tables'
import { aloneBecause, diffContents, fieldOf, keepsAlone, referencesIn, riskOf, proposedContent, type EntryContent, type Proposal } from '@nexgile/agent-ontology/entry'
import {
  COMPANY_MAP_LIMITS as L, type CompanyMapBlock, type CompanyMapDecision, type CompanyMapEntry, type CompanyMapKey, type CompanyMapKind, type CompanyMapState, type StudioMapProblem, type StudioMapSource, type StudioPerson,
} from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { passageKey, passagesSaying } from '../knowledge/passages/store.ts'
import { passagesOn } from '../knowledge/passages/switch.ts'
import { digestOf } from '../studio/ontology/store.ts'
import { asProblems, problemsIn, type Look } from '../studio/ontology/problems.ts'
import { changesJson, closedDocuments, earliestToday, neededFor, pointsJson, sourceJson, sourcesIn, withoutQuotes } from '../studio/ontology/view.ts'
import { matchProblems } from './matches/problems.ts'
import { isOpen, isOpenName, mayApprove, mayWrite, seesDrafts, type OpenSources, type Viewer } from './access.ts'
import { endsIn } from './ends.ts'
import { asNodes, columnsIn, isGroup, nameOf, namesIn, ownNeeds } from './needs.ts'
import { isHidden, withoutPapers } from './papers/hide.ts'
import { withoutClosedParts } from './parts.ts'
import { approverOf, isAlone, isYours, memberNamed, namesOfPeople, personIdIn, type People } from './people.ts'
import { approvalsOf, asEntry, countsNow, decisionsOf, entriesBeside, linksAmong, readEntries, readEntry, readNamed, readText, readTexts, stateOf, titleOf, wordsOfDays, type CompanyEntry, type GivenApproval, type GivenFrom, type MapHead, type MapRow, type TextRow } from './store.ts'
import { newWordsOf } from './new-words.ts'
import { PLACES } from './versions/places.ts'
import type { VersionAt } from './versions/store.ts'
import { looksPastOf } from './looks-past.ts'
import { unsaidClockOf } from './unsaid-clocks.ts'
import { warningsOf } from './warnings.ts'

/** Somebody who looks at the map, and what has to be known about the map for it. */
export interface Looking {
  viewer: Viewer
  open: OpenSources
  people: People
  head: MapHead
  now: number
}

export const notThere = (): ApiError => new ApiError('not_found', 'The map has no such entry.')

/** How many people have to approve this entry. Where one person is alone nobody could be the second one. */
export const neededHere = (entry: CompanyEntry, { people, head }: Pick<Looking, 'people' | 'head'>): number => neededFor(asEntry(entry), isAlone(people) ? 1 : head.peopleForFinal)

/** The entries that another one names, as they are written now, without those that this person may not see. */
const lookIn = (tx: OrgTx, open: OpenSources): Look => ({
  // a variant of a rule is a thing of Studio: the map of a company has none
  entries: async (keys) => (await readEntries(tx, keys.flatMap(({ kind, id }) => (kind === 'variant' ? [] : [{ kind, id }])), open)).filter(({ removed }) => !removed).map(({ entry }) => asEntry(entry)),
  linksAmong: async (objects) => (await linksAmong(tx, objects, open)).map(({ entry }) => asEntry(entry)),
  beside: async (names) => (await entriesBeside(tx, names, open)).map(({ entry }) => asEntry(entry)),
  ofDays: async () => (await wordsOfDays(tx, open)).map(({ entry }) => asEntry(entry)),
})
/** A number and an example say by themselves what is not there, in the field that names it. */
const SAY_IT_THEMSELVES: ReadonlySet<string> = new Set(['number', 'example'])
/** What a rule says that nobody could decide with: a value that does not fit its field, or a case without an answer. */
const mistakesInRule = (content: EntryContent): StudioMapProblem[] => asProblems(checkRule(wholeRuleOf(content, () => null) as unknown as Parameters<typeof checkRule>[0]).errors)
/** What keeps a content from being complete. What it names has to be in the map: an end of a link that was taken out leads nowhere. */
export const problemsOf = (tx: OrgTx, open: OpenSources, entry: Pick<CompanyEntry, 'kind' | 'content'>): Promise<StudioMapProblem[]> => problemsBeside(lookIn(tx, open), entry)
/** The same, held against the entries of `look`: for very many at once, when the whole map has been read already. */
export async function problemsBeside(look: Look, { kind, content }: Pick<CompanyEntry, 'kind' | 'content'>): Promise<StudioMapProblem[]> {
  const problems = kind === 'match'
    ? asProblems(await matchProblems(content, async (id) => (await look.entries([{ kind: 'object', id }]))[0]?.content ?? null))
    : await problemsIn(look, asEntry({ kind, content } as CompanyEntry))
  if (problems.length > 0 || SAY_IT_THEMSELVES.has(kind)) return problems
  if (kind === 'rule') return mistakesInRule(content)
  const named = referencesIn(kind, content).flatMap(([field, to]) => { const id = fieldOf(content, field); return typeof id === 'string' ? [{ field, key: { kind: to, id } }] : [] })
  const there = new Map((await look.entries(named.map(({ key }) => key))).map((other) => [`${other.kind}/${other.content.id}`, other.content]))
  const gone = named.filter(({ key }) => !there.has(`${key.kind}/${key.id}`)).map(({ field, key }) => ({ path: field.split('.'), message: `The map has no ${key.kind} "${key.id}", or it was taken out.` }))
  return asProblems(gone.length > 0 ? gone : strangeFields(kind, content, (id) => there.get(`object/${id}`)))
}

/** The fields by which a link or a thing finds the rows of an object, where the object has no field of that name. */
function strangeFields(kind: CompanyMapKind, content: EntryContent, objectOf: (id: string) => EntryContent | undefined): Array<{ path: string[]; message: string }> {
  const ends = kind === 'link' ? ['from', 'to'].map((side) => ({ path: [side], end: content[side], names: 'fields' })) : kind === 'thing' ? Object.entries(isGroup(content.in) ? content.in : {}).map(([source, end]) => ({ path: ['in', source], end, names: 'key' })) : []
  return ends.flatMap(({ path, end, names }) => {
    if (!isGroup(end) || typeof end.object !== 'string') return []
    const object = objectOf(end.object)
    if (!object || !isGroup(object.fields)) return []
    const fields = new Set(columnsIn(object))
    const named = Array.isArray(end[names]) ? end[names].map((name: unknown, at: number) => [name, [names, String(at)]] as const) : [[end[names], [names]] as const]
    return named.flatMap(([name, at]) => (typeof name === 'string' && !fields.has(name.toLowerCase()) ? [{ path: [...path, ...at], message: `The object "${String(end.object)}" has no field "${name}".` }] : []))
  })
}

/** A thing with a part that somebody may not see: what people said when they decided about it can be about that part, so it is left out. */
const withoutNotes = (decisions: readonly CompanyMapDecision[]): CompanyMapDecision[] => decisions.map((one) => ({ ...one, note: '' }))
/** What was decided about an entry, as somebody sees it who sees `isCut` of it. */
export async function historyOf(tx: OrgTx, open: OpenSources, key: CompanyMapKey, isCut: boolean, which: Parameters<typeof decisionsOf>[4] = {}): Promise<{ decisions: CompanyMapDecision[]; more: boolean }> {
  const { decisions, more } = await decisionsOf(tx, key, open, L.history, which)
  return { decisions: isCut ? withoutNotes(decisions) : decisions, more }
}

const ownerIn = ({ owner }: EntryContent): string | null => (typeof owner === 'string' ? owner : null)
/** The person who is responsible, when the entry names one who is here. */
export const ownerPersonOf = async (tx: OrgTx, content: EntryContent): Promise<StudioPerson | null> => {
  const owner = ownerIn(content)
  return owner?.startsWith('person:') ? memberNamed(tx, owner) : null
}

/** The owner and the source of an entry: that one of them is missing has a sentence of its own. */
const SAID_APART: ReadonlySet<string> = new Set(['owner', 'source'])

/** What stops this person from approving the entry, the most important first. */
export function blocksOf(row: MapRow, looking: Looking, about: { problems: readonly StudioMapProblem[]; ownerPerson: StudioPerson | null; given: readonly GivenApproval[]; more: boolean }): CompanyMapBlock[] {
  const { viewer, people, now } = looking
  const { content, state } = row.entry
  const blocks: CompanyMapBlock[] = []
  if (!mayApprove(viewer)) blocks.push('no_right')
  if (row.removed || state === 'approved') return [...blocks, 'nothing_to_approve']
  if (about.more) blocks.push('more')
  const owner = ownerIn(content)
  if (owner === null) blocks.push('no_owner')
  else if (owner.startsWith('person:') && !about.ownerPerson) blocks.push('owner_left')
  if (sourcesIn(content).length === 0) blocks.push('no_source')
  // the owner and the source are said above, in words of their own
  if (about.problems.some(({ path }) => !SAID_APART.has(String(path[0]))) || (about.problems.length > 0 && !blocks.some((block) => block === 'no_owner' || block === 'no_source'))) blocks.push('not_complete')
  const until = isGroup(content.valid) ? content.valid.until : undefined
  if (typeof until === 'string' && until < earliestToday(now)) blocks.push('last_day_is_over')
  if (isYours(row.writers, viewer, people)) blocks.push('you_wrote')
  if (about.given.some(({ personId }) => personId === viewer.userId)) blocks.push('you_did')
  return blocks
}

/** `back`: there is an approved text to go back to. `out`: the entry goes. */
export const rejectMeans = ({ entry }: Pick<MapRow, 'entry'>): 'back' | 'out' => (entry.inUse ? 'back' : 'out')

/** Where an entry comes from. A person who said it stands there by their id, and is shown by their name. */
async function originsJson(tx: OrgTx, open: OpenSources, content: EntryContent, row: Pick<MapRow, 'documents'>, closed: ReadonlySet<string>): Promise<StudioMapSource[]> {
  const sources = sourcesIn(withoutQuotes(content, closed)).filter(({ kind, ref }) => isOpenName(open, `${kind} ${ref}`))
  const nameFor = await namesOfPeople(tx, sources.map(({ kind, ref }) => (kind === 'person' ? personIdIn(ref) : null)))
  const all = sources.map((source) => ({ source, said: sourceJson(source, row, closed) }))
  const passages = passagesOn(tx.orgId) ? await passagesSaying(tx, all.flatMap(({ said: { file, quote } }) => (file !== null && quote !== null ? [{ fileId: file, quote }] : []))) : new Map<string, string>()
  return all.map(({ source, said }) => {
    if (isHidden(source)) return { ...said, access: 'closed' as const }
    const passage = said.file !== null && said.quote !== null ? passages.get(passageKey(said.file, said.quote)) : undefined
    return { ...said, ...(passage !== undefined && { passage }), ref: (source.kind === 'person' ? nameFor(personIdIn(source.ref))?.name : null) ?? said.ref }
  })
}

/** The documents whose words this person may not read. A program without a person reads none of them. */
export const closedFor = async (tx: OrgTx, { userId }: Viewer, row: Pick<MapRow, 'documents'>, contents: readonly EntryContent[]): Promise<ReadonlySet<string>> =>
  userId === null ? new Set(contents.flatMap(sourcesIn).map(({ ref }) => ref)) : closedDocuments(tx, { userId }, row, contents)

const withoutSourceOf = ({ source: _source, ...content }: EntryContent): Record<string, unknown> => content

/** Those of some texts for an entry that this person may see, each by what it rests on itself. One that has a part which is not for them is left out whole: nobody takes over what they do not see. */
export async function openOnes<T extends { content: EntryContent }>(tx: OrgTx, open: OpenSources, kind: CompanyMapKind, texts: readonly T[]): Promise<T[]> {
  if (open.all || texts.length === 0) return [...texts]
  const names = new Map(texts.map((one) => [one, namesIn(kind, one.content)]))
  const there = await readEntries(tx, [...names.values()].flat())
  const closed = new Set(there.filter(({ needs }) => !isOpen(open, needs)).map(({ entry }) => nameOf({ kind: entry.kind, id: entry.content.id })))
  const cut = await withoutClosedParts(tx, open, 'entries', texts.map(({ content }) => ({ kind, content })))
  return texts.filter((one, index) => !cut[index]!.more && isOpen(open, ownNeeds(kind, one.content)) && !names.get(one)!.some((key) => closed.has(nameOf(key))))
}

/** From which projects of Studio these were given, each with its name for whoever may open it. That it was one is said to everybody who sees the draft. */
async function projectsOf(tx: OrgTx, viewer: Viewer, given: ReadonlyArray<GivenFrom | undefined>): Promise<(one: GivenFrom | undefined) => CompanyMapEntry['from']> {
  const ids = [...new Set(given.flatMap((one) => one?.project ?? []))]
  const { userId } = viewer
  const seen = ids.length === 0 || userId === null ? new Map<string, never>() : await PLACES.studio!.seen(tx, { ...viewer, userId }, ids, new Map())
  return (one) => {
    if (!one) return null
    const place = seen.get(one.project)
    return { project: place ? { id: one.project, title: place.title } : null }
  }
}

/** An entry as it is written now. */
async function writtenJson(tx: OrgTx, looking: Looking, key: CompanyMapKey, row: MapRow): Promise<CompanyMapEntry> {
  const { viewer, open } = looking
  const { entry } = row
  const closed = await closedFor(tx, viewer, row, [entry.content, ...(entry.inUse ? [entry.inUse.content] : []), ...(entry.proposals ?? []).map(({ content }) => content)])
  const shown = (content: EntryContent) => withoutQuotes(withoutPapers(content, open.closed), closed)
  const inForce = entry.state === 'approved' || entry.state === 'outdated' ? (entry.approved ? { content: entry.content, approved: entry.approved } : undefined) : entry.inUse
  const [{ content, more }, before] = await withoutClosedParts(tx, open, 'entries', [entry, ...(inForce ? [{ kind: key.kind, content: inForce.content }] : [])]) as [{ content: EntryContent; more: boolean }, { content: EntryContent; more: boolean } | undefined]
  const ownerPerson = await ownerPersonOf(tx, entry.content)
  // what is wrong with a part that somebody may not see is not for them, and they do not decide about it. What was approved can have a part that the draft does not have any more
  const problems = more ? [] : await problemsOf(tx, open, entry)
  const given = entry.state !== 'approved' && !row.removed ? await approvalsOf(tx, key, row.digest, row.countsFrom) : []
  const proposals = await openOnes(tx, open, key.kind, entry.proposals ?? [])
  const fromProject = await projectsOf(tx, viewer, [row.from, ...proposals.map(({ digest }) => row.given?.[digest])])
  const { decisions: history, more: olderHistory } = await historyOf(tx, open, key, more)
  const nameFor = await namesOfPeople(tx, [...(row.approvers ?? []), row.leaving?.by ?? null])
  const { rows, known } = await readNamed(tx, key.kind, content, open)
  const there = new Map(rows.map((other) => [nameOf({ kind: other.entry.kind, id: other.entry.content.id }), other]))
  const names = namesIn(key.kind, content, known)
  // of an entry that was taken out nobody has to hear that another one has its name
  const warnings = more || row.removed ? [] : await warningsOf(tx, open, entry, rows.flatMap(({ removed, entry: other }) => (removed ? [] : [other])))
  // it keeps nobody from approving, also not with fifty others: one answer at the source settles it for all of its tables, and what an explanation makes wrong was mostly approved before
  const beside = more || row.removed ? [] : [...(await unsaidClockOf(tx, entry)), ...(await newWordsOf(tx, entry)), ...(await looksPastOf(tx, open, row, rows))]
  const keeps = (): CompanyMapEntry['keeps'] => (entry.state === 'approved' || row.removed ? null : isYours(row.writers, viewer, looking.people) ? 'yours' : more ? 'more' : keepsAlone(asEntry(entry)) ?? (warnings.length > 0 ? 'against' : null))
  return {
    ...key, title: titleOf(entry.content), ...endsIn(key.kind, content, new Map([...there].map(([name, other]) => [name, titleOf(other.entry.content)]))), state: stateOf(row), risk: riskOf(asEntry(entry)), alone: aloneBecause(asEntry(entry)), keeps: keeps(), owner: ownerIn(entry.content), ownerPerson, sources: row.sources.filter((name) => isOpenName(open, name)), area: row.area, counts: countsNow(row),
    revision: row.revision, digest: more ? (await digestOf(asEntry({ ...entry, content })))! : row.digest, updatedAt: row.updatedAt.toISOString(),
    content: withoutSourceOf(content), origins: await originsJson(tx, open, content, row, closed), more: more || proposals.length < (entry.proposals ?? []).length,
    names: names.map((name) => { const other = there.get(nameOf(name)); return { ...name, title: other ? titleOf(other.entry.content) : null, state: other ? stateOf(other) : null, counts: other !== undefined && countsNow(other) } }),
    open: more ? [] : pointsJson([...(entry.open ?? []), ...warnings, ...beside]), problems,
    checks: !more && entry.checks && entry.checks.digest === row.digest ? { at: entry.checks.at, results: entry.checks.results.map(({ name, outcome, note }) => ({ name, outcome, note: note ?? null })) } : null,
    outdated: entry.outdated ? { at: entry.outdated.at, reason: more ? '' : entry.outdated.reason } : null, leaving: row.leaving !== undefined, proposed: stateOf(row) === 'approved' && proposals.length > 0, inCode: row.inCode && 'content' in row.inCode ? row.inCode.at : null,
    leave: row.leaving ? { by: nameFor(row.leaving.by), byCode: row.leaving.by === null, at: row.leaving.at, note: more ? '' : row.leaving.note } : null,
    approved: inForce
      ? {
          by: nameFor(approverOf(inForce.approved)), others: (row.approvers ?? []).filter((id) => id !== approverOf(inForce.approved)).map(nameFor), at: inForce.approved.at, tested: inForce.approved.tested, note: more ? null : inForce.approved.note ?? null,
          changes: changesJson(diffContents(shown(before!.content), shown(content))),
        }
      : null,
    from: fromProject(row.from),
    proposals: proposals.map((one) => ({ digest: one.digest, at: one.at, from: fromProject(row.given?.[one.digest]), changes: changesJson(diffContents(shown(entry.content), shown(proposedContent(one, entry.content)))), open: pointsJson(one.open) })),
    approvals: { needed: neededHere(entry, looking), given: given.map(({ personId, name, at }) => ({ person: { id: personId, name }, at: at.toISOString() })) },
    blocks: blocksOf(row, looking, { problems, ownerPerson, given, more }), rejectMeans: rejectMeans(row), decides: mayApprove(viewer) ? 'all' : 'nothing',
    may: { write: mayWrite(viewer) && !more, approve: mayApprove(viewer) && !more },
    history, olderHistory,
  }
}

/** The text that counts, for everybody who neither writes nor approves, and for whoever may not see the draft. Nothing here says that there is one, but for people who may write. */
async function textJson(tx: OrgTx, looking: Looking, key: CompanyMapKey, text: TextRow, before?: VersionAt): Promise<CompanyMapEntry> {
  const { viewer, open } = looking
  const entry = { kind: key.kind, content: text.content, state: text.state, approved: text.approved } as CompanyEntry
  const closed = await closedFor(tx, viewer, text, [text.content])
  const [{ content, more }] = await withoutClosedParts(tx, open, 'texts', [{ kind: key.kind, content: text.content }]) as [{ content: EntryContent; more: boolean }]
  // of a text of before nobody asks for the draft
  const isWriter = !before && seesDrafts(viewer)
  const { decisions: history, more: olderHistory } = await historyOf(tx, open, key, more, { counts: true, ...(before && { upTo: before.at }) })
  const nameFor = await namesOfPeople(tx, [...text.approvers])
  const there = new Map((await readTexts(tx, open, { keys: namesIn(key.kind, content), ...(before && { version: before.version }) })).map((other) => [nameOf({ kind: other.kind, id: other.content.id }), other]))
  const names = namesIn(key.kind, content, asNodes([...there.values()]))
  return {
    ...key, title: titleOf(text.content), ...endsIn(key.kind, content, new Map([...there].map(([name, other]) => [name, titleOf(other.content)]))), state: text.state, risk: riskOf(asEntry(entry)), alone: aloneBecause(asEntry(entry)), keeps: null, owner: ownerIn(text.content), ownerPerson: await ownerPersonOf(tx, text.content), sources: text.sources.filter((name) => isOpenName(open, name)),
    area: text.area, counts: text.state === 'approved', revision: text.revision, digest: more ? (await digestOf(asEntry({ ...entry, content })))! : text.digest, updatedAt: text.updatedAt.toISOString(),
    content: withoutSourceOf(content), origins: await originsJson(tx, open, content, text, closed), more: isWriter || (seesDrafts(viewer) && more),
    names: names.map((name) => { const other = there.get(nameOf(name)); return { ...name, title: other ? titleOf(other.content) : null, state: other ? other.state as CompanyMapState : null, counts: other?.state === 'approved' } }),
    open: [], problems: [], checks: null, outdated: text.outdated ? { at: text.outdated.at, reason: more ? '' : text.outdated.reason } : null, leaving: false, proposed: false, inCode: null, leave: null,
    approved: { by: nameFor(approverOf(text.approved)), others: text.approvers.filter((id) => id !== approverOf(text.approved)).map(nameFor), at: text.approved.at, tested: text.approved.tested, note: more ? null : text.approved.note ?? null, changes: [] },
    from: null, proposals: [], approvals: { needed: 1, given: [] }, blocks: [...(mayApprove(viewer) ? [] : ['no_right' as const]), ...(isWriter ? ['more' as const] : ['nothing_to_approve' as const])], rejectMeans: 'out', decides: 'nothing',
    may: { write: false, approve: false }, history, olderHistory,
  }
}

/** The text that counted in this version, as this person sees it, or null. It is for reading: nothing is decided about it. */
export async function entryThen(tx: OrgTx, looking: Looking, key: CompanyMapKey, then: VersionAt): Promise<CompanyMapEntry | null> {
  const [text] = await readTexts(tx, looking.open, { keys: [key], version: then.version })
  return text ? textJson(tx, looking, key, text, then) : null
}

/** The entry as this person sees it, or null: it is not there, or not for them, which is the same for them. */
export async function entryFor(tx: OrgTx, looking: Looking, key: CompanyMapKey): Promise<CompanyMapEntry | null> {
  const row = seesDrafts(looking.viewer) ? await readEntry(tx, key, looking.open) : null
  if (row) return writtenJson(tx, looking, key, row)
  const text = await readText(tx, key, looking.open)
  return text ? textJson(tx, looking, key, text) : null
}
