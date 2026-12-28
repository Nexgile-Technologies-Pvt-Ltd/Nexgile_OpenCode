/** Filely takes a file in each way that real systems have, gives back the bytes that came, and refuses what real ones refuse. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { DEV_FILELY, type FilelyState, startFakeBusiness, type FakeBusiness, type World } from '../fake-business.ts'

let business: FakeBusiness
let world: World
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  world = business.openWorld({ filely: { files: [{ folder: 'Contracts', name: 'frame.txt', text: 'A frame contract' }], largest_file: 5_000_000 } })
})
afterAll(async () => business.stop())

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')
const files = () => (world.state().filely as FilelyState).files
async function send(method: string, path: string, init: RequestInit = {}, key: string | null = DEV_FILELY.apiKeys.clerk) {
  const response = await fetch(world.urls.filely + path, { method, ...init, headers: { ...(key !== null && { 'x-api-key': key }), ...(init.headers as Record<string, string>) } })
  const bytes = new Uint8Array(await response.arrayBuffer())
  const text = new TextDecoder().decode(bytes)
  return { status: response.status, headers: response.headers, bytes, text, body: /json/.test(response.headers.get('content-type') ?? '') ? JSON.parse(text) : null }
}
/** Every byte that there is, so nothing that reads it as a text stays unseen. */
const BYTES = Uint8Array.from({ length: 70_000 }, (_, at) => (at * 7) % 256)
const form = (values: Record<string, string | File>) => {
  const body = new FormData()
  for (const [name, value] of Object.entries(values)) body.append(name, value)
  return { body }
}

describe('a file that comes in', () => {
  it('stands in a form, beside texts', async () => {
    const got = await send('POST', '/files', form({ folder: 'Claims', comment: 'The café’s "own"', about: '{"case":7}', file: new File([BYTES], 'Bild 1 – ü.png', { type: 'image/png' }) }))
    expect(got.status).toBe(201)
    expect(got.body).toMatchObject({ folder: 'Claims', name: 'Bild 1 – ü.png', type: 'image/png', size: BYTES.length, sha256: sha256(BYTES), version: 1, comment: 'The café’s "own"', about: { case: 7 } })
  })
  it('is the body, or stands as Base64 in JSON and in a form of single values', async () => {
    const put = await send('PUT', `/folders/Claims/${encodeURIComponent('a b.bin')}`, { body: BYTES, headers: { 'content-type': 'application/x-thing' } })
    expect([put.status, put.body.name, put.body.type, put.body.sha256]).toEqual([201, 'a b.bin', 'application/x-thing', sha256(BYTES)])
    const letter = { folder: 'Claims', name: 'letter.bin', content: Buffer.from(BYTES).toString('base64'), sha256: sha256(BYTES), size: BYTES.length }
    expect((await send('POST', '/letters', { body: JSON.stringify(letter) })).body.sha256).toBe(sha256(BYTES))
    expect((await send('POST', '/letters', { body: new URLSearchParams({ ...letter, name: 'form.bin', size: String(BYTES.length) }) })).body.sha256).toBe(sha256(BYTES))
    expect((await send('POST', '/letters', { body: JSON.stringify({ ...letter, name: 'other.bin', sha256: sha256('other') }) })).body.error.code).toBe('other_digest')
    expect((await send('POST', '/letters', { body: JSON.stringify({ ...letter, name: 'other.bin', content: 'no base64!' }) })).body.error.code).toBe('not_base64')
  })
  it('comes back as it came, in each way', async () => {
    const { id } = files().find(({ name }) => name === 'Bild 1 – ü.png')!
    const content = await send('GET', `/files/${id}/content`)
    expect([sha256(content.bytes), content.headers.get('content-type'), content.headers.get('content-disposition')]).toEqual([sha256(BYTES), 'image/png', `attachment; filename="Bild 1 _ _.png"; filename*=UTF-8''Bild%201%20%E2%80%93%20%C3%BC.png`])
    expect(sha256(Buffer.from((await send('GET', `/files/${id}?with=content`)).body.content, 'base64'))).toBe(sha256(BYTES))
    expect((await send('GET', `/files/${id}`)).body.content).toBeUndefined()
    const { bytes, headers } = await send('GET', `/files/${id}/bundle`)
    expect(headers.get('content-type')).toStartWith('multipart/related')
    expect(Buffer.from(bytes).includes(Buffer.from(BYTES))).toBe(true)
  })
})

describe('what is there', () => {
  it('is refused, gets a new version or another name', async () => {
    const put = (when: string, text: string) => send('PUT', `/folders/Contracts/frame.txt${when}`, { body: text })
    const before = files().find(({ name }) => name === 'frame.txt')!
    expect([(await put('', 'x')).body.error.code, (await put('', 'x')).body.error.id]).toEqual(['name_taken', before.id])
    expect((await put('?when_there=version', 'The second one')).body).toMatchObject({ id: before.id, version: 2, sha256: sha256('The second one') })
    expect((await put('?when_there=rename', 'One more')).body.name).toBe('frame 1.txt')
    expect((await send('GET', `/files/${before.id}/content?version=1`)).text).toBe('A frame contract')
    expect((await send('GET', '/files?folder=Contracts&name=frame.txt')).body.files.map((file: any) => file.version)).toEqual([2])
  })
  it('is put there once for each key', async () => {
    const put = (text: string) => send('PUT', '/folders/Once/a.txt', { body: text, headers: { 'idempotency-key': 'k-1' } })
    const first = await put('one')
    const again = await put('one')
    expect([again.status, again.body.id, again.headers.get('idempotent-replayed')]).toEqual([first.status, first.body.id, 'true'])
    expect((await put('two')).body.error.code).toBe('key_used')
    expect(files().filter(({ folder }) => folder === 'Once')).toHaveLength(1)
  })
})

it('says who has signed a file, and keeps nothing of it', async () => {
  const before = files().length
  const check = async (body: string, key?: string) => (await send('POST', '/signatures/check', { body }, key)).body
  expect(await check('%PDF-1.7\nSigned by: Jo Miller\n', DEV_FILELY.apiKeys.readOnly)).toMatchObject({ signed: true, signedBy: 'Jo Miller' })
  expect(await check('%PDF-1.7\n')).toEqual({ signed: false, sha256: sha256('%PDF-1.7\n') })
  expect(files()).toHaveLength(before)
})

describe('what is refused', () => {
  it('says why, and keeps nothing', async () => {
    const before = files().length
    const put = (name: string, body: Uint8Array | string = 'x', key?: string | null) => send('PUT', `/folders/Claims/${encodeURIComponent(name)}`, { body }, key)
    const codes = [await put('a:b.txt'), await put('a?.txt'), await put('big.bin', new Uint8Array(5_000_001)), await put('empty.txt', ''), await put('a.txt', 'x', null), await put('a.txt', 'x', DEV_FILELY.apiKeys.readOnly)].map(({ status, body }) => [status, body.error.code])
    expect(codes).toEqual([[422, 'name_not_allowed'], [422, 'name_not_allowed'], [413, 'too_large'], [400, 'empty'], [401, 'no_sign_in'], [403, 'read_only']])
    expect((await send('POST', '/files', { body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(415)
    expect((await send('POST', '/files', { body: '--x\r\nContent-Disposition: form-data; name="file"; filename="a"\r\n\r\nhalf', headers: { 'content-type': 'multipart/form-data; boundary=x' } })).body.error.code).toBe('broken_form')
    expect((await send('POST', '/files', form({ folder: 'Claims', file: 'a text' }))).body.error.code).toBe('no_file')
    expect((await send('GET', '/files/doc-9999')).status).toBe(404)
    expect(files()).toHaveLength(before)
    // the largest one is taken
    expect((await put('largest.bin', new Uint8Array(5_000_000).fill(1))).status).toBe(201)
  })
})
