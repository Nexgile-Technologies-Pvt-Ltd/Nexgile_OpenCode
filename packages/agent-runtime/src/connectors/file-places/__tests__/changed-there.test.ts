/**
 * A system that does not keep a file as it came (FIL-5, #2026): SharePoint writes the fields of a library into Word, Excel and PowerPoint files. Of any
 * other file, another size means that something went wrong on the way.
 */
import { expect, test } from 'bun:test'
import type { SentFile } from '../../../contracts/index.ts'
import { type Keeper, NameTaken, type There } from '../keeper.ts'
import { changeFiles, findDone } from '../work.ts'
import { bytesOf, memory, sent, sha256 } from './things.ts'

const PLACE = { folder: ['Claims'] }
/** A folder in the memory. `adds`: so many bytes more has each file that comes, and with a minus so many fewer. */
function folder(adds: number, { isLost = false } = {}) {
  const there = new Map<string, { about: There; bytes: Uint8Array }>()
  const not = () => { throw new Error('nobody asks for this') }
  const keeper: Keeper = {
    system: 'the system "contracts"', names: { signs: /[/]/g, isTaken: () => false, most: 200, length: (name) => name.length }, allowsTwins: false,
    say: () => 'the folder "Claims"', list: async () => [...there.values()].map(({ about }) => about), called: async (_, name) => [...there.values()].flatMap(({ about }) => (about.name === name ? [about] : [])),
    one: not, open: not, folder: not, makeFolder: not, remove: not, labelOf: not,
    hasBytesOf: async ({ id }, file) => sha256(there.get(id)!.bytes) === file.digest,
    mayWriteInto: ({ name }) => name.endsWith('.docx'),
    send: async (_, name, file, inPlaceOf) => {
      if (there.has(name) && !inPlaceOf) throw new NameTaken()
      const parts: Uint8Array[] = []
      for await (const part of file.read()) parts.push(part)
      const whole = Buffer.concat(parts)
      const bytes = adds < 0 ? whole.subarray(0, adds) : Buffer.concat([whole, bytesOf(adds)])
      const about: There = { id: name, name, mediaType: null, size: bytes.length, folder: 'Claims', address: null, changedAt: null, version: `${there.size + 1}`, mark: `${there.size + 1}` }
      there.set(name, { about, bytes })
      if (isLost) throw new Error('the line broke')
      return about
    },
  }
  return { keeper, there, at: { keeper, schema: null, now: () => new Date(0) } }
}
const put = (file: SentFile) => ({ do: 'put', file, place: PLACE, name: file.name, whenThere: 'refuse' } as const)
const word = sent(bytesOf(5_000), { name: 'Letter.docx' })
const pdf = sent(bytesOf(5_000), { name: 'Letter.pdf' })

test('a Word file into which the system has written is there, and a note says that it has other bytes', async () => {
  const { at } = folder(900)
  const { notes, output, placed } = await changeFiles(put(word), at, memory())
  expect(notes).toEqual([expect.stringMatching(/writes the fields of its library into a file of this kind, so it has other bytes there than here\.$/)])
  expect(output).toMatchObject({ name: 'Letter.docx', size: 5_900, is_new: true })
  expect(placed).toMatchObject({ name: 'Letter.docx', folder: 'Claims' })
})

test.each([['is larger there', 900], ['came only in part', -900]])('any other file that %s is not "done", and the message says so', async (_, adds) => {
  await expect(changeFiles(put(pdf), folder(adds).at, memory())).rejects.toMatchObject({ kind: 'unusable', code: 'changed_on_the_way' })
})

test('after a lost answer the look finds the Word file by what the attempt remembers, and nobody else takes it for the same file', async () => {
  const { at, there } = folder(900, { isLost: true })
  const own = memory()
  await expect(changeFiles(put(word), at, own)).rejects.toThrow('the line broke')
  const [known] = own.written
  expect(await findDone(put(word), at, memory(known))).toMatchObject({ kind: 'found', times: 1, output: { name: 'Letter.docx' } })
  // the next try of the same attempt sends nothing
  expect((await changeFiles(put(word), at, memory(known))).output).toMatchObject({ name: 'Letter.docx' })
  expect([...there.keys()]).toEqual(['Letter.docx'])
  // for another call it is only a file with this name
  await expect(changeFiles(put(word), at, memory())).rejects.toMatchObject({ kind: 'refused', code: 'exists' })
})

test('a file that is much larger than the one that left is somebody else\'s, also under its name', async () => {
  const { at } = folder(70_000, { isLost: true })
  const own = memory()
  await expect(changeFiles(put(word), at, own)).rejects.toThrow('the line broke')
  expect(await findDone(put(word), at, memory(own.written[0]))).toEqual({ kind: 'not_found' })
})
