/** Pictures, sounds and files in the answers of a server, where the package has a place for them. */
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, test } from 'bun:test'
import type { DataSchema } from '@nexgile/agent-spec/schema'
import type { CameAlong, JsonObject, ToolOutcome } from '../../../contracts/index.ts'
import { valueOf } from '../result.ts'
import { ADD, BOTH, GET, openWorld, type World } from './world.ts'

/** Every byte that there is, and more than one part of Base64 holds. */
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from(Uint8Array.from({ length: 70_001 }, (_, at) => (at * 7) % 256))])
const PICTURE = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const bytesIn = (file: CameAlong | undefined): Uint8Array => (file && 'bytes' in file ? file.bytes : new Uint8Array())

const FILE = { type: 'string', format: 'file' } as const
const shape = (properties: Record<string, unknown>): DataSchema => ({ type: 'object', properties }) as DataSchema
const picture = { type: 'image', data: base64(PICTURE), mimeType: 'image/png' }
const paper = { type: 'resource', resource: { uri: 'invoices://2026/invoice%2017.pdf', mimeType: 'application/pdf', blob: base64(PDF) } }
const text = (words: string) => ({ type: 'text', text: words })

describe('the value of an answer', () => {
  test('has the first file in "file" and all of them in "files", in their order, and each byte is the one that was sent', () => {
    const { value, files, notes } = valueOf({ content: [text('Two files.'), picture, paper] }, shape({ text: { type: 'string' }, file: FILE, files: { type: 'array', items: FILE } }))
    expect(value).toEqual({ text: 'Two files.', file: 'came-along:0', files: ['came-along:0', 'came-along:1'] })
    expect(files!.map(({ name, mediaType }) => [name, mediaType])).toEqual([[null, 'image/png'], ['invoice 17.pdf', 'application/pdf']])
    expect(files!.map((file) => digest(bytesIn(file)))).toEqual([digest(PICTURE), digest(PDF)])
    expect(notes).toEqual([])
  })

  test('says of each what it is called, where the list wants that', () => {
    const { value } = valueOf({ content: [picture, paper] }, shape({ files: { type: 'array', items: shape({ file: FILE, name: { type: 'string' }, type: { type: 'string' }, size: { type: 'integer' } }) } }))
    expect(value).toEqual({ text: '', files: [{ file: 'came-along:0', type: 'image/png', size: PICTURE.length }, { file: 'came-along:1', name: 'invoice 17.pdf', type: 'application/pdf', size: PDF.length }] })
  })

  test('is the file itself when the whole output is one', () => {
    expect(valueOf({ content: [text('Here.'), paper] }, FILE)).toMatchObject({ value: 'came-along:0', notes: [] })
    expect(valueOf({ content: [picture, paper, picture] }, FILE)).toMatchObject({ value: 'came-along:0', notes: ['The answer had 2 more files. The output of the package has no place for them.'] })
    // an answer without one does not fit, and the caller says so
    expect(valueOf({ content: [text('None.')] }, FILE)).toEqual({ value: { text: 'None.' }, notes: [] })
  })

  test('has those that stand as Base64 in the data of the server, in any field, beside the others', () => {
    const structuredContent = { total: 2, letter: { filename: 'letter.pdf', content: base64(PDF) } }
    const { value, files } = valueOf({ structuredContent, content: [picture] }, shape({ letter: shape({ content: FILE }), file: FILE, total: { type: 'integer' } }))
    expect(value).toEqual({ total: 2, letter: { filename: 'letter.pdf', content: 'came-along:0' }, file: 'came-along:1' })
    expect(files!.map((file) => [file.name, digest(bytesIn(file))])).toEqual([['letter.pdf', digest(PDF)], [null, digest(PICTURE)]])
  })

  test('takes the one beside the data when the data only names it, and the one in the data when it is there', () => {
    const schema = shape({ file: FILE, files: { type: 'array', items: FILE } })
    const named = valueOf({ structuredContent: { file: 'invoice 17.pdf', files: ['invoice 17.pdf'] }, content: [paper] }, schema)
    expect(named).toMatchObject({ value: { file: 'came-along:0', files: ['came-along:0'] }, notes: [] })
    const inside = valueOf({ structuredContent: { file: base64(PDF) }, content: [picture] }, shape({ file: FILE }))
    expect(inside).toMatchObject({ value: { file: 'came-along:0' }, notes: ['The answer had one more file. The output of the package has no place for it.'] })
    expect(inside.files!.map((file) => digest(bytesIn(file)))).toEqual([digest(PDF)])
    // a number of a file of ours, which the server only kept
    const ours = `file-${'0'.repeat(8)}-0000-8000-8000-${'0'.repeat(12)}`
    expect(valueOf({ structuredContent: { file: ours } }, shape({ file: FILE }))).toEqual({ value: { file: ours }, notes: [] })
  })

  test('with a text in an embedded resource has it as a file too, and a link is never one', () => {
    const { value, files, notes } = valueOf({ content: [{ type: 'resource', resource: { uri: 'file:///out/table.csv', mimeType: 'text/csv', text: 'a;b\r\n1;2' } }, { type: 'resource_link', uri: 'https://files.example/secret.pdf', name: 'secret.pdf' }] }, shape({ file: FILE, text: { type: 'string' } }))
    expect(value).toEqual({ text: '', file: 'came-along:0' })
    expect(files!.map((file) => [file.name, file.mediaType, new TextDecoder().decode(bytesIn(file))])).toEqual([['table.csv', 'text/csv', 'a;b\r\n1;2']])
    expect(notes).toEqual(['The answer of the tool also had a link to a document. This is left out.'])
  })

  test('says that one is no Base64, and has the others', () => {
    for (const data of ['not Base64!', 5, undefined, null]) {
      const { value, files, notes } = valueOf({ content: [{ type: 'image', data, mimeType: 'image/png' } as JsonObject, paper] }, shape({ files: { type: 'array', items: FILE } }))
      expect([value, files!.length, notes]).toEqual([{ text: '', files: ['came-along:0'] }, 1, ['A file of the answer is not written as Base64. It is left out.']])
    }
    const two = { type: 'resource', resource: { uri: 'a:b', blob: '***' } }
    expect(valueOf({ content: [two, two] }, shape({ file: FILE })).notes).toEqual(['2 files of the answer are not written as Base64. They are left out.'])
  })

  test('is as before where the package has no place for a file', () => {
    const content = [text('See'), picture, paper]
    for (const schema of [null, shape({ text: { type: 'string' } }), shape({ file: { type: 'string' } }), shape({ files: { type: 'array', items: { type: 'string' } } })]) {
      expect(valueOf({ content }, schema)).toEqual({ value: { text: 'See' }, notes: ['The answer of the tool also had a picture, a file. This is left out.'] })
    }
    const structuredContent = { file: 'not Base64!', files: ['x'] }
    expect(valueOf({ structuredContent, content: [] }, shape({ file: { type: 'string' } }))).toEqual({ value: structuredContent, notes: [] })
  })
})

const worlds: World[] = []
afterEach(async () => {
  await Promise.all(worlds.splice(0).map((world) => world.close()))
})
const answering = async (result: JsonObject, more: Parameters<typeof openWorld>[0] = {}): Promise<World> => {
  const world = await openWorld({ run: () => ({ result }), ...more })
  worlds.push(world)
  return world
}
const outputSchema: JsonObject = { type: 'object', properties: { file: { ...FILE } }, required: ['file'] }
const codeOf = (outcome: ToolOutcome) => ('code' in outcome ? `${outcome.kind} ${outcome.code}` : outcome.kind)

test('a read and an action hand them over, with both versions of the protocol', async () => {
  for (const protocol of BOTH) {
    const world = await answering({ content: [paper] }, { protocol })
    for (const outcome of [await world.connector.read(await world.call(GET, { id: 'r-1' }, { outputSchema })), await world.connector.write(await world.call(ADD, { id: 'r-2' }, { outputSchema, attemptId: 'a-1' }))]) {
      expect(outcome).toMatchObject({ kind: 'done', output: { file: 'came-along:0' }, files: [{ name: 'invoice 17.pdf', mediaType: 'application/pdf' }] })
      expect(digest(bytesIn((outcome as { files: CameAlong[] }).files[0]))).toBe(digest(PDF))
    }
  }
})

test('an answer without the file is no answer, and one with a bad file says why', async () => {
  const none = await answering({ content: [text('It is not there.')] })
  expect(codeOf(await none.connector.read(await none.call(GET, { id: 'r-1' }, { outputSchema })))).toBe('refused bad_answer')
  const bad = await answering({ structuredContent: { file: 'It is not there.' } })
  expect(await bad.connector.read(await bad.call(GET, { id: 'r-1' }, { outputSchema }))).toMatchObject({ kind: 'refused', code: 'bad_answer', message: 'The answer of the server "tools" has no file in "file": all of it as Base64 is expected there.' })
  const large = await answering({ structuredContent: { file: base64(PDF) } })
  const most = { type: 'object', properties: { file: { ...FILE, max_bytes: PDF.length } }, required: ['file'] }
  expect(codeOf(await large.connector.read(await large.call(GET, { id: 'r-1' }, { outputSchema: most })))).toBe('done')
  most.properties.file.max_bytes--
  expect(codeOf(await large.connector.read(await large.call(GET, { id: 'r-1' }, { outputSchema: most })))).toBe('refused too_large')
})

test('more than the usual 4 MB may come only where the package takes a file', async () => {
  const data = 'A'.repeat(6_000_000)
  const world = await answering({ content: [text('Large.'), { type: 'image', data, mimeType: 'image/png' }] })
  const done = await world.connector.read(await world.call(GET, { id: 'r-1' }, { outputSchema }))
  expect(done).toMatchObject({ kind: 'done', output: { file: 'came-along:0' } })
  expect(bytesIn((done as { files: CameAlong[] }).files[0]).length).toBe(4_500_000)
  expect(codeOf(await world.connector.read(await world.call(GET, { id: 'r-1' }, { outputSchema: { type: 'object', properties: { text: { type: 'string' } } } })))).toBe('refused too_large')
})

test('a text at an address of the server comes as a file when the package wants one', async () => {
  const contents: JsonObject[] = [{ uri: 'handbook://returns.pdf', mimeType: 'application/pdf', blob: base64(PDF) }]
  const world = await answering({}, { read: () => contents })
  const read = async (schema: JsonObject) => world.connector.read({ ...(await world.call(GET, {})), operation: { resource: 'handbook://returns.pdf' }, outputSchema: schema })
  const done = await read(outputSchema)
  expect(done).toMatchObject({ kind: 'done', output: { file: 'came-along:0' }, files: [{ name: 'returns.pdf', mediaType: 'application/pdf' }], documents: [{ address: 'handbook://returns.pdf' }] })
  expect(digest(bytesIn((done as { files: CameAlong[] }).files[0]))).toBe(digest(PDF))
  expect(codeOf(await read({ type: 'object', properties: { text: { type: 'string' } } }))).toStartWith('refused')
  contents[0] = { uri: 'handbook://returns.pdf', blob: 'no!' }
  expect(codeOf(await read(outputSchema))).toBe('refused bad_answer')
})
