/**
 * Object storage in the service (PLT-17 steps 2 and 3), without a storage server: the development route answers the
 * signed URLs of the `memory` and `fs` stores and is refused in production; `/readyz` has an `object_storage` check;
 * a process whose buckets do not answer stops at startup with a `fatal` line naming them, never a credential.
 * The `s3` driver against the local S3-compatible server is in test/object-storage.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import { ReadinessRegistry } from '../../health/readiness.ts'
import { baseEnv, spawnPlatform } from '../../../../test/helpers/process.ts'
import { buildTestApp } from '../../../../test/helpers/test-app.ts'
import { DEV_OBJECTS_PATH } from '../dev-signing.ts'
import { registerObjectStorageReadiness, unavailableStore } from '../index.ts'
import { createMemoryStore } from '../local-stores.ts'
import type { ObjectStore } from '../object-store.ts'

const key = () => `orgs/${crypto.randomUUID()}/dev_demo/${crypto.randomUUID()}`

describe('the development objects route', () => {
  test('answers the signed PUT and GET of the test app’s store, under PLATFORM_PUBLIC_URL; a changed token is 403', async () => {
    const app = buildTestApp()
    const store = app.deps.objectStore
    expect(store.driver).toBe('memory')
    const k = key()
    const body = new TextEncoder().encode('hello from storage.ts demo')
    const put = await store.presignPut('objects', k, { expiresInSeconds: 900, contentType: 'text/plain', sizeBytes: body.length })
    const putUrl = new URL(put.url)
    expect(`${putUrl.origin}`).toBe(new URL(app.config.publicUrl).origin)
    expect(putUrl.pathname.startsWith(DEV_OBJECTS_PATH)).toBe(true)
    expect((await app.request(putUrl.pathname, { method: 'PUT', headers: put.headers, body })).status).toBe(200)
    const get = await store.presignGet('objects', k, { expiresInSeconds: 300, downloadName: 'demo.txt', contentType: 'text/plain' })
    const res = await app.request(new URL(get.url).pathname)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="demo.txt"; filename*=UTF-8''demo.txt`)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await res.text()).toBe('hello from storage.ts demo')
    const path = new URL(get.url).pathname
    const tampered = `${path.slice(0, -2)}${path.endsWith('A') ? 'BB' : 'AA'}`
    expect((await app.request(tampered)).status).toBe(403)
    // The token is for GET: a PUT with it is refused; other methods answer 405 (the path has GET and PUT only).
    expect((await app.request(path, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: 'x' })).status).toBe(403)
    expect((await app.request(path, { method: 'DELETE' })).status).toBe(405)
  })

  test('is refused in production (and staging): a process there may not build an app with a local store', () => {
    for (const env of ['production', 'staging'] as const) {
      expect(() => buildTestApp({ config: { env, publicUrl: 'https://app.example.com', publicOrigin: 'https://app.example.com', allowedOrigins: ['https://app.example.com'] }, deps: { objectStore: createMemoryStore({ baseUrl: 'https://app.example.com' }) } })).toThrow(
        `The development objects route /api/v1/dev/objects/:token is refused in ${env}`,
      )
    }
    // With the default store outside development and test (one that refuses every call), there is no such route.
    const app = buildTestApp({ config: { env: 'production', publicUrl: 'https://app.example.com', publicOrigin: 'https://app.example.com', allowedOrigins: ['https://app.example.com'] } })
    expect(app.publicApp.bound.some((r) => r.id === 'dev.objects')).toBe(false)
  })
})

describe('readiness', () => {
  const store = (check: ObjectStore['check']): ObjectStore => ({ ...unavailableStore(), check })

  test('object_storage is ok when both buckets answer, failed when one does not, timeout when a check hangs', async () => {
    const ok = new ReadinessRegistry(200)
    registerObjectStorageReadiness(ok, store(async () => ({ ok: true })))
    expect(await ok.evaluate()).toEqual({ ready: true, checks: { object_storage: 'ok' } })
    const failed = new ReadinessRegistry(200)
    registerObjectStorageReadiness(failed, store(async (b) => (b === 'exports' ? { ok: false, problem: 'the exports bucket "x" does not exist' } : { ok: true })))
    expect(await failed.evaluate()).toEqual({ ready: false, checks: { object_storage: 'failed' } })
    const hung = new ReadinessRegistry(200)
    registerObjectStorageReadiness(hung, store(() => new Promise(() => {})))
    expect(await hung.evaluate()).toEqual({ ready: false, checks: { object_storage: 'timeout' } })
  })

  test('a store that every instance reached before and that goes away takes none of them out; another check does', async () => {
    let answers = false
    const readiness = new ReadinessRegistry(200)
    registerObjectStorageReadiness(readiness, store(async () => (answers ? { ok: true } : { ok: false, problem: 'the objects bucket "x" is not reachable (SlowDown)', isAway: true })))
    let database = true
    readiness.register({ name: 'database', check: async () => { if (!database) throw new Error('gone') } })
    expect(await readiness.evaluate()).toEqual({ ready: false, checks: { object_storage: 'failed', database: 'ok' } })
    answers = true
    expect(await readiness.evaluate()).toEqual({ ready: true, checks: { object_storage: 'ok', database: 'ok' } })
    answers = false
    expect(await readiness.evaluate()).toEqual({ ready: true, checks: { object_storage: 'failed', database: 'ok' } })
    database = false
    expect(await readiness.evaluate()).toEqual({ ready: false, checks: { object_storage: 'failed', database: 'failed' } })
    database = true
    expect((await readiness.evaluate()).ready).toBe(true)
  })
})

describe('startup', () => {
  test('while the store answers 503 the process starts, gets no traffic until the store answers, and keeps it when the store goes away again', async () => {
    let status = 503
    const bucket = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch: () => new Response(`<Error><Code>${status === 503 ? 'SlowDown' : 'NoSuchKey'}</Code></Error>`, { status, headers: { 'content-type': 'application/xml' } }),
    })
    const p = spawnPlatform(['bun', 'test/fixtures/platform-process.ts'], {
      env: baseEnv({
        OBJECT_STORAGE_DRIVER: 's3', OBJECT_STORAGE_ENDPOINT: `http://127.0.0.1:${bucket.port}`, OBJECT_STORAGE_FORCE_PATH_STYLE: 'true',
        OBJECT_STORAGE_BUCKET: 'nexgile-startup-objects', OBJECT_STORAGE_EXPORTS_BUCKET: 'nexgile-startup-exports',
        OBJECT_STORAGE_ACCESS_KEY_ID: 'startup-test-id', OBJECT_STORAGE_SECRET_ACCESS_KEY: 'not-a-real-secret',
      }),
    })
    try {
      const { publicPort } = await p.waitForListening(30_000)
      const away = p.entries().find((e) => e.event === 'object_storage_away')
      expect(away).toMatchObject({ level: 'warn', problems: [expect.stringContaining('nexgile-startup-objects'), expect.stringContaining('nexgile-startup-exports')] })
      const ready = async () => {
        const answer = await fetch(`http://127.0.0.1:${publicPort}/readyz`)
        return [answer.status, ((await answer.json()) as { checks: Record<string, string> }).checks.object_storage]
      }
      expect(await ready()).toEqual([503, 'failed'])
      status = 404
      expect(await ready()).toEqual([200, 'ok'])
      status = 503
      expect(await ready()).toEqual([200, 'failed'])
    } finally {
      p.kill('SIGTERM')
      await p.exited
      await bucket.stop(true)
    }
  }, 60_000)

  test('a process whose buckets do not answer exits 1 with a fatal line naming both buckets and no credential', async () => {
    const secret = `not-a-real-secret-${crypto.randomUUID()}`
    const p = spawnPlatform(['bun', 'test/fixtures/platform-process.ts'], {
      env: baseEnv({
        OBJECT_STORAGE_DRIVER: 's3',
        OBJECT_STORAGE_ENDPOINT: 'http://127.0.0.1:9',
        OBJECT_STORAGE_BUCKET: 'nexgile-startup-objects',
        OBJECT_STORAGE_EXPORTS_BUCKET: 'nexgile-startup-exports',
        OBJECT_STORAGE_ACCESS_KEY_ID: 'startup-test-id',
        OBJECT_STORAGE_SECRET_ACCESS_KEY: secret,
      }),
    })
    const fatal = await p.waitFor((e) => e.event === 'object_storage_unusable', 30_000)
    expect(await p.exited).toBe(1)
    expect(fatal.level).toBe('fatal')
    expect(String(fatal.msg)).toContain('the objects bucket "nexgile-startup-objects" is not reachable')
    expect(String(fatal.msg)).toContain('the exports bucket "nexgile-startup-exports" is not reachable')
    expect(p.lines.join('\n')).not.toContain(secret)
    expect(p.entries().some((e) => e.event === 'listening')).toBe(false)
  }, 60_000)
})
