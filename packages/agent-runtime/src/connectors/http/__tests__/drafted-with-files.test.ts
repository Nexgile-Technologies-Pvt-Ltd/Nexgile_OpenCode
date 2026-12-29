/** Drafts of calls with files (FIL-8, #2099): the call as it was drafted puts a file into Filely and fetches it again, with the same digest on both sides. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { draftFromOpenApi } from '@nexgile/agent-ontology/from-openapi'
import { DEV_FILELY, type FilelyState, type World } from '../../../../../../infra/dev/fake-business.ts'
import type { JsonObject, SentFile, ToolOutcome } from '../../../contracts/index.ts'
import { bytesOfCame } from '../../../testing/came-along.ts'
import { callOf, closeLedgerly, connected, openFilely } from './world.ts'

const BYTES = Uint8Array.from({ length: 30_011 }, (_, at) => (at * 11 + (at >> 8)) % 256)
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')
const ID = '018f0000-0000-7000-8000-0000000000e1'
const LETTER: SentFile = { id: ID, name: 'Letter.png', mediaType: 'image/png', size: BYTES.length, digest: sha256(BYTES), async *read() { yield BYTES } }

const bytes = { type: 'string', format: 'binary' }
const texts = (...names: string[]) => Object.fromEntries(names.map((name) => [name, { type: 'string' }]))
const inPath = (...names: string[]) => names.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } }))
const filed = { 201: { description: 'It is there.', content: { 'application/json': { schema: { type: 'object', required: ['id', 'sha256'], properties: texts('id', 'name', 'sha256') } } } } }

const OPENAPI = JSON.stringify({
  openapi: '3.0.3', info: { title: 'Filely', version: '1' }, paths: {
    '/files': { post: { operationId: 'fileIt', responses: filed, requestBody: { required: true, content: { 'multipart/form-data': { schema: { type: 'object', required: ['folder', 'file'], properties: { ...texts('folder', 'comment'), file: bytes, about: { type: 'object', properties: { case: { type: 'integer' } } } } } } } } } },
    '/folders/{folder}/{name}': { put: { operationId: 'putIt', parameters: inPath('folder', 'name'), responses: filed, requestBody: { required: true, content: { 'image/png': { schema: bytes } } } } },
    '/letters': { post: { operationId: 'sendLetter', responses: filed, requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['folder', 'name', 'content'], properties: { ...texts('folder', 'name'), content: { type: 'string', format: 'byte' } } } } } } } },
    '/files/{id}/content': { get: { operationId: 'getContent', parameters: inPath('id'), responses: { 200: { description: 'Its bytes.', content: { 'application/octet-stream': { schema: bytes } } } } } },
    '/files/{id}': { get: { operationId: 'getFile', parameters: [...inPath('id'), { name: 'with', in: 'query', required: true, schema: { type: 'string', enum: ['content'] } }], responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', required: ['id'], properties: { ...texts('id', 'name', 'type'), content: { type: 'string', format: 'byte' } } } } } } } } },
  },
})
const SWAGGER = JSON.stringify({
  swagger: '2.0', info: { title: 'Filely', version: '1' }, produces: ['application/json'], paths: {
    '/files': { post: { operationId: 'fileIt', consumes: ['multipart/form-data'], parameters: [{ name: 'folder', in: 'formData', type: 'string', required: true }, { name: 'file', in: 'formData', type: 'file', required: true }], responses: { 201: { description: 'ok', schema: { type: 'object', properties: texts('id', 'sha256') } } } } },
    '/files/{id}/content': { get: { operationId: 'getContent', produces: ['application/octet-stream'], parameters: [{ name: 'id', in: 'path', type: 'string', required: true }], responses: { 200: { description: 'ok', schema: { type: 'file' } } } } },
  },
})
const POSTMAN = JSON.stringify({
  info: { name: 'Filely', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' }, item: [
    { name: 'File it', request: { method: 'POST', url: 'https://filely.test/files', body: { mode: 'formdata', formdata: [{ key: 'folder', type: 'text', value: 'Letters' }, { key: 'file', type: 'file', src: 'letter.png' }] } } },
    { name: 'Put it', request: { method: 'PUT', url: 'https://filely.test/folders/:folder/:name', body: { mode: 'file', file: { src: 'letter.png' } } } },
  ],
})
const CURL = `curl https://filely.test/files -F folder=Letters -F "file=@letter.png;type=image/png"

curl -X PUT 'https://filely.test/folders/{folder}/{name}' --data-binary @letter.png`

let world: World
beforeAll(async () => { world = await openFilely() })
afterAll(closeLedgerly)

const doc = (outcome: ToolOutcome): Extract<ToolOutcome, { kind: 'done' }> => {
  if (outcome.kind !== 'done') throw new Error(`${outcome.kind} ${outcome.code}: ${outcome.message}`)
  return outcome
}

/** The drafts of this description, and how each one is called by its place. */
async function draftsOf(text: string) {
  const { connector } = connected({ url: world.urls.filely, sign_in: { header: 'X-Api-Key' } }, DEV_FILELY.apiKeys.clerk)
  const drafts = await draftFromOpenApi({ text, ref: 'filely', connection: 'filely', readAt: '2026-12-29T09:00:00Z', files: true })
  if (!drafts.ok) throw new Error(drafts.message)
  expect(drafts.leftOut).toEqual([])
  return async (place: string, input: JsonObject) => {
    const entry = drafts.finds.find(({ content }) => (content.source as { place: string }).place === place && 'call' in content)!.content as JsonObject
    const isWrite = 'effect' in entry
    return doc(await connector[isWrite ? 'write' : 'read'](callOf({ ...(entry.call as JsonObject), ...(isWrite && { key_sent_as: entry.key_sent_as! }) }, input, { outputSchema: (entry.output ?? null) as JsonObject | null, files: new Map([[ID, LETTER]]) })))
  }
}
const there = (folder: string) => (world.state().filely as FilelyState).files.filter((one) => one.folder === folder)

describe('the drafts of an OpenAPI file', () => {
  test('put a file as a part of a form, as bytes and as Base64, and Filely has the same bytes each time', async () => {
    const call = await draftsOf(OPENAPI)
    await call('POST /files', { folder: 'form', comment: 'Hello', file: ID, about: { case: 7 } })
    expect(there('form')).toMatchObject([{ name: 'Letter.png', type: 'image/png', sha256: sha256(BYTES), comment: 'Hello', about: { case: 7 } }])
    // what nobody gives is not sent
    await call('POST /files', { folder: 'less', file: ID })
    expect(there('less')).toMatchObject([{ sha256: sha256(BYTES), comment: null, about: null }])
    await call('PUT /folders/{folder}/{name}', { folder: 'raw', name: 'A letter.png', file: ID })
    expect(there('raw')).toMatchObject([{ name: 'A letter.png', type: 'image/png', sha256: sha256(BYTES) }])
    await call('POST /letters', { folder: 'base64', name: 'b.png', content: ID })
    expect(there('base64')).toMatchObject([{ name: 'b.png', sha256: sha256(BYTES) }])
  })
  test('fetch it again, alone and inside of JSON', async () => {
    const call = await draftsOf(OPENAPI)
    const { output } = await call('POST /files', { folder: 'back', file: ID })
    const { id } = output as { id: string }
    const alone = await call('GET /files/{id}/content', { id })
    expect(alone.output).toMatchObject({ name: 'Letter.png', sha256: sha256(BYTES) })
    expect(sha256(bytesOfCame(alone.files![0]!))).toBe(sha256(BYTES))
    const inside = await call('GET /files/{id}', { id, with: 'content' })
    expect(inside.files).toMatchObject([{ name: 'Letter.png', mediaType: 'image/png' }])
    expect(sha256(bytesOfCame(inside.files![0]!))).toBe(sha256(BYTES))
  })
})

test('those of Swagger 2 put one and fetch it', async () => {
  const call = await draftsOf(SWAGGER)
  const { output } = await call('POST /files', { folder: 'swagger', file: ID })
  expect(there('swagger')).toMatchObject([{ sha256: sha256(BYTES) }])
  const back = await call('GET /files/{id}/content', { id: (output as { id: string }).id })
  expect(sha256(bytesOfCame(back.files![0]!))).toBe(sha256(BYTES))
})

test.each([['a Postman collection', POSTMAN, 'postman'], ['cURL commands', CURL, 'curl']])('those of %s put one in a form and as bytes', async (_, text, folder) => {
  const call = await draftsOf(text)
  await call('POST /files', { folder, file: ID })
  await call('PUT /folders/{folder}/{name}', { folder, name: 'bytes.png', file: ID })
  expect(there(folder).map((one) => [one.name, one.sha256])).toEqual([['Letter.png', sha256(BYTES)], ['bytes.png', sha256(BYTES)]])
})
