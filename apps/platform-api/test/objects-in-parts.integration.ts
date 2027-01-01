/**
 * EAS-4 (#2278): a large file goes on where it stopped (`objects.parts`, `objects.part`; objects-service.ts), through the app's routes with
 * the in-memory store. The same against a real S3-compatible server is in object-storage.integration.ts. Run by `bun run test:platform`
 * with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { createJobQueue } from '@nexgile/db'
import { OBJECT_PART_BYTES, ObjectPart, ObjectParts } from '@nexgile/platform-client'
import { OBJECT_CLASSES, type ObjectClassRegistry } from '../src/modules/storage/classes.ts'
import { sweepStorage } from '../src/modules/storage/lifecycle.ts'
import { createMemoryStore } from '../src/modules/storage/local-stores.ts'
import { MultipartIncompleteError, type ObjectStore } from '../src/modules/storage/object-store.ts'
import { createObjectsService, VERIFY_JOB, type ObjectsService } from '../src/modules/storage/objects-service.ts'
import { authHeaders } from './helpers/sign-in.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'

const TAIL = 12_345
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')
/** Three parts, no two of them alike. */
const FILE = new Uint8Array(2 * OBJECT_PART_BYTES + TAIL).map((_, i) => (i * 31 + (i >> 13)) % 251)
const part = (n: number, of = FILE) => of.slice((n - 1) * OBJECT_PART_BYTES, n * OBJECT_PART_BYTES)
const HOUR = 3_600_000

let w: OrgsWorld
let ctx: TwoOrgContext
beforeAll(async () => {
  w = await orgsWorld()
  ctx = await twoOrgs(w, 'parts')
})
afterAll(async () => {
  await w?.close()
})

const A = () => ctx.orgA.id
const editor = () => ctx.members.A.editor

async function begin(who: Person = editor(), o: { declared?: Uint8Array; service?: ObjectsService; ofADemo?: boolean } = {}) {
  const declared = o.declared ?? FILE
  const { object, upload } = await w.t.db.withOrg(
    A(),
    (tx) => (o.service ?? w.deps.objects).createUpload(tx, { orgId: A(), ...(o.ofADemo ? { class: 'dev_demo', fileName: 'a.txt', contentType: 'text/plain' } : { class: 'workspace_upload', fileName: 'film.mp4', contentType: 'video/mp4' }), sizeBytes: declared.length, sha256: sha(declared), createdBy: who.userId }),
    { userId: who.userId },
  )
  return { ...object, upload }
}
const at = (id: string, orgId = A()) => `/api/v1/orgs/${orgId}/objects/${id}`
const parts = (who: Person | null, id: string, orgId?: string) => w.call(who, 'GET', `${at(id, orgId)}/parts`)
const complete = (who: Person, id: string) => w.call(who, 'POST', `${at(id)}/complete`)
async function put(who: Person | null, id: string, n: number | string, bytes: Uint8Array, o: { sha256?: string; orgId?: string } = {}) {
  const { origin } = new URL(w.config.publicUrl)
  const res = await w.fetch(`${origin}${at(id, o.orgId)}/parts/${n}?sha256=${o.sha256 ?? sha(bytes)}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(bytes.byteLength), ...(who ? authHeaders(who, origin) : { origin }) },
    body: bytes as Uint8Array<ArrayBuffer>,
  })
  return { status: res.status, body: (await res.json()) as Record<string, any> }
}
const row = async (id: string) => (await w.t.admin`select state, reject_reason, upload_id, parts::text as parts, expires_at from objects where id = ${id}`)[0] as { state: string; reject_reason: string | null; upload_id: string | null; parts: string | null; expires_at: Date } | undefined
const readBack = async (id: string, service = w.deps.objects) => new Uint8Array(await new Response(await service.read(A(), id)).arrayBuffer())

/** A service of its own with the store that `change` makes. */
function serviceWith(change: (store: ObjectStore) => Partial<ObjectStore>, classes: ObjectClassRegistry = OBJECT_CLASSES) {
  const inner = createMemoryStore({ baseUrl: 'http://localhost:8080', now: () => w.clock.now })
  const store: ObjectStore = { ...inner, ...change(inner) }
  const service = createObjectsService({ db: w.t.db, store, env: 'test', queue: createJobQueue(w.t.db), classes, auditSink: w.deps.auditSink, now: () => w.clock.now })
  const send = (id: string, n: number, bytes = part(n)) => service.putPart(A(), id, editor().userId, { part: n, sha256: sha(bytes), declaredLength: String(bytes.byteLength), body: new Response(bytes as Uint8Array<ArrayBuffer>).body })
  const finish = (id: string) => w.t.db.withOrg(A(), (tx) => service.complete(tx, id, editor().userId))
  return { service, store, inner, send, finish }
}

describe('a large file in parts', () => {
  test('is asked how much has arrived, gets the rest in any order, and is whole', async () => {
    const o = await begin()
    expect(ObjectParts.parse((await parts(editor(), o.id)).body)).toEqual({ partBytes: OBJECT_PART_BYTES, parts: 3, here: [] })
    expect(ObjectPart.parse((await put(editor(), o.id, 3, part(3))).body)).toEqual({ part: 3, sizeBytes: TAIL })
    expect((await put(editor(), o.id, 1, part(1))).status).toBe(200)
    expect((await parts(editor(), o.id)).body.here).toEqual([1, 3])

    // too early: it stays open, and says so
    const early = await complete(editor(), o.id)
    expect([early.status, early.body.error]).toMatchObject([409, { code: 'conflict', details: { reason: 'parts_missing', parts: 3 } }])
    expect((await row(o.id))?.state).toBe('pending')

    expect((await put(editor(), o.id, 2, part(2))).status).toBe(200)
    expect((await complete(editor(), o.id)).body.object).toEqual({ id: o.id, state: 'verifying' })
    expect(await w.deps.objects.verify(A(), o.id)).toEqual({ state: 'ready' })
    expect(sha(await readBack(o.id))).toBe(sha(FILE))
    expect(await row(o.id)).toMatchObject({ state: 'ready', upload_id: null, parts: null })
    // finished, it takes nothing more
    expect((await put(editor(), o.id, 1, part(1))).status).toBe(404)
    expect((await parts(editor(), o.id)).status).toBe(404)
    const audit = await w.t.admin`select action from audit_events where target_id = ${o.id}`
    expect(audit.map((r: Record<string, unknown>) => r.action)).toEqual(['object.uploaded'])
  })

  test('a part gives it a new hour; without one it goes, with what was sent of it (a file for a workspace has a day: file-transfers.integration.ts)', async () => {
    const o = await begin(editor(), { declared: part(3), ofADemo: true })
    const first = (await row(o.id))!.expires_at.getTime()
    w.clock.now += 40 * 60_000
    expect((await put(editor(), o.id, 1, part(3))).status).toBe(200)
    expect((await row(o.id))!.expires_at.getTime()).toBe(first + 40 * 60_000)

    const uploadId = (await row(o.id))!.upload_id!
    const lifecycle = { db: w.t.db, store: w.deps.objectStore, classes: OBJECT_CLASSES, replica: null, auditSink: w.deps.auditSink }
    await sweepStorage(lifecycle, { now: new Date(first + 1000) })
    expect((await row(o.id))?.state).toBe('pending')
    await sweepStorage(lifecycle, { now: new Date(w.clock.now + HOUR + 1000) })
    expect(await row(o.id)).toBeUndefined()
    const gone = await w.deps.objectStore.uploadPart(o.bucket, o.key, uploadId, 1, part(3), TAIL).catch((e: unknown) => e)
    expect(gone).toBeInstanceOf(MultipartIncompleteError)
  })

  test('takes a part only as it was sent: another length, other bytes, a part it does not have', async () => {
    const o = await begin()
    expect((await put(editor(), o.id, 3, part(3).slice(1))).body.error).toMatchObject({ code: 'bad_request', details: { reason: 'part_size', expectedBytes: TAIL } })
    expect((await put(editor(), o.id, 4, part(3))).body.error).toMatchObject({ code: 'bad_request', details: { reason: 'part_number', parts: 3 } })
    expect((await put(editor(), o.id, 1, new Uint8Array(OBJECT_PART_BYTES + 1))).status).toBe(413)
    for (const n of ['0', 'x', '10001']) expect((await put(editor(), o.id, n, part(3))).status).toBe(400)
    expect((await put(editor(), o.id, 3, part(3), { sha256: 'ABC' })).status).toBe(400)
    expect((await parts(editor(), o.id)).body.here).toEqual([])

    // it was here; what came with other bytes took its place, so it is not here any more
    expect((await put(editor(), o.id, 3, part(3))).status).toBe(200)
    expect((await put(editor(), o.id, 3, part(1).slice(0, TAIL), { sha256: sha(part(3)) })).body.error.code).toBe('checksum_mismatch')
    expect((await parts(editor(), o.id)).body.here).toEqual([])
  })

  test('is closed to everybody but the person who adds it', async () => {
    const o = await begin()
    expect((await put(editor(), o.id, 1, part(1))).status).toBe(200)
    for (const who of [ctx.members.A.owner, ctx.members.A.viewer, ctx.members.B.owner]) {
      expect([(await parts(who, o.id)).status, (await put(who, o.id, 3, part(3))).status]).toEqual([404, 404])
      expect([(await parts(who, o.id, ctx.orgB.id)).status, (await put(who, o.id, 3, part(3), { orgId: ctx.orgB.id })).status]).toEqual([404, 404])
    }
    expect([(await parts(null, o.id)).status, (await put(null, o.id, 3, part(3))).status]).toEqual([401, 401])
    expect((await parts(editor(), o.id)).body.here).toEqual([1])
  })

  test('two pages that send the same file at once share one upload, and it is whole', async () => {
    const o = await begin()
    const answers = await Promise.all([1, 2, 3, 3, 2, 1].map((n) => put(editor(), o.id, n, part(n))))
    expect(answers.map((a) => a.status)).toEqual([200, 200, 200, 200, 200, 200])
    expect((await parts(editor(), o.id)).body.here).toEqual([1, 2, 3])
    const done = await Promise.all([complete(editor(), o.id), complete(editor(), o.id)])
    expect(done.map((d) => d.body.object.state)).toEqual(['verifying', 'verifying'])
    expect((await w.t.admin`select count(*)::int as n from jobs where kind = ${VERIFY_JOB} and payload->>'object_id' = ${o.id}`)[0]!.n).toBe(1)
    expect(await w.deps.objects.verify(A(), o.id)).toEqual({ state: 'ready' })
    expect(sha(await readBack(o.id))).toBe(sha(FILE))
  })

  test('parts of which each arrived as it was sent, but not the file that was announced: refused, and nothing of it is left', async () => {
    const o = await begin()
    for (const n of [1, 2]) await put(editor(), o.id, n, part(n))
    await put(editor(), o.id, 3, part(1).slice(0, TAIL))
    expect((await complete(editor(), o.id)).status).toBe(200)
    expect(await w.deps.objects.verify(A(), o.id)).toEqual({ state: 'rejected', reason: 'checksum_mismatch' })
    expect(await w.deps.objectStore.head(o.bucket, o.key)).toBeNull()
  })

  test('a small file still comes in one piece, and one that sends nothing is refused as missing', async () => {
    const small = part(3)
    const o = await begin(editor(), { declared: small })
    expect((await w.fetch(o.upload.url, { method: 'PUT', headers: o.upload.headers, body: small as Uint8Array<ArrayBuffer> })).status).toBe(200)
    expect((await complete(editor(), o.id)).status).toBe(200)
    expect(await w.deps.objects.verify(A(), o.id)).toEqual({ state: 'ready' })
    const none = await begin(editor())
    expect((await complete(editor(), none.id)).status).toBe(200)
    expect(await w.deps.objects.verify(A(), none.id)).toEqual({ state: 'rejected', reason: 'missing' })
  })
})

describe('what goes wrong on the way', () => {
  describe('an upload of the server', () => {
    const type = 'application/octet-stream'
    async function sent(service: ObjectsService) {
      const ref = await service.beginServerUpload({ orgId: A(), class: 'chat_move', contentType: type })
      await service.putServerPart(ref, 1, part(3), TAIL)
      return { ...ref, partCount: 1, sizeBytes: TAIL, sha256: null, fileName: 'chat.move', contentType: type, createdBy: editor().userId }
    }

    test('finished twice at the same moment: one row, and the slower call does not take the file away', async () => {
      // Both join the parts before one of them writes its row, as two calls at the same moment can
      let bothJoined = () => {}
      const joined = new Promise<void>((resolve) => { bothJoined = resolve })
      let calls = 0
      const { service } = serviceWith((inner) => {
        let first: ReturnType<ObjectStore['completeMultipart']> | undefined
        return {
          completeMultipart: async (...args) => {
            const answer = await (first ??= inner.completeMultipart(...args))
            if (++calls === 2) bothJoined()
            await joined
            return answer
          },
        }
      })
      const upload = await sent(service)
      const ends = await Promise.allSettled([service.finishServerUpload(upload), service.finishServerUpload(upload)])
      expect(ends.map((end) => end.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(sha(await readBack(upload.objectId, service))).toBe(sha(part(3)))
    })

    test('whose row does not come to be leaves nothing', async () => {
      const { service, store } = serviceWith(() => ({}))
      let key = ''
      const end = service.finishServerUpload(await sent(service), async (_tx, row) => {
        key = row.key
        throw new Error('not now')
      })
      expect(await end.catch((e: Error) => e.message)).toBe('not now')
      expect(key).not.toBe('')
      expect(await store.head('objects', key)).toBeNull()
    })
  })

  test('the server stops after the parts were joined: the next run goes on with the checks', async () => {
    let stops = true
    const s = serviceWith((inner) => ({
      async head(bucket, key) {
        if (stops) {
          stops = false
          throw new Error('the worker stopped here')
        }
        return inner.head(bucket, key)
      },
    }))
    const o = await begin(editor(), { service: s.service })
    for (const n of [1, 2, 3]) await s.send(o.id, n)
    await s.finish(o.id)
    await expect(s.service.verify(A(), o.id)).rejects.toThrow('the worker stopped here')
    expect((await row(o.id))?.state).toBe('verifying')
    expect(await s.service.verify(A(), o.id)).toEqual({ state: 'ready' })
    expect(sha(await readBack(o.id, s.service))).toBe(sha(FILE))
  })

  test('the storage forgot what was sent of it: said once, and it can be sent again from the beginning', async () => {
    const s = serviceWith(() => ({}))
    const o = await begin(editor(), { service: s.service })
    await s.send(o.id, 1)
    await s.store.abortMultipart(o.bucket, o.key, (await row(o.id))!.upload_id!)
    await expect(s.send(o.id, 2)).rejects.toMatchObject({ code: 'conflict', details: { reason: 'upload_gone' } })
    expect(await row(o.id)).toMatchObject({ state: 'pending', upload_id: null, parts: null })
    for (const n of [2, 1, 3]) await s.send(o.id, n)
    await s.finish(o.id)
    expect(await s.service.verify(A(), o.id)).toEqual({ state: 'ready' })
  })

  test('the storage does not answer for one part: that part alone is sent again', async () => {
    let isAway = false
    const s = serviceWith((inner) => ({
      async uploadPart(...args: Parameters<ObjectStore['uploadPart']>) {
        if (isAway) throw new Error('away')
        return inner.uploadPart(...args)
      },
    }))
    const o = await begin(editor(), { service: s.service })
    await s.send(o.id, 1)
    isAway = true
    await expect(s.send(o.id, 2)).rejects.toThrow('away')
    isAway = false
    expect((await w.t.db.withOrg(A(), (tx) => s.service.partsOf(tx, o.id, editor().userId))).here).toEqual([1])
    for (const n of [2, 3]) await s.send(o.id, n)
    await s.finish(o.id)
    expect(await s.service.verify(A(), o.id)).toEqual({ state: 'ready' })
  })

  test('deleted while a part is on its way: the part is not found, and nothing of the file stays', async () => {
    const o = await begin()
    await put(editor(), o.id, 1, part(1))
    const uploadId = (await row(o.id))!.upload_id!
    await w.t.db.withOrg(A(), (tx) => w.deps.objects.delete(tx, A(), o.id))
    expect((await put(editor(), o.id, 2, part(2))).status).toBe(404)
    await w.deps.objects.purge(A(), o.id)
    expect(await row(o.id)).toBeUndefined()
    expect(await w.deps.objectStore.uploadPart(o.bucket, o.key, uploadId, 1, part(3), TAIL).catch((e: unknown) => e)).toBeInstanceOf(MultipartIncompleteError)
  })
})
