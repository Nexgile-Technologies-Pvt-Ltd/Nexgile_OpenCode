/** Files of a ready connection beside the common list: the bytes as they are, and what does not leave. */
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import http from 'node:http'
import { type AppFunction, NotInAnswer } from '@nexgile/agent-connectors/run'
import type { JsonObject, SentFile, ToolCall } from '../../../contracts/index.ts'
import { FileLost } from '../../../files/parts.ts'
import { MOST_IN_ONE_REQUEST } from '../body.ts'
import { createAppConnector } from '../index.ts'
import { ODD, ODD_FUNCTIONS } from './odd-app.ts'
import { callOf, connectorTo, settingsAt } from './system.ts'

interface Got { method: string; path: string; type: string; bytes: Buffer }
const got: Got[] = []
let answers: Array<{ status?: number; body?: string | Uint8Array; headers?: Record<string, string> }> = []
const server = http.createServer(async (request, response) => {
  const parts: Buffer[] = []
  for await (const part of request) parts.push(part as Buffer)
  got.push({ method: request.method!, path: request.url!, type: request.headers['content-type'] ?? '', bytes: Buffer.concat(parts) })
  const { status = 200, body = '{"id":"x-1"}', headers = {} } = answers.shift() ?? {}
  response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(body)
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
afterAll(() => void server.close())
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`

const NOTHING_LIKE_TEXT = Uint8Array.from({ length: 70_000 }, (_, index) => (index * 7 + (index >> 8)) % 256)
const fileOf = (bytes: Uint8Array, more: Partial<SentFile> = {}): SentFile => ({
  id: 'f-1', name: 'plan.pdf', mediaType: 'application/pdf', size: bytes.length, digest: createHash('sha256').update(bytes).digest('hex'),
  async *read() { for (let at = 0; at < bytes.length; at += 9_999) yield bytes.subarray(at, at + 9_999) }, ...more,
})
const filesOf = (...files: SentFile[]) => new Map(files.map((file) => [file.id, file]))
const secret = 'key-of-mia'
const connector = connectorTo({ odd: { settings: settingsAt(url), secret } })
const write = (action: string, input: JsonObject, more: Partial<ToolCall> = {}) => { got.length = 0; return connector.write(callOf(action, input, { attemptId: 'a-1', key: 'k-1', ...more })) }

test('a file arrives byte for byte, alone and in a form, and a second try sends the same bytes', async () => {
  const files = filesOf(fileOf(NOTHING_LIKE_TEXT), fileOf(new Uint8Array(), { id: 'f-2', name: 'empty.txt', mediaType: 'text/plain' }))
  expect((await write('put-paper', { name: 'a', paper: 'f-1' }, { files })).kind).toBe('done')
  expect([got[0]!.type, got[0]!.bytes.equals(NOTHING_LIKE_TEXT)]).toEqual(['application/pdf', true])
  await write('attach-papers', { comment: '日本 ✓', papers: ['f-1', 'f-2'] }, { files })
  const [first] = got
  const form = await new Response(new Uint8Array(first!.bytes), { headers: { 'content-type': first!.type } }).formData()
  const papers = form.getAll('papers') as unknown as File[]
  expect([form.get('comment'), papers.map(({ name, size, type }) => [name, size, type.split(';')[0]!])]).toEqual(['日本 ✓', [['plan.pdf', 70_000, 'application/pdf'], ['empty.txt', 0, 'text/plain']]])
  expect(Buffer.from(await papers[0]!.arrayBuffer()).equals(NOTHING_LIKE_TEXT)).toBeTrue()
  await write('attach-papers', { comment: '日本 ✓', papers: ['f-1', 'f-2'] }, { files })
  expect([got[0]!.type, got[0]!.bytes.equals(first!.bytes)]).toEqual([first!.type, true])
})

describe('nothing leaves', () => {
  test('when the file is not one that the gateway has given out, or its bytes are gone', async () => {
    for (const files of [undefined, filesOf(), filesOf(fileOf(NOTHING_LIKE_TEXT, { id: 'f-9' }))]) {
      for (const [action, input] of [['put-paper', { name: 'a', paper: 'f-1' }], ['attach-papers', { papers: ['f-1'] }], ['put-in-parts', { paper: 'f-1' }]] as const) {
        expect(await write(action, input as JsonObject, files && { files })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: 'The file that the input names is not here, or it may not leave.' })
      }
    }
    const lost = filesOf(fileOf(NOTHING_LIKE_TEXT, { async *read() { throw new FileLost('f-1') } }))
    expect(await write('put-paper', { name: 'a', paper: 'f-1' }, { files: lost })).toEqual({ kind: 'not_sent', code: 'file_lost', message: 'The bytes of the file "plan.pdf" are gone here, so it cannot be sent.' })
    expect(got).toEqual([])
  })
  test('when it is more than a request holds, and its bytes are not even read', async () => {
    let isRead = false
    const half = (id: string) => fileOf(new Uint8Array(), { id, size: MOST_IN_ONE_REQUEST / 2 + 1, async *read() { isRead = true } })
    expect(await write('attach-papers', { papers: ['f-1', 'f-2'] }, { files: filesOf(half('f-1'), half('f-2')) })).toMatchObject({ kind: 'not_sent', code: 'bad_input', message: '"plan.pdf", "plan.pdf": more than 100 MB cannot go there at once.' })
    expect([isRead, got]).toEqual([false, []])
  })
  test('and the gateway knows before which files an input names', () => {
    const opened = (action: string, input: JsonObject, operation: JsonObject = {}) => connector.opens!(callOf(action, input, {}, operation), 'write')
    expect(opened('attach-papers', { papers: ['f-1', 'f-2'] })).toEqual(['f-1', 'f-2'])
    expect(opened('put-paper', { name: 'f-9', scan: 'f-3' }, { values: { paper: '${input.scan}' } })).toEqual(['f-3'])
    expect([opened('add-file', { name: 'f-1', text: 'f-2' }), opened('fly', { paper: 'f-1' }), opened('put-paper', { paper: 7 })]).toEqual([[], [], []])
  })
})

describe('a system that gets a file by itself', () => {
  const { 'attach-papers': attach } = ODD.actions
  const fetching = { ...ODD, actions: { ...ODD.actions, 'attach-papers': { ...attach!, fetches: ['papers'] } } }
  test('names it before, so that the gateway makes an address for it and for no other file', () => {
    const linked = (apps: typeof ODD, action: string, input: JsonObject) => createAppConnector({ apps: { odd: apps }, functions: ODD_FUNCTIONS, connectionOf: async () => null }).linksTo!(callOf(action, input), 'write')
    expect(linked(fetching, 'attach-papers', { papers: ['f-1', 'f-2'] })).toEqual(['f-1', 'f-2'])
    expect([linked(fetching, 'put-paper', { name: 'x', paper: 'f-1' }), linked(ODD, 'attach-papers', { papers: ['f-1'] }), linked(fetching, 'attach-papers', { papers: 7 }), linked(fetching, 'fly', {})]).toEqual([[], [], [], []])
  })
  test('and the function gets the address beside the bytes, and nothing where there is none', async () => {
    const seen: unknown[] = []
    const functions = { odd: { ...ODD_FUNCTIONS.odd, 'send-letter': (async ({ file }) => { seen.push(file('f-1').link); return { id: 'x' } }) as AppFunction } }
    const own = createAppConnector({ apps: { odd: ODD }, functions, connectionOf: async () => ({ settings: settingsAt(url), secret, scope: null }) })
    for (const more of [{ link: 'https://files.example.test/f-1' }, {}]) await own.write(callOf('send-letter', { to: 'gus@globex.test', paper: 'f-1' }, { attemptId: 'a-1', files: filesOf(fileOf(NOTHING_LIKE_TEXT, more)) }))
    expect(seen).toEqual(['https://files.example.test/f-1', undefined])
  })
})

describe('a file that comes', () => {
  const read = (body: Uint8Array | string, headers: Record<string, string> = {}, status = 200) => {
    got.length = 0
    answers = [{ body: '{"id":"p-1","name":"plan.pdf"}' }, { status, body, headers }]
    return connector.read(callOf('read-paper', { id: 'p-1' }))
  }
  test('has its bytes and its type, and stands in the answer by its place', async () => {
    const some = NOTHING_LIKE_TEXT.subarray(0, 1_000)
    expect(await read(some, { 'content-type': 'application/pdf' })).toMatchObject({ kind: 'done', output: { id: 'p-1', paper: 'came-along:0' }, files: [{ name: 'plan.pdf', mediaType: 'application/pdf', bytes: some }] })
  })
  test('is refused when it is too large, and a refusal in its place is a refusal', async () => {
    expect(await read(NOTHING_LIKE_TEXT)).toMatchObject({ kind: 'refused', code: 'too_large' })
    expect(await read('{"message":"No."}', {}, 403)).toMatchObject({ kind: 'refused', code: 'not_allowed' })
  })
})

describe('a function of the catalogue', () => {
  const run = (named: AppFunction, { action = 'send-letter', ...more }: Partial<ToolCall> & { action?: string } = {}) => {
    got.length = 0
    const own = createAppConnector({ apps: { odd: ODD }, functions: { odd: { ...ODD_FUNCTIONS.odd, [action]: named } }, connectionOf: async () => ({ settings: settingsAt(url), secret, scope: null }) })
    const call = callOf(action, action === 'send-letter' ? { to: 'gus@globex.test' } : { id: 'p-1' }, { attemptId: action === 'send-letter' ? 'a-1' : null, ...more })
    return action === 'send-letter' ? own.write(call) : own.read(call)
  }
  const change = { method: 'POST', path: '/drafts' } as const

  test('that a read has cannot change anything', async () => {
    await expect(run(({ ask }) => ask({ method: 'DELETE', path: '/papers' }).then(() => ({})), { action: 'read-paper' })).rejects.toThrow('The function "read-paper" for Odd Records changes something, and this is a read.')
    await expect(run(({ writeDown }) => writeDown({ a: 1 }).then(() => ({})), { action: 'read-paper' })).rejects.toThrow('writes down what nobody can keep')
    await expect(run(({ writeDown }) => writeDown({ a: 'x'.repeat(4_000) }).then(() => ({})))).rejects.toThrow('writes down what nobody can keep')
    expect(got).toEqual([])
  })
  test('that keeps what stood there before may keep more, and says it when that is too much', async () => {
    let kept: JsonObject | null = null
    const memory = { known: null, write: async (value: JsonObject) => { kept = value } }
    const keeps = (size: number): AppFunction => async ({ writeDown, ask }) => { await writeDown({ a: 'x'.repeat(size) }, 'before'); await ask(change); return {} }
    answers = [{ body: '{"id":"d-1"}' }]
    await run(keeps(1_900_000), { memory })
    expect([JSON.stringify(kept).length, got.length]).toEqual([1_900_008, 1])
    expect(await run(keeps(2_000_000), { memory })).toEqual({ kind: 'not_sent', code: 'bad_input', message: 'What stands there now is too long to be kept, and nobody could put it back. Change less of it at once.' })
    expect(got).toEqual([])
    await expect(run(({ writeDown }) => writeDown({ a: 1 }, 'before').then(() => ({})), { action: 'read-paper' })).rejects.toThrow('writes down what nobody can keep')
  })
  test('whose note cannot be kept sends nothing more', async () => {
    const memory = { known: null, write: () => Promise.reject(new Error('The database is away.')) }
    const work = (first: object): AppFunction => async ({ ask, writeDown }) => {
      await ask(change, {}, first)
      await writeDown({ draft: 'd-1' })
      return (await ask(change)).value!
    }
    expect(await run(work({ prepares: true }), { memory })).toMatchObject({ kind: 'not_sent', code: 'not_written' })
    expect(got.length).toBe(1)
    expect(await run(work({}), { memory })).toMatchObject({ kind: 'not_known', code: 'not_written' })
    expect(got.length).toBe(1)
  })
  test('that goes to an address of somebody else, or finds nothing in an answer, ends as what it is', async () => {
    for (const link of ['https://evil.example.test/up', '//evil.example.test/up', 'https://files.odd.example.test.evil.test/up', 'https://files.odd.example.test@evil.test/up', '']) {
      expect(await run(({ ask }) => ask({ ...change, at: 'files' }, {}, { link }).then(() => ({ id: 'x' })))).toMatchObject({ kind: 'refused', code: 'redirected' })
    }
    expect(got).toEqual([])
    const reads: AppFunction = async ({ ask }) => { const { value } = await ask(change); return { id: (value as { a: { b: { c: string } } }).a.b.c } }
    expect(await run(reads)).toMatchObject({ kind: 'not_known', code: 'bad_answer' })
  })
  test('that misses something in an answer says what, and never the words of the language', async () => {
    const saying = async (work: AppFunction): Promise<string> => {
      const said = await run(work)
      expect(said).toMatchObject({ kind: 'not_known', code: 'bad_answer' })
      return (said as { message: string }).message
    }
    expect(await saying(async ({ ask }) => { await ask(change); throw new NotInAnswer('the number of the draft') })).toMatch(/ The answer comes without the number of the draft\.$/)
    // a time that is none, which the language calls a wrong range, and a field of something that is not there
    const others: AppFunction[] = [
      async ({ ask }) => { await ask(change); return { id: new Date('never').toISOString() } },
      async ({ ask }) => { await ask(change); return { id: (undefined as unknown as { id: string }).id } },
    ]
    for (const work of others) expect(await saying(work)).toMatch(/^The system gave an answer that "[\w-]+" of the catalogue does not expect for [^:]+\.$/)
  })
  test('says what the person has to know', async () => {
    expect(await run(async ({ note }) => { note('Two of them have the same name.'); return { id: 'x' } })).toMatchObject({ kind: 'done', output: { id: 'x' }, notes: ['Two of them have the same name.'] })
  })
})
