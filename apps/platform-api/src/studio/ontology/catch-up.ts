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
 */
import type { OrgTx } from '@nexgile/db'
import type { EntryKind } from '@nexgile/agent-ontology'
import { changeContent, contentTextOrNull, KNOWN_ANSWER, type Actor, type EntryContent, type MapEntry } from '@nexgile/agent-ontology/entry'
import { filePath, partOfPath, type PartName } from '@nexgile/agent-spec/schema'
import { ApiError } from '../../http/errors.ts'
import type { ProjectRow } from '../projects/store.ts'
import { packageReading } from '../reading/index.ts'
import { contentOfFile, isGroup } from './file-content.ts'
import { changedFiles, copyRows, digestOf, lockMap, readEntries, readHead, setHead, writeEntries, type MapHead, type MapRow, type NewRow } from './store.ts'

export { contentOfFile } from './file-content.ts'

const PARTS: Readonly<Record<EntryKind, PartName>> = { object: 'objects', link: 'links', read: 'reads', rule: 'rules', action: 'actions', number: 'numbers', example: 'examples' }
const KINDS = new Map(Object.entries(PARTS).map(([kind, part]) => [part as PartName, kind as EntryKind]))

export const partOfKind = (kind: EntryKind): PartName => PARTS[kind]
export const fileOf = (kind: EntryKind, id: string): string => filePath(PARTS[kind], id)

/** The entry that a file holds: its kind and its id. */
export function entryOfFile(path: string): { kind: EntryKind; id: string } | null {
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
    if (changed.ok) return changed.entry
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

/** The row of an entry whose file says `value`, or null when that is nothing new. */
function withFile(row: MapRow | undefined, kind: EntryKind, value: unknown, id: string, by: Actor, at: Date): NewRow | null {
  const when = at.toISOString()
  const content = contentOfFile(value, id)
  const says = isGroup(value) && value.state === 'approved' ? { saysApproved: true as const } : {}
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
    // the same words are a copy of another version of the library now, or of its first one. That is no part of what somebody approves, and the next decision writes it into the file again
    return content.version === row.entry.content.version ? null : { ...rest, entry: { ...row.entry, content }, inPackage: true, ...says }
  }
  const read = readFrom(row.entry, content, says.saysApproved === true, by, when)
  const entry = same ? { ...read, content } : read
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
  const files = (await changedFiles(tx, project.id, head.version)).flatMap(({ path, content }) => {
    const key = entryOfFile(path)
    return key ? [{ key, path, content }] : []
  })
  const there = files.filter((file): file is typeof file & { content: string } => file.content !== null)
  const values = await packageReading().values(there)
  const says = new Map(there.map(({ path }, index) => [path, values[index]]))
  const rows = new Map((await readEntries(tx, project.id, files.map(({ key }) => key))).map((row) => [fileOf(row.entry.kind, row.entry.content.id), row]))
  const by = personOf(project.updatedBy)
  const next = files.flatMap(({ key, path, content }) => {
    const row = rows.get(path)
    const changed = content === null ? (row ? withoutFile(row, by, project.updatedAt) : null) : withFile(row, key.kind, says.get(path), key.id, by, project.updatedAt)
    return changed ? [changed] : []
  })
  await writeEntries(tx, project.id, next, project.updatedAt)
  await setHead(tx, project.id, { version: project.version })
  return { ...head, version: project.version }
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

/** The map as it is now, for a reader: it is held only when there is something to take over. */
export async function currentMap(tx: OrgTx, project: Parameters<typeof holdMap>[1]): Promise<MapHead> {
  const head = await readHead(tx, project.id)
  return head && head.version >= project.version ? head : holdMap(tx, project)
}

/** Whether the entry stands in the package with the words that somebody approved here. */
export async function isApprovedHere({ inPackage, removed, entry }: Pick<MapRow, 'inPackage' | 'removed' | 'entry'>): Promise<boolean> {
  return inPackage && !removed && entry.state === 'approved' && entry.approved !== undefined && entry.approved.digest === (await digestOf(entry))
}

/**
 * Which entries of the newest version somebody approved here, and which not: for a release (STU-8), which needs all of them approved. The
 * word `approved` in a file says nothing: anybody who may edit can write it.
 */
export async function approvedHere(tx: OrgTx, project: Parameters<typeof holdMap>[1]): Promise<{ approved: string[]; notApproved: string[] }> {
  await currentMap(tx, project)
  const approved: string[] = []
  const notApproved: string[] = []
  for (const row of await readEntries(tx, project.id)) {
    if (!row.inPackage || row.removed) continue
    const { kind, content } = row.entry
    ;((await isApprovedHere(row)) ? approved : notApproved).push(fileOf(kind, content.id))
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
