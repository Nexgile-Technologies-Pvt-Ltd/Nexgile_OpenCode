/**
 * Files that come into the company map (USE-9, docs/cloud/company-map-as-code.md). A file is the entry of its own name, and says all of it. First everything is looked at, and with one mistake nothing
 * comes in; then `putFinds` writes drafts, as for every other program. Nothing here approves.
 *
 * It is read, compared and checked without holding the map, which takes seconds for ten thousand entries. The write holds it, and is done only when nobody has written since: `changes` of the map counts
 * every write. Whoever brings the files in is asked for their rights again at that moment.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { contentText, diffContents, entryDigest, followIds, freeId, sharedIds, textDigest, type EntryContent, type MapEntry } from '@nexgile/agent-ontology/entry'
import { COMPANY_MAP_FILE_LIMITS as L, type CompanyMapFileResult, type CompanyMapFilesCompared, type CompanyMapFilesTaken, type CompanyMapKey } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { Look } from '../../studio/ontology/problems.ts'
import { digestOf } from '../../studio/ontology/store.ts'
import { changesJson } from '../../studio/ontology/view.ts'
import { isOpen, type Viewer } from '../access.ts'
import { draftsIn, putFinds, readWhole, type CompanyFind, type WholeMap } from '../drafts.ts'
import { asNodes, isGroup, nameOf, namesIn, ownNeeds } from '../needs.ts'
import { forFile, withoutPapers, withPapers, withQuotes } from '../papers/hide.ts'
import { withoutClosedParts } from '../parts.ts'
import { memberNamed, personIdIn } from '../people.ts'
import { putInAreas, type Decider, type Doer, type MapEnv } from '../service.ts'
import { asEntry, keyOfRow, knownContents, lockMap, readHead, readTexts, type CompanyEntry, type MapRow } from '../store.ts'
import { problemsBeside } from '../view.ts'
import { keyOfFile, type FileMistake, type ReadFile, type ReadMap } from './format.ts'
import type { MapFiles } from './thread.ts'

/** The program that these drafts are from, for the record and for the page of an entry. */
const FROM = 'files'

export interface BringingIn {
  orgId: string
  /** The person who sent them, or whose token did. Whoever could have chosen the words does not approve them. */
  writer: string | null
  doer: Doer
  /** The person in front of the page. Null: a program sent them, and everything waits beside what people wrote. */
  decider: Decider | null
  /** Who it is, with the rights of this moment. Throws when they may not write any more. */
  viewerNow(tx: OrgTx): Promise<Viewer>
}
export interface FilesEnv extends MapEnv {
  db: Pick<Db, 'withOrg'>
  files: MapFiles
}

/** One file, with the entry that it is for this person. */
export interface Filed extends Pick<ReadFile, 'kind' | 'id' | 'file' | 'area' | 'mistakes'> {
  content: EntryContent
  digest: string
  row: MapRow | undefined
  becomes: CompanyMapFileResult
  /** It would wait beside the entry. */
  beside: boolean
  /** It comes in all the same: whoever sends it wants what was there before, or what somebody refused. */
  again?: true
}
export interface Found {
  whole: WholeMap
  filed: Filed[]
  /** The number of the last write of the map. */
  changes: number
  moves: Filed[]
  missing: number
  mistakes: Array<{ mistake: FileMistake; path: string[] }>
}

const mistakeOf = ({ file }: Pick<ReadFile, 'file'>, message: string, path: string[] = []): { mistake: FileMistake; path: string[] } => ({ mistake: { file, line: null, column: null, field: path.join('.'), message }, path })

// ── which entry a file is ────────────────────────────────────────────────────

/** An entry that this person does not see has this id. That is not told: their entry of this name is the next one that is free, as when they write it by hand. `cut`: those of which they see something. */
function otherNames(files: readonly ReadFile[], { open, rows }: WholeMap, cut: ReadonlyMap<MapRow, unknown>): Map<string, string> {
  const hidden = open.all ? [] : rows.filter((row) => !isOpen(open, row.needs) && !cut.has(row)).map(({ entry }) => entry)
  const isHidden = new Set(hidden.map(({ kind, content }) => nameOf({ kind, id: content.id })))
  const others = new Map<string, string>()
  const sent = new Set(files.map(nameOf))
  for (const { kind, id } of files) {
    if (!isHidden.has(nameOf({ kind, id }))) continue
    const kinds = new Set<string>(sharedIds(kind))
    const taken = new Set([...rows.filter(({ entry }) => kinds.has(entry.kind)).map(({ entry }) => entry.content.id), ...files.filter((one) => kinds.has(one.kind)).map((one) => one.id), ...others.values()])
    const theirs = rows.find(({ entry, needs }) => entry.kind === kind && entry.content.id.replace(/-\d+$/, '') === id && isOpen(open, needs) && !sent.has(nameOf({ kind, id: entry.content.id })))
    others.set(nameOf({ kind, id }), theirs?.entry.content.id ?? freeId(id, taken))
  }
  return others
}

const withoutQuotes = (content: EntryContent): EntryContent => {
  const bare = (one: unknown) => { if (!isGroup(one)) return one; const { quote: _quote, ...rest } = one; return rest }
  return { ...content, ...(content.source !== undefined && { source: (Array.isArray(content.source) ? content.source.map(bare) : bare(content.source)) as EntryContent['source'] }) }
}

/** What a file says, with the documents of the entry that are not in it, because whoever has the file may not open them (DRF-3). `known`: what the entry says now, and what was approved of it. */
async function withClosedPapers(kind: string, content: EntryContent, known: readonly EntryContent[], closed: ReadonlySet<string>): Promise<EntryContent> {
  const digest = (one: EntryContent) => entryDigest(asEntry({ kind, content: one } as CompanyEntry))
  const whole = known.map((text) => ({ text, content: withQuotes(withPapers(content, text, closed), [text]) })).filter(({ content: one }) => one !== content)
  for (const one of whole) if ((await digest(one.content)) === (await digest(one.text))) return one.content
  return whole[0]?.content ?? content
}

/** The people that these entries name by an address or an id, as an entry has them. Null: nobody here is called that. */
async function ownersOf(tx: OrgTx, files: readonly ReadFile[]): Promise<ReadonlyMap<string, string | null>> {
  const named = new Set(files.flatMap(({ content: { owner } }) => (typeof owner === 'string' && owner.startsWith('person:') ? [owner] : [])))
  const owners = new Map<string, string | null>()
  for (const owner of named) { const person = await memberNamed(tx, owner); owners.set(owner, person ? `person:${person.id}` : null) }
  return owners
}

// ── what the files would do ──────────────────────────────────────────────────

/** The text of an entry that was approved last, also when it is outdated: that is what stands in a file of it. */
export const approvedIn = ({ entry }: MapRow): EntryContent | null => (entry.state === 'approved' || entry.state === 'outdated' ? entry.content : entry.inUse?.content ?? null)

/** Lets everybody else have a turn: what follows is work of seconds. */
function turns(): () => Promise<void> {
  let since = performance.now()
  return async () => {
    if (performance.now() - since < 15) return
    await new Promise((next) => setImmediate(next))
    since = performance.now()
  }
}

/**
 * What somebody sees of entries of which something is not for them, by the digests of what their files say: a thing with a part in another source, and an entry that counts while somebody writes
 * something about it that is not for them. Their files have that one too, and it stays the same entry.
 */
async function cutOnes(tx: OrgTx, { open, rows, own }: WholeMap): Promise<ReadonlyMap<MapRow, ReadonlySet<string>>> {
  const cut = new Map<MapRow, ReadonlySet<string>>()
  for (const row of rows) {
    if (own.has(row) || !isOpen(open, row.needs)) continue
    const texts = [row.entry.content, ...(approvedIn(row) ? [approvedIn(row)!] : [])].map((content) => ({ kind: row.entry.kind, content }))
    const shown = [...(await withoutClosedParts(tx, open, 'entries', texts)), ...(await withoutClosedParts(tx, open, 'texts', texts))]
    cut.set(row, await digestsOf(row, shown))
  }
  const closed = new Map(rows.filter((row) => !isOpen(open, row.needs) && !row.removed).map((row) => [nameOf(keyOfRow(row)), row]))
  const texts = closed.size === 0 ? [] : await readTexts(tx, open, { keys: [...closed.values()].map(keyOfRow) })
  for (const [index, one] of (await withoutClosedParts(tx, open, 'texts', texts)).entries()) { const row = closed.get(nameOf({ kind: texts[index]!.kind, id: texts[index]!.content.id }))!; cut.set(row, await digestsOf(row, [one])) }
  return cut
}
const digestsOf = async ({ entry }: MapRow, shown: ReadonlyArray<{ content: EntryContent }>): Promise<ReadonlySet<string>> =>
  new Set(await Promise.all(shown.map(async ({ content }) => (await digestOf(asEntry({ ...entry, content: forFile(content) }))) ?? '')))

const WAITS_BESIDE: ReadonlySet<string> = new Set(['draft', 'tested'])
/** Whether a change of this entry waits beside it. Of a person who compared the two it takes the place of what was approved, of a find, and of their own draft, and never of the draft of somebody else. */
function waitsBeside({ entry }: MapRow, decider: Decider | null): boolean {
  const isDraft = WAITS_BESIDE.has(entry.state)
  if (isDraft && entry.writtenBy.kind === 'program') return false
  return decider === null || (isDraft && entry.writtenBy.kind === 'person' && personIdIn(entry.writtenBy.id) !== decider.person.userId)
}

export async function look(tx: OrgTx, by: BringingIn, read: ReadMap, again: boolean): Promise<Found> {
  const viewer = await by.viewerNow(tx)
  const { changes } = await readHead(tx)
  const whole = await readWhole(tx, viewer)
  const { open, rows } = whole
  const byName = new Map(rows.map((row) => [nameOf(keyOfRow(row)), row]))
  const cut = await cutOnes(tx, whole)
  const others = otherNames(read.entries, whole, cut)
  const owners = await ownersOf(tx, read.entries)
  const mistakes: Found['mistakes'] = []
  const filed: Filed[] = []
  const turn = turns()
  for (const file of read.entries) {
    await turn()
    const key = { kind: file.kind, id: others.get(nameOf(file)) ?? file.id }
    const row = byName.get(nameOf(key))
    const named = typeof file.content.owner === 'string' ? owners.get(file.content.owner) : undefined
    const followed = others.size === 0 ? file.content : followIds(file.kind as MapEntry['kind'], file.content, (kind, id) => others.get(nameOf({ kind: kind as CompanyMapKey['kind'], id })))
    const approved = row ? approvedIn(row) : null
    const known = row ? [row.entry.content, ...(approved ? [approved] : [])] : []
    const shown = row && cut.get(row)
    const said = { ...followed, id: key.id, ...(named && { owner: named }) }
    const content = withQuotes(shown ? said : await withClosedPapers(file.kind, said, known, open.closed), known)
    const digest = await entryDigest(asEntry({ kind: file.kind, content } as CompanyEntry))
    const one: Filed = { ...key, file: file.file, area: file.area, mistakes: file.mistakes, content, digest, row, becomes: 'new', beside: false }
    filed.push(one)
    if (row?.removed) { one.becomes = 'out'; continue }
    if (shown) {
      one.becomes = 'same'
      if (!shown.has(digest)) mistakes.push(mistakeOf(file, 'There is more in this entry than you may see, so you cannot change it. Somebody who may ask all of its sources can.'))
      continue
    }
    if (row) {
      const isSame = digest === row.digest || (approved !== null && digest === (await digestOf(asEntry({ ...row.entry, content: approved }))))
      one.becomes = isSame ? 'same' : 'changed'
      if (isSame) continue
      one.beside = waitsBeside(row, by.decider)
    }
    // who was responsible before may have left since. Nobody new can be somebody who is not here
    if (named === null && file.content.owner !== row?.entry.content.owner) mistakes.push(mistakeOf(file, `Nobody in this organisation is called "${String(file.content.owner)}".`, ['owner']))
  }
  const different = filed.filter(({ becomes }) => becomes === 'changed')
  const known = await knownContents(tx, different)
  for (const one of different) {
    const entry = one.row!.entry
    const text = await textDigest(contentText(one.content))
    if (entry.proposals?.some((proposal) => proposal.whole && proposal.digest === text)) one.becomes = 'waits'
    else if (known.counted.has(`${nameOf(one)} ${one.digest}`)) one.becomes = 'older'
    else if (known.rejected.has(`${nameOf(one)} ${one.digest}`) || entry.turnedDown?.includes(text)) one.becomes = 'refused'
    if (again && (one.becomes === 'older' || one.becomes === 'refused')) one.again = true
  }
  const moves = by.decider === null ? [] : filed.filter(({ row, area }) => row !== undefined && !row.removed && !cut.has(row) && area !== null && row.area !== area)
  const sent = new Set(filed.map(nameOf))
  const missing = rows.filter((row) => !row.removed && approvedIn(row) !== null && isOpen(open, row.needs) && !sent.has(nameOf(keyOfRow(row)))).length
  return { whole, filed, changes, moves, missing, mistakes }
}

/** Those that change something. */
export const coming = ({ filed }: Pick<Found, 'filed'>): Filed[] => filed.filter(({ becomes, again }) => becomes === 'new' || becomes === 'changed' || again === true)

/** The map as it would be, for what has to be held against the entries beside it. */
function lookIn({ whole: { open, rows }, filed }: Pick<Found, 'whole' | 'filed'>): Look {
  const entries = new Map(rows.filter((row) => !row.removed && isOpen(open, row.needs)).map(({ entry }) => [nameOf({ kind: entry.kind, id: entry.content.id }), { kind: entry.kind, content: entry.content }]))
  for (const { kind, content, becomes } of filed) if (becomes !== 'out' && becomes !== 'same') entries.set(nameOf({ kind, id: content.id }), { kind, content })
  const naming = new Map<string, Array<Pick<CompanyEntry, 'kind' | 'content'>>>()
  for (const entry of entries.values()) if (entry.kind === 'link' || entry.kind === 'thing') for (const key of namesIn(entry.kind, entry.content)) naming.set(nameOf(key), [...(naming.get(nameOf(key)) ?? []), entry])
  const asEntries = (some: ReadonlyArray<Pick<CompanyEntry, 'kind' | 'content'>>) => some.map((entry) => asEntry(entry as CompanyEntry))
  const beside = (names: readonly string[]) => [...new Set(names.flatMap((name) => naming.get(name) ?? []))]
  const sideOf = (content: EntryContent, side: string): unknown => { const group = content[side]; return isGroup(group) ? group.object : undefined }
  return {
    entries: async (keys) => asEntries([...new Set(keys.map(({ kind, id }) => `${kind}/${id}`))].flatMap((name) => entries.get(name) ?? [])),
    linksAmong: async (objects) => asEntries(beside(objects.map((id) => `object/${id}`)).filter(({ kind, content }) => kind === 'link' && [sideOf(content, 'from'), sideOf(content, 'to')].every((id) => typeof id === 'string' && objects.includes(id)))),
    beside: async (names) => asEntries(beside(names)),
    ofDays: async () => asEntries([...entries.values()].filter(({ kind, content }) => kind === 'word' && (content.business_year !== undefined || content.working_days !== undefined))),
  }
}

/** Everything that is wrong with what would come in. What the map says already is no mistake, whatever it says. */
export async function mistakesIn(found: Found, read: ReadMap): Promise<Found['mistakes']> {
  const mistakes = [...found.mistakes]
  // files that nobody can read: what names one of them cannot be held against it, and that file says what is wrong
  const broken = new Set(read.mistakes.flatMap(({ file }) => { const key = keyOfFile(file); return key ? [nameOf(key)] : [] }))
  const comes = coming(found)
  const drafts = await draftsIn(found.whole, comes.map(findOf))
  const beside = lookIn(found)
  const nodes = asNodes([...found.whole.rows.filter((row) => isOpen(found.whole.open, row.needs)).map(({ entry }) => entry), ...comes])
  const sent = new Set(comes.map(nameOf))
  const turn = turns()
  for (const [place, one] of comes.entries()) {
    await turn()
    if (one.mistakes.length > 0) { mistakes.push(...one.mistakes.map((mistake) => ({ mistake, path: [] }))); continue }
    if (broken.size > 0 && namesIn(one.kind, one.content).some((key) => broken.has(nameOf(key)))) continue
    const problems = await problemsBeside(beside, one)
    if (problems.length > 0) { mistakes.push(...problems.map(({ path, message }) => mistakeOf(one, message, path))); continue }
    const left = drafts.taken.left.get(place)
    if (left?.why === 'not_readable') mistakes.push(mistakeOf(one, 'This is no entry that the map could keep.'))
    if (left?.why === 'no_such_source') {
      const closed = ownNeeds(one.kind, one.content, nodes).flatMap((condition) => condition.split('|')).filter((source) => !isOpen(found.whole.open, [source]))
      mistakes.push(mistakeOf(one, `There is no source "${closed[0] ?? ''}" that you can ask. Leave this file out, or let somebody bring it in who can.`))
    }
    // where the other file is the one with the mistake, that one says it
    if (left?.why === 'names') for (const name of left.names) if (!sent.has(name)) mistakes.push(mistakeOf(one, `The map has no ${name.slice(0, name.indexOf('/'))} "${name.slice(name.indexOf('/') + 1)}", and there is no file of it here.`))
  }
  return mistakes
}
export const findOf = ({ kind, content, area }: Filed): CompanyFind => ({ kind, content, area })

/** What somebody saw when they compared: another draft, another approval or another file is another one. */
const seenOf = (found: Found): string => `sha256:${new Bun.CryptoHasher('sha256').update(JSON.stringify([
  ...found.filed.filter(({ becomes }) => becomes !== 'same').map((one) => [nameOf(one), one.becomes, one.row?.digest ?? null, one.digest, one.beside]),
  ...found.moves.map((one) => [nameOf(one), one.row!.area, one.area]),
].sort((left, right) => (JSON.stringify(left) < JSON.stringify(right) ? -1 : 1)))).digest('hex')}`

function countsOf({ filed, moves, missing }: Pick<Found, 'filed' | 'moves' | 'missing'>): CompanyMapFilesCompared['counts'] {
  const counts = { new: 0, changed: 0, same: 0, waits: 0, older: 0, refused: 0, out: 0 }
  for (const { becomes } of filed) counts[becomes]++
  return { ...counts, areas: moves.length, missing }
}

const ORDER: readonly CompanyMapFileResult[] = ['changed', 'new', 'older', 'refused', 'waits', 'out']

/** Every mistake of the files with its line, one file after the other. */
export async function allMistakes({ files }: Pick<FilesEnv, 'files'>, archive: Uint8Array, read: ReadMap, found: Found): Promise<FileMistake[]> {
  const mistakes = await mistakesIn(found, read)
  return [...read.mistakes, ...(await files.places(archive, mistakes.filter(({ path }) => path.length > 0))), ...mistakes.filter(({ path }) => path.length === 0).map(({ mistake }) => mistake)]
    .sort((left, right) => (left.file === right.file ? (left.line ?? 0) - (right.line ?? 0) : left.file < right.file ? -1 : 1))
}

/** What these files would do. Nothing changes. */
export async function compareFiles(env: FilesEnv, by: BringingIn, archive: Uint8Array): Promise<CompanyMapFilesCompared> {
  const read = await env.files.read(archive)
  const found = await env.db.withOrg(by.orgId, (tx) => look(tx, by, read, false), { name: 'company_map_files.compare' })
  const all = await allMistakes(env, archive, read, found)
  const { closed } = found.whole.open
  const isPerson = by.decider !== null
  const changing = found.filed.filter(({ becomes }) => becomes !== 'same').sort((left, right) => ORDER.indexOf(left.becomes) - ORDER.indexOf(right.becomes) || (left.file < right.file ? -1 : 1))
  return {
    seen: all.length > 0 || (coming(found).length === 0 && found.moves.length === 0 && !changing.some(({ becomes }) => becomes === 'older' || becomes === 'refused')) ? null : seenOf(found),
    files: read.entries.length,
    counts: countsOf(found),
    entries: changing.slice(0, L.entries).map((one) => {
      // a program is not told what somebody is writing
      const before = one.row && !one.row.removed ? (isPerson ? one.row.entry.content : approvedIn(one.row)) : null
      const changes = before && one.becomes !== 'out' ? diffContents(...([before, one.content].map((text) => withoutPapers(withoutQuotes(text), closed)) as [EntryContent, EntryContent])) : []
      return { kind: one.kind, id: one.id, title: String(one.content.title || one.id).slice(0, 400), file: one.file, becomes: one.becomes, beside: one.beside, changes: changesJson(changes) }
    }),
    mistakesTotal: all.length, mistakes: all.slice(0, L.mistakes), othersTotal: read.others.length, others: read.others.slice(0, L.others),
    saysState: read.entries.filter(({ saysState }) => saysState).length,
  }
}

/** So often it is looked at again when somebody else wrote in the map meanwhile. */
const TRIES = 4
const changed = () => new ApiError('conflict', 'The map says something else now than when you compared these files with it. Compare them again.', { details: { reason: 'changed' } })

/** Brings in what `compareFiles` said, all of it or nothing. The same files again change nothing. */
export async function takeFiles(env: FilesEnv, by: BringingIn, archive: Uint8Array, { seen, again }: { seen: string; again: boolean }): Promise<CompanyMapFilesTaken> {
  const read = await env.files.read(archive)
  for (let tries = 0; tries < TRIES; tries++) {
    const found = await env.db.withOrg(by.orgId, (tx) => look(tx, by, read, again), { name: 'company_map_files.look' })
    const mistakes = [...read.mistakes, ...(await mistakesIn(found, read)).map(({ mistake }) => mistake)]
    if (mistakes.length > 0) throw new ApiError('validation_failed', `Nothing came in, because there ${mistakes.length === 1 ? 'is a mistake' : `are ${mistakes.length} mistakes`} in these files. Compare them first: it says where.`, { details: mistakes.slice(0, L.mistakes).map(({ file, line, field, message }) => ({ path: [file, line, field].filter((part) => part !== null && part !== '').join(':'), message })) })
    const comes = coming(found)
    // the same files again, also when two people send them at once: the map says all of this
    if (comes.length === 0 && found.moves.length === 0) return { counts: countsOf(found) }
    if (seenOf(found) !== seen) throw changed()
    const isDone = await env.db.withOrg(by.orgId, async (tx) => {
      if ((await lockMap(tx)).changes !== found.changes) return false
      await put(env, tx, by, comes, found.moves)
      return true
    }, { name: 'company_map_files.take' })
    if (isDone) return { counts: countsOf(found) }
  }
  throw changed()
}

async function put(env: FilesEnv, tx: OrgTx, by: BringingIn, comes: readonly Filed[], moves: readonly Filed[]): Promise<void> {
  const viewer = await by.viewerNow(tx)
  if (comes.length > 0) {
    const takes = by.decider && { at: new Map(comes.flatMap(({ beside }, place) => (beside ? [] : [[place, null] as const]))), userId: by.decider.person.userId }
    const { drafted } = await putFinds(env, tx, by.doer, viewer, { from: FROM, finds: comes.map(findOf), writer: by.writer, named: true, ...(takes && { takes }) })
    // what they may ask is another thing than a moment ago
    if (drafted.added + drafted.updated + drafted.proposed + drafted.unchanged < comes.length) throw changed()
  }
  if (by.decider && moves.length > 0) await putInAreas(env, tx, { ...by.decider, viewer: { ...viewer, userId: by.decider.person.userId } }, new Map([...Map.groupBy(moves, ({ area }) => area!)].map(([area, some]) => [area, some.map(({ kind, id }) => ({ kind, id }))])))
}
