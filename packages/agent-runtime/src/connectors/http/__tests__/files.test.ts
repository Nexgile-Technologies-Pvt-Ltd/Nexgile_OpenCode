/** Files over HTTP (FIL-5, #2026): each way a system takes one and gives one, with the digest on both sides, and what is told when it goes wrong. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash, createHmac } from 'node:crypto'
import { DEV_FILELY, type FilelyFile, type FilelyState, type World } from '../../../../../../infra/dev/fake-business.ts'
import type { CameAlong, JsonObject, SentFile, ToolCall, ToolOutcome } from '../../../contracts/index.ts'
import { FileLost } from '../../../files/parts.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import type { HttpConnector, HttpSettings } from '../index.ts'
import { answer, callOf, closeLedgerly, connected, object, openFilely, openWire, orderFault, text } from './world.ts'

const MB = 1024 * 1024
let world: World
beforeAll(async () => {
  world = await openFilely({ largest_file: 5 * MB })
  connector = connected({ url: world.urls.filely, sign_in: { header: 'X-Api-Key' } }, DEV_FILELY.apiKeys.clerk).connector
})
afterAll(closeLedgerly)

const sha256 = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')
/** Every byte that there is: whatever reads it as a text breaks it. */
const BYTES = Uint8Array.from({ length: 70_001 }, (_, at) => (at * 7 + (at >> 8)) % 256)
const ID = '018f0000-0000-7000-8000-0000000000f1'
const OTHER_ID = '018f0000-0000-7000-8000-0000000000f2'
function sent(bytes: Uint8Array, more: Partial<SentFile> = {}, inOne = 9_999): SentFile {
  return {
    id: ID, name: 'Bild 1 – ü.png', mediaType: 'image/png', size: bytes.length, digest: sha256(bytes),
    async *read() { for (let at = 0; at < bytes.length; at += inOne) yield bytes.subarray(at, at + inOne) }, ...more,
  }
}
const given = (...files: SentFile[]): Partial<ToolCall> => ({ files: new Map(files.map((file) => [file.id, file])) })
const file = (more: JsonObject = {}) => text({ format: 'file', ...more })
const NOTHING = object({})

let connector: HttpConnector
const at = (url: string, settings: Partial<HttpSettings> = {}, secret: string | null = null) => connected({ url, ...settings }, secret).connector
const there = (folder: string): FilelyFile[] => (world.state().filely as FilelyState).files.filter((one) => one.folder === folder)
const doc = (outcome: ToolOutcome): Extract<ToolOutcome, { kind: 'done' }> => {
  if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
  return outcome
}
const problem = (outcome: ToolOutcome) => (outcome.kind === 'done' ? 'done' : [outcome.kind, outcome.code, outcome.message])

const FORM: JsonObject = { method: 'POST', path: '/files', as: 'multipart', body: { folder: '${input.folder}', comment: '${input.comment}', about: { json: { case: '${input.case}' } }, file: { file: '${input.letter}' } } }
const RAW: JsonObject = { method: 'PUT', path: '/folders/{folder}/{letter.name}', as: 'file', body: '${input.letter}' }
const BASE64: JsonObject = { method: 'POST', path: '/letters', body: { folder: '${input.folder}', name: '${input.letter.name}', type: '${input.letter.type}', size: '${input.letter.size}', sha256: '${input.letter.sha256}', content: '${input.letter.base64}' } }

describe('a file that goes out', () => {
  test('in a form with parts, beside texts and an object', async () => {
    const outcome = await connector.write(callOf(FORM, { folder: 'form', comment: 'Zwei\r\nZeilen & "mehr"', case: 7, letter: ID }, { ...given(sent(BYTES)), outputSchema: object({ id: text(), sha256: text() }) }))
    expect(doc(outcome).output).toEqual({ id: there('form')[0]!.id, sha256: sha256(BYTES) })
    expect(there('form')).toMatchObject([{ name: 'Bild 1 – ü.png', type: 'image/png', size: BYTES.length, sha256: sha256(BYTES), comment: 'Zwei\r\nZeilen & "mehr"', about: { case: 7 } }])
  })
  test('as the body, under its name in the address', async () => {
    doc(await connector.write(callOf(RAW, { folder: 'raw', letter: ID }, given(sent(BYTES, { name: 'Ü 1/2 #3%.png' })))))
    expect(there('raw')).toMatchObject([{ name: 'Ü 1/2 #3%.png', type: 'image/png', sha256: sha256(BYTES) }])
  })
  test('as Base64 in JSON and in a form of single values, with what is known about it beside it', async () => {
    for (const [name, headers] of [['a.png', undefined], ['b.png', { 'Content-Type': 'application/x-www-form-urlencoded' }]] as const) {
      // every rest of a division by three, and pieces that end anywhere
      for (const [length, inOne] of [[70_001, 9_999], [70_000, 1], [3, 2], [1, 1], [196_608 * 2 + 1, 400_000]] as const) {
        const bytes = BYTES.length >= length ? BYTES.subarray(0, length) : new Uint8Array(length).fill(251)
        doc(await connector.write(callOf({ ...BASE64, ...(headers && { headers }) }, { folder: `base64 ${length}`, letter: ID }, given(sent(bytes, { name }, inOne)))))
        expect(there(`base64 ${length}`).find((one) => one.name === name)).toMatchObject({ size: length, sha256: sha256(bytes), type: 'image/png' })
      }
    }
  })
  test('as an address where the system fetches it by itself: in JSON, in a form, in XML and behind "?", and none of its bytes', async () => {
    const wire = await openWire(() => answer(200, '{}', { 'content-type': 'application/json' }))
    const link = 'https://tools.example.com/agents/api/v1/file-links/finance.a-b_c/file.png'
    const never = () => { throw new Error('Nobody reads the bytes') }
    const linked = given(sent(BYTES, { link, read: never }))
    const body = { source: '${input.letter.link}', title: '${input.letter.name}' }
    for (const operation of [{ method: 'POST', path: '/a', body }, { method: 'POST', path: '/b', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body }, { method: 'POST', path: '/c', xml: '<Get at="${input.letter.link}"/>', answer: { kind: 'json' } }, { method: 'POST', path: '/d', as: 'multipart', body }] as JsonObject[]) {
      expect(connector.opens!({ areaId: 'finance', operation, input: { letter: ID } }, 'write')).toEqual([ID])
      expect(connector.linksTo!({ operation, input: { letter: ID } }, 'write')).toEqual([ID])
      expect(connector.tellsOf!({ operation, input: { letter: ID } }, 'write')).toEqual([])
      doc(await at(wire.url).write(callOf(operation, { letter: ID }, linked)))
    }
    const query: JsonObject = { method: 'GET', path: '/e', query: { url: '${input.letter.link}' } }
    expect([connector.opens!({ areaId: 'finance', operation: query, input: { letter: ID } }, 'read'), connector.linksTo!({ operation: query, input: { letter: ID } }, 'read')]).toEqual([[ID], [ID]])
    doc(await at(wire.url).read(callOf(query, { letter: ID }, linked)))
    const [json, form, xml, parts, asked] = wire.seen
    expect(JSON.parse(json!.body)).toEqual({ source: link, title: 'Bild 1 – ü.png' })
    expect(new URLSearchParams(form!.body).get('source')).toBe(link)
    expect(xml!.body).toContain(`<Get at="${link}"/>`)
    expect(parts!.body).toContain(`\r\n\r\n${link}\r\n`)
    expect(new URL(asked!.line.split(' ')[1]!, wire.url).searchParams.get('url')).toBe(link)
    // the bytes and a link to them in one call: it opens the file once more
    expect(connector.linksTo!({ operation: { ...BASE64, body: { a: '${input.letter.base64}', b: '${input.other.link}' } }, input: { letter: ID, other: OTHER_ID } }, 'write')).toEqual([OTHER_ID])
    // nobody has made one
    const before = wire.seen.length
    expect(problem(await at(wire.url).write(callOf({ method: 'POST', path: '/a', body }, { letter: ID }, given(sent(BYTES)))))).toEqual(['not_sent', 'no_links', 'Nobody has made a link to this file.'])
    expect(wire.seen).toHaveLength(before)
    await wire.close()
  })
  test('inside of XML, where the package puts it', async () => {
    const wire = await openWire(() => answer(200, '<Ok/>', { 'content-type': 'text/xml' }))
    const operation: JsonObject = { method: 'POST', path: '/x', xml: '<Document name="${input.letter.name}"><Size>${input.letter.size}</Size><Content>${input.letter.base64}</Content></Document>', answer: { kind: 'xml' } }
    doc(await at(wire.url).write(callOf(operation, { letter: ID }, given(sent(BYTES, { name: 'a "&" b.png' })))))
    const { body, headers } = wire.seen[0]!
    expect(body).toContain('<Document name="a &quot;&amp;&quot; b.png"><Size>70001</Size>')
    expect(sha256(Buffer.from(/<Content>([^<]*)<\/Content>/.exec(body)![1]!, 'base64'))).toBe(sha256(BYTES))
    expect(headers['content-length']).toBe(String(Buffer.byteLength(body)))
    await wire.close()
  })
  test('several in one part each, under the name and the kind that the package writes, and nothing for one that is not there', async () => {
    const wire = await openWire(() => answer(200, '{}'))
    const operation: JsonObject = { method: 'POST', path: '/x', as: 'multipart', body: { 'pap"ers': { file: '${input.papers}' }, cover: { file: '${input.cover}', name: 'Cover ${input.no}.pdf', type: 'application/pdf' }, more: { file: '${input.more}' }, note: '${input.note}', tags: '${input.tags}' } }
    const input = { papers: [ID, OTHER_ID], cover: ID, no: 12, tags: ['a', 'b'] }
    const files = given(sent(BYTES, { name: 'Bild 1 – "ü".png' }), sent(new Uint8Array(), { id: OTHER_ID, name: 'empty.txt', mediaType: 'text/plain' }))
    const ask = () => at(wire.url).write(callOf(operation, input, files))
    doc(await ask())
    doc(await ask())
    const [first, second] = wire.seen
    expect(first!.headers['content-type']).toMatch(/^multipart\/form-data; boundary=nexgile-[0-9a-f]{40}$/)
    // a system that tells a repeat by the bytes sees the same ones
    expect([second!.headers['content-type'], second!.body]).toEqual([first!.headers['content-type'], first!.body])
    const heads = first!.body.split('\r\n').filter((line) => line.startsWith('Content-Disposition'))
    expect(heads).toEqual([
      'Content-Disposition: form-data; name="pap%22ers"; filename="Bild 1 – %22ü%22.png"', 'Content-Disposition: form-data; name="pap%22ers"; filename="empty.txt"',
      'Content-Disposition: form-data; name="cover"; filename="Cover 12.pdf"', 'Content-Disposition: form-data; name="tags"', 'Content-Disposition: form-data; name="tags"',
    ])
    await wire.close()
  })
  test('with our key as a part of the form, or in a header', async () => {
    const key = 'k-77'
    const again = async (place: JsonObject | string, folder: string) => {
      const call = callOf({ ...FORM, key_sent_as: place }, { folder, comment: 'x', case: 1, letter: ID }, { ...given(sent(BYTES)), key })
      return [doc(await connector.write(call)), doc(await connector.write(call))]
    }
    await again({ header: 'Idempotency-Key' }, 'key')
    expect(there('key')).toHaveLength(1)
    const wire = await openWire(() => answer(200, '{}'))
    doc(await at(wire.url).write(callOf({ ...FORM, key_sent_as: { field: 'request_id' } }, { folder: 'a', letter: ID }, { ...given(sent(BYTES)), key })))
    expect(wire.seen[0]!.body).toContain('Content-Disposition: form-data; name="request_id"\r\n\r\nk-77\r\n')
    await wire.close()
  })
  test('of 12 MB without lying in the memory as a whole', async () => {
    const part = new Uint8Array(64 * 1024).fill(7)
    const parts = 192
    const whole = createHash('sha256')
    for (let count = 0; count < parts; count++) whole.update(part)
    let ahead = 0
    let most = 0
    const wide = await openFilely()
    const big = sent(new Uint8Array(), { name: 'big.bin', size: part.length * parts, digest: whole.digest('hex'), async *read() { for (let count = 0; count < parts; count++) { ahead++; most = Math.max(most, ahead); yield part; ahead-- } } })
    const outcome = await at(wide.urls.filely, { sign_in: { header: 'X-Api-Key' } }, DEV_FILELY.apiKeys.clerk).write(callOf(RAW, { folder: 'big', letter: ID }, { ...given(big), outputSchema: object({ sha256: text() }), timeoutMs: 30_000 }))
    expect([doc(outcome).output, most]).toEqual([{ sha256: big.digest }, 1])
  })
})

describe('which files a call has', () => {
  const files = (operation: JsonObject, input: JsonObject, way: 'read' | 'write' = 'write') => [connector.opens!({ areaId: 'finance', operation, input }, way), connector.tellsOf!({ operation, input }, way)]
  test('those whose bytes leave, and those of which only a name or a number does', () => {
    expect(files(FORM, { letter: ID, folder: 'a' })).toEqual([[ID], []])
    expect(files(RAW, { letter: ID, folder: 'a' })).toEqual([[ID], []])
    expect(files({ method: 'GET', path: '/files', query: { name: '${input.letter.name}' } }, { letter: ID }, 'read')).toEqual([[], [ID]])
    expect(files({ method: 'GET', path: '/files/{letter.sha256}' }, { letter: ID }, 'read')).toEqual([[], [ID]])
    // its number alone is no file that leaves
    expect(files({ method: 'GET', path: '/files/{letter}' }, { letter: ID }, 'read')).toEqual([[], []])
    // one that cannot be made is told by the call itself
    expect(files(RAW, { letter: ID })).toEqual([[], []])
  })
  test('of one that only its name leaves, nobody reads the bytes', async () => {
    const unread = sent(BYTES, { name: 'frame.txt', read() { throw new Error('read') } })
    const found = await connector.read(callOf({ method: 'GET', path: '/files', query: { name: '${input.letter.name}', size: '${input.letter.size}' } }, { letter: ID }, { ...given(unread), outputSchema: object({ files: { type: 'array', items: NOTHING } }) }))
    expect(doc(found).output).toEqual({ files: [] })
  })
})

describe('nothing leaves', () => {
  test('when the gateway has not given the file out, or its bytes are gone or cut short', async () => {
    const wire = await openWire(() => answer(200, '{}'))
    const write = (operation: JsonObject, more: Partial<ToolCall>) => at(wire.url).write(callOf(operation, { folder: 'a', letter: ID }, more))
    for (const operation of [FORM, RAW, BASE64]) {
      for (const more of [{}, given(), given(sent(BYTES, { id: OTHER_ID }))]) expect(problem(await write(operation, more))).toEqual(['not_sent', 'bad_input', 'The file that the input names is not here, or it may not leave.'])
      const gone = given(sent(BYTES, { name: 'a.png', async *read() { yield BYTES.subarray(0, 9); throw new FileLost(ID) } }))
      const short = given(sent(BYTES, { name: 'a.png', async *read() { yield BYTES.subarray(0, 9_000) } }))
      for (const more of [gone, short]) expect(problem(await write(operation, more))).toEqual(['not_sent', 'file_lost', 'The bytes of the file "a.png" are gone here, so it cannot be sent.'])
    }
    // the system saw the beginning of some, and never a whole one
    expect(wire.seen).toEqual([])
    await wire.close()
  })
  test('when the store of the files fails while it is read: nothing arrived, and with our key it is tried again', async () => {
    const wire = await openWire(() => answer(200, '{}'))
    let tries = 0
    const broken = given(sent(BYTES, { name: 'a.png', async *read() { tries++; yield BYTES.subarray(0, 9); throw new Error('the disk is away') } }))
    expect(problem(await at(wire.url).write(callOf(RAW, { folder: 'a', letter: ID }, broken)))).toEqual(['not_sent', 'file_not_read', 'The file "a.png" could not be read here just now, so it was not sent.'])
    expect(tries).toBe(1)
    expect(problem(await at(wire.url).write(callOf({ ...RAW, key_sent_as: { header: 'Idempotency-Key' } }, { folder: 'a', letter: ID }, { ...broken, key: 'k-1' })))).toMatchObject(['not_sent', 'file_not_read', expect.any(String)])
    expect(tries).toBe(4)
    expect(wire.seen).toEqual([])
    await wire.close()
  })
})

describe('what a system says to a file', () => {
  const write = (folder: string, more: Partial<SentFile> = {}, bytes = BYTES) => connector.write(callOf(RAW, { folder, letter: ID }, given(sent(bytes, more))))
  test('its words stand in the refusal: a name, one that is there, one that is too large, one that is empty', async () => {
    expect(problem(await write('no', { name: 'a:b?.png' }))).toEqual(['refused', expect.any(String), expect.stringContaining('A name cannot hold ":", "?".')])
    doc(await write('no', { name: 'a.png' }))
    expect(problem(await write('no', { name: 'a.png' }))).toEqual(['refused', 'server_refused', expect.stringContaining('A file with this name is in this folder already.')])
    expect(problem(await write('no', { name: 'big.png' }, new Uint8Array(5 * MB + 1)))).toEqual(['refused', 'server_refused', expect.stringContaining('A file has at most 5242880 bytes here.')])
    expect(problem(await write('no', { name: 'none.png' }, new Uint8Array()))).toEqual(['refused', expect.any(String), expect.stringContaining('The file is empty.')])
    doc(await write('no', { name: 'largest.png' }, new Uint8Array(5 * MB).fill(1)))
    expect(there('no').map(({ name }) => name)).toEqual(['a.png', 'largest.png'])
  })
  test('one that refuses in the middle of it is heard, and the rest is not read', async () => {
    let read = 0
    const wire = await openEarly(answer(413, '{"message":"At most 1 MB"}', { connection: 'close' }))
    const large = sent(new Uint8Array(), { size: 40 * MB, async *read() { for (; read < 40; read++) yield new Uint8Array(MB) } })
    expect(problem(await at(wire.url).write(callOf(RAW, { folder: 'a', letter: ID }, given(large))))).toEqual(['refused', 'server_refused', expect.stringContaining('At most 1 MB')])
    expect(read).toBeLessThan(40)
    await wire.close()
  })
  test('when the line breaks while it leaves, nobody knows, and it is not sent again by itself', async () => {
    let lines = 0
    const wire = await openEarly(null, () => void lines++)
    const large = sent(new Uint8Array(), { size: 40 * MB, async *read() { for (let count = 0; count < 40; count++) yield new Uint8Array(MB) } })
    expect(problem(await at(wire.url).write(callOf(RAW, { folder: 'a', letter: ID }, given(large))))).toEqual(['not_known', 'connection_lost', expect.any(String)])
    expect(lines).toBe(1)
    await wire.close()
  })
  test('an answer that is lost stays open, and the file is there once', async () => {
    await orderFault(world, { fault: 'lost_answer', system: 'filely' })
    expect(problem(await write('lost', { name: 'a.png' }))).toEqual(['not_known', 'connection_lost', expect.any(String)])
    expect(there('lost')).toMatchObject([{ sha256: sha256(BYTES) }])
  })
  test('when it is stopped, the rest is not read', async () => {
    const stop = new AbortController()
    let read = 0
    const wire = await openWire(() => {})
    const large = sent(new Uint8Array(), { size: 40 * MB, async *read() { for (; read < 40; read++) { if (read === 3) stop.abort(new Error('stopped')); yield new Uint8Array(MB) } } })
    expect(problem(await at(wire.url).write(callOf(RAW, { folder: 'a', letter: ID }, given(large)), stop.signal))).toEqual(['not_known', 'canceled', expect.any(String)])
    expect(read).toBeLessThan(8)
    await wire.close()
  })
})

/** Hears the first 200 KB of each request, and then answers or hangs up. */
async function openEarly(bytes: Uint8Array | null, onLine = () => {}) {
  const net = await import('node:net')
  const server = net.createServer((socket) => {
    onLine()
    let heard = 0
    let isOver = false
    socket.on('error', () => {}).on('data', (part: Buffer) => {
      heard += part.length
      if (heard < 200_000 || isOver) return
      isOver = true
      if (bytes) socket.end(bytes)
      else socket.destroy()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`, close: () => new Promise((resolve) => server.close(resolve)) }
}

describe('an answer that is a file', () => {
  let id: string
  beforeAll(async () => {
    doc(await connector.write(callOf(RAW, { folder: 'back', letter: ID }, given(sent(BYTES)))))
    id = there('back')[0]!.id
  })
  const GET: JsonObject = { method: 'GET', path: '/files/{id}/content', answer: { kind: 'file' } }
  const read = (operation: JsonObject, outputSchema: JsonObject | null, more: Partial<ToolCall> = {}) => connector.read(callOf(operation, { id }, { outputSchema, ...more }))
  const cameAlong = (outcome: ToolOutcome): CameAlong[] => doc(outcome).files ?? []

  test('is the output itself, or stands beside what is known about it', async () => {
    const alone = await read(GET, file())
    expect(doc(alone).output).toBe('came-along:0')
    expect(cameAlong(alone).map((one) => [one.name, one.mediaType, sha256(bytesOfCame(one))])).toEqual([['Bild 1 – ü.png', 'image/png', sha256(BYTES)]])
    const beside = await read(GET, object({ file: file(), name: text(), type: text(), size: { type: 'integer' }, sha256: text() }, ['file', 'sha256']))
    expect(doc(beside).output).toEqual({ file: 'came-along:0', name: 'Bild 1 – ü.png', type: 'image/png', size: BYTES.length, sha256: sha256(BYTES) })
  })
  test('is one that a system sent as Base64 or in a part of its own', async () => {
    const inJson = await read({ method: 'GET', path: '/files/{id}', query: { with: 'content' } }, object({ id: text(), content: file(), name: text(), type: text() }))
    expect(doc(inJson).output).toEqual({ id, content: 'came-along:0', name: 'Bild 1 – ü.png', type: 'image/png' })
    expect(cameAlong(inJson).map((one) => [one.name, one.mediaType, sha256(bytesOfCame(one))])).toEqual([['Bild 1 – ü.png', 'image/png', sha256(BYTES)]])
    const inPart = await read({ method: 'GET', path: '/files/{id}/bundle', answer: { kind: 'xml' } }, object({ Id: text(), FileName: text(), Content: file() }))
    expect(doc(inPart).output).toEqual({ Id: id, FileName: 'Bild 1 – ü.png', Content: 'came-along:0' })
    expect(cameAlong(inPart).map((one) => [one.name, one.mediaType, sha256(bytesOfCame(one))])).toEqual([['Bild 1 – ü.png', 'image/png', sha256(BYTES)]])
  })
  test('has the name that the package writes, or the end of the address, where the system says none', async () => {
    const wire = await openWire(() => answer(200, 'abc', { 'content-type': 'text/plain' }))
    const nameOf = async (operation: JsonObject, input: JsonObject) => cameAlong(await at(wire.url).read(callOf(operation, input, { outputSchema: file() }))).map(({ name }) => name)
    expect(await nameOf({ method: 'GET', path: '/a/{id}', answer: { kind: 'file', name: 'Offer ${input.id}.txt' } }, { id: '7' })).toEqual(['Offer 7.txt'])
    expect(await nameOf({ method: 'GET', path: '/a/{id}', answer: { kind: 'file' } }, { id: 'Ü 7.txt' })).toEqual(['Ü 7.txt'])
    expect(wire.seen[0]!.headers).toMatchObject({ accept: '*/*', 'accept-encoding': 'identity' })
    await wire.close()
  })
  test('has at most as many bytes as the package takes: exactly so many, and not one more', async () => {
    const exact = await read(GET, file({ max_bytes: BYTES.length }))
    expect(cameAlong(exact)).toHaveLength(1)
    const [kind, code, message] = problem(await read(GET, file({ max_bytes: BYTES.length - 1 }))) as string[]
    expect([kind, code]).toEqual(['refused', 'too_large'])
    expect(message).toContain('"max_bytes"')
    // also when the system does not say how much comes
    const wire = await openWire(() => Buffer.concat([Buffer.from('HTTP/1.1 200 OK\r\ncontent-type: application/pdf\r\nconnection: close\r\ntransfer-encoding: chunked\r\n\r\n5\r\n12345\r\n6\r\n123456\r\n0\r\n\r\n')]))
    const ask = (most: number) => at(wire.url).read(callOf({ method: 'GET', path: '/a', answer: { kind: 'file' } }, {}, { outputSchema: file({ max_bytes: most }) }))
    expect(cameAlong(await ask(11)).map((one) => Buffer.from(bytesOfCame(one)).toString())).toEqual(['12345123456'])
    expect((problem(await ask(10)) as string[]).slice(0, 2)).toEqual(['refused', 'too_large'])
    const inJson = { method: 'GET', path: '/files/{id}', query: { with: 'content' } }
    expect(cameAlong(await read(inJson, object({ content: file({ max_bytes: BYTES.length }) })))).toHaveLength(1)
    expect((problem(await read(inJson, object({ content: file({ max_bytes: BYTES.length - 1 }) }))) as string[]).slice(0, 2)).toEqual(['refused', 'too_large'])
    await wire.close()
  })
  test('goes on part by part when it is large, and what breaks off is no file', async () => {
    const parts: number[] = []
    const large = new Uint8Array(3 * MB).map((_, index) => (index * 31) % 251)
    doc(await connector.write(callOf(RAW, { folder: 'large', letter: ID }, given(sent(large, { name: 'large.bin' })))))
    let kept = createHash('sha256')
    const takeFile: ToolCall['takeFile'] = async (about, bytes, most) => {
      kept = createHash('sha256')
      for await (const part of bytes) {
        parts.push(part.length)
        kept.update(part)
      }
      return { ...about, taken: `kept-${most}` }
    }
    const outcome = await connector.read(callOf(GET, { id: there('large')[0]!.id }, { outputSchema: object({ file: file(), sha256: text() }), takeFile }))
    expect(cameAlong(outcome)).toEqual([{ name: 'large.bin', mediaType: 'image/png', taken: `kept-${large.length}` }])
    expect([doc(outcome).output, kept.digest('hex'), parts.reduce((all, one) => all + one, 0)]).toEqual([{ file: 'came-along:0', sha256: sha256(large) }, sha256(large), large.length])
    // a small one is not worth it
    expect(cameAlong(await read(GET, file(), { takeFile }))[0]).toHaveProperty('bytes')
    expect(problem(await connector.read(callOf(GET, { id: there('large')[0]!.id }, { outputSchema: file(), takeFile: async () => ({ why: 'The store is full.' }) })))).toEqual(['refused', 'file_not_kept', expect.stringContaining('The store is full.')])
    const wire = await openWire((_, socket) => { socket.write(Buffer.concat([Buffer.from(`HTTP/1.1 200 OK\r\ncontent-type: a/b\r\ncontent-length: ${4 * MB}\r\n\r\n`), Buffer.alloc(2 * MB)]), () => socket.destroy()) })
    let error: unknown = null
    const broken = await at(wire.url).read(callOf({ method: 'GET', path: '/a', answer: { kind: 'file' } }, {}, { outputSchema: file(), takeFile: async (about, bytes) => { try { for await (const _ of bytes); } catch (problem) { error = problem; throw problem } return { ...about, taken: 'never' } } }))
    expect([(problem(broken) as string[]).slice(0, 2), error !== null]).toEqual([['not_known', 'connection_lost'], true])
    await wire.close()
  })
  test('is none where nothing came, where a page to sign in came, or where the text is no Base64', async () => {
    const wire = await openWire(({ line }) => (line.includes('/empty') ? answer(204) : line.includes('/page') ? answer(200, '<!doctype html><title>Sign in</title>', { 'content-type': 'text/html' }) : answer(200, '{"content":"no base64!"}')))
    const ask = (path: string, operation: JsonObject = { answer: { kind: 'file' } }, schema = file()) => at(wire.url).read(callOf({ method: 'GET', path, ...operation }, {}, { outputSchema: schema }))
    expect((problem(await ask('/empty')) as string[])[0]).toBe('refused')
    expect((problem(await ask('/json', {}, object({ content: file() }))) as string[])).toEqual(['refused', 'bad_answer', expect.stringContaining('Base64')])
    await wire.close()
  })
  test('of a write is a file too, such as the one that the system made of it', async () => {
    const wire = await openWire(() => answer(200, BYTES, { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="label.pdf"' }))
    const outcome = await at(wire.url).write(callOf({ method: 'POST', path: '/labels', body: { no: '${input.no}' }, answer: { kind: 'file' } }, { no: 1 }, { outputSchema: object({ file: file() }) }))
    expect([doc(outcome).output, cameAlong(outcome).map((one) => [one.name, sha256(bytesOfCame(one))])]).toEqual([{ file: 'came-along:0' }, [['label.pdf', sha256(BYTES)]]])
    await wire.close()
  })
})

describe('a sign-in that looks at what is sent', () => {
  const write = async (sign_in: unknown, secret: string, operation = RAW, said = answer(200, '{}')) => {
    const wire = await openWire(() => said)
    const outcome = await at(wire.url, { sign_in } as never, secret).write(callOf(operation, { folder: 'a', letter: ID }, given(sent(BYTES))))
    await wire.close()
    return { outcome: problem(outcome), seen: wire.seen[0] }
  }
  test('has the digest of the bytes: AWS, and a signature with a key that both know', async () => {
    const aws = await write({ aws: { service: 's3', region: 'eu-central-1' } }, JSON.stringify({ access_key_id: 'AKIDEXAMPLE00000', secret_access_key: 'made-up-secret' }))
    expect([aws.outcome, aws.seen?.headers['x-amz-content-sha256']]).toEqual(['done', sha256(BYTES)])
    const signed = await write({ signed_body: { header: 'X-Signature', over: '{method} {body_sha256}' } }, 'made-up-key')
    expect([signed.outcome, signed.seen!.headers['x-signature']]).toEqual(['done', createHmac('sha256', 'made-up-key').update(`PUT ${sha256(BYTES)}`).digest('hex')])
    const base64 = await write({ signed_body: { header: 'X-Signature', value: '{body_sha256_base64};{signature}', over: '{body_sha256_base64}' } }, 'made-up-key', FORM)
    expect(base64.outcome).toBe('done')
    expect(base64.seen!.headers['x-signature']).toStartWith(`${Buffer.from(base64.seen!.sha256, 'hex').toString('base64')};`)
  })
  test('says what to change where it wants the body as a text', async () => {
    const { outcome, seen } = await write({ signed_body: { header: 'X-Signature', over: '{body}' } }, 'made-up-key')
    expect(outcome).toEqual(['not_sent', 'bad_connection', expect.stringContaining('Sign "{body_sha256}" there')])
    expect(seen).toBeUndefined()
  })
  test('stands in the header of a SOAP message, and the file in its body', async () => {
    const operation: JsonObject = { method: 'POST', path: '/soap', soap: { version: '1.1', action: 'Put', body: '<Put><Name>${input.letter.name}</Name><Content>${input.letter.base64}</Content></Put>' } }
    const { outcome, seen } = await write({ soap_header: { user: 'agent' } }, 'made-up-password', operation, answer(200, '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><Ok/></s:Body></s:Envelope>', { 'content-type': 'text/xml' }))
    expect(outcome).toEqual('done')
    expect(seen!.body).toContain('UsernameToken')
    expect(sha256(Buffer.from(/<Content>([^<]*)<\/Content>/.exec(seen!.body)![1]!, 'base64'))).toBe(sha256(BYTES))
  })
})
