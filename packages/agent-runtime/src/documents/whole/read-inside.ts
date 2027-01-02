/**
 * An archive, or an email or a PDF with files, as one text (FIL-3): each file in it is read by its own reader, in a process that is not ours. One that brings
 * such a process down is named, and the others are read.
 */
import { type Cutting, MOST_CHARACTERS, MOST_PARTS, type Part, type Unreadable, unreadable, WHY_UNREADABLE } from '@nexgile/agent-spec/documents'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { isOldOfficeType, isMessageType } from '@nexgile/file-readers/file-types'
import type { GivenBytes, OwnProcess } from '../../own-process/index.ts'
import { besideInside } from './beside.ts'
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

/** What is in it. Null: the process could not say it. `mostMs`: so long the pages of a PDF are looked at for files. */
export async function filesInside(reader: OwnProcess, type: string, bytes: GivenBytes, signal?: AbortSignal, mostMs?: number): Promise<FilesInside | null> {
  const answer = await reader.run(bytes, { args: ['list', type, ...(mostMs === undefined ? [] : [String(mostMs)])], ...(signal && { signal }) })
  return answer.ok ? (JSON.parse(answer.said) as FilesInside) : null
}

/**
 * Their papers, with the numbers that their pages have together. `own`: of a PDF with files, how many pages it has itself, which are the first ones, and
 * which of them are pictures.
 */
export function papersIn(type: string, files: readonly Listed[], scans: (index: number) => readonly number[] = () => [], own: { pages: number; scans: readonly number[] } = { pages: 0, scans: [] }): Paper[] {
  const papers: Array<{ index: number; paper: Paper }> = own.pages === 0 ? [] : [{ index: -1, paper: { name: '', inside: null, form: 'pdf', first: 1, count: own.pages, scans: own.scans } }]
  let first = own.pages + 1
  const pdfs = new Set(files.filter(({ form }) => form === 'pdf').map(({ at }) => at.join('.')))
  const isInPdf = (at: readonly number[]): boolean => at.some((_, step) => step > 0 && pdfs.has(at.slice(0, step).join('.')))
  // what was read on a page is kept under its number. Those of the others stay as they were before anybody looked for files in a PDF
  for (const isLater of [false, true]) {
    for (const [index, { name, at, form, pages, why }] of files.entries()) {
      if (form === null || why !== null || isInPdf(at) !== isLater) continue
      papers.push({ index, paper: { name, inside: { type, at }, form, first, count: pages, scans: form === 'picture' ? Array.from({ length: pages }, (_, page) => page + 1) : scans(index) } })
      first += pages
    }
  }
  return papers.sort((a, b) => a.index - b.index).map(({ paper }) => paper)
}

/** The email or the PDF alone, and that nobody has read so many of its files. */
function alone(own: WholeFile, count: number): WholeFile {
  if (count <= 0) return own
  const about: AboutFile = { ...own.about, noticed: [...own.about.noticed, { code: 'files_left_out', count }] }
  return own.kind === 'text' ? { ...own, about, notes: [sentenceOf({ code: 'files_left_out', count, places: [] }), ...own.notes] } : { ...own, about }
}

/** `own`: what the file itself says, when it is an email or a PDF. */
export async function readInside(reader: OwnProcess, type: string, bytes: GivenBytes, own: WholeFile | null, signal?: AbortSignal, cutting?: Cutting): Promise<WholeFile> {
  const list = await filesInside(reader, type, bytes, signal)
  const known = own?.about.holds.files ?? 0
  if (list === null) return own ? alone(own, known) : not('too_much')
  if ('refused' in list) return own ? alone(own, known) : not(list.refused)
  if (list.files.length === 0) return own ? alone(own, known) : not('empty')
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
  return together(type, list, reads, own)
}

const lengthOf = (read: WholeFile): number => (read.kind === 'text' ? read.parts.reduce((sum, { text }) => sum + text.length, 0) : 0)

function together(type: string, { files: listed, pages }: Extract<FilesInside, { files: Listed[] }>, reads: ReadonlyMap<number, WholeFile>, own: WholeFile | null): WholeFile {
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
  // whoever read the PDF has seen more than were found again, such as on the last pages of a very long one
  const lost = type === TYPES.pdf ? Math.max(0, (own?.about.holds.files ?? 0) - listed.filter(({ at }) => at.length === 1).length) : 0
  if (lost > 0) unread.set('files_left_out', unread.get('files_left_out') ?? [])
  const countOf = (code: NoteCode): number => unread.get(code)!.length + (code === 'files_left_out' ? lost : 0)
  for (const code of unread.keys()) noticed.set(code, countOf(code as NoteCode))
  const papers = papersIn(type, listed, (index) => reads.get(index)?.scans?.pages ?? [], { pages: pages ?? 0, scans: own?.scans?.pages ?? [] })
  const about: AboutFile = { holds: { ...own?.about.holds, files: listed.length + lost }, noticed: [...noticed].map(([code, count]) => ({ code: code as NoteCode, count })) }
  const beside = besideInside(own?.beside ?? [], listed.map(({ name }, index) => ({ name, beside: reads.get(index)?.beside ?? [] })))
  const isScan = own?.kind === 'unreadable' && own.why === 'scan'
  // a PDF without a word, and nothing could be read of its files either
  if (own?.kind === 'unreadable' && parts.length === 0 && !papers.some(({ scans }) => scans.length > 0)) return { ...unreadable(own.why), about, ...((own?.beside !== undefined || beside.length > 0) && { beside }) }
  if (parts.length === 0 && papers.length === 0) {
    const group = GROUPS.find(({ code }) => unread.has(code))
    const refused = (listed.find(({ why }) => why !== null && group?.of.includes(why))?.why ?? 'empty') as Unreadable
    return { ...unreadable(group?.why ?? refused), about, ...((own?.beside !== undefined || beside.length > 0) && { beside }) }
  }
  const notes = [
    `${saysWhat(type, listed.length + lost)}. ${type === TYPES.pdf ? 'The place of each part of such a file begins with the name of the file, and the other parts are those of the PDF' : 'The place of each part begins with the name of the file in which it stands'}.`,
    ...GROUPS.flatMap(({ code }) => (unread.has(code) ? [sentenceOf({ code, count: countOf(code), places: unread.get(code)! })] : [])),
    ...(own?.kind === 'unreadable' && !isScan ? [`Of the PDF itself, nothing is here. ${WHY_UNREADABLE[own.why]}`] : []),
    ...(own?.kind === 'text' ? own.notes : []),
    ...said.slice(0, MOST_SAID),
    ...(said.length > MOST_SAID ? [`There are ${said.length - MOST_SAID} more notes about single files, which are left out here.`] : []),
  ]
  return { kind: 'text', parts, notes, about, beside, files, papers }
}

/** `any.ts` knows the sentence by its begin. */
const saysWhat = (type: string, count: number): string =>
  isMessageType(type) ? `With the email came ${plural(count, 'file')}` : type === TYPES.pdf ? `Attached to this PDF ${count === 1 ? 'is' : 'are'} ${plural(count, 'file')}` : `This is an archive with ${plural(count, 'file')}`
const plural = (count: number, one: string): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : `${one}s`}`
/** The names come from outside, and stay names. */
const quoted = (name: string): string => `"${name.length > 120 ? `…${name.slice(-120).toWellFormed()}` : name}"`
