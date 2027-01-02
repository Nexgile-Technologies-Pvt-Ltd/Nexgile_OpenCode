/**
 * What somebody gives to the company map from a project of Studio (CMP-5, docs/agents/from-company-map.md). A new entry is a draft. Beside an entry that is there the words wait as a proposal,
 * with the project that they come from, and overwrite nothing: when two projects say different things, both stand there and a person decides.
 *
 * Whoever gives it is not its only writer: everybody who wrote it in the project is one, and none of them approves it here.
 */
import { contentText, newEntry, textDigest, type EntryContent, type MapEntry, type Proposal } from '@nexgile/agent-ontology/entry'
import { databasesIn, forCompanyMap, isSameEntry, type SharedEntry, type SharedKind } from '@nexgile/agent-spec/library'
import { idProblem } from '@nexgile/agent-spec/schema'
import type { OrgTx } from '@nexgile/db'
import { COMPANY_MAP_LIMITS as L, noBidiControls, type CompanyMapKey, type StudioGivenEntry } from '@nexgile/platform-client'
import { ApiError } from '../http/errors.ts'
import { digestOf } from '../studio/ontology/store.ts'
import { askerOf, isOpen, openSources, type OpenSources, type Viewer } from './access.ts'
import { readableKnowledgeFiles } from '../knowledge/authz.ts'
import { asNodes, keyOfName, nameOf, namesIn, ownNeeds, partsBehind, type Node } from './needs.ts'
import { papersIn, withPapersOf } from './papers/hide.ts'
import { withoutClosedParts } from './parts.ts'
import { memberNamed, membersAt, personIdIn } from './people.ts'
import { bare, begin, closedAsk, mapIsFull, me, record, type Decider, type MapEnv } from './service.ts'
import { facesOfKeys } from './sources/store.ts'
import { asEntry, countEntries, endWrite, fromEntry, insertDecisions, readEntries, writeEntries, type GivenFrom, type MapRow, type NewRow } from './store.ts'

/** An entry as the project has it. */
export interface ToGive {
  kind: SharedKind
  content: SharedEntry
  /** The documents that it names and that are kept here: from the name to the file in Knowledge. */
  documents: Readonly<Record<string, string>>
}
/** The source of the map that a connection of a project is, by the name of the connection. */
export type SourceKeys = Readonly<Record<string, string>>
type Becomes = StudioGivenEntry['becomes']
export interface Looked {
  key: CompanyMapKey & { kind: SharedKind }
  becomes: Becomes
  /** In the words of the map. */
  content: EntryContent
  /** What the map has now, when this person sees all of it. */
  there: MapRow | null
  /** The documents whose words go along: the map asks who may read them. */
  documents: Record<string, string>
  /** Documents of both that this person may not open. */
  closed: ReadonlySet<string>
}

/** So many entries a refusal and the audit log name. */
const NAMED = 100
/** Bytes of an entry that is taken in, with room for what the map adds. */
const ENTRY_BYTES = L.entryBytes - 64 * 1024

/** A project names the people who said something by the address with which they sign in, and the map by their id. Whoever is no member stays as they are named. */
async function namedAsInMap(tx: OrgTx, entries: readonly ToGive[]): Promise<(content: SharedEntry) => SharedEntry> {
  const addressIn = (one: unknown): string | null => {
    const { kind, ref } = (typeof one === 'object' && one !== null ? one : {}) as { kind?: unknown; ref?: unknown }
    return kind === 'person' && typeof ref === 'string' && ref.startsWith('person:') && personIdIn(ref) === null ? ref.slice('person:'.length).toLowerCase() : null
  }
  const members = await membersAt(tx, entries.flatMap(({ content: { source } }) => [source].flat().flatMap((one) => addressIn(one) ?? [])))
  const named = (one: unknown): unknown => { const id = members.get(addressIn(one) ?? ''); return id === undefined ? one : { ...(one as object), ref: `person:${id}` } }
  return ({ source, ...content }) => ({ ...content, ...(source !== undefined && { source: Array.isArray(source) ? source.map(named) : named(source) }) }) as SharedEntry
}

/** What would become of each of them in the map, for this person. `sources`: which source each connection of the project is. Entries among them can name each other. */
export async function lookAtGiven(tx: OrgTx, viewer: Viewer, entries: readonly ToGive[], sources: SourceKeys): Promise<Looked[]> {
  const open = await openSources(tx, viewer)
  const keys = entries.map(({ kind, content }) => ({ kind, id: String(content.id) }))
  const rows = await readEntries(tx, keys)
  const cut = await withoutClosedParts(tx, open, 'entries', rows.map(({ entry }) => entry))
  // what this person does not see all of is not told, and neither is what somebody took out
  const whole = new Map(rows.flatMap((row, index) => (!row.removed && isOpen(open, row.needs) && !cut[index]!.more ? [[nameOf({ kind: row.entry.kind, id: row.entry.content.id }), row] as const] : [])))
  const kept = new Set(rows.map(({ entry }) => nameOf({ kind: entry.kind, id: entry.content.id })))
  const files = [...new Set(entries.flatMap(({ documents }) => Object.values(documents)))]
  const readable = files.length === 0 || viewer.userId === null ? null : await readableKnowledgeFiles(tx, viewer.userId, files)
  const inWordsOfMap = await namedAsInMap(tx, entries)
  const looked: Looked[] = []
  for (const [index, { kind, content: written, documents: named }] of entries.entries()) {
    const said = inWordsOfMap(written)
    const key = keys[index]!
    const there = whole.get(nameOf(key)) ?? null
    // one name can be another file in the map
    const documents = Object.fromEntries(Object.entries(named).filter(([ref, file]) => papersIn(said as unknown as EntryContent).includes(ref) && (there?.documents?.[ref] ?? file) === file))
    const given = forCompanyMap(kind, said, sources, there && (there.entry.content as SharedEntry), new Set(Object.keys(documents))) as EntryContent
    const content = withPapersOf(given, there && there.entry.content, open.closed)
    const closed = new Set([...open.closed, ...Object.entries(documents).flatMap(([ref, file]) => (readable?.has(file) ? [] : [ref]))])
    const becomes = !(await isReadable(kind, content)) ? 'broken' : !there && kept.has(nameOf(key)) ? 'taken' : there && says(there, kind, (text) => withPapersOf(given, text, open.closed)) ? 'same' : there ? 'beside' : 'new'
    looked.push({ key, becomes, content, there, documents, closed })
  }
  return withStops(tx, viewer, open, looked)
}

/** Whether the map says this already: in the text that counts, in the draft, or in a proposal. `beside`: what is given, as it is beside one of these. */
function says({ entry }: MapRow, kind: SharedKind, beside: (text: EntryContent) => EntryContent): boolean {
  return [entry.content, ...(entry.inUse ? [entry.inUse.content] : []), ...(entry.proposals ?? []).map((one) => one.content)].some((one) => isSameEntry(kind, one as SharedEntry, beside(one) as SharedEntry))
}

async function isReadable(kind: SharedKind, content: EntryContent): Promise<boolean> {
  if (typeof content.id !== 'string' || idProblem(content.id) !== null || typeof content.title !== 'string' || content.title.trim() === '') return false
  const written = JSON.stringify(content)
  return Buffer.byteLength(written) <= ENTRY_BYTES && noBidiControls(written) && (await digestOf({ kind, content })) !== null
}

/** The same, with those that cannot come in: they are about a source that this person may not ask, or name something that neither the map nor this step has. One that stays out takes those along that name it. */
async function withStops(tx: OrgTx, viewer: Viewer, open: OpenSources, looked: readonly Looked[]): Promise<Looked[]> {
  const all = [...looked]
  const contentOf = ({ key, content }: Looked) => ({ kind: key.kind, content })
  const isGiven = ({ becomes }: Looked): boolean => becomes === 'new' || becomes === 'beside'
  const given = all.filter(isGiven)
  const sources = new Set((await facesOfKeys(tx, askerOf(viewer), [...new Set(given.flatMap(({ key, content }) => databasesIn(key.kind, content as SharedEntry)))])).map(({ key }) => key))
  const seen = async (names: ReadonlySet<string>) => (await readEntries(tx, [...names].map(keyOfName), open)).filter(({ removed }) => !removed).map(({ entry }) => entry)
  const named = await seen(new Set(given.flatMap(({ key, content }) => namesIn(key.kind, content).map(nameOf))))
  const around = asNodes([...given.map(contentOf), ...named])
  const parts = await seen(new Set(given.flatMap(({ key, content }) => (key.kind === 'number' ? partsBehind(key.kind, content, around) : []))))
  const stops = ({ key: { kind }, content }: Looked, known: ReadonlyMap<string, Node>, tables: ReadonlyMap<string, Node>): Becomes | null => {
    if (databasesIn(kind, content as SharedEntry).some((key) => !sources.has(key)) || !isOpen(open, ownNeeds(kind, content, known))) return 'source'
    if (namesIn(kind, content, known).some((key) => !known.has(nameOf(key)))) return 'missing'
    return kind === 'number' && closedAsk(kind, content, known, tables) ? 'source' : null
  }
  for (let isStable = false; !isStable;) {
    isStable = true
    const beside = all.filter(isGiven).map(contentOf)
    const [known, tables] = [asNodes([...beside, ...named]), asNodes([...beside, ...parts])]
    for (const [index, one] of all.entries()) {
      const stop = isGiven(one) ? stops(one, known, tables) : null
      if (stop) { all[index] = { ...one, becomes: stop }; isStable = false }
    }
  }
  return all
}

export interface Giving {
  project: string
  /** Everybody who wrote each entry in the project, by its name. */
  writers: ReadonlyMap<string, readonly string[]>
  note: string
  /** Whether this one is given, or only named by one that is. */
  isPart: (one: Looked) => boolean
}
/** Puts them in, all or none: the new ones as drafts of this person, the others beside what is there. None of them counts before somebody else approves it. Answers with those that were given. */
export async function putGiven(env: MapEnv, tx: OrgTx, act: Decider, entries: readonly ToGive[], sources: SourceKeys, { project, writers, note, isPart }: Giving): Promise<Looked[]> {
  const now = await begin(env, tx, act)
  const looked = (await lookAtGiven(tx, act.viewer, entries, sources)).filter(isPart)
  const stopped = looked.filter(({ becomes }) => becomes !== 'new' && becomes !== 'beside' && becomes !== 'same')
  if (stopped.length > 0) {
    throw new ApiError('conflict', 'Not all of this can be given to the company map.', { details: { reason: 'not_given', entries: stopped.slice(0, NAMED).map(({ key, becomes }) => ({ ...key, becomes })), total: stopped.length } })
  }
  const giver = act.person.userId
  const at = now.at.toISOString()
  const fresh = looked.filter(({ becomes }) => becomes === 'new')
  if (fresh.length > 0 && (await countEntries(tx)) + fresh.length > L.entries) throw mapIsFull()
  const written: NewRow[] = []
  const decided: Array<{ key: CompanyMapKey; digest: string | null }> = []
  for (const { key, becomes, content, there, documents } of looked) {
    const from: GivenFrom = { project, writers: [...new Set([giver, ...(writers.get(nameOf(key)) ?? [])])] }
    if (becomes === 'new') {
      const entry = newEntry(key.kind as MapEntry['kind'], await complete(tx, content, giver, at), me(now), at)
      written.push({ entry: fromEntry(entry), area: null, restart: true, writers: [...from.writers], from, ...(Object.keys(documents).length > 0 && { documents }) })
      decided.push({ key, digest: await digestOf(entry) })
    } else if (becomes === 'beside') {
      const row = there!
      const proposal: Proposal = { content, digest: await textDigest(contentText(content)), at }
      // what the same project gave before is out of date with this
      const others = (row.entry.proposals ?? []).filter(({ digest }) => digest !== proposal.digest && row.given?.[digest]?.project !== project)
      written.push({ ...bare(row), entry: fromEntry({ ...asEntry(row.entry), proposals: [...others, proposal] }), putBy: { ...row.putBy, [proposal.digest]: giver }, given: { ...row.given, [proposal.digest]: from }, documents: { ...row.documents, ...documents } })
    }
  }
  if (written.length === 0) return looked
  await writeEntries(tx, now.write, written)
  if (decided.length > 0) await insertDecisions(tx, now.write, decided.map(({ key, digest }) => ({ key, decision: 'write' as const, digest, digestAfter: digest, revision: 1, personId: giver, note })), null)
  await endWrite(tx, now.write, { by: giver, decision: 'drafts', entries: written.length, note })
  const count = (one: Becomes): number => looked.filter(({ becomes }) => becomes === one).length
  await record(env, tx, act, 'company_map.given', { projectId: project, entries: looked.slice(0, NAMED).map(({ key }) => nameOf(key)), added: count('new'), proposed: count('beside'), unchanged: count('same') })
  return looked
}

/** A package can be half written, and every entry of the map says who answers for it, where it comes from and from when it holds. */
async function complete(tx: OrgTx, content: EntryContent, giver: string, at: string): Promise<EntryContent> {
  const own = `person:${giver}`
  const named = typeof content.owner === 'string' && content.owner.startsWith('person:') ? await memberNamed(tx, content.owner) : null
  const owner = typeof content.owner !== 'string' ? own : content.owner.startsWith('person:') ? (named ? `person:${named.id}` : own) : content.owner
  return { ...content, owner, source: content.source ?? { kind: 'person', ref: own }, valid: content.valid ?? { from: at.slice(0, 10), until: null } }
}
