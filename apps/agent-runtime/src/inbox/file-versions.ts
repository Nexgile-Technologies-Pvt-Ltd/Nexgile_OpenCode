/** A file that the Runtime has written (FIL-4), for whoever may open it (`given-file.ts`): its versions, its lines, what is different between two of them, and who still has to say yes to it. */
import { allOf } from '@nexgile/agent-runtime/own-process'
import { readerTypeOf, WHY_UNREADABLE } from '@nexgile/agent-runtime/documents'
import { type FileRow, listAsksForFiles, listPrintsOf, listWritten } from '@nexgile/agent-runtime/store'
import { compareLines } from '@nexgile/agent-runtime/written-files'
import { readableJson } from '@nexgile/agent-spec/json-text'
import { z } from 'zod'
import type { Caller } from '../http/caller.ts'
import { HttpError } from '../http/errors.ts'
import { Id, Time } from '../http/fields.ts'
import type { Runtime } from '../runtime.ts'
import { lookedInto } from './file-pages.ts'
import { kindOfText } from './file-text.ts'
import { type Found, givenFile } from './given-file.ts'

/** As many as a person reads before they save the file. */
const LOOK = { lines: 2_000, letters: 200_000 }
/** Of each version, so that two long lists are compared too. */
const COMPARED = { lines: 20_000, letters: 2_000_000 }
const DIFFERENT = { around: 2, most: { changes: 200, lines: 100 } }
/** Older ones are behind them, and nobody compares with one of them. */
const MOST_VERSIONS = 100

export const VersionsView = z.object({
  /** The newest first, at most 100. Empty: the Runtime has not written this file, so it has no versions. */
  versions: z.array(z.object({ id: Id, version: z.int(), size: z.int(), addedAt: Time, run: Id })),
  /** The approvals that somebody still has to give and that name this file, or a PDF that was made of it. */
  asked: z.array(z.object({ approval: Id, role: z.string() })),
})

/** A version that this caller may not open is left out, as everywhere. */
export async function versionsOf(runtime: Runtime, area: string, caller: Caller, found: Found): Promise<z.input<typeof VersionsView>> {
  if (found.kind === 'answer' || found.file.caseId === null) return { versions: [], asked: [] }
  const { id, caseId, name, version } = found.file
  const { all, asked } = await runtime.store.inArea(area, async (tx) => ({
    all: version === null ? [] : await listWritten(tx, { caseId, name }),
    asked: await listAsksForFiles(tx, { caseId, files: [id, ...(version === null ? [] : (await listPrintsOf(tx, id)).map((print) => print.id))] }),
  }), 'files.versions')
  const open: FileRow[] = []
  for (const one of all.reverse()) {
    if (open.length === MOST_VERSIONS) break
    if (one.state === 'ready' && (one.id === id || (await givenFile(runtime, area, caller, one.id)))) open.push(one)
  }
  return {
    versions: open.map((one) => ({ id: one.id, version: one.version!, size: one.size, addedAt: one.addedAt, run: one.runId! })),
    asked: [...new Map(asked.map(({ id: approval, role }) => [approval, { approval, role }])).values()],
  }
}

export const LinesView = z.object({
  /** As a person reads them: a paragraph, a heading, a row of a table with its cells. */
  lines: z.array(z.string()),
  /** False: there are more of them in the file. */
  isWhole: z.boolean(),
})

export async function linesOf(runtime: Runtime, area: string, found: Found, most: { lines: number; letters: number }, signal: AbortSignal): Promise<z.input<typeof LinesView>> {
  const { file } = found
  const type = found.kind === 'start' && found.file.told !== null ? 'text/plain' : readerTypeOf(file)
  if (type === null) throw new HttpError('not_found', 'This file has no text that somebody could read here.', { reason: 'not_readable' })
  const isJson = type === 'text/plain' && kindOfText(file) === 'json'
  const { isBegin, ...read } = await lookedInto(runtime, area, found, type.startsWith('text/'), async (bytes, isWhole) => {
    const inOneLine = isJson ? oneLine(await allOf(bytes), most.letters) : null
    return { isBegin: !isWhole, ...(inOneLine ? { ok: true as const, ...inOneLine } : await runtime.files.documents.lines(type, bytes, most, signal)) }
  })
  if (!read.ok) throw new HttpError('not_found', `The text cannot be shown. ${WHY_UNREADABLE[read.why]}`, { reason: 'not_readable' })
  return { lines: read.lines, isWhole: read.isWhole && !isBegin }
}
/** JSON without any line, as a program likes it: as if each field stood in a line of its own. Null: it has lines. */
function oneLine(bytes: Uint8Array, letters: number): z.input<typeof LinesView> | null {
  const end = bytes.indexOf(10)
  if (end !== -1 && end < bytes.length - 1) return null
  const isWhole = bytes.length <= letters
  return { lines: readableJson(new TextDecoder().decode(isWhole ? bytes : bytes.subarray(0, letters))).split('\n'), isWhole }
}
export const lookOf = (runtime: Runtime, area: string, found: Found, signal: AbortSignal): Promise<z.input<typeof LinesView>> => linesOf(runtime, area, found, LOOK, signal)

const Lines = z.array(z.string())
export const ComparisonView = z.object({
  /** The older one of the two. */
  before: z.object({ id: Id, version: z.int() }),
  after: z.object({ id: Id, version: z.int() }),
  /** How many places are different. None: the two say the same, and only their look or a picture can be different. */
  changes: z.int(),
  parts: z.array(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('same'), lines: Lines }),
    /** So many more lines that are the same. */
    z.object({ kind: z.literal('left_out'), count: z.int() }),
    /** `leftOut`: so many more lines on both sides belong to this difference. */
    z.object({ kind: z.literal('changed'), before: Lines, after: Lines, leftOut: z.int() }),
  ])),
  /** So many more differences are not in `parts`. */
  more: z.int(),
  /** The two have so little in common that no difference is shown. */
  isOther: z.boolean(),
  /** False: one of the two is so long that only its beginning was compared. */
  isWhole: z.boolean(),
})

export async function comparisonOf(runtime: Runtime, area: string, one: Found, other: Found, signal: AbortSignal): Promise<z.input<typeof ComparisonView>> {
  const [a, b] = [versionIn(one), versionIn(other)]
  if (!a || !b || a.caseId !== b.caseId || a.name !== b.name) throw new HttpError('bad_request', 'Two versions of one file can be compared: files that were written with the same name in the same case.', { reason: 'other_file' })
  const isInOrder = a.version <= b.version
  const [first, second] = await Promise.all([one, other].map((found) => linesOf(runtime, area, found, COMPARED, signal)))
  const [was, is] = isInOrder ? [first!, second!] : [second!, first!]
  const [before, after] = (isInOrder ? [a, b] : [b, a]).map(({ id, version }) => ({ id, version }))
  return { ...compareLines(was.lines, is.lines, DIFFERENT), before: before!, after: after!, isWhole: was.isWhole && is.isWhole }
}
const versionIn = ({ kind, file }: Found) => (kind === 'start' && file.version !== null ? { id: file.id, version: file.version, caseId: file.caseId, name: file.name } : null)
