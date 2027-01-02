/**
 * What a file says about itself when words of a model stand in it (docs/agents/written-by-ai.md), with the real tables, objects and programs: the same data
 * make no second version, a PDF says it too, and a file that somebody has changed since is found again by its mark.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readMark } from '@nexgile/agent-spec/ai-mark'
import { createPrinter } from '../../documents/index.ts'
import { FileParts } from '../../files/index.ts'
import { flow } from '../../interpreter/__tests__/made-up.ts'
import { KEYS, RunsWorld } from '../../runs/__tests__/world.ts'
import { type AreaFilesFilter, countAreaFiles, type FileRow, listAreaFiles, sha256 } from '../../store/index.ts'
import { type FileToWrite, type FileWritten, StoredWrittenFiles, type WrittenBy } from '../index.ts'

setDefaultTimeout(60_000)
const area = 'finance'
let w: RunsWorld
beforeAll(async () => void (w = await RunsWorld.open()))
afterAll(() => w?.drop())

const files = () => new StoredWrittenFiles({ store: w.t.store, keys: KEYS, clock: w.clock, files: w.files, isOn: () => true, office: null, printer: createPrinter(null) })
const bytesOf = async (file: FileRow): Promise<Uint8Array> => (await new FileParts({ objects: w.t.store.objects, keys: KEYS }).whole(area, file))!
const EMPTY = flow('- { id: end, title: End, kind: end, result: over }')
/** A case of its own, and who writes in it. */
async function newCase(): Promise<(requestKey: string) => WrittenBy> {
  const runId = await w.start(EMPTY)
  await w.over(runId)
  const { caseId } = await w.row(runId)
  return (requestKey) => ({ scope: { areaId: area, runId, caseId, releaseDigest: 'd'.repeat(64) }, by: { kind: 'agent', id: 'writer' }, step: 'write', requestKey })
}
const letter = (text: string, more: Partial<FileToWrite> = {}): FileToWrite => ({
  name: 'Letter', as: 'docx', template: null, words: 'part', order: { source: { way: 'content', as: 'docx', text: '{{text}}' }, data: { text }, type: { kind: 'object', fields: { text: { type: { kind: 'text' } } } }, timeZone: 'UTC' }, ...more,
})
const written = async (one: Promise<unknown>): Promise<FileWritten & { bytes: Uint8Array }> => {
  const file = (await one) as FileWritten & { bytes: Uint8Array }
  expect(file).toMatchObject({ kind: 'written' })
  return file
}

test('the mark is in the bytes and in the list, the same for each version, and the same words make no second one', async () => {
  const [by, elsewhere] = [await newCase(), await newCase()]
  const first = await written(files().write(by('a'), letter('One')))
  const again = await written(files().write(by('b'), letter('One')))
  const second = await written(files().write(by('c'), letter('Two')))
  expect([again.file.id, second.file.version]).toEqual([first.file.id, 2])
  expect(first.file.aiMark).toMatchObject({ share: 'part' })
  expect(second.file.aiMark).toEqual(first.file.aiMark)
  for (const { file } of [first, second]) expect(readMark(await bytesOf(file))).toEqual(file.aiMark)
  // another case has another number, and nothing of the case stands in it
  const other = await written(files().write(elsewhere('a'), letter('One')))
  expect(other.file.aiMark!.file).not.toBe(first.file.aiMark!.file)
  expect(first.file.aiMark!.file).toMatch(/^file-[0-9a-f-]{36}$/)
  const plain = await written(files().write(by('p'), letter('Plain', { name: 'Plain', words: undefined })))
  expect([plain.file.aiMark, readMark(plain.bytes)]).toEqual([null, null])
})

test('a PDF says it as the file that it was made of, and a text has no place for it', async () => {
  const by = await newCase()
  const one = await written(files().write(by('a'), letter('One')))
  const pdf = await written(files().print(by('a'), { file: one.file, bytes: one.bytes, isTrial: false }))
  expect(pdf.file.aiMark).toMatchObject({ share: 'part' })
  expect(pdf.file.aiMark!.file).not.toBe(one.file.aiMark!.file)
  const bytes = await bytesOf(pdf.file)
  expect([readMark(bytes), sha256(bytes)]).toEqual([pdf.file.aiMark, pdf.file.digest!])
  const plain = await written(files().write(by('b'), letter('Plain', { name: 'Plain', words: undefined })))
  expect((await written(files().print(by('b'), { file: plain.file, bytes: plain.bytes, isTrial: false }))).file.aiMark).toBeNull()
  const text = await written(files().write(by('c'), letter('One', { as: 'md', order: { ...letter('One').order, source: { way: 'content', as: 'md', text: '{{text}}' } } })))
  expect(text.file.aiMark).toBeNull()
})

test('somebody has a file in their hand: it is found by its bytes, and by its mark after it was changed', async () => {
  const by = await newCase()
  const first = await written(files().write(by('a'), letter('One')))
  const second = await written(files().write(by('b'), letter('Two')))
  const find = (filter: AreaFilesFilter, areaId = area) => w.t.store.inArea(areaId, async (tx) => {
    const files = await listAreaFiles(tx, filter)
    expect(await countAreaFiles(tx, filter)).toMatchObject({ files: files.length })
    return files.map(({ id }) => id)
  })
  expect(await find({ digest: first.file.digest! })).toEqual([first.file.id])
  expect((await find({ mark: first.file.aiMark!.file })).sort()).toEqual([first.file.id, second.file.id].sort())
  expect(await find({ digest: 'f'.repeat(64) })).toEqual([])
  expect(await find({ mark: 'nexgile-file:nobody' })).toEqual([])
  expect(await find({ digest: first.file.digest!, origin: 'came' })).toEqual([])
})
