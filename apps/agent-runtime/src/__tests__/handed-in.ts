/** Files that somebody has handed in to begin a run with, for tests of the routes. */
import { type GivenPages, type KeptPage, type OwnerOfFile, type PageReader, PagePieces, type PiecesAnswer, ReadPages } from '@nexgile/agent-runtime/recognition'
import { type FileRow, getFile, getRelease, getRun } from '@nexgile/agent-runtime/store'
import { StoredCaseFiles, StoredFilesToSend } from '@nexgile/agent-runtime/people'
import { type FileToWrite, StoredWrittenFiles } from '@nexgile/agent-runtime/written-files'
import type { JsonObject, RunEvent } from '@nexgile/agent-runtime/contracts'
import { eventOfFile } from '@nexgile/agent-runtime/files'
import { DOTS, madeUpDrawing, markPicture, type PictureSize } from '@nexgile/agent-runtime/pictures'
import { pdfFile } from '@nexgile/agent-runtime/testing'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import type { TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { addEvents, scopeOf } from './recorded-run.ts'

/** A program that nobody has a key for. */
const SOMEBODY: TestCaller = { id: 'key-of-somebody', headers: { authorization: '' } }

/** `text` null: only its place is there, and none of its bytes. */
export const handedIn = (program: Program, by: TestCaller = SOMEBODY, text: string | null = 'Dear all'): Promise<FileRow> => handIn(program, 'letter.txt', new TextEncoder().encode(text ?? 'Dear all'), by, text !== null)

export async function handIn(program: Program, name: string, bytes: Uint8Array, by: Pick<TestCaller, 'id' | 'headers'> = SOMEBODY, isAllHere = true, areaId = 'finance'): Promise<FileRow> {
  const { files } = program.runtime
  const giver = { kind: 'authorization' in by.headers ? ('api' as const) : ('person' as const), id: by.id }
  const begun = await files.begin({ areaId, by: giver, name, size: bytes.length })
  if (begun.kind === 'refused') throw new Error(begun.message)
  if (!isAllHere) return begun.file
  const received = await files.receive({ areaId, id: begun.file.id, by: giver, from: 0, bytes: (async function* () { yield bytes })() })
  if (received.kind === 'refused') throw new Error(received.message)
  return files.whenLookedAt(areaId, received.file, 5_000)
}

/** The release that they begin with, installed once: whoever asks while it is being installed waits for the same one. Its name is no other package's: `letters` keeps values. */
const active = new WeakMap<Program, Promise<void>>()
async function activateLetters(program: Program): Promise<void> {
  const releaseId = await installedRelease(program, { files: packageOf(workflow({ id: 'letters', more: '    letter: { type: string, format: file }\n' }), 'handed-in-letters') })
  const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
}

/** One with which a run has begun. */
export const fileOfRun = async (program: Program): Promise<string> => (await runWith(program, await handedIn(program))).file

/** A run that has begun with this file. */
export async function runWith(program: Program, { id }: Pick<FileRow, 'id'>): Promise<{ file: string; run: string }> {
  if (!active.has(program)) active.set(program, activateLetters(program))
  await active.get(program)
  const result = await program.runtime.starts.start({ areaId: 'finance', workflow: 'letters', input: { order: crypto.randomUUID(), letter: id }, by: { kind: 'api', id: SOMEBODY.id } })
  if (result.kind === 'refused') throw new Error(result.message)
  return { file: id, run: result.runId }
}

/** Nobody works on the runs of this program, so a test that needs its first event writes it. */
export async function began(program: Program, { file, run }: { file: string; run: string }) {
  const { store } = program.runtime
  const { row, release, caseId } = await store.inArea('finance', async (tx) => {
    const row = (await getRun(tx, run))!
    return { row, release: (await getRelease(tx, row.releaseId))!, caseId: (await getFile(tx, file))!.caseId! }
  }, 'test')
  await addEvents(program, { areaId: 'finance', runId: run, caseId, releaseDigest: release.digest }, [{ type: 'run.started', v: 1, workflow: row.workflow, startedBy: row.startedBy, input: { letter: file } }])
  return { file, run }
}

export interface Writing {
  area?: string
  name?: string
  as?: FileToWrite['as']
  /** The agent that writes it with its tool. Without it, a step does. */
  agent?: string
  /** What stands in the text, or the rows of a table. */
  data?: JsonObject | JsonObject[]
  /** What the list of files says that it was filled into. */
  template?: string
  /** A PDF is made of it too, and that one is given back. */
  pdf?: boolean
  /** In another way than out of `content`. */
  source?: FileToWrite['order']['source']
  /** Words of a model stand in it. */
  words?: FileToWrite['words']
}

/** For an installation without the service for Office programs: no test needs such a program on its machine. */
const PRINTS = { print: async () => ({ ok: true as const, pdf: pdfFile([{ lines: ['Made of a file'] }]) }) }

/** A step of this run writes a file out of a text, or out of rows with `content` as the name of the sheet, as the engine has it done. Another text with the same name in the same case is the next version. */
export async function writeIn(program: Program, run: string, content: string, writing: Writing = {}): Promise<FileRow> {
  const written = await writeOrNot(program, run, content, writing)
  if ('misfits' in written) throw new Error(`It does not fit: ${JSON.stringify(written)}`)
  return written
}
/** The same for a value that does not fit its shape: what is there to look at in place of a file. */
export async function draftIn(program: Program, run: string, writing: Writing & Required<Pick<Writing, 'source'>>): Promise<{ file: string; name: string; misfits: number }> {
  const written = await writeOrNot(program, run, '', { as: 'json', ...writing })
  if (!('misfits' in written)) throw new Error('It fits.')
  return written
}
async function writeOrNot(program: Program, run: string, content: string, { area = 'finance', name = 'Letter', as = 'docx', agent, data = {}, template, pdf = false, source, words }: Writing) {
  const { store, files, clock, settings } = program.runtime
  const caseId = (await store.inArea(area, (tx) => getRun(tx, run), 'test'))!.caseId
  const writer = new StoredWrittenFiles({ store, keys: settings.encryptionKeys, clock, files, isOn: () => true, office: null, printer: settings.office ? files.printer : PRINTS, countPages: (bytes) => files.shower.count(bytes, 'pdf'), given: new StoredFilesToSend({ store, keys: settings.encryptionKeys, texts: new StoredCaseFiles({ store, keys: settings.encryptionKeys }), rulesFor: async () => 'nothing' }) })
  const by = { scope: { areaId: area, runId: run, caseId, releaseDigest: 'none' }, by: agent === undefined ? { kind: 'workflow' as const, id: 'letters' } : { kind: 'agent' as const, id: agent }, step: 'write' }
  const written = await writer.write(by, { name, as, template: template ?? null, ...(words && { words }), order: { source: source ?? (as === 'xlsx' || as === 'csv' ? { way: 'rows', as, name: content } : { way: 'content', as, text: content, name } as FileToWrite['order']['source']), data, type: { kind: 'unknown' }, timeZone: 'Europe/Berlin' } })
  if (written.kind === 'refused') {
    if (written.unfit) return written.unfit
    throw new Error(written.message)
  }
  if (!pdf) return written.file
  const printed = await writer.print(by, { file: written.file, bytes: written.bytes, isTrial: false })
  if (printed.kind === 'refused') throw new Error(printed.message)
  return printed.file
}

export interface Drawing {
  name: string
  /** What the model was told to draw. */
  words: string
  size?: PictureSize
  /** Of several, each has its number behind its name. */
  number?: number
  agent?: string
  model?: string
}

/** A model has made these pictures for an agent of this run, and the record says with which words, as after the tool of the agent (FIL-6). */
export async function drawIn(program: Program, run: string, area: string, { name, words, size = 'wide', number = 1, agent = 'illustrator', model = 'made-up-image-1' }: Drawing): Promise<FileRow[]> {
  const { store, files, clock, settings } = program.runtime
  const caseId = (await store.inArea(area, (tx) => getRun(tx, run), 'test'))!.caseId
  const writer = new StoredWrittenFiles({ store, keys: settings.encryptionKeys, clock, files, isOn: () => true, office: null, printer: files.printer, countPages: (bytes) => files.shower.count(bytes, 'pdf') })
  const by = { scope: { areaId: area, runId: run, caseId, releaseDigest: 'none' }, by: { kind: 'agent' as const, id: agent }, step: 'draw', requestKey: `draw/${Bun.randomUUIDv7()}` }
  const pictures = Array.from({ length: number }, (_, index) => markPicture(madeUpDrawing(DOTS[size].width, DOTS[size].height, `${words}\n${index}`), model)!)
  const kept = await writer.keepPictures(by, { name, pictures, wanted: number, by: { connection: 'drawing', model } })
  if (kept.kind === 'refused') throw new Error(kept.message)
  await addEvents(program, await scopeOf(program, run, area), kept.files.map(({ file }) => {
    const event = eventOfFile(file) as Extract<RunEvent, { type: 'file.written'; v: 2 }>
    return { ...event, drawn: { ...event.drawn!, words } }
  }))
  return kept.files.map(({ file }) => file)
}

/** `[640.00?] | EUR`: a bar begins a new cell, and a question mark says that a word is not sure. Every word has a place of its own. */
export const pageWith = (lines: readonly string[]): KeptPage => ({
  width: 1000, height: 1400, angle: -15, certainty: 90,
  lines: lines.map((line, y) => line.split(' | ').map((cell, column) => cell.split(' ').map((word, x) => ({ text: word.replace(/\?$/, ''), x: column * 400 + x * 100 + 50, y: y * 40 + 20, w: 90, h: 30, certainty: word.endsWith('?') ? 40 : 95, isSure: !word.endsWith('?') })))),
})

/** A photo with which a run has begun, and this was read in it. In an area without files (`features`), it belongs to no case, and nobody reads it. */
export async function photoOfRun(program: Program, lines: readonly string[] = ['Pumps | l2?']): Promise<{ file: string; run: string }> {
  const made = await runWith(program, await handIn(program, 'delivery note.png', await photo()))
  const row = await program.runtime.store.inArea('finance', (tx) => getFile(tx, made.file), 'test')
  if (row!.caseId !== null) await readIn(program, { ...made, caseId: row!.caseId }, lines)
  return made
}

/** The same, with one thing on the page that somebody wrote by hand (BLD-4). */
export async function noteOfRun(program: Program): Promise<{ file: string; run: string }> {
  const made = await photoOfRun(program)
  const row = await program.runtime.store.inArea('finance', (tx) => getFile(tx, made.file), 'test')
  if (row!.caseId === null) return made
  await findOnPage(program, { areaId: 'finance', runId: made.run, caseId: row!.caseId }, { id: made.file, form: 'picture', bytes: new Uint8Array(1) }, 1, {
    says: { kind: 'read', costUsd: null, found: { width: 1000, height: 1400, angle: 0, pieces: [{ kind: 'handwriting', text: 'two missing', certainty: 60, place: { x: 500, y: 300, w: 400, h: 60 } }] } },
  })
  return made
}

/** As if a reader had looked for everything on this page, whose words were read before. `by`: the role of a model, or the name of a service, in the settings of the area. */
export async function findOnPage(program: Program, owner: OwnerOfFile, file: GivenPages, page: number, { says, by = 'here', model = null }: { says: PiecesAnswer; by?: string; model?: string | null }): Promise<void> {
  const { store, clock, settings, record, files } = program.runtime
  const plan = { level: 'everything' as const, name: by, model, reader: { read: async () => says }, atOnce: 1, mostPages: 9, money: null }
  const pages = [...(await files.pages.kept(owner, file.id)).values()].filter((one) => one.page === page)
  await new PagePieces({ store, clock, record, keys: settings.encryptionKeys, planOf: async () => plan, isStopped: async () => false }).read(owner, file, pages)
}

/** A small picture. */
export const photo = (): Promise<Uint8Array> => new Bun.Image(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')).resize(10, 14, { fit: 'fill' }).png().bytes()

/** As if a program had read these lines in the picture of a file. */
export const readIn = (program: Program, { file, run: runId, caseId }: { file: string; run: string; caseId: string }, lines: readonly string[]): Promise<void> =>
  readBy(program, { areaId: 'finance', runId, caseId }, { id: file, form: 'picture', bytes: new Uint8Array(1) }, [1], { read: async () => ({ ok: true, read: { ...pageWith(lines), isBlank: lines.length === 0 } }) })

/** The pages of a file that this reader finds are kept with the case, as after a step of an agent. */
export async function readBy(program: Program, owner: OwnerOfFile, file: GivenPages, pages: readonly number[], reader: PageReader): Promise<void> {
  const { store, clock, settings } = program.runtime
  await new ReadPages({ store, clock, keys: settings.encryptionKeys, languagesOf: () => ({ codes: ['eng', 'deu'], folder: null }), reader }).read(owner, file, pages)
}
