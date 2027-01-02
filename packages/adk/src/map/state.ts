/**
 * The business map of a package on a disk (ADK-6): the files under `ontology/`, and beside them what a package has no place for.
 *
 * The files are the truth for what an entry says. `.nexgile-map.json` keeps what is open, what a machine found when a person had already
 * written something else, ids that stay taken, and the digest of each file as the machine wrote it. A file with another digest was touched
 * by a person, and is never written over.
 */
import {
  changeContent, contentText, EMPTY_MAP, entriesInFile, entryDigest, entryKey, fileEntryOf, keyOf, newEntry, removeEntry, ruleFileWith, withKnown, withState,
  type Actor, type BusinessMap, type EntryContent, type EntryInFile, type MapEntry, type OpenPoint,
} from '@nexgile/agent-ontology/entry'
import { ENTRY_KINDS, type EntryKind, type FileKind } from '@nexgile/agent-ontology'
import { bytesOfDraft, unreadableBecause, valueOfFile, type FileProblem, type PackageFiles } from '@nexgile/agent-spec/files'
import { filePath, partOfPath, type PartName, type Validity } from '@nexgile/agent-spec/schema'
import type { SignedApproval } from './approvals.ts'

export const MAP_FILE = '.nexgile-map.json'
const FORMAT = 'nexgile.agents-map/v1'

const PARTS = { object: 'objects', link: 'links', thing: 'things', word: 'words', number: 'numbers', example: 'examples', read: 'reads', rule: 'rules', action: 'actions', match: 'matches' } as const satisfies Record<FileKind, PartName>
const KINDS = new Map<PartName, FileKind>(Object.entries(PARTS).map(([kind, part]) => [part, kind as FileKind]))
/** The file in which an entry stands: that of its rule for a variant of a table. */
export function pathOf(kind: EntryKind, id: string): string {
  const entry = fileEntryOf({ kind, id })
  return filePath(PARTS[entry.kind], entry.id)
}
/** The key under which the digest of the entry's file is kept (`MapOnDisk.written`). */
export const writtenKeyOf = (kind: EntryKind, id: string): string => { const entry = fileEntryOf({ kind, id }); return entryKey(entry.kind, entry.id) }
/** The path of a file as `object/invoice`. Null: there is no entry in it. */
export function keyOfPath(path: string): string | null {
  const place = partOfPath(path)
  const kind = place && KINDS.get(place.part)
  return kind && place.id !== undefined ? entryKey(kind, place.id) : null
}
/** `object/invoice` as the path of its file. */
export const pathOfKey = (key: string): string => {
  const [kind = '', id = ''] = key.split('/')
  return pathOf(kind as EntryKind, id)
}

/** Whoever edited a file. Who that was, the history of Git knows. */
export const BY_HAND: Actor = { kind: 'person', id: 'person:by-hand', roles: [] }

/** What a person said once for all drafts of a source. */
export interface Said {
  owner?: string
  valid?: Validity
  /** For a database: the connection through which people may ask questions about its tables. */
  ask?: string
  /** By which clock a day begins in them. */
  time_zone?: string
}

export interface MapOnDisk {
  map: BusinessMap
  /** The digest of each file as this program wrote it, by the key of its entry. A rule and the variants of its table have one file, and it is there for the rule. */
  written: Record<string, string>
  said: Record<string, Said>
  /** The signatures under approvals, by the key of the entry. */
  approvals: Record<string, SignedApproval>
}
export const EMPTY_DISK: MapOnDisk = { map: EMPTY_MAP, written: {}, said: {}, approvals: {} }

/** Git on Windows gives files other ends of lines than they were written with. Nobody has touched them for that. */
const unixLines = (bytes: Uint8Array): Uint8Array => bytes.filter((byte, at) => !(byte === 13 && bytes[at + 1] === 10))
export const digestOf = async (bytes: Uint8Array): Promise<string> => `sha256:${[...new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(unixLines(bytes))))].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`
/** Whether two files are the same but for the ends of their lines. */
export function sameFile(a: Uint8Array, b: Uint8Array): boolean {
  const [one, other] = [unixLines(a), unixLines(b)]
  return one.length === other.length && one.every((byte, at) => byte === other[at])
}

/** The text of `.nexgile-map.json`, or null when it is none of ours. */
export function readMapFile(text: string | undefined): MapOnDisk | null {
  if (text === undefined) return EMPTY_DISK
  try {
    const { format, entries, removed, written, said, approvals = {} } = JSON.parse(text) as Record<string, unknown>
    const named = (kind: unknown, id: unknown) => (ENTRY_KINDS as readonly unknown[]).includes(kind) && typeof id === 'string'
    const isGroup = (value: unknown) => typeof value === 'object' && value !== null && !Array.isArray(value)
    if (format !== FORMAT || !isGroup(written) || !isGroup(said) || !isGroup(approvals) || !Array.isArray(entries) || !Array.isArray(removed)) return null
    if (!entries.every((entry) => named(entry?.kind, entry?.content?.id)) || !removed.every((entry) => named(entry?.kind, entry?.id))) return null
    return { map: { entries, removed } as BusinessMap, written: written as Record<string, string>, said: said as Record<string, Said>, approvals: approvals as MapOnDisk['approvals'] }
  } catch {
    return null
  }
}

/** In a fixed order and one field on a line, so that Git shows what changed and two people can join their work. */
export function mapFileText({ map, written, said, approvals }: MapOnDisk): string {
  const byKey = <T>(items: T[], key: (item: T) => string): T[] => [...items].sort((a, b) => (key(a) < key(b) ? -1 : 1))
  const inOrder = <T>(group: Record<string, T>): Record<string, T> => Object.fromEntries(byKey(Object.entries(group), ([key]) => key))
  return `${JSON.stringify({ format: FORMAT, said: inOrder(said), written: inOrder(written), ...(Object.keys(approvals).length > 0 ? { approvals: inOrder(approvals) } : {}), entries: byKey(map.entries, keyOf), removed: byKey(map.removed, ({ kind, id }) => `${kind}/${id}`) }, null, 1)}\n`
}

type Joined = { ok: true; disk: MapOnDisk } | { ok: false; problems: FileProblem[] }

/** Joins the files as they are now with what was known about them: what a person changed, added and took out. */
export async function joinFiles(files: PackageFiles, known: MapOnDisk, at: string): Promise<Joined> {
  const problems: FileProblem[] = []
  const before = new Map(known.map.entries.map((entry) => [keyOf(entry), entry]))
  const inFiles = Map.groupBy(known.map.entries, ({ kind, content }) => writtenKeyOf(kind, content.id))
  const entries: MapEntry[] = []
  const written: Record<string, string> = {}
  const there = new Set<string>()
  for (const [path, bytes] of files) {
    const place = partOfPath(path)
    const kind = place && KINDS.get(place.part)
    if (!kind || place.id === undefined) continue
    const key = `${kind}/${place.id}`
    const here = inFiles.get(key) ?? []
    const digest = await digestOf(bytes)
    if (here.some((entry) => keyOf(entry) === key) && known.written[key] === digest) {
      for (const entry of here) { entries.push(entry); there.add(keyOf(entry)) }
      written[key] = digest
      continue
    }
    there.add(key)
    const read = unreadableBecause(path, bytes)
    const value = read.length === 0 ? valueOfFile(path, bytes) : undefined
    const wrong = read.length > 0 ? read : problemsOf(path, place.id, value)
    if (wrong.length > 0) problems.push(...wrong)
    else {
      for (const one of entriesInFile(kind, value as Record<string, unknown> & EntryContent)) {
        const name = entryKey(one.kind, one.content.id)
        there.add(name)
        entries.push(await byHand(before.get(name), one, at))
      }
    }
  }
  if (problems.length > 0) return { ok: false, problems }
  // an id that somebody uses again is no longer taken
  let map: BusinessMap = { entries: [...entries, ...known.map.entries.filter((entry) => !there.has(keyOf(entry)))], removed: known.map.removed.filter(({ kind, id }) => !there.has(`${kind}/${id}`)) }
  for (const { kind, content } of known.map.entries) {
    if (there.has(`${kind}/${content.id}`)) continue
    const gone = removeEntry(map, kind, content.id, BY_HAND, at)
    if (gone.ok) map = gone.map
  }
  // a signature belongs to one approval. It goes when the approval is gone, and not when the entry is outdated: that can be taken back
  const isApproved = new Set(map.entries.filter((entry) => entry.approved).map(keyOf))
  const approvals = Object.fromEntries(Object.entries(known.approvals).filter(([key]) => isApproved.has(key)))
  return { ok: true, disk: { map, written, said: known.said, approvals } }
}

/** What keeps an entry out of the map. Fields that are missing do not: a draft may lack them. */
function problemsOf(path: string, id: string, value: unknown): FileProblem[] {
  const say = (field: string[], message: string): FileProblem[] => [{ file: path, path: field, code: 'wrong_value', message }]
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return say([], 'This file holds no entry with "id" and "title".')
  const { id: own, title, source } = value as Record<string, unknown>
  if (own !== id) return say(['id'], `The id has to be "${id}", as the name of the file.`)
  if (typeof title !== 'string') return say(['title'], 'Every entry has a title.')
  for (const one of Array.isArray(source) ? source : source === undefined ? [] : [source]) if (typeof one !== 'object' || one === null) return say(['source'], 'A source is a group with "kind" and "ref", or a list of them.')
  try {
    contentText(value as EntryContent)
    return []
  } catch (err) {
    return say([], (err as Error).message)
  }
}

/** An entry as a person wrote it into its file. */
async function byHand(entry: MapEntry | undefined, { kind, content, state, approved, ofMoney }: EntryInFile, at: string): Promise<MapEntry> {
  const changed = entry ? changeContent(entry, content, BY_HAND, at) : null
  const { ofMoney: _was, ...own } = changed?.ok ? changed.entry : newEntry(kind, content, BY_HAND, at)
  // a variant without an owner of its own belongs to whoever its rule belongs to now
  const mine: MapEntry = { ...own, ...(kind === 'variant' && { content }), ...(ofMoney && { ofMoney }), writtenBy: BY_HAND }
  // the person wrote what the source says now. When and how it was read is no difference
  const says = ({ source: _, ...rest }: EntryContent): string => contentText(rest as EntryContent)
  const proposals = mine.proposals?.filter((one) => says(withKnown(one.content, mine.content)) !== says(mine.content))
  const { proposals: _proposals, approved: _approved, outdated, ...rest } = mine
  const next = { ...rest, ...(proposals?.length ? { proposals } : {}) }
  const approval = approved as MapEntry['approved']
  // an approval holds for one content. After a change by hand the file still has the old one, and that is a draft
  const holds = typeof approval === 'object' && approval !== null && approval.digest === (await entryDigest(next))
  if (state === 'outdated') return { ...next, state, ...(holds ? { approved: approval } : {}), outdated: outdated ?? { at, by: BY_HAND, reason: 'Its file says that it is outdated.' } }
  return holds && state === 'approved' ? { ...next, state, approved: approval } : { ...next, state: state === 'tested' && entry?.state === 'tested' && changed?.ok && changed.entry === entry ? 'tested' : 'draft' }
}

/** What the file says about the state of this entry, whoever typed it. */
export function saysState(files: PackageFiles, { kind, content: { id } }: MapEntry): unknown {
  const entry = fileEntryOf({ kind, id })
  const path = pathOf(kind, id)
  const bytes = files.get(path)
  const value = bytes && valueOfFile(path, bytes)
  if (typeof value !== 'object' || value === null) return undefined
  return entriesInFile(entry.kind, value as Record<string, unknown> & EntryContent).find((one) => one.kind === kind && one.content.id === id)?.state
}

/** What the file of these entries says with them. Several are only of a rule: itself and its variants. `text`: the file as it is. Null: a variant without its rule. */
export function valueWith(files: PackageFiles, map: BusinessMap, entry: MapEntry): Record<string, unknown> | null {
  if (entry.kind !== 'rule' && entry.kind !== 'variant') return withState(entry)
  const path = pathOf(entry.kind, entry.content.id)
  const bytes = files.get(path)
  const read = bytes && valueOfFile(path, bytes)
  const known = new Map(map.entries.map((one) => [keyOf(one), one]))
  return ruleFileWith(typeof read === 'object' && read !== null ? (read as Record<string, unknown>) : null, [entry], (id) => known.get(entryKey('variant', id)))
}

const HEAD = '# Drafted by a machine. Nobody has approved it yet.'
const OPEN = '# Open, '
const WIDTH = 118

/** What is open as comments, where a person writes the answer. */
function comments(open: readonly OpenPoint[] | undefined): string {
  const wrapped = ({ risk, field, text, reason }: OpenPoint): string[] => {
    const words = `${OPEN}${risk} risk${field ? `, ${field}` : ''}: ${text}${reason ? ` (${reason})` : ''}`.replaceAll(/\s+/g, ' ').split(' ')
    const lines: string[] = ['']
    for (const word of words) {
      const line = lines.at(-1)!
      if (line === '') lines[lines.length - 1] = word
      else if (line.length + word.length + 1 <= WIDTH) lines[lines.length - 1] = `${line} ${word}`
      else lines.push(`#   ${word}`)
    }
    return lines
  }
  return `${[HEAD, ...(open ?? []).flatMap(wrapped)].join('\n')}\n`
}

/** Takes away what `comments` has written, and nothing that a person did. */
export function withoutComments(text: string): string {
  const lines = text.split('\n')
  if (lines[0]?.trimEnd() !== HEAD) return text
  let at = 1
  while (at < lines.length && (lines[at]!.startsWith(OPEN) || (lines[at]!.startsWith('#   ') && (at > 1)))) at++
  return lines.slice(at).join('\n')
}

/** The file of an entry that a machine drafted. */
export function draftBytes({ kind, content, open }: MapEntry): Uint8Array {
  const { source, owner, valid, ...said } = content
  const value = { ...said, state: 'draft', ...(source === undefined ? {} : { source }), ...(owner === undefined ? {} : { owner }), ...(valid === undefined ? {} : { valid }) }
  const body = bytesOfDraft(pathOf(kind, content.id), value)
  const head = new TextEncoder().encode(comments(open))
  const all = new Uint8Array(head.length + body.length)
  all.set(head)
  all.set(body, head.length)
  return all
}
