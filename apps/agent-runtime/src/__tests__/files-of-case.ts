/** A case with files for the browser tests: what came in, what was read in it, and what an agent has given. */
import type { JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { createDocumentReader } from '@nexgile/agent-runtime/documents'
import { containerOf, createPageReader, formOfFile, type KeptPiece, type PageAnswer, type PageReader, type PiecesAnswer } from '@nexgile/agent-runtime/recognition'
import { addAttempt, endAttempt, giveFilesToRun, markAttemptSent } from '@nexgile/agent-runtime/store'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { allOf } from '@nexgile/agent-runtime/own-process'
import { zipFile } from '@nexgile/file-readers/testing/archive-file'
import { filledPdf } from '@nexgile/file-readers/testing/filled-pdf'
import { emlFile, savedByOutlook } from '@nexgile/file-readers/testing/message-file'
import type { PieceKind } from '@nexgile/text-recognition/pieces/piece'
import { testPageWithEverything } from '@nexgile/text-recognition/pieces/test-pages/pages'
import { showDots } from '@nexgile/text-recognition'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import type { Program } from '../program.ts'
import { draftIn, drawIn, type Drawing, findOnPage, handIn, pageWith, photo, readBy, writeIn, type Writing } from './handed-in.ts'
import { openRun } from './inbox-things.ts'
import { installedRelease } from './installed-release.ts'
import { addEvents, scopeOf } from './recorded-run.ts'

export interface FileOfCase {
  name: string
  /** Its bytes. Without them, it is a small picture. */
  base64?: string
  /** An archive with these files. */
  zip?: Array<{ name: string; base64: string; hasPassword?: boolean }>
  /** A tender of one page as a PDF with these files attached to it. */
  attached?: Array<{ name: string; base64: string }>
  /** An email with this page; with the name of a `.msg` as Outlook saves it. Each picture stands in it where the page says `cid:` and its name. */
  email?: { subject: string; html: string; pictures: Array<{ name: string; base64: string }> }
  /** Three pages as a PDF: the second is the picture of a delivery note with one thing of every kind on it (`testPageWithEverything`). */
  isDrawn?: true
  /** A PDF file with these lines on its pages. */
  lines?: string[][]
  /** Each of these pages is a document of its own, and an action of the run took its values out of it. */
  booked?: number[]
  /** What was read on each page, as `pageWith` has it. `real`: the program of the Runtime reads them, which takes a few seconds. Without it, nobody has read it. */
  pages?: string[][] | { real: number[] }
  /** What a reader found on these pages beside their words (BLD-4), or why it has found nothing. */
  everything?: Record<number, FoundThere>
  /** What the record says that an agent got of it (FIL-3). Without it, no agent has got it yet. */
  read?: Pick<Extract<RunEvent, { type: 'file.read'; v: 2 }>, 'why' | 'holds' | 'noticed'>
}

/** `drawn`: what truly stands on the delivery note, each as sure as `sure` says it by its kind. */
export type FoundThere =
  | { pieces: 'drawn' | KeptPiece[]; sure?: Partial<Record<PieceKind, number>>; lacks?: PieceKind[]; costUsd?: string; by?: string; model?: string }
  | { why: Extract<PiecesAnswer, { kind: 'failed' }>['why']; by?: string; model?: string }
export function answerOf(there: FoundThere): PiecesAnswer {
  if ('why' in there) return { kind: 'failed', why: there.why, message: 'made up' }
  const { picture, angle, pieces } = testPageWithEverything()
  const drawn = pieces.map((piece) => ({ ...piece, certainty: there.sure?.[piece.kind] ?? piece.certainty }))
  return { kind: 'read', costUsd: there.costUsd ?? null, found: { width: picture.width, height: picture.height, angle, pieces: there.pieces === 'drawn' ? drawn : there.pieces, ...(there.lacks && { lacks: there.lacks }) } }
}
export async function deliveryNote(): Promise<Uint8Array> {
  const { width, height, data } = testPageWithEverything().picture
  const { bytes } = await showDots({ width, height, data, channels: 3 }, { mostSide: height, as: 'jpeg' })
  return pdfFile([{ lines: ['Dear all,', 'the note of the driver is on the next page.'] }, { photo: { jpeg: bytes, width, height } }, { lines: ['Page 3 of 3'] }])
}

const emailWith = ({ subject, html, pictures }: NonNullable<FileOfCase['email']>, make = emlFile): Uint8Array => make({
  subject, html, from: ['Mia Example', 'mia@northwind.test'], date: '2027-01-02T08:12:00Z',
  attachments: pictures.map(({ name, base64 }) => ({ name, type: name.endsWith('.png') ? 'image/png' : 'image/jpeg', bytes: Buffer.from(base64, 'base64'), inline: name })),
})

/** As a scanner writes it: each page is a picture, here always the same delivery note. */
export async function longScan(pages: number): Promise<Uint8Array> {
  const photo = { jpeg: await madeUpPicture('delivery-note.jpg').bytes(), width: 1800, height: 2400, isGrey: true }
  return pdfFile(Array.from({ length: pages }, () => ({ photo })))
}

export interface FilesOfCaseOptions {
  area: string
  caseKey?: string
  files: FileOfCase[]
  /** What the agent of the step "Read the letter" has given. */
  gives?: JsonObject
  /** What the run has written after that (`writeIn`), or had drawn (`drawIn`): with the same name, it is the next version. */
  writes?: Array<({ content: string; /** These fields of `data` get a file, counted from 0 among all of them. */ fills?: Record<string, number> } & Omit<Writing, 'area'>) | { draws: Drawing } | { /** It does not fit its shape, and only somebody who looks sees what came (BLD-5). */ unfit: Omit<Writing, 'area'> & Required<Pick<Writing, 'source'>> }>
  /** What the systems said after that about where files are now, `file` counted from 0 among all of them, and what was taken away there (FIL-5). */
  went?: Array<{ file: number; is: Partial<Placed> & Pick<Placed, 'connection' | 'kind' | 'there'> } | { gone: Pick<Placed, 'connection' | 'kind' | 'there'> }>
}
type Placed = Extract<RunEvent, { type: 'file.placed' }>

const real = createPageReader()
const wasRead = new Map<string, Promise<PageAnswer>>()
/** The same photo is read once for all tests. */
const reader: PageReader = {
  async read(given, order) {
    const bytes = await allOf(given)
    const key = `${Bun.hash(bytes)} ${JSON.stringify(order)}`
    const answer = wasRead.get(key) ?? real.read(bytes, order)
    wasRead.set(key, answer)
    return answer
  },
}

/** As the gateway keeps it in the ledger when an action took its values out of one document of a scan. */
async function bookedFrom({ runtime }: Program, { area, ...run }: { area: string; runId: string; caseId: string }, papers: { file: string; all: Array<{ from: number; to: number }>; used: Array<{ from: number; to: number }> }): Promise<void> {
  const [id, at] = [crypto.randomUUID(), runtime.clock.now()]
  await runtime.store.inArea(area, async (tx) => {
    await addAttempt(tx, { ...run, id, releaseDigest: 'd', requestKey: id, action: 'book-invoice', key: id, keyFields: [], input: { inline: {} }, inputDigest: 'd', keyIsSent: true, note: { papers } as JsonObject, at })
    await markAttemptSent(tx, id, { at, answerBy: at, lateMs: 0 })
    await endAttempt(tx, { id, runId: run.runId }, { state: 'done', settledBy: 'answer', at, output: { inline: {} }, lookAt: null })
  }, 'test')
}

/** The run goes on until a test ends it. Its files stand in the order in which they are given here, and after them those that it has written. */
export async function filesOfCase(program: Program, { area, caseKey, files, gives, writes = [], went = [] }: FilesOfCaseOptions): Promise<{ run: string; files: string[] }> {
  const startedBy = { kind: 'person' as const, id: 'person-1' }
  const release = { id: await installedRelease(program, {}, area), package: 'refund' }
  const run = await openRun(program, { area, startedBy, release, ...(caseKey !== undefined && { caseKey }) })
  const { caseId } = await scopeOf(program, run, area)
  const ids: string[] = []
  const names = new Map<string, string>()
  for (const [index, { name, base64, zip, attached, email, isDrawn, lines, booked = [], pages, everything = {}, read }] of files.entries()) {
    const bytes = isDrawn ? await deliveryNote() : email ? emailWith(email, name.endsWith('.msg') ? savedByOutlook : emlFile) : lines ? pdfFile(lines.map((page) => ({ lines: page }))) : attached ? filledPdf([{ words: [[72, 760, 'Tender for a bridge']] }], attached.map(({ base64, ...file }) => ({ ...file, content: Buffer.from(base64, 'base64') }))) : zip ? zipFile(zip.map(({ base64, ...file }) => ({ ...file, bytes: Buffer.from(base64, 'base64') }))) : base64 === undefined ? await photo() : Buffer.from(base64, 'base64')
    const file = await handIn(program, name, bytes, { id: startedBy.id, headers: {} }, true, area)
    await program.runtime.store.inArea(area, (tx) => giveFilesToRun(tx, [{ id: file.id, field: `papers.${index + 1}` }], { runId: run, caseId }), 'test')
    ids.push(file.id)
    names.set(file.id, name)
    if (read) await program.runtime.record.append({ scope: await scopeOf(program, run, area), eventKey: `file.read:${file.id}`, actor: { kind: 'system' }, event: { type: 'file.read', v: 2, file: file.id, ...read, recognised: null } })
    for (const page of booked) await bookedFrom(program, { runId: run, caseId, area }, { file: file.id, all: lines!.map((_, at) => ({ from: at + 1, to: at + 1 })), used: [{ from: page, to: page }] })
    if (pages === undefined) continue
    const [form, container] = [formOfFile(file), containerOf(file)]
    if (form === null && container === null) throw new Error(`Nobody can read pages of ${name}.`)
    const given = { id: file.id, bytes, ...(form === null ? { papers: await createDocumentReader().papers(container!, bytes) } : { form }) }
    const owner = { areaId: area, runId: run, caseId }
    if (Array.isArray(pages)) for (const [at, lines] of pages.entries()) await readBy(program, owner, given, [at + 1], { read: async () => ({ ok: true, read: { ...pageWith(lines), isBlank: lines.length === 0 } }) })
    else await readBy(program, owner, given, pages.real, reader)
    for (const [page, there] of Object.entries(everything)) await findOnPage(program, owner, given, Number(page), { says: answerOf(there), ...(there.by && { by: there.by }), ...(there.model && { model: there.model }) })
  }
  if (gives) {
    const step = 'read-letter'
    await addEvents(program, await scopeOf(program, run, area), [
      { type: 'step.started', v: 1, step, kind: 'agent' },
      { type: 'step.finished', v: 1, step, result: 'done', output: gives, problem: null, observationIds: [] },
    ] satisfies RunEvent[])
  }
  for (const one of writes) {
    if ('unfit' in one) {
      const made = await draftIn(program, run, { area, ...one.unfit })
      ids.push(made.file)
      await addEvents(program, await scopeOf(program, run, area), [{ type: 'file.not_written', v: 1, step: 'write', ...made }])
      continue
    }
    const filled = 'fills' in one && one.fills ? { data: { ...one.data, ...Object.fromEntries(Object.entries(one.fills).map(([field, at]) => [field, ids[at]!])) } } : {}
    const made = 'draws' in one ? await drawIn(program, run, area, one.draws) : [await writeIn(program, run, one.content, { area, ...one, ...filled })]
    for (const { id, name } of made) {
      ids.push(id)
      names.set(id, name)
    }
  }
  await addEvents(program, await scopeOf(program, run, area), went.map((one, at): RunEvent => {
    const about = { v: 1 as const, requestKey: `put/${at}` }
    if ('gone' in one) return { type: 'file.taken_away', ...about, ...one.gone }
    const file = ids[one.file]!
    return { type: 'file.placed', ...about, file, folder: null, table: null, record: null, name: names.get(file)!, address: null, isNew: true, ...one.is }
  }))
  return { run, files: ids }
}
