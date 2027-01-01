/** Files in what a system gets: as they are, in a form, and in parts. */
import { describe, expect, test } from 'bun:test'
import { requestOf } from '../calls/index.ts'
import { base64Of, bytesOfBase64 } from '../run/files.ts'
import { BadInput, inParts, wholeOf } from '../run/index.ts'
import type { AppRequest } from '../schema/index.ts'

const bytesUpTo = (size: number) => Uint8Array.from({ length: size }, (_, index) => index % 251)
/** A file that comes in pieces of this size. */
const fileOf = (size: number, piece: number) => ({
  name: 'plan.pdf', size,
  async *read() {
    const all = bytesUpTo(size)
    for (let at = 0; at < size; at += piece) yield all.subarray(at, at + piece)
  },
})

test.each([0, 1, 2, 3, 24_575, 24_576, 24_577, 100_000])('%p bytes as a text in base64', (size) => {
  expect(base64Of(bytesUpTo(size))).toBe(Buffer.from(bytesUpTo(size)).toString('base64'))
  expect(Buffer.compare(Buffer.from(bytesOfBase64(base64Of(bytesUpTo(size)))), Buffer.from(bytesUpTo(size)))).toBe(0)
})
test('a text in base64 may have line breaks, and what is none is no file', () => {
  expect(new TextDecoder().decode(bytesOfBase64('SGVs\r\nbG8=\n'))).toBe('Hello')
  for (const text of ['<html>', 'SGVsbG8', 'SGVs=bG8=', '{"a":1}', 'SGVs-_8=', 'ä===']) expect(() => bytesOfBase64(text)).toThrow(TypeError)
})

describe('in parts', () => {
  test.each([[0, 4, 3], [1, 4, 3], [4, 4, 3], [5, 4, 3], [12, 4, 12], [12, 4, 1], [13, 4, 5], [100, 1_000, 7], [1_000, 256, 1_000]])('%p bytes in parts of %p, read %p at a time, are the same bytes', async (size, part, piece) => {
    const parts: Array<{ from: number; data: Uint8Array }> = []
    for await (const one of inParts(fileOf(size, piece), part)) parts.push(one)
    expect(parts.length).toBe(Math.max(1, Math.ceil(size / part)))
    expect(parts.slice(0, -1).every(({ data }) => data.length === part)).toBeTrue()
    expect(parts.map(({ from }) => from)).toEqual(parts.map((_, index) => index * part))
    expect(Buffer.concat(parts.map(({ data }) => data))).toEqual(Buffer.from(bytesUpTo(size)))
  })
  test('the end stops the reading', async () => {
    let isClosed = false
    const file = { size: 100, async *read() { try { for (;;) yield bytesUpTo(10) } finally { isClosed = true } } }
    for await (const { from } of inParts(file, 20)) if (from === 20) break
    expect(isClosed).toBeTrue()
  })
})

test('whole, up to what the system takes', async () => {
  expect(await wholeOf(fileOf(1_000, 7), 1_000)).toEqual(bytesUpTo(1_000))
  expect(await wholeOf(fileOf(0, 7), 1_000)).toEqual(new Uint8Array())
  await expect(wholeOf(fileOf(1_250_000, 7), 1_000_000)).rejects.toThrow(new BadInput('"plan.pdf" has 1.3 MB, and more than 1 MB cannot go there.'))
})

describe('in a request', () => {
  const made = (more: Partial<AppRequest>, input = {}) => requestOf({}, { method: 'POST', path: '/x', ...more }, { input })
  test('a file alone, and its type is not said here', () => {
    expect(made({ as: 'file', body: '${input.file}' }, { file: 'f-1' })).toMatchObject({ body: { file: 'f-1' }, headers: { accept: 'application/json' } })
    expect(made({ as: 'file', body: '${input.file}' }, { file: 'f-1' }).headers).not.toHaveProperty('content-type')
  })
  test('a form with texts and files, each file for itself, and nothing for what is missing', () => {
    const body = { note: '${input.note}', about: { by: '${input.by}' }, tags: '${input.tags}', one: { file: '${input.one}' }, all: { file: '${input.all}' }, none: { file: '${input.none}' } }
    expect(made({ as: 'multipart', body }, { note: 'N', by: 7, tags: ['a', 'b'], one: 'f-1', all: ['f-2', 'f-3'] }).body).toEqual({
      form: [{ name: 'note', text: 'N' }, { name: 'about', text: '{"by":7}' }, { name: 'tags', text: 'a' }, { name: 'tags', text: 'b' }, { name: 'one', file: 'f-1' }, { name: 'all', file: 'f-2' }, { name: 'all', file: 'f-3' }],
    })
  })
})
