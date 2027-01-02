/**
 * Takes the files of a project's newest version over into its map (ONT-6). A save of the canvas, the chat, the code page or Git knows
 * nothing of the map: whoever looks at the map next takes over what changed since the last look. So the file is always the truth about what
 * an entry says, and the map about who approved it.
 *
 * - A file that says something else than what somebody approved here is a draft, also when its `state` says `approved`: anybody who may edit
 *   can type that. What was approved stays beside it.
 * - A file with the approved words whose `state` does not say it is a draft too, for example when an old version of the project was restored,
 *   from before the approval. A Runtime reads the file and knows nothing of the map, so no release could be made of it, and only a decision
 *   writes the approval into it.
 * - An entry whose file is gone is out, and its id stays taken. When the file comes back with the approved words, it is approved again, as if
 *   nobody had looked in between. After a decision that took the entry out it is a draft (`service.ts`).
 * - The file of a rule whose table has variants holds several entries: the rule with its basis, and each variant (STP-2,
 *   `@nexgile/agent-ontology/entry`, variants.ts). Whoever changes one of them in the file changes nothing about the approval of the others.
 */
import { onlyReads, type OrgTx } from '@nexgile/db'
import type { EntryKind, FileKind } from '@nexgile/agent-ontology'
import {
  changeContent, contentTextOrNull, entriesInFile, entryKey, fileEntryOf, KNOWN_ANSWER, type Actor, type EntryContent, type EntryInFile, type MapEntry,
} from '@nexgile/agent-ontology/entry'
import { filePath, partOfPath, type PartName } from '@nexgile/agent-spec/schema'
import { ApiError } from '../../http/errors.ts'
import type { ProjectRow } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { contentOfFile, isGroup } from './file-content.ts'
import { changedFiles, copyRows, digestOf, lockMap, readEntries, readHead, readVariants, setHead, writeEntries, type MapHead, type MapRow, type NewRow } from './store.ts'

export { contentOfFile } from './file-content.ts'

const PARTS: Readonly<Record<FileKind, PartName>> = { object: 'objects', link: 'links', read: 'reads', rule: 'rules', action: 'actions', number: 'numbers', example: 'examples', thing: 'things', word: 'words', match: 'matches' }
const KINDS = new Map(Object.entries(PARTS).map(([kind, part]) => [part as PartName, kind as FileKind]))

export const partOfKind = (kind: EntryKind): PartName => PARTS[kind === 'variant' ? 'rule' : kind]
/** The file in which an entry stands: that of its rule for a variant, so several entries can have one. Two entries are told apart by `entryKey`. */
export function fileOf(kind: EntryKind, id: string): string {
  const { kind: part, id: name } = fileEntryOf({ kind, id })
  return filePath(PARTS[part], name)
}

/** The entry that a file holds: its kind and its id. A rule may bring variants with it (`entriesOfFile`). */
export function entryOfFile(path: string): { kind: FileKind; id: string } | null {
  const found = partOfPath(path)
  const kind = found ? KINDS.get(found.part) : undefined
  return kind && found?.id !== undefined ? { kind, id: found.id } : null
}

/** Somebody who changed a file. The map asks only whether it was a person: what a person wrote is never overwritten by a machine. */
export const personOf = (userId: string | null): Extract<Actor, { kind: 'person' }> => ({ kind: 'person', id: `person:${userId ?? 'unknown'}`, roles: [] })

/**
 * The entry with this content, written by a person: a draft, or approved again when it is exactly what was approved before the change, for
 * example because an old version of the project was restored. The approved content stays beside a draft.
 */
export function writtenAs(entry: MapEntry, content: EntryContent, by: Actor, at: string): MapEntry {
  const now = contentTextOrNull(content)
  const { inUse } = entry
  if (inUse && now !== null && now === contentTextOrNull(inUse.content)) {
    const { inUse: _was, checks: _checks, open: _open, outdated: _outdated, ...kept } = entry
    return { ...kept, content, state: 'approved', approved: inUse.approved, writtenBy: by, writtenAt: at }
  }
  if (now !== null && contentTextOrNull(entry.content) !== null) {
    const changed = changeContent(entry, content, by, at)
    // the same words can be a copy of another version of the library or of the company map
    if (changed.ok) return { ...changed.entry, content }
  }
  // one of the two cannot be compared: a draft in which nothing was checked
  const { checks: _checks, open: _open, approved, outdated: _outdated, ...kept } = entry
  const keep = entry.state === 'approved' && approved ? { content: entry.content, approved } : inUse
  return { ...kept, content, state: 'draft', writtenBy: by, writtenAt: at, ...(keep && { inUse: keep }) }
}

/** The entry with what its file says, which is approved only when the file says so too. */
function readFrom(entry: MapEntry, content: EntryContent, saysApproved: boolean, by: Actor, at: string): MapEntry {
  const written = writtenAs(entry, content, by, at)
  if (written.state !== 'approved' || !written.approved || saysApproved) return written
  const { approved, ...rest } = written
  return { ...rest, state: 'draft', inUse: { content, approved } }
}

/** The entries that a file with this value holds: one, or a rule and its variants. */
export function entriesOfFile({ kind, id }: { kind: FileKind; id: string }, value: unknown): EntryInFile[] {
  return entriesInFile(kind, { ...contentOfFile(value, id), ...(isGroup(value) && { state: value.state, approved: value.approved }) })
}

/** The row of an entry whose file says this about it, or null when that is nothing new. */
function withFile(row: MapRow | undefined, { kind, content, state, ofMoney }: EntryInFile, by: Actor, at: Date): NewRow | null {
  const changed = fromFile(row, { kind, content, state }, by, at)
  const next = changed ?? row
  if (next === undefined || next.entry.ofMoney === ofMoney) return changed
  // the rule of this variant is about money now, or no longer
  const { ofMoney: _was, ...entry } = next.entry
  return { ...next, entry: { ...entry, ...(ofMoney && { ofMoney }) } }
}

function fromFile(row: MapRow | undefined, { kind, content, state }: Pick<EntryInFile, 'kind' | 'content' | 'state'>, by: Actor, at: Date): NewRow | null {
  const when = at.toISOString()
  const says = state === 'approved' ? { saysApproved: true as const } : {}
  if (!row) return { entry: { kind, content, state: 'draft', writtenBy: by, writtenAt: when }, inPackage: true, ...says }
  const now = contentTextOrNull(content)
  const same = now !== null && now === contentTextOrNull(row.entry.content)
  const { removed, saysApproved, ...all } = row
  // whoever saves other words than those that waited outside wrote them alone
  const { writers: _writers, ...words } = all
  const rest = same ? all : words
  if (removed) {
    const { approved: _approved, outdated: _outdated, checks: _checks, open: _open, ...bare } = row.entry
    const entry = readFrom({ ...bare, state: 'draft' }, content, says.saysApproved === true, by, when)
    return { ...rest, ...says, entry: { ...entry, writtenBy: by, writtenAt: when }, inPackage: true, restart: true }
  }
  if (same && row.inPackage && saysApproved === says.saysApproved) {
    // the same words are a copy of another version of the library or of the company map now, or of its first one. That is no part of what somebody approves, and the next decision writes it into the file again.
    // A variant without an owner of its own belongs to whoever its rule belongs to now
    return content.version === row.entry.content.version && content.company_map === row.entry.content.company_map && content.owner === row.entry.content.owner && content.owner_of_rule === row.entry.content.owner_of_rule ? null : { ...rest, entry: { ...row.entry, content }, inPackage: true, ...says }
  }
  const entry = readFrom(row.entry, content, says.saysApproved === true, by, when)
  return { ...rest, ...says, entry, inPackage: true, ...((!same || entry.state !== row.entry.state) && { restart: true as const }) }
}

/** The row of an entry whose file is gone. */
function withoutFile(row: MapRow, by: Actor, at: Date): NewRow | null {
  if (row.removed || !row.inPackage) return null
  const { saysApproved: _says, ...rest } = row
  const { approved, ...entry } = row.entry
  const { content, state } = entry
  const kept: MapEntry = state === 'approved' && approved ? { ...entry, state: 'draft', inUse: { content, approved } } : row.entry
  return { ...rest, entry: kept, inPackage: false, removed: { at: at.toISOString(), by }, restart: true }
}

/**
 * Holds the map and brings it to the newest version of the project. Whoever saves in the same transaction holds the project before the map,
 * so two of them never wait for each other.
 */
export async function holdMap(tx: OrgTx, project: Pick<ProjectRow, 'id' | 'updatedBy' | 'updatedAt'> & { version: number }): Promise<MapHead> {
  const head = await lockMap(tx, project.id)
  if (head.version >= project.version) return head
  await takeOver(tx, project, await changedFiles(tx, project.id, head.version))
  await setHead(tx, project.id, { version: project.version })
  return { ...head, version: project.version }
}

/** Brings the entries of these files to what the files say. `content` null: the file is gone, and everything that stood in it. */
export async function takeOver(tx: OrgTx, project: Pick<ProjectRow, 'id' | 'updatedBy' | 'updatedAt'>, changed: ReadonlyArray<{ path: string; content: string | null }>): Promise<void> {
  const files = changed.flatMap(({ path, content }) => {
    const key = entryOfFile(path)
    return key ? [{ key, path, content }] : []
  })
  const there = files.filter((file): file is typeof file & { content: string } => file.content !== null)
  const values = await packageReading().values(there)
  const says = new Map(there.map(({ path }, index) => [path, values[index]]))
  const rules = files.flatMap(({ key }) => (key.kind === 'rule' ? [key.id] : []))
  const rows = Map.groupBy([...(await readEntries(tx, project.id, files.map(({ key }) => key))), ...(await readVariants(tx, project.id, rules))], ({ entry }) => fileOf(entry.kind, entry.content.id))
  const by = personOf(project.updatedBy)
  const next = files.flatMap(({ key, path, content }) => {
    const known = new Map((rows.get(path) ?? []).map((row) => [entryKey(row.entry.kind, row.entry.content.id), row]))
    const now = content === null ? [] : entriesOfFile(key, says.get(path))
    const read = now.flatMap((one) => {
      const name = entryKey(one.kind, one.content.id)
      const row = known.get(name)
      known.delete(name)
      return withFile(row, one, by, project.updatedAt) ?? []
    })
    return [...read, ...[...known.values()].flatMap((row) => withoutFile(row, by, project.updatedAt) ?? [])]
  })
  await writeEntries(tx, project.id, next, project.updatedAt)
}

/**
 * Gives a new branch the map of the one that it is made from (BLD-8). What people approved there stays approved: it is about the words, and those are the
 * same. Made from an older version, it is read again: an entry with other words is a draft, and one without a file is out.
 */
export async function copyMap(tx: OrgTx, from: Parameters<typeof holdMap>[1], version: number, to: Parameters<typeof holdMap>[1]): Promise<void> {
  await holdMap(tx, from)
  const isNewest = version === from.version
  await copyRows(tx, from.id, to.id, isNewest ? to.version : 0)
  if (isNewest) return
  const paths = new Set((await changedFiles(tx, to.id, 0)).map(({ path }) => path))
  const gone = (await readEntries(tx, to.id)).filter(({ entry }) => !paths.has(fileOf(entry.kind, entry.content.id))).flatMap((row) => withoutFile(row, personOf(to.updatedBy), to.updatedAt) ?? [])
  await writeEntries(tx, to.id, gone, to.updatedAt)
  await holdMap(tx, to)
}

/** The map as it is now, for a reader: it is held only when there is something to take over. While the database takes no changes it is the one of the last look. */
export async function currentMap(tx: OrgTx, project: Parameters<typeof holdMap>[1]): Promise<MapHead> {
  const head = await readHead(tx, project.id)
  if (head && head.version >= project.version) return head
  return (await onlyReads(tx)) ? (head ?? { version: 0, peopleForFinal: 2 }) : holdMap(tx, project)
}

/** `ontology/rules/refund.yaml`, or `ontology/rules/refund.yaml#austria` for a variant of its table. */
export const placeOfEntry = (kind: EntryKind, id: string): string => `${fileOf(kind, id)}${kind === 'variant' ? `#${id.slice(id.indexOf('.') + 1)}` : ''}`

/** Whether the entry stands in the package with the words that somebody approved here. */
export async function isApprovedHere({ inPackage, removed, entry }: Pick<MapRow, 'inPackage' | 'removed' | 'entry'>): Promise<boolean> {
  return inPackage && !removed && entry.state === 'approved' && entry.approved !== undefined && entry.approved.digest === (await digestOf(entry))
}

/**
 * Which entries of the newest version somebody approved here, and which not: for a release (STU-8), which needs all of them approved. The
 * word `approved` in a file says nothing: anybody who may edit can write it. Each entry is named by its file, and a variant of a decision table
 * by the file of its rule with the name of the variant behind it (`placeOfEntry`).
 */
export async function approvedHere(tx: OrgTx, project: Parameters<typeof holdMap>[1]): Promise<{ approved: string[]; notApproved: string[] }> {
  await currentMap(tx, project)
  const approved: string[] = []
  const notApproved: string[] = []
  for (const row of await readEntries(tx, project.id)) {
    if (!row.inPackage || row.removed) continue
    const { kind, content } = row.entry
    ;((await isApprovedHere(row)) ? approved : notApproved).push(placeOfEntry(kind, content.id))
  }
  return { approved, notApproved }
}

/** The numbers with one meaning whose right answer somebody knows, and what the last checks of each as it is now said about it. */
export interface KnownAnswers {
  /** What came out in the place of the known answer. */
  wrong: { id: string; title: string; note: string }[]
  /** Nobody has compared them since they were changed, or their database could not be asked. */
  unchecked: number
  total: number
  /** The oldest of the comparisons. Null: there is none. */
  at: string | null
}

/** For a release (DAT-4). The map holds the newest version already: `approvedHere` is asked first. */
export async function knownAnswersHere(tx: OrgTx, projectId: string): Promise<KnownAnswers> {
  const found: KnownAnswers = { wrong: [], unchecked: 0, total: 0, at: null }
  for (const { entry, inPackage, removed, digest } of await readEntries(tx, projectId)) {
    if (!inPackage || removed || entry.kind !== 'number' || entry.content.known === undefined) continue
    found.total++
    const { checks } = entry
    const results = checks?.digest === digest ? checks?.results : undefined
    // a number that cannot be worked out at all gives no answer, also not the known one
    const result = results?.find(({ outcome }) => outcome === 'failed') ?? results?.find(({ name }) => name === KNOWN_ANSWER)
    if (!checks || !result || result.outcome === 'not_run') { found.unchecked++; continue }
    if (found.at === null || checks.at < found.at) found.at = checks.at
    if (result.outcome === 'failed') found.wrong.push({ id: entry.content.id, title: entry.content.title ?? entry.content.id, note: result.note ?? '' })
  }
  return found
}

/** 404 for an entry that the map does not have. */
export function known(row: MapRow | null): MapRow {
  if (!row) throw new ApiError('not_found', 'The map has no such entry.')
  return row
}
