/** CTL-9: each way in which a file comes, and how it goes, while the data of its organisation lies under its own key. */
import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { OBJECT_PART_BYTES } from '@nexgile/platform-client'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import { A, app, ctx, w } from '../../rule-sets/__tests__/rules-world.ts'
import { openCloudWorld } from '../../cloud-sign-ins/__tests__/cloud-world.ts'
import { rotateOrg } from '../../keys/rotation.ts'
import { OBJECT_CLASSES } from '../../storage/classes.ts'
import { sweepStorage } from '../../storage/lifecycle.ts'
import { eachWithoutKey, openText, putFile, readFile, sealText, underOwnKey, work } from './key-world.ts'

openCloudWorld()
eachWithoutKey()

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const WORDS = 'the quick brown fox '
const filled = (length: number) => new Uint8Array(Buffer.alloc(length, WORDS))
const editor = () => ctx.members.A.editor
const at = (id: string) => `/api/v1/orgs/${A()}/objects/${id}`
const begin = (bytes: Uint8Array) =>
  w.t.db.withOrg(A(), (tx) => app.deps.objects.createUpload(tx, { orgId: A(), class: 'workspace_upload', fileName: 'film.mp4', contentType: 'video/mp4', sizeBytes: bytes.length, sha256: sha(bytes), createdBy: editor().userId }), { userId: editor().userId })
const row = async (id: string) => (await w.t.admin<{ bucket: 'objects'; key: string; state: string; size_bytes: string }[]>`select bucket, key, state, size_bytes from objects where id = ${id}`)[0]
const stored = async (id: string) => {
  const { bucket, key } = (await row(id))!
  return Buffer.from(await new Response(await app.deps.objectStore.get(bucket, key)).arrayBuffer())
}
const seals = async (id: string) => (await w.t.admin`select 1 from object_seals where object_id = ${id}`).length
const complete = async (id: string) => {
  expect((await app.call(editor(), 'POST', `${at(id)}/complete`)).status).toBe(200)
  return app.deps.objects.verify(A(), id)
}

test('a browser sends it in one: to the platform in place of the storage, which gets it encrypted', async () => {
  await underOwnKey('google')
  const bytes = filled(200_001)
  const { object, upload } = await begin(bytes)
  expect(new URL(upload.url).pathname).toStartWith('/api/v1/sealed-files/')
  const send = (body: Uint8Array, type = 'video/mp4', link = new URL(upload.url).pathname) => app.request(link, { method: 'PUT', body: body as Uint8Array<ArrayBuffer>, headers: { 'content-type': type, 'content-length': String(body.length) } })
  expect((await send(bytes, 'text/html')).status).toBe(400)
  expect((await send(bytes.slice(1))).status).toBe(400)
  expect((await send(bytes, undefined, '/api/v1/sealed-files/nothing')).status).toBe(404)
  // the link is for sending: nobody reads with it
  expect((await app.request(new URL(upload.url).pathname)).status).toBe(404)
  expect((await send(bytes)).status).toBe(200)
  expect(await complete(object.id)).toEqual({ state: 'ready' })
  expect(sha(await readFile(object.id))).toBe(sha(bytes))
  expect((await stored(object.id)).includes(WORDS)).toBe(false)
  // the size that counts is the one of the file, not the one in the storage
  expect(Number((await row(object.id))!.size_bytes)).toBe(bytes.length)
  // over, as with a link of the storage
  expect((await send(bytes)).status).toBe(404)
})

test('other bytes than it said are refused, and nothing of them stays', async () => {
  await underOwnKey('google')
  const { object, upload } = await begin(filled(5_000))
  await app.request(new URL(upload.url).pathname, { method: 'PUT', body: new Uint8Array(5_000) as Uint8Array<ArrayBuffer>, headers: { 'content-type': 'video/mp4' } })
  expect(await complete(object.id)).toMatchObject({ state: 'rejected' })
  await work(/^storage\./)
  await expect(readFile(object.id)).rejects.toThrow()
})

test('a large one in parts, in any order and one of them twice', async () => {
  await underOwnKey('google')
  const bytes = filled(2 * OBJECT_PART_BYTES + 12_345)
  const { object } = await begin(bytes)
  const { origin } = new URL(w.config.publicUrl)
  for (const n of [3, 1, 1, 2]) {
    const part = bytes.slice((n - 1) * OBJECT_PART_BYTES, n * OBJECT_PART_BYTES)
    const sent = await app.request(`${at(object.id)}/parts/${n}?sha256=${sha(part)}`, { method: 'PUT', body: part as Uint8Array<ArrayBuffer>, headers: { 'content-type': 'application/octet-stream', 'content-length': String(part.length), ...authHeaders(editor(), origin) } })
    expect([n, sent.status]).toEqual([n, 200])
  }
  expect(await complete(object.id)).toEqual({ state: 'ready' })
  expect(sha(await readFile(object.id))).toBe(sha(bytes))
  const link = new URL((await app.deps.objects.downloadUrl(A(), object.id)).url).pathname
  // over the seam of two parts
  const range = [OBJECT_PART_BYTES - 7, OBJECT_PART_BYTES + 9] as const
  const some = await app.request(link, { headers: { range: `bytes=${range[0]}-${range[1]}` } })
  expect(Buffer.from(await some.arrayBuffer())).toEqual(Buffer.from(bytes.slice(range[0], range[1] + 1)))
  expect((await stored(object.id)).includes(WORDS)).toBe(false)
}, 30_000)

test('deleted, a file takes its key with it; one that never came does so a week later', async () => {
  await underOwnKey('google')
  const { id } = await putFile(filled(3_000))
  expect(await seals(id)).toBe(1)
  expect(await w.t.db.withOrg(A(), (tx) => app.deps.objects.delete(tx, A(), id))).not.toBeNull()
  await work(/^storage\./)
  await sweepStorage({ db: w.t.db, store: app.deps.objectStore, classes: OBJECT_CLASSES, replica: null, auditSink: app.deps.auditSink }, { now: new Date(w.clock.now + 8 * 86_400_000) })
  expect([await row(id), await seals(id)]).toEqual([undefined, 0])
})

test("the yearly new data key lies under the customer's key too, and everything opens", async () => {
  await underOwnKey('google')
  const [secret, file] = [await sealText('a secret'), await putFile(filled(3_000))]
  await rotateOrg(w.t.db, app.deps.keys.keyring, A(), { now: () => w.clock.now })
  const versions = await w.t.admin<{ mine: boolean; retired: boolean }[]>`select customer_key_id is not null as mine, retired_at is not null as retired from org_keys where org_id = ${A()} order by version`
  expect(versions.every(({ mine }) => mine)).toBe(true)
  expect(versions.map(({ retired }) => retired).at(-1)).toBe(false)
  app.deps.keys.keyring.clear()
  expect(await openText(secret)).toBe('a secret')
  expect(sha(await readFile(file.id))).toBe(sha(filled(3_000)))
})
