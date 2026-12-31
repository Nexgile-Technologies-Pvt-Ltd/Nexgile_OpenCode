/**
 * An archive, or an email with files, as one text (FIL-3): each file in it is read by its own reader, in a process that is not ours. One that brings
 * such a process down is named, and the others are read.
 */
import { type Cutting, MOST_CHARACTERS, MOST_PARTS, type Part, type Unreadable, unreadable } from '@nexgile/agent-spec/documents'
import { isOldOfficeType, isMessageType } from '@nexgile/file-readers/file-types'
import type { GivenBytes, OwnProcess } from '../../own-process/index.ts'
import type { FilesInside, InsideOrder, Listed } from './look-inside.ts'
import type { Paper } from './papers.ts'
import type { AboutFile, WholeFile } from './read-whole.ts'
import { type NoteCode, sentenceOf } from './said.ts'

/** After that, the files that nobody has read yet are left out. */
const MOST_MS = 180_000
/** So many sentences about single files an agent gets. */
const MOST_SAID = 60

const NOTHING: AboutFile = { holds: {}, noticed: [] }
const not = (why: Unreadable): WholeFile => ({ ...unreadable(why), about: NOTHING })

/** What of the archive is not read, by the reason. `why` null: the reason itself. */
const GROUPS: ReadonlyArray<{ code: NoteCode; why: Unreadable | null; of: ReadonlyArray<Unreadable | NonNullable<Listed['why']>> }> = [
  { code: 'files_password', why: 'password', of: ['password'] },
  { code: 'files_refused', why: null, of: ['archive_size', 'archive_depth', 'archive_names'] },
  { code: 'files_damaged', why: 'damaged', of: ['damaged'] },
  { code: 'files_left_out', why: 'too_much', of: ['too_large', 'too_deep', 'too_many', 'too_much'] },
  { code: 'files_other', why: 'other_file', of: ['other_way', 'other_file', 'other_kind', 'old_word', 'old_office'] },
  { code: 'files_empty', why: 'empty', of: ['empty'] },
]

const DAMAGED = GROUPS.find(({ code }) => code === 'files_damaged')!

/** What is in it. Null: the process could not say it. */
export async function filesInside(reader: OwnProcess, type: string, bytes: GivenBytes, signal?: AbortSignal): Promise<FilesInside | null> {
  const answer = await reader.run(bytes, { args: ['list', type], ...(signal && { signal }) })
  return answer.ok ? (JSON.parse(answer.said) as FilesInside) : null
}

/** Their papers, with the numbers that their pages have together. */
export function papersIn(type: string, files: readonly Listed[], scans: (index: number) => readonly number[] = () => []): Paper[] {
  let first = 1
  return files.flatMap(({ name, at, form, pages, why }, index) => {
    if (form === null || why !== null) return []
    const paper: Paper = { name, inside: { type, at }, form, first, count: pages, scans: form === 'picture' ? Array.from({ length: pages }, (_, page) => page + 1) : scans(index) }
    first += pages
    return [paper]
  })
}

/** `own`: what the file itself says, when it is an email. */
export async function readInside(reader: OwnProcess, type: string, bytes: GivenBytes, own: WholeFile | null, signal?: AbortSignal, cutting?: Cutting): Promise<WholeFile> {
  const list = await filesInside(reader, type, bytes, signal)
  if (list === null) return own ?? not('too_much')
  if ('refused' in list) return own && list.refused === 'damaged' ? own : not(list.refused)
  if (list.files.length === 0) return own ?? not('empty')
  const wanted = list.files.flatMap(({ why, reader: kind }, index) => (why === null && kind !== null ? [index] : []))
  const isOld = (index: number): boolean => isOldOfficeType(list.files[index]!.reader!)
  const reads = new Map<number, WholeFile>()
  const end = performance.now() + MOST_MS
  let most = MOST_CHARACTERS
  // those of old Office programs come last and by themselves: another program opens them, perhaps on another machine
  for (const group of [wanted.filter((index) => !isOld(index)), wanted.filter(isOld)]) {
    for (let next = 0; next < group.length; ) {
      if (performance.now() > end) break
      const rest = group.slice(next)
      const order: InsideOrder = { most, files: rest.map((index) => ({ at: list.files[index]!.at, reader: list.files[index]!.reader! })), ...(cutting && { cutting }) }
      const answer = await reader.run(bytes, { args: ['inside', type, JSON.stringify(order)], ...(signal && { signal }), startsOthers: isOld(rest[0]!) })
      // the last line of a process that was ended can be a piece of one
      const said = (answer.said ?? '').split('\n').slice(0, -1).map((line) => JSON.parse(line) as WholeFile)
      for (const [index, read] of said.entries()) reads.set(rest[index]!, read)
      most -= said.reduce((sum, read) => sum + lengthOf(read), 0)
      next += said.length
      // it was at work on this one when it ended, and had done nothing else
      if (said.length === 0) reads.set(rest[0]!, not(!answer.ok && answer.why === 'broken' ? 'damaged' : 'too_much')), next++
    }
  }
  return together(type, list.files, reads, own)
}

const lengthOf = (read: WholeFile): number => (read.kind === 'text' ? read.parts.reduce((sum, { text }) => sum + text.length, 0) : 0)

function together(type: string, listed: readonly Listed[], reads: ReadonlyMap<number, WholeFile>, own: WholeFile | null): WholeFile {
  const parts: Part[] = own?.kind === 'text' ? [...own.parts] : []
  const files = own ? [{ name: '', parts: parts.length }] : []
  const noticed = new Map<string, number>((own?.about.noticed ?? []).map(({ code, count }) => [code, count]))
  const said: string[] = []
  const unread = new Map<string, string[]>()
  for (const [index, { name, why, reader, form }] of listed.entries()) {
    const read = reads.get(index)
    for (const { code, count } of read?.about.noticed ?? []) noticed.set(code, (noticed.get(code) ?? 0) + count)
    if (read?.kind === 'text') {
      const kept = read.parts.slice(0, Math.max(0, MOST_PARTS - parts.length))
      parts.push(...kept.map(({ place, text }) => ({ place: place === '' ? name : `${name}, ${place}`, text })))
      files.push({ name, parts: kept.length })
      said.push(...read.notes.map((note) => `In ${quoted(name)}: ${note}`))
      if (kept.length < read.parts.length) said.push(`In ${quoted(name)}: only the first ${kept.length.toLocaleString('en-US')} parts were read. All files together have too many.`)
      continue
    }
    files.push({ name, parts: 0 })
    // a photo has no text of its own, and neither has a scan: who recognises text reads them
    if (why === null && form !== null && (reader === null || read?.why === 'scan')) continue
    const reason = why ?? (reader === null ? 'other_file' : (read?.why ?? 'too_much'))
    const { code } = GROUPS.find(({ of }) => (of as readonly string[]).includes(reason)) ?? DAMAGED
    unread.set(code, [...(unread.get(code) ?? []), name])
  }
  for (const [code, names] of unread) noticed.set(code, names.length)
  const papers = papersIn(type, listed, (index) => reads.get(index)?.scans?.pages ?? [])
  const about: AboutFile = { holds: { ...own?.about.holds, files: listed.length }, noticed: [...noticed].map(([code, count]) => ({ code: code as NoteCode, count })) }
  if (parts.length === 0 && papers.length === 0) {
    const group = GROUPS.find(({ code }) => unread.has(code))
    const refused = (listed.find(({ why }) => why !== null && group?.of.includes(why))?.why ?? 'empty') as Unreadable
    return { ...unreadable(group?.why ?? refused), about }
  }
  const notes = [
    `${isMessageType(type) ? `With the email came ${plural(listed.length, 'file')}` : `This is an archive with ${plural(listed.length, 'file')}`}. The place of each part begins with the name of the file in which it stands.`,
    ...GROUPS.flatMap(({ code }) => (unread.has(code) ? [sentenceOf({ code, count: unread.get(code)!.length, places: unread.get(code)! })] : [])),
    ...(own?.kind === 'text' ? own.notes : []),
    ...said.slice(0, MOST_SAID),
    ...(said.length > MOST_SAID ? [`There are ${said.length - MOST_SAID} more notes about single files, which are left out here.`] : []),
  ]
  return { kind: 'text', parts, notes, about, files, papers }
}

const plural = (count: number, one: string): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : `${one}s`}`
/** The names come from outside, and stay names. */
const quoted = (name: string): string => `"${name.length > 120 ? `…${name.slice(-120).toWellFormed()}` : name}"`
