/**
 * The forms of the object store (RTM-1, SHP-1): a folder, and a bucket of S3 and a container of Azure as made-up services of this process. No
 * database, no network. The same tests with real services:
 *
 *   docker compose -f infra/compose.yaml up -d s3
 *   AGENTS_TEST_S3=http://127.0.0.1:9500/<bucket> AGENTS_TEST_S3_KEY=<id>:<secret> bun test src/store/__tests__/objects.test.ts
 *   AGENTS_TEST_AZURE=https://127.0.0.1:10000/devstoreaccount1/<container> AGENTS_TEST_AZURE_TOKEN=<token> bun test …
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { createHash } from 'node:crypto'
import { signedForAws } from '../../http/aws.ts'
import { AccessProblem, AzureObjects, FolderObjects, S3Objects, sha256, StoreError, type ObjectStore } from '../index.ts'
import { foldersWithNames } from '../objects.ts'
import { fitsJsonb, keepValue, loadValue } from '../values.ts'

const folder = await mkdtemp(join(tmpdir(), 'nexgile-agents-objects-'))

/** What a bucket needs: PUT, GET, DELETE and a list of keys, 3 for each page. It checks that a request is signed with our key. */
const bucket = new Map<string, Uint8Array>()
let isDown = false
const service = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const url = new URL(request.url)
    const fault = (status: number, code: string) => new Response(`<?xml version="1.0"?><Error><Code>${code}</Code><Message>made up</Message></Error>`, { status, headers: { 'content-type': 'application/xml' } })
    if (isDown) return fault(503, 'SlowDown')
    if (!(request.headers.get('authorization') ?? '').includes('Credential=test-key/')) return fault(403, 'AccessDenied')
    const [, name, ...rest] = decodeURIComponent(url.pathname).split('/')
    if (name !== 'agents') return fault(404, 'NoSuchBucket')
    const key = rest.join('/')
    if (request.method === 'GET' && key === '') {
      const keys = [...bucket.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix') ?? '')).sort()
      const page = keys.slice(0, 3)
      const contents = page.map((k) => `<Contents><Key>${k}</Key><Size>${bucket.get(k)!.length}</Size><LastModified>2026-12-01T00:00:00.000Z</LastModified><ETag>"x"</ETag></Contents>`).join('')
      return new Response(`<?xml version="1.0"?><ListBucketResult><Name>agents</Name><KeyCount>${page.length}</KeyCount><IsTruncated>${keys.length > 3}</IsTruncated>${contents}</ListBucketResult>`, { headers: { 'content-type': 'application/xml' } })
    }
    if (request.method === 'PUT') {
      const given = new Uint8Array(await request.arrayBuffer())
      // a bucket that lets nobody change what was written asks for it
      if (request.headers.get('content-md5') !== createHash('md5').update(given).digest('base64')) return fault(400, 'InvalidRequest')
      bucket.set(key, given)
      return new Response(null, { headers: { etag: '"x"' } })
    }
    if (request.method === 'DELETE') {
      bucket.delete(key)
      return new Response(null, { status: 204 })
    }
    const bytes = bucket.get(key)
    return bytes ? new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes)) : fault(404, 'NoSuchKey')
  },
})
afterAll(async () => {
  await service.stop(true)
  await rm(folder, { recursive: true, force: true })
})

/** What a container of Azure needs: Put Blob, Get Blob, Delete Blob and List Blobs. The token `first` was taken back. */
const container = new Map<string, Uint8Array>()
const azureAsked: string[] = []
const azureService = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  async fetch(request) {
    const url = new URL(request.url)
    const fault = (status: number, code: string) => new Response(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`, { status, headers: { 'x-ms-error-code': code } })
    azureAsked.push(`${request.method} ${request.headers.get('authorization')}`)
    if (isDown) return fault(503, 'ServerBusy')
    if (request.headers.get('authorization') !== 'Bearer second') return fault(401, 'InvalidAuthenticationInfo')
    if (!request.headers.get('x-ms-version')) return fault(400, 'InvalidHeaderValue')
    const [, name, ...rest] = decodeURIComponent(url.pathname).split('/')
    if (name === 'closed') return fault(403, 'AuthorizationPermissionMismatch')
    if (name !== 'agents') return fault(404, 'ContainerNotFound')
    const key = rest.join('/')
    if (request.method === 'GET' && url.searchParams.get('comp') === 'list') {
      const names = [...container.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix') ?? '')).sort().slice(0, 3)
      return new Response(`<?xml version="1.0"?><EnumerationResults ContainerName="agents"><Blobs>${names.map((k) => `<Blob><Name>${k}</Name><Properties><Content-Length>1</Content-Length></Properties></Blob>`).join('')}</Blobs><NextMarker /></EnumerationResults>`)
    }
    if (request.method === 'PUT') {
      const given = new Uint8Array(await request.arrayBuffer())
      if (request.headers.get('x-ms-blob-type') !== 'BlockBlob' || request.headers.get('content-md5') !== createHash('md5').update(given).digest('base64')) return fault(400, 'Md5Mismatch')
      container.set(key, given)
      return new Response(null, { status: 201 })
    }
    if (request.method === 'DELETE') return container.delete(key) ? new Response(null, { status: 202 }) : fault(404, 'BlobNotFound')
    const bytes = container.get(key)
    return bytes ? new Response(new Uint8Array(bytes)) : fault(404, 'BlobNotFound')
  },
})
afterAll(() => azureService.stop(true))

const asKey = (accessKeyId = 'test-key') => async () => ({ accessKeyId, secretAccessKey: 'hidden-word' })
const s3 = (options: Partial<ConstructorParameters<typeof S3Objects>[0]> = {}) => new S3Objects({ bucket: 'agents', endpoint: `http://127.0.0.1:${service.port}`, region: 'eu-central-1', credentials: asKey(), prefix: 'runtime', ...options })
const azure = (options: Partial<ConstructorParameters<typeof AzureObjects>[0]> = {}) =>
  new AzureObjects({ address: `http://127.0.0.1:${azureService.port}`, container: 'agents', token: async (refused) => (refused === 'first' ? 'second' : 'first'), prefix: 'runtime', ...options })
const stores: Array<[string, ObjectStore]> = [
  ['a folder', new FolderObjects(join(folder, 'store'))],
  ['S3', s3()],
  ['Azure Blob Storage', azure({ token: async () => 'second' })],
]
const { AGENTS_TEST_S3, AGENTS_TEST_S3_KEY, AGENTS_TEST_AZURE, AGENTS_TEST_AZURE_TOKEN } = process.env
const splitLast = (address: string): [string, string] => [address.slice(0, address.lastIndexOf('/')), address.slice(address.lastIndexOf('/') + 1)]
const ownPrefix = `test-${Date.now()}`
if (AGENTS_TEST_S3) {
  const [endpoint, name] = splitLast(AGENTS_TEST_S3)
  const [accessKeyId, secretAccessKey] = AGENTS_TEST_S3_KEY!.split(':') as [string, string]
  stores.push(['a real service that speaks S3', new S3Objects({ bucket: name, endpoint, credentials: async () => ({ accessKeyId, secretAccessKey }), prefix: ownPrefix })])
}
if (AGENTS_TEST_AZURE) {
  const [address, name] = splitLast(AGENTS_TEST_AZURE)
  stores.push(['a real service that speaks as Azure Blob Storage', new AzureObjects({ address, container: name, token: async () => AGENTS_TEST_AZURE_TOKEN!, prefix: ownPrefix })])
}
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)
const codeOf = async (work: Promise<unknown>): Promise<unknown> => work.then(() => 'done', (err: unknown) => (err instanceof StoreError ? err.code : err))

for (const [name, objects] of stores) {
  describe(name, () => {
    test('gives back what was written, whole, also zero bytes and 5 MB, and nothing for another key', async () => {
      const large = new Uint8Array(5 * 1024 * 1024).map((_, i) => i % 251)
      for (const [key, value] of [['finance/runs/r1/a', bytes('first')], ['finance/runs/r1/empty', new Uint8Array()], ['finance/runs/r1/large', large]] as const) {
        await objects.put(key, value)
        expect(sha256((await objects.get(key))!)).toBe(sha256(value))
      }
      expect(await objects.get('finance/runs/r1/none')).toBeNull()
      expect(await objects.get('sales/runs/r1/a')).toBeNull()
      await objects.put('finance/runs/r1/a', bytes('second'))
      expect(new TextDecoder().decode((await objects.get('finance/runs/r1/a'))!)).toBe('second')
      await objects.check()
    })

    test('deletes what belongs to one run, page by page, and not the run whose name begins the same', async () => {
      for (let i = 0; i < 7; i++) await objects.put(`finance/runs/r2/${i}`, bytes(`${i}`))
      await objects.put('finance/runs/r22/a', bytes('other'))
      expect(await objects.deleteUnder('finance/runs/r2/')).toBe(7)
      expect(await objects.deleteUnder('finance/runs/r2/')).toBe(0)
      expect(await objects.get('finance/runs/r2/0')).toBeNull()
      expect(await objects.get('finance/runs/r22/a')).not.toBeNull()
    })

    test('a key cannot leave its place', async () => {
      for (const key of ['', 'a', '/a/b', 'a//b', 'a/../b', 'a/./b', 'a/b/', '../a/b', 'a/b\\c', 'a/.hidden', 'a/b\u0000', 'a/b c', `a/${'x'.repeat(300)}`]) {
        await expect(objects.put(key, bytes('x'))).rejects.toThrow('not a key')
        await expect(objects.get(key)).rejects.toThrow('not a key')
      }
      for (const prefix of ['', '/', 'a', '../', 'a/../../', 'a//']) await expect(objects.deleteUnder(prefix)).rejects.toThrow('prefix')
    })

    test('100 writers of the same key at once leave one whole value', async () => {
      const value = 'x'.repeat(200_000)
      const kept = await Promise.all(Array.from({ length: 100 }, () => keepValue(objects, 'finance', 'runs/r3', value)))
      expect(new Set(kept.map((k) => JSON.stringify(k))).size).toBe(1)
      expect(await loadValue(objects, 'finance', kept[0]!)).toBe(value)
      expect(await objects.deleteUnder('finance/runs/r3/')).toBe(1)
    })
  })
}

test('something is written into a folder that is deleted at this moment: both come to their end', async () => {
  const objects = new FolderObjects(folder)
  for (let i = 0; i < 300; i++) await Promise.all([objects.put(`finance/releases/r4/${i % 3}`, bytes(`${i}`)), objects.deleteUnder('finance/releases/r4/')])
  await objects.put('finance/releases/r4/last', bytes('last'))
  expect(await objects.get('finance/releases/r4/last')).not.toBeNull()
})

test('a folder holds no half file, what a stopped program left is not counted as a value, and it goes a day later', async () => {
  const root = join(folder, 'halves')
  const making = join(root, '.making')
  await mkdir(making, { recursive: true })
  for (const [name, hours] of [['yesterday', 25], ['today', 23]] as const) {
    await writeFile(join(making, name), 'half of the file of a customer')
    const then = new Date(Date.now() - hours * 60 * 60_000)
    await utimes(join(making, name), then, then)
  }
  const objects = new FolderObjects(root)
  await objects.put('finance/runs/r1/a', bytes('x'))
  expect(await readdir(join(root, 'finance/runs/r1'))).toEqual(['a'])
  for (const last = performance.now() + 3_000; (await readdir(making)).length > 1 && performance.now() < last; ) await Bun.sleep(5)
  expect(await readdir(making)).toEqual(['today'])
  await writeFile(join(root, 'finance/runs/r1/b.1234.part'), 'half, of an older version')
  expect(await objects.deleteUnder('finance/runs/r1/')).toBe(1)
  await expect(objects.get('.making/today')).rejects.toThrow('not a key')
})

test.skipIf(process.platform !== 'linux')('a program that is killed while it writes leaves nothing beside the values', async () => {
  const root = join(folder, 'killed')
  const program = `
    import { FolderObjects } from ${JSON.stringify(join(import.meta.dir, '../objects.ts'))}
    const objects = new FolderObjects(${JSON.stringify(root)})
    await objects.put('finance/files/f1/first', new Uint8Array(1))
    for (let n = 0; ; n++) await objects.put('finance/files/f1/large-' + n, new Uint8Array(30_000_000))
  `
  const child = Bun.spawn([process.execPath, '-e', program], { stdout: 'ignore', stderr: 'inherit' })
  const halves = async (): Promise<string[]> => readdir(join(root, '.making')).catch(() => [])
  for (const last = performance.now() + 15_000; (await halves()).length === 0 && performance.now() < last; ) await Bun.sleep(1)
  child.kill('SIGKILL')
  await child.exited
  for (const name of await readdir(join(root, 'finance/files/f1'))) expect(name).toMatch(/^first$|^large-\d+$/)
  expect((await halves()).length).toBeLessThan(2)
}, 20_000)

test('a value outlives a loss of power: its name and those of the folders that were made for it are on the disk before anybody hears of it', async () => {
  const root = join(folder, 'names')
  const run = join(root, 'finance/runs/r1')
  const synced: string[] = []
  const objects = new FolderObjects(root, async (one) => {
    // under its own name by then, not the one that it had while it was made
    if (synced.push(one) === 1) expect(await readdir(run)).toEqual(['a'])
  })
  await mkdir(folder, { recursive: true })
  await objects.put('finance/runs/r1/a', bytes('x'))
  expect(synced.splice(0)).toEqual([run, join(root, 'finance/runs'), join(root, 'finance'), root, folder])
  synced.push('before')
  await objects.put('finance/runs/r1/b', bytes('x'))
  expect(synced).toEqual(['before', run])
})

test('the folders above a value come to an end, in whatever form the system says which one it has made', () => {
  expect(foldersWithNames('/objects/a/b', undefined, posix)).toEqual(['/objects/a/b'])
  expect(foldersWithNames('/objects/a/b', '/objects/a', posix)).toEqual(['/objects/a/b', '/objects/a', '/objects'])
  const [value, a, objects] = ['D:\\objects\\a\\b', 'D:\\objects\\a', 'D:\\objects']
  // a Runtime on Windows did not start: it went up from D:\ to D:\ for ever, because the long form is never the same text
  for (const made of ['D:\\objects\\a', '\\\\?\\D:\\objects\\a', 'D:/objects/a']) expect(foldersWithNames(value, made, win32)).toEqual([value, a, objects])
  expect(foldersWithNames('\\\\files\\share\\a', '\\\\?\\UNC\\files\\share\\a', win32)).toEqual(['\\\\files\\share\\a', '\\\\files\\share\\'])
  // one that is nowhere above it
  expect(foldersWithNames(value, 'E:\\other', win32)).toEqual([value, a, objects, 'D:\\'])
})

test('a folder that cannot be written says so', async () => {
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'a-file'), 'x')
  const objects = new FolderObjects(join(folder, 'a-file'))
  expect(await codeOf(objects.put('finance/runs/r1/a', bytes('x')))).toBe('unreachable')
  expect(await codeOf(objects.check())).toBe('unreachable')
})

const problemOf = async (work: Promise<unknown>) => work.then(() => 'done', (err: unknown) => (err instanceof StoreError ? `${err.code}: ${err.message}` : err))

test('a service that refuses or is down is an error with its code and without the key', async () => {
  expect(await problemOf(s3({ credentials: asKey('another-key') }).get('finance/runs/r1/a'))).toBe('unreachable: The object store (S3) refused to read: AccessDenied.')
  expect(await problemOf(s3({ credentials: asKey('another-key') }).put('finance/runs/r1/a', bytes('x')))).toBe('unreachable: The object store (S3) refused to write: AccessDenied.')
  // not the same as "nothing is there"
  expect(await problemOf(s3({ bucket: 'none' }).get('finance/runs/r1/a'))).toBe('unreachable: The object store (S3) refused to read: NoSuchBucket.')
  const second = { token: async () => 'second' }
  expect(await problemOf(azure({ ...second, container: 'none' }).get('finance/runs/r1/a'))).toBe('unreachable: The object store (Azure Blob Storage) refused to read: ContainerNotFound.')
  expect(await problemOf(azure({ ...second, container: 'closed' }).check())).toBe('unreachable: The object store (Azure Blob Storage) refused to write: AuthorizationPermissionMismatch.')
  expect(await problemOf(azure({ token: async () => 'never right' }).check())).toBe('unreachable: The object store (Azure Blob Storage) refused to write: InvalidAuthenticationInfo.')
  isDown = true
  try {
    for (const objects of [s3(), azure(second)]) for (const work of [objects.get('finance/runs/r1/a'), objects.deleteUnder('finance/runs/r1/')]) expect(await problemOf(work)).toMatch(/^unreachable: .*(SlowDown|ServerBusy)\.$/)
  } finally {
    isDown = false
  }
  expect(await problemOf(s3({ endpoint: 'http://127.0.0.1:1' }).check())).toMatch(/^unreachable: The object store \(S3\) cannot be reached at 127\.0\.0\.1:1 \(\w+\)\.$/)
})

test('a region that there is not is seen in the address at which the bucket was looked for', async () => {
  const gone = async (): Promise<Response> => {
    throw Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' })
  }
  expect(await problemOf(s3({ bucket: 'acme', region: 'eu-centrl-1', endpoint: undefined, fetch: gone }).check())).toBe('unreachable: The object store (S3) cannot be reached at acme.s3.eu-centrl-1.amazonaws.com (ENOTFOUND).')
})

test('the reason stands apart from the message, for the log: a word of the service or of the network, with no address and no key', async () => {
  const why = async (work: Promise<unknown>) => work.then(() => 'done', (err: unknown) => (err instanceof StoreError ? err.objectStore : err))
  expect(await why(s3({ credentials: asKey('another-key') }).get('finance/runs/r1/a'))).toBe('AccessDenied, asked to read')
  expect(await why(s3({ bucket: 'none' }).check())).toBe('NoSuchBucket, asked to write')
  expect(await why(azure({ token: async () => 'second', container: 'closed' }).deleteUnder('finance/runs/r1/'))).toBe('AuthorizationPermissionMismatch, asked to list')
  expect(await why(s3({ endpoint: 'http://127.0.0.1:1' }).check())).toMatch(/^\w+$/)
  // a page of something else that stands at this address
  const page: typeof fetch = Object.assign(async () => new Response('<html>hidden-word</html>', { status: 403 }), fetch)
  expect(await why(s3({ fetch: page }).check())).toBe('HTTP 403, asked to write')
  const never: typeof fetch = Object.assign(() => new Promise<never>(() => {}), fetch)
  expect(await why(s3({ fetch: never, silenceMs: 50 }).check())).toBe('no answer for 0 seconds')
  await writeFile(join(folder, 'another-file'), 'x')
  expect(await why(new FolderObjects(join(folder, 'another-file')).check())).toMatch(/^E[A-Z]+$/)
  // what the database says is not the object store's
  expect(new StoreError('unreachable', 'The database does not answer.').objectStore).toBeUndefined()
})

test('the MD5 of what is written goes only to a bucket that asks for it, which is refused once and then never again', async () => {
  for (const wants of [false, true]) {
    const asked: string[] = []
    const answers: typeof fetch = Object.assign(async (_: unknown, init?: RequestInit) => {
      const given = new Headers(init!.headers).get('content-md5')
      asked.push(`${init!.method} ${given === null ? 'without' : given === createHash('md5').update(init!.body as Uint8Array).digest('base64') ? 'with' : 'with a wrong one'}`)
      return wants && init!.method === 'PUT' && given === null ? new Response('<Error><Code>MissingContentMD5</Code></Error>', { status: 400 }) : new Response(null, { status: 200 })
    }, fetch)
    for (const objects of [s3({ fetch: answers }), azure({ fetch: answers, token: async () => 'second' })]) {
      for (const name of ['a', 'b']) await objects.put(`finance/runs/r1/${name}`, bytes(name))
      await objects.get('finance/runs/r1/a')
      expect(asked.splice(0)).toEqual(wants ? ['PUT without', 'PUT with', 'PUT with', 'GET without'] : ['PUT without', 'PUT without', 'GET without'])
    }
  }
  // what the service refuses for another reason, it is asked twice, and the reason stays the one of the service
  let times = 0
  const refuses: typeof fetch = Object.assign(async () => (times++, new Response('<Error><Code>InvalidArgument</Code></Error>', { status: 400 })), fetch)
  await expect(s3({ fetch: refuses }).put('finance/runs/r1/a', bytes('x'))).rejects.toThrow('The object store (S3) refused to write: InvalidArgument.')
  expect(times).toBe(2)
})

test('a digest that somebody has counted already is not counted again, and a wrong one does not get through', async () => {
  const digests: Array<string | null> = []
  const reads: typeof fetch = Object.assign(async (_: unknown, init?: RequestInit) => {
    const digest = new Headers(init!.headers).get('x-amz-content-sha256')
    digests.push(digest)
    return digest === sha256(init!.body as Uint8Array) ? new Response(null, { status: 200 }) : new Response('<Error><Code>XAmzContentSHA256Mismatch</Code></Error>', { status: 400 })
  }, fetch)
  const objects = s3({ fetch: reads })
  await objects.put('finance/runs/r1/a', bytes('x'), sha256(bytes('x')))
  await objects.put('finance/runs/r1/a', bytes('x'))
  expect(digests).toEqual([sha256(bytes('x')), sha256(bytes('x'))])
  expect(await codeOf(objects.put('finance/runs/r1/a', bytes('x'), sha256(bytes('y'))))).toBe('unreachable')
})

describe('a service that says nothing', () => {
  /** `says`: how a request is answered. The rest never comes. */
  const open = (says: (asked: number) => Response | Promise<Response>) => {
    let asked = 0
    const quiet = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: () => says(++asked) })
    return { stores: [s3({ endpoint: `http://127.0.0.1:${quiet.port}`, silenceMs: 150 }), azure({ address: `http://127.0.0.1:${quiet.port}`, token: async () => 'second', silenceMs: 150 })], asked: () => asked, close: () => quiet.stop(true) }
  }
  const pieces = (count: number, everyMs: number, isWhole: boolean) =>
    new Response(new ReadableStream({
      async start(controller) {
        for (let i = 0; i < count; i++) {
          controller.enqueue(bytes(`${i},`))
          await Bun.sleep(everyMs)
        }
        if (isWhole) controller.close()
      },
    }))
  const never = new Promise<never>(() => {})

  test('it is away after two short silences, whether nothing came or the half of it', async () => {
    for (const says of [() => never, () => pieces(2, 10, false)]) {
      const { stores, asked, close } = open(says)
      try {
        for (const [at, objects] of stores.entries()) {
          for (const work of [() => objects.get('finance/runs/r1/a'), () => objects.put('finance/runs/r1/a', bytes('x'))]) {
            const before = asked()
            const began = performance.now()
            const problem = (await work().catch((err: unknown) => err)) as StoreError
            expect([problem.code, problem.message]).toEqual(['unreachable', expect.stringMatching(new RegExp(`^The object store \\(${['S3', 'Azure Blob Storage'][at]}\\) cannot be reached at 127\\.0\\.0\\.1:\\d+ \\(no answer for 0 seconds\\)\\.$`))])
            expect(asked() - before).toBe(2)
            expect(performance.now() - began).toBeLessThan(3_000)
          }
        }
      } finally {
        await close()
      }
    }
  }, 20_000)

  test('one that is slow and still gives a sign of life is waited for, also when all of it takes longer', async () => {
    const { stores, close } = open(() => pieces(8, 60, true))
    try {
      for (const objects of stores) expect(new TextDecoder().decode((await objects.get('finance/runs/r1/a'))!)).toBe('0,1,2,3,4,5,6,7,')
    } finally {
      await close()
    }
  })

  test('one old connection that was cut without a word is no outage', async () => {
    const { stores, asked, close } = open((count) => (count === 1 ? never : new Response('there')))
    try {
      expect(new TextDecoder().decode((await stores[0]!.get('finance/runs/r1/a'))!)).toBe('there')
      expect(asked()).toBe(2)
    } finally {
      await close()
    }
  })

  test('an identity that nobody gives counts too', async () => {
    const problem = (await s3({ credentials: () => never, silenceMs: 100 }).get('finance/runs/r1/a').catch((err: unknown) => err)) as StoreError
    expect(problem.code).toBe('unreachable')
  })
})

test('a program without an identity says which setting to look at, and does not ask', async () => {
  const nobody = async () => {
    throw new AccessProblem('this machine has no identity. Look at "objects.s3.access" in the settings.')
  }
  const before = azureAsked.length
  for (const objects of [s3({ credentials: nobody }), azure({ token: nobody })]) {
    const problem = (await objects.check().catch((err: unknown) => err)) as StoreError
    expect([problem.code, problem.message]).toEqual(['unreachable', expect.stringContaining('cannot be asked: this machine has no identity. Look at "objects.s3.access" in the settings.')])
    expect(problem.objectStore).toBe('this machine has no identity. Look at "objects.s3.access" in the settings.')
  }
  expect(azureAsked.length).toBe(before)
})

test('a service that comes back in time is no error, and a token of Azure that was taken back is asked for again', async () => {
  let calls = 0
  const limping: typeof fetch = Object.assign(async (...args: Parameters<typeof fetch>) => (++calls === 1 ? new Response('', { status: 503 }) : calls === 2 ? Promise.reject(Object.assign(new Error('gone'), { code: 'ECONNRESET' })) : fetch(...args)), fetch)
  const known = s3({ fetch: limping })
  // it has learned with an earlier one that this bucket asks for the MD5
  calls = 2
  await known.put('finance/runs/r9/a', bytes('early'))
  calls = 0
  await known.put('finance/runs/r9/a', bytes('late'))
  expect([calls, new TextDecoder().decode((await s3().get('finance/runs/r9/a'))!)]).toEqual([3, 'late'])
  // the one who has the tokens gives the new one from then on. What is asked for again only with the MD5 goes with the same token
  let current = 'first'
  const one = azure({ token: async (refused) => (current = refused === 'first' ? 'second' : refused === 'second' ? 'first' : current) })
  azureAsked.length = 0
  await one.put('finance/runs/r9/a', bytes('x'))
  expect(azureAsked.splice(0)).toEqual(['PUT Bearer first', 'PUT Bearer second', 'PUT Bearer second'])
  current = 'first'
  await one.put('finance/runs/r9/a', bytes('x'))
  expect(azureAsked).toEqual(['PUT Bearer first', 'PUT Bearer second'])
})

test('what a service keeps although it was deleted is an error and no endless round', async () => {
  const keeps: typeof fetch = Object.assign(async (input: string | URL | Request, init?: RequestInit) => (init?.method === 'DELETE' ? new Response(null, { status: 204 }) : fetch(input, init)), fetch)
  await s3().put('finance/runs/r8/a', bytes('x'))
  expect(await codeOf(s3({ fetch: keeps }).deleteUnder('finance/runs/r8/'))).toBe('unreachable')
})

test('where a bucket is: Amazon by its region, a name with a dot in the path, another service at its address', async () => {
  const asked: string[] = []
  const nowhere: typeof fetch = Object.assign(async (input: string | URL | Request) => (asked.push(String(input)), new Response(null, { status: 200 })), fetch)
  for (const options of [{ bucket: 'acme', region: 'eu-central-1', endpoint: undefined }, { bucket: 'acme.agents', region: 'eu-central-1', endpoint: undefined }, { bucket: 'acme', region: 'cn-north-1', endpoint: undefined }, { bucket: 'acme', endpoint: 'https://store.example.com/s3/' }]) await s3({ ...options, fetch: nowhere }).put('finance/runs/a', bytes('x'))
  expect(asked).toEqual(['https://acme.s3.eu-central-1.amazonaws.com/runtime/finance/runs/a', 'https://s3.eu-central-1.amazonaws.com/acme.agents/runtime/finance/runs/a', 'https://acme.s3.cn-north-1.amazonaws.com.cn/runtime/finance/runs/a', 'https://store.example.com/s3/acme/runtime/finance/runs/a'])
})

test("the signature is the one of Amazon's own examples", () => {
  // https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html, with the key that the page itself shows
  const sign = (path: string, more: { query?: Record<string, string>; headers?: Record<string, string> }) =>
    signedForAws({ method: 'GET', host: 'examplebucket.s3.amazonaws.com', path, ...more }, { accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' }, { service: 's3', region: 'us-east-1', now: new Date('2013-05-24T00:00:00Z') }).authorization!.split('Signature=')[1]
  expect(sign('/test.txt', { headers: { range: 'bytes=0-9' } })).toBe('f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41')
  expect(sign('/', { query: { lifecycle: '' } })).toBe('fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543')
  expect(sign('/', { query: { prefix: 'J', 'max-keys': '2' } })).toBe('34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7')
})

test('a text of JSON that PostgreSQL would refuse is found', () => {
  for (const value of [{ a: '\u0000' }, '\ud800x', 'x\udfff', ['deep', ...[JSON.parse(`${'['.repeat(600)}${']'.repeat(600)}`)]]]) expect(fitsJsonb(JSON.stringify(value))).toBe(false)
  for (const value of ['👩‍👩‍👧‍👦', '[[[{{{', '\\', '"[', { 'a"]': ['}'] }]) expect(fitsJsonb(JSON.stringify(value))).toBe(true)
})
