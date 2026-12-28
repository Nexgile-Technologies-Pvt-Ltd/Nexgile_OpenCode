/** Files that somebody has handed in to begin a run with, for tests of the routes. */
import { type KeptPage, type OwnerOfFile, type PageForm, type PageReader, ReadPages } from '@nexgile/agent-runtime/recognition'
import { type FileRow, getFile } from '@nexgile/agent-runtime/store'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import type { Program } from '../program.ts'
import type { TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'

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

const active = new WeakSet<Program>()
/** One with which a run has begun. */
export const fileOfRun = async (program: Program): Promise<string> => (await runWith(program, await handedIn(program))).file

/** A run that has begun with this file. */
export async function runWith(program: Program, { id }: Pick<FileRow, 'id'>): Promise<{ file: string; run: string }> {
  if (!active.has(program)) {
    active.add(program)
    const releaseId = await installedRelease(program, { files: packageOf(workflow({ id: 'letters', more: '    letter: { type: string, format: file }\n' }), 'letters') })
    const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
    if (result.kind === 'refused') throw new Error(result.message)
  }
  const result = await program.runtime.starts.start({ areaId: 'finance', workflow: 'letters', input: { order: crypto.randomUUID(), letter: id }, by: { kind: 'api', id: SOMEBODY.id } })
  if (result.kind === 'refused') throw new Error(result.message)
  return { file: id, run: result.runId }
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

/** A small picture. */
export const photo = (): Promise<Uint8Array> => new Bun.Image(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')).resize(10, 14, { fit: 'fill' }).png().bytes()

/** As if a program had read these lines in the picture of a file. */
export const readIn = (program: Program, { file, run: runId, caseId }: { file: string; run: string; caseId: string }, lines: readonly string[]): Promise<void> =>
  readBy(program, { areaId: 'finance', runId, caseId }, { id: file, form: 'picture', bytes: new Uint8Array(1) }, [1], { read: async () => ({ ok: true, read: { ...pageWith(lines), isBlank: lines.length === 0 } }) })

/** The pages of a file that this reader finds are kept with the case, as after a step of an agent. */
export async function readBy(program: Program, owner: OwnerOfFile, file: { id: string; form: PageForm; bytes: Uint8Array }, pages: readonly number[], reader: PageReader): Promise<void> {
  const { store, clock, settings } = program.runtime
  await new ReadPages({ store, clock, keys: settings.encryptionKeys, languagesOf: () => ({ codes: ['eng', 'deu'], folder: null }), reader }).read(owner, file, pages)
}
