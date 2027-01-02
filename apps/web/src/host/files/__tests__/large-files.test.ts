/**
 * WEB-14 step 6: large files through object storage, the web host's side (`../large-files.ts`,
 * `../hash.ts`, `../transfer-notices.ts`), with a stand-in platform client, PUT, hash and runner.
 */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  WORKSPACE_DOWNLOAD_MAX_BYTES,
  WORKSPACE_PREVIEW_MAX_BYTES,
  WORKSPACE_UPLOAD_MAX_BYTES,
  type PlatformErrorCode,
} from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { formatAttachmentBytes, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { FakePage } from '../../__tests__/fakes'
import { FileGone } from '../file-gone'
import { memoryKeeper } from '../kept-uploads'
import { CHECK_WAIT_MS } from '../send-file'
import { MiB, ORG, platformError, RUNNER_WS, storage, taking, WS, type StorageOptions } from './storage'
import { hashBlob, hashInWorker, HASH_SLICE_BYTES, type HashReply, type HashRequest, type HashWorker } from '../hash'
import {
  createLargeFiles,
  largeFileFailure,
  LargeFileError,
  transferContentType,
  transferFileName,
  type LargeFilesDeps,
  type UploadProgress,
} from '../large-files'
import { SignedPutError, xhrGetBytes, xhrPut, type UploadFile, type XhrLike } from '../signed-request'
import type { FileBreadcrumb } from '../read-limits'
import { downloadFolderWithNotice, downloadWithNotice, uploadFailureText, uploadWithNotice } from '../transfer-notices'

setupI18n()

const SHA = 'a'.repeat(64)

/** Words of a key with its values put in (i18next's `{{name}}`). */
const words = (key: keyof typeof en, values: Record<string, string | number> = {}) =>
  Object.entries(values).reduce<string>((text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)), en[key])

/** A file of `size` bytes that is never in memory (slices are empty Blobs). */
function bigFile(size: number, name = 'data.bin', type = 'application/octet-stream'): UploadFile {
  return { name, size, type, slice: () => new Blob([]) }
}

function setup(overrides: Partial<LargeFilesDeps> & { storage?: StorageOptions } = {}) {
  const { storage: options, ...deps } = overrides
  const store = storage(options)
  const take = taking(store)
  const invoked: Array<[string, unknown[]]> = []
  const followed: string[] = []
  let clock = 0
  let keys = 0
  const large = createLargeFiles({
    platform: store.platform,
    target: () => ({ orgId: ORG, workspaceId: WS }),
    runnerWorkspaceId: () => RUNNER_WS,
    invoke: async (channel, ...args) => {
      invoked.push([channel, args])
      if (channel === RPC_CHANNELS.file.IMPORT_TRANSFER) return take((args[1] as { transferId: string }).transferId)
      if (channel === RPC_CHANNELS.file.EXPORT_TRANSFER) return { transferId: 'transfer-d', objectId: 'object-d', sizeBytes: 300 * 1_000_000 }
      throw new Error(`no answer for ${channel}`)
    },
    hash: async (_file, options) => {
      options.onProgress?.(50, 100)
      options.onProgress?.(100, 100)
      return SHA
    },
    downloadUrl: url => { followed.push(url) },
    newKey: () => `key-${(keys += 1)}`,
    onBackAgain: () => () => {},
    sleep: async ms => { clock += ms },
    now: () => clock,
    ...deps,
  })
  return { large, store, invoked, followed, slept: () => clock }
}

const failureOf = (promise: Promise<unknown>) => promise.then(() => { throw new Error('expected a failure') }, (error: unknown) => error as LargeFileError)

describe('hashBlob (incremental SHA-256 in slices)', () => {
  test('the same digest as Node\'s crypto for sizes around the block and slice edges', async () => {
    const sizes = [0, 1, 55, 56, 63, 64, 65, 127, 128, 1000, 4097]
    for (const size of sizes) {
      const bytes = new Uint8Array(size).map((_, i) => (i * 31 + 7) & 0xff)
      const expected = createHash('sha256').update(bytes).digest('hex')
      for (const sliceBytes of [1, 7, 64, 1000, HASH_SLICE_BYTES]) {
        expect(await hashBlob(new Blob([bytes]), { sliceBytes })).toBe(expected)
      }
    }
  })

  test('a file over one slice: 8 MiB slices, progress after each, the right digest', async () => {
    const bytes = new Uint8Array(HASH_SLICE_BYTES * 2 + 5).map((_, i) => i & 0xff)
    const progress: Array<[number, number]> = []
    const digest = await hashBlob(new Blob([bytes]), { onProgress: (done, total) => progress.push([done, total]) })
    expect(digest).toBe(createHash('sha256').update(bytes).digest('hex'))
    expect(progress).toEqual([[HASH_SLICE_BYTES, bytes.length], [HASH_SLICE_BYTES * 2, bytes.length], [bytes.length, bytes.length]])
  })

  test('reads only through slice, never the whole file', async () => {
    const asked: Array<[number, number]> = []
    const blob = new Blob([new Uint8Array(100)])
    await hashBlob({ size: 100, slice: (start = 0, end = 100) => { asked.push([start, end]); return blob.slice(start, end) } }, { sliceBytes: 40 })
    expect(asked).toEqual([[0, 40], [40, 80], [80, 100]])
  })

  test('an aborted signal stops it', async () => {
    const controller = new AbortController()
    const reading = hashBlob(new Blob([new Uint8Array(100)]), { sliceBytes: 10, signal: controller.signal, onProgress: done => { if (done === 30) controller.abort() } })
    expect((await failureOf(reading) as unknown as Error).name).toBe('AbortError')
  })
})

class FakeWorker implements HashWorker {
  onmessage: ((event: { data: HashReply }) => void) | null = null
  onerror: ((event: unknown) => void) | null = null
  posted: HashRequest[] = []
  terminated = 0
  postMessage(message: HashRequest) { this.posted.push(message) }
  terminate() { this.terminated += 1 }
  reply(data: HashReply) { this.onmessage?.({ data }) }
}

describe('hashInWorker', () => {
  test('sends the file to the worker, reports its progress, answers its hash and ends it', async () => {
    const worker = new FakeWorker()
    const progress: number[] = []
    const file = new Blob(['abc'])
    const hashing = hashInWorker(file, { worker: () => worker, onProgress: done => progress.push(done) })
    expect(worker.posted).toEqual([{ file }])
    worker.reply({ type: 'progress', done: 1, total: 3 })
    worker.reply({ type: 'done', sha256: SHA })
    expect(await hashing).toBe(SHA)
    expect(progress).toEqual([1])
    expect(worker.terminated).toBe(1)
  })

  test('the worker\'s error and an abort reject and end it', async () => {
    const failing = new FakeWorker()
    const first = hashInWorker(new Blob(['a']), { worker: () => failing })
    failing.reply({ type: 'error', message: 'NotReadableError' })
    expect((await failureOf(first) as unknown as Error).message).toBe('NotReadableError')
    expect(failing.terminated).toBe(1)

    const controller = new AbortController()
    const stopped = new FakeWorker()
    const third = hashInWorker(new Blob(['a']), { worker: () => stopped, signal: controller.signal })
    controller.abort()
    expect((await failureOf(third) as unknown as Error).name).toBe('AbortError')
    expect(stopped.terminated).toBe(1)
    // A late answer after the abort changes nothing
    stopped.reply({ type: 'done', sha256: SHA })
  })

  test('a worker whose script did not arrive is no mistake of the file: the page hashes it itself', async () => {
    const broken = new FakeWorker()
    const progress: number[] = []
    const hashing = hashInWorker(new Blob(['abc']), { worker: () => broken, onProgress: done => progress.push(done) })
    broken.onerror?.(new Event('error'))
    expect(await hashing).toBe(await hashBlob(new Blob(['abc'])))
    expect(progress).toEqual([3])
    expect(broken.terminated).toBe(1)

    // a file that is gone is still said to be gone, and an abort still ends it
    const gone = new FakeWorker()
    const reading = hashInWorker({ size: 3, slice: () => ({ arrayBuffer: () => Promise.reject(new Error('NotFoundError')) }) as unknown as Blob }, { worker: () => gone })
    gone.onerror?.(new Event('error'))
    expect(await failureOf(reading)).toBeInstanceOf(FileGone)
    const controller = new AbortController()
    const last = new FakeWorker()
    const stopping = hashInWorker(new Blob(['abc']), { worker: () => last, signal: controller.signal })
    last.onerror?.(new Event('error'))
    controller.abort()
    expect((await failureOf(stopping) as unknown as Error).name).toBe('AbortError')
  })

  test('without a worker (or one that cannot start) the page hashes the file itself', async () => {
    const expected = createHash('sha256').update('hello').digest('hex')
    expect(await hashInWorker(new Blob(['hello']), { worker: () => null })).toBe(expected)
    expect(await hashInWorker(new Blob(['hello']), { worker: () => { throw new Error('CSP') } })).toBe(expected)
  })
})

describe('uploadLarge', () => {
  test('hash, create with the file\'s facts and a new key, the parts, complete, look until it is ready, import; phases in order', async () => {
    const { large, store, invoked } = setup({ storage: { looks: 1 } })
    const progress: UploadProgress[] = []
    const result = await large.uploadLarge(bigFile(20 * MiB, 'Data set.csv', 'text/csv;charset=utf-8'), { onProgress: p => progress.push(p) })
    expect(result).toEqual({ path: '/work/.nexgile/uploads/u1/data.bin', sha256: SHA })
    expect(store.calls.map(c => c.id)).toEqual(['fileTransfers.create', 'objects.get', 'objects.parts', 'objects.part', 'objects.part', 'objects.part', 'objects.complete', 'objects.get', 'objects.get'])
    const create = store.calls[0]!
    expect(create.input).toEqual({ params: { orgId: ORG, workspaceId: WS }, body: { fileName: 'Data set.csv', contentType: 'text/csv', sizeBytes: 20 * MiB, sha256: SHA } })
    expect(create.opts.idempotencyKey).toMatch(/^key-/)
    expect(store.of('objects.complete')[0]!.input).toEqual({ params: { orgId: ORG, objectId: 'object-1' } })
    expect(store.sent()).toEqual([1, 2, 3])
    expect(invoked).toEqual([[RPC_CHANNELS.file.IMPORT_TRANSFER, [RUNNER_WS, { transferId: 'transfer-1', dir: 'uploads' }]]])
    expect(progress).toEqual([
      { phase: 'hashing', percent: 0 }, { phase: 'hashing', percent: 50 }, { phase: 'hashing', percent: 100 },
      { phase: 'uploading', percent: 0 }, { phase: 'uploading', percent: 40 }, { phase: 'uploading', percent: 80 }, { phase: 'uploading', percent: 100 },
      { phase: 'checking' }, { phase: 'importing' },
    ])
    expect(store.cancelled()).toEqual([])
  })

  test('a new Idempotency-Key for each picked file', async () => {
    const { large, store } = setup()
    await large.uploadLarge(bigFile(20 * MiB, 'a.bin'))
    await large.uploadLarge(bigFile(20 * MiB, 'b.bin'))
    const keys = store.of('fileTransfers.create').map(c => c.opts.idempotencyKey)
    expect(new Set(keys).size).toBe(2)
  })

  test('over WORKSPACE_UPLOAD_MAX_BYTES: refused before it is read or anything is asked', async () => {
    let hashed = 0
    const { large, store } = setup({ hash: async () => { hashed += 1; return SHA } })
    const failure = await failureOf(large.uploadLarge(bigFile(WORKSPACE_UPLOAD_MAX_BYTES + 1)))
    expect(failure.reason).toBe('too_large')
    expect(failure.detail.limit).toBe(WORKSPACE_UPLOAD_MAX_BYTES)
    expect(hashed).toBe(0)
    expect(store.calls).toEqual([])
    // Exactly at the limit goes, in all its parts
    expect((await large.uploadLarge(bigFile(WORKSPACE_UPLOAD_MAX_BYTES))).path).toContain('uploads')
    expect(store.sent()).toEqual(Array.from({ length: 128 }, (_, i) => i + 1))
  })

  test('what passes is waited for: the line, a 503, too many at once', async () => {
    const { large, store, slept } = setup({
      storage: {
        fail: ({ id }, times) => {
          if (id === 'fileTransfers.create' && times === 1) throw platformError(429, 'rate_limited', { retryAfterSeconds: 42 })
          if (id === 'objects.part' && times === 2) throw platformError(503, 'unavailable')
          if (id === 'objects.part' && times === 4) throw platformError(0, 'network')
          if (id === 'objects.complete' && times === 1) throw platformError(0, 'timeout')
          return undefined
        },
      },
    })
    expect((await large.uploadLarge(bigFile(20 * MiB))).sha256).toBe(SHA)
    // The same key: the platform makes one upload of it
    expect(new Set(store.of('fileTransfers.create').map(c => c.opts.idempotencyKey)).size).toBe(1)
    expect(store.uploads.size).toBe(1)
    // Only the two parts that got no answer go again
    expect(store.sent().sort()).toEqual([1, 2, 2, 3, 3])
    expect(slept()).toBeGreaterThan(42_000)
  })

  test('the create route\'s refusals: 403 for the person, switched off, 409, 413 too large', async () => {
    const cases: Array<[Error, string, Record<string, unknown>]> = [
      [platformError(403, 'feature_disabled', { details: { flag: 'cloud.uploads' } }), 'disabled', {}],
      [platformError(409, 'conflict', { details: { reason: 'other' } }), 'failed', { code: 'other' }],
      [platformError(413, 'payload_too_large', { details: { maxBytes: 123 } }), 'too_large', { limit: 123 }],
      [platformError(403, 'forbidden'), 'forbidden', { code: 'forbidden', requestId: 'req-123' }],
    ]
    for (const [error, reason, detail] of cases) {
      const { large, invoked, store } = setup({ storage: { fail: ({ id }) => { if (id === 'fileTransfers.create') throw error } } })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB)))
      expect(failure.reason).toBe(reason as LargeFileError['reason'])
      expect(failure.detail).toMatchObject({ ...detail, phase: 'uploading' })
      expect(invoked).toEqual([])
      // No upload was made, so there is nothing to cancel
      expect(store.cancelled()).toEqual([])
    }
  })

  test('storage\'s check: a rejected object is `rejected`; no answer in time fails; the import never starts', async () => {
    const rejected = setup({ storage: { checks: true } })
    expect((await failureOf(rejected.large.uploadLarge(bigFile(20 * MiB)))).reason).toBe('rejected')
    expect(rejected.invoked).toEqual([])
    expect(rejected.store.cancelled()).toEqual(['transfer-1'])

    const slow = setup({ storage: { looks: 1e9 } })
    const failure = await failureOf(slow.large.uploadLarge(bigFile(20 * MiB)))
    expect(failure.detail.code).toBe('verify_timeout')
    expect(slow.slept()).toBeGreaterThanOrEqual(CHECK_WAIT_MS)
    // At most every three seconds
    expect(slow.store.of('objects.get').length).toBeLessThan(CHECK_WAIT_MS / 2_500)
    expect(slow.invoked).toEqual([])
    expect(slow.store.cancelled()).toEqual(['transfer-1'])
  })

  test('the runner\'s refusals: full disk, storage hash, a viewer, another hash in the answer; without a place to keep it, it is cancelled', async () => {
    const cases: Array<[unknown, string]> = [
      [Object.assign(new Error('The workspace is out of space'), { code: 'DISK_FULL', data: { reason: 'disk_full' } }), 'out_of_space'],
      [Object.assign(new Error('hash'), { code: 'TRANSFER_VERIFICATION_FAILED', data: { reason: 'checksum_mismatch' } }), 'rejected'],
      [Object.assign(new Error('role'), { code: 'FORBIDDEN_ROLE' }), 'forbidden'],
      [Object.assign(new Error('name'), { code: 'HANDLER_ERROR', data: { reason: 'bad_name' } }), 'bad_name'],
      [Object.assign(new Error('folder'), { code: 'HANDLER_ERROR', data: { reason: 'bad_folder' } }), 'folder_gone'],
      [Object.assign(new Error('folder'), { code: 'HANDLER_ERROR', data: { reason: 'closed_folder' } }), 'folder_closed'],
    ]
    for (const [error, reason] of cases) {
      const { large, store } = setup({ invoke: async () => { throw error } })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB)))
      expect(failure.reason).toBe(reason as LargeFileError['reason'])
      expect(failure.detail.phase).toBe('importing')
      expect(failure.detail.transferId).toBe('transfer-1')
      // The stored copy the runner did not take is cancelled, so it frees the person's place
      expect(store.cancelled()).toEqual(['transfer-1'])
    }
    const other = setup({ invoke: async () => ({ path: '/work/x', size: 1, sha256: 'b'.repeat(64) }) })
    expect((await failureOf(other.large.uploadLarge(bigFile(20 * MiB)))).detail.code).toBe('checksum_mismatch')
  })

  test('a workspace that starts again or cannot reach the platform is asked again', async () => {
    let times = 0
    const { large, store } = setup({
      invoke: async (_channel, _ws, request) => {
        times += 1
        if (times === 1) throw Object.assign(new Error('busy'), { code: 'HANDLER_ERROR', data: { reason: 'busy' } })
        if (times === 2) throw Object.assign(new Error('down'), { code: 'HANDLER_ERROR', data: { reason: 'platform_unavailable' } })
        return taking(store)((request as { transferId: string }).transferId)
      },
    })
    expect((await large.uploadLarge(bigFile(20 * MiB))).path).toBe('/work/.nexgile/uploads/u1/data.bin')
    expect(times).toBe(3)
    expect(store.of('fileTransfers.create')).toHaveLength(1)
  })

  test('Cancel in any phase before the import: cancelled, and nothing is imported', async () => {
    for (const phase of ['hashing', 'uploading', 'checking'] as const) {
      const controller = new AbortController()
      const { large, invoked, store } = setup({
        hash: async () => { if (phase === 'hashing') controller.abort(); return SHA },
        sleep: async () => { if (phase === 'checking') controller.abort() },
        storage: { looks: 3, fail: ({ id }, times) => { if (phase === 'uploading' && id === 'objects.part' && times === 2) controller.abort() } },
      })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB), { signal: controller.signal }))
      expect(failure.reason).toBe('cancelled')
      expect(invoked).toEqual([])
      // Cancelled before its create, nothing to cancel on the platform; after it, the upload is cancelled there,
      // without the page's own (aborted) signal
      expect(store.cancelled()).toEqual(phase === 'hashing' ? [] : ['transfer-1'])
      for (const c of store.of('fileTransfers.cancel')) expect(c.opts.signal).not.toBe(controller.signal)
    }
  })

  test('a cancel the platform refuses or never answers does not change the failure the person reads', async () => {
    for (const cancel of [platformError(503, 'unavailable'), new Error('offline')]) {
      const { large, store } = setup({ storage: { fail: ({ id }) => { if (id === 'objects.part') throw platformError(403, 'forbidden'); if (id === 'fileTransfers.cancel') throw cancel } } })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB)))
      expect([failure.reason, failure.detail.transferId]).toEqual(['forbidden', 'transfer-1'])
      expect(store.cancelled()).toEqual(['transfer-1'])
    }
  })

  test('the same file chosen again goes on where it was; another one of the same name and size begins anew', async () => {
    const keeper = memoryKeeper({ userId: 'u', orgId: ORG, workspaceId: WS })
    let isFull = true
    let content = SHA
    const made: { store?: ReturnType<typeof storage> } = {}
    const { large, store } = setup({
      keeper: () => keeper,
      hash: async () => content,
      invoke: async (_channel, _ws, request) => {
        if (isFull) throw Object.assign(new Error('full'), { code: 'DISK_FULL', data: { reason: 'disk_full' } })
        return taking(made.store!)((request as { transferId: string }).transferId)
      },
    })
    made.store = store
    const file = { ...bigFile(20 * MiB, 'a.bin'), lastModified: 7 }
    expect((await failureOf(large.uploadLarge(file))).reason).toBe('out_of_space')
    expect(store.cancelled()).toEqual([])
    expect(await keeper.list()).toHaveLength(1)
    isFull = false
    // Not one part goes a second time
    await large.uploadLarge(file)
    expect(store.sent()).toEqual([1, 2, 3])
    expect(store.uploads.size).toBe(1)
    expect(await keeper.list()).toEqual([])

    isFull = true
    await failureOf(large.uploadLarge(file))
    isFull = false
    content = 'c'.repeat(64)
    expect((await large.uploadLarge(file)).sha256).toBe(content)
    expect(store.uploads.size).toBe(3)
  })

  test('a file that is refused for good is not kept', async () => {
    const keeper = memoryKeeper({ userId: 'u', orgId: ORG, workspaceId: WS })
    const { large, store } = setup({ keeper: () => keeper, invoke: async () => { throw Object.assign(new Error('role'), { code: 'FORBIDDEN_ROLE' }) } })
    await failureOf(large.uploadLarge(bigFile(20 * MiB)))
    expect(await keeper.list()).toEqual([])
    expect(store.cancelled()).toEqual(['transfer-1'])
  })

  test('a page without the platform (a development runner) has no large files', async () => {
    const { large } = setup({ target: () => null })
    expect(large.available()).toBe(false)
    expect((await failureOf(large.uploadLarge(bigFile(20 * MiB)))).detail.code).toBe('no_platform')
    const noWorkspace = setup({ runnerWorkspaceId: () => null })
    expect(noWorkspace.large.available()).toBe(false)
  })
})

describe('the create route\'s inputs', () => {
  test('media type without parameters, lower case; anything else is octet-stream', () => {
    expect(transferContentType('text/csv;charset=utf-8')).toBe('text/csv')
    expect(transferContentType('Application/PDF')).toBe('application/pdf')
    expect(transferContentType('')).toBe('application/octet-stream')
    expect(transferContentType(undefined)).toBe('application/octet-stream')
    expect(transferContentType('not a type')).toBe('application/octet-stream')
    expect(transferContentType('a/b c')).toBe('application/octet-stream')
  })

  test('a name of at most 255 characters (the end, with its extension); an empty one is "upload"', () => {
    expect(transferFileName('  report.pdf ')).toBe('report.pdf')
    expect(transferFileName('')).toBe('upload')
    const long = `${'x'.repeat(300)}.tar.gz`
    expect(transferFileName(long)).toHaveLength(255)
    expect(transferFileName(long).endsWith('.tar.gz')).toBe(true)
  })
})

describe('downloadLarge and readLarge', () => {
  test('export on the runner, a signed link from the platform, the link followed; nothing read into the page', async () => {
    const { large, invoked, store, followed } = setup()
    await large.downloadLarge('/work/out/build.tar')
    expect(invoked).toEqual([[RPC_CHANNELS.file.EXPORT_TRANSFER, [RUNNER_WS, { path: '/work/out/build.tar' }]]])
    expect(store.calls.map(c => [c.id, c.input])).toEqual([['objects.downloadUrl', { params: { orgId: ORG, objectId: 'object-d' } }]])
    expect(followed).toEqual(['https://storage.test/get/object?sig=y'])
  })

  test('a folder goes the same way, as one .zip file, and what is not in it is told', async () => {
    const { large, invoked, followed } = setup({ invoke: async () => ({ transferId: 't', objectId: 'object-d', sizeBytes: 9, left: ['.git'] }) })
    const page = new FakePage()
    await downloadFolderWithNotice('/work/out/March 2027/', large, { page, breadcrumb: () => {}, newId: () => 'f1' })
    expect(followed).toEqual(['https://storage.test/get/object?sig=y'])
    expect(page.toasts.map(({ message, description }) => [message, description])).toEqual([['March 2027.zip', en['web.files.download.preparing']], [en['web.files.folder.without'].replace('{{name}}', 'March 2027.zip'), '.git']])
    expect(invoked.length === 0 || invoked[0]![0] === RPC_CHANNELS.file.EXPORT_FOLDER).toBe(true)
  })

  test('a folder with too many files or bytes says so, without Retry; one that changed can be tried again', async () => {
    const said = async (code: string, reason: string) => {
      const { large } = setup({ invoke: async () => { throw Object.assign(new Error('no'), { code, data: { reason } }) } })
      const page = new FakePage()
      await downloadFolderWithNotice('/work/out', large, { page, breadcrumb: () => {} })
      const { message, action } = page.toasts.at(-1)!
      return [message, action?.label]
    }
    expect(await said('TRANSFER_TOO_LARGE', 'too_many_files')).toEqual([en['web.files.folder.tooMany'].replace('{{max}}', '10,000'), undefined])
    expect(await said('TRANSFER_TOO_LARGE', 'folder_too_large')).toEqual([en['web.files.folder.tooLarge'].replace('{{limit}}', '2 GB'), undefined])
    expect(await said('HANDLER_ERROR', 'file_changed')).toEqual([en['web.files.downloadFailed'].replace('{{name}}', 'out.zip'), en['web.files.retry']])
  })

  test('the runner\'s too-large answer says 2 GiB; a refused link fails in the link phase', async () => {
    const big = setup({ invoke: async () => { throw Object.assign(new Error('too large'), { code: 'TRANSFER_TOO_LARGE' }) } })
    const failure = await failureOf(big.large.downloadLarge('/work/huge.bin'))
    expect(failure.reason).toBe('too_large')
    expect(failure.detail.limit).toBe(WORKSPACE_DOWNLOAD_MAX_BYTES)
    expect(big.followed).toEqual([])

    const refused = setup({ storage: { fail: () => { throw platformError(404, 'not_found') } } })
    const linkFailure = await failureOf(refused.large.downloadLarge('/work/a.bin'))
    expect(linkFailure.detail).toMatchObject({ phase: 'link', code: 'not_found' })
    expect(refused.followed).toEqual([])
  })

  test('readLarge reads the signed URL up to the preview limit, and refuses above it', async () => {
    const reads: string[] = []
    const { large } = setup({
      getBytes: async url => { reads.push(url); return new Uint8Array([37, 80, 68, 70]) },
      invoke: async () => ({ transferId: 't', objectId: 'object-d', sizeBytes: 40 * 1_000_000 }),
    })
    expect(await large.readLarge('/work/doc.pdf')).toEqual(new Uint8Array([37, 80, 68, 70]))
    expect(reads).toEqual(['https://storage.test/get/object?sig=y'])

    const tooBig = setup({ invoke: async () => ({ transferId: 't', objectId: 'o', sizeBytes: WORKSPACE_PREVIEW_MAX_BYTES + 1 }) })
    const failure = await failureOf(tooBig.large.readLarge('/work/doc.pdf'))
    expect(failure.reason).toBe('too_large')
    expect(failure.detail.limit).toBe(WORKSPACE_PREVIEW_MAX_BYTES)
  })
})

/** A stand-in XMLHttpRequest that answers when the test says. */
class FakeXhr implements XhrLike {
  static last: FakeXhr | null = null
  opened: [string, string] | null = null
  headers: Array<[string, string]> = []
  sent: unknown = undefined
  aborted = 0
  status = 0
  response: unknown = null
  responseType: XMLHttpRequestResponseType = ''
  upload: XhrLike['upload'] = { onprogress: null }
  onprogress: XhrLike['onprogress'] = null
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  ontimeout: (() => void) | null = null
  constructor() { FakeXhr.last = this }
  open(method: string, url: string) { this.opened = [method, url] }
  setRequestHeader(name: string, value: string) { this.headers.push([name, value]) }
  send(body?: unknown) { this.sent = body }
  abort() { this.aborted += 1; this.onabort?.() }
  answer(status: number, response: unknown = null) { this.status = status; this.response = response; this.onload?.() }
}

describe('xhrPut and xhrGetBytes', () => {
  test('PUT with the signed headers (never Content-Length), upload progress, 2xx resolves', async () => {
    const file = new File(['hello'], 'a.txt', { type: 'text/plain' })
    const progress: Array<[number, number]> = []
    const putting = xhrPut('https://s/put', { 'Content-Type': 'text/plain', 'Content-Length': '5', 'x-amz-checksum-sha256': 'abc' }, file, { onProgress: (sent, total) => progress.push([sent, total]) }, () => new FakeXhr())
    const xhr = FakeXhr.last!
    expect(xhr.opened).toEqual(['PUT', 'https://s/put'])
    expect(xhr.headers).toEqual([['Content-Type', 'text/plain'], ['x-amz-checksum-sha256', 'abc']])
    expect(xhr.sent).toBe(file)
    xhr.upload.onprogress?.({ loaded: 2, total: 5, lengthComputable: true })
    xhr.upload.onprogress?.({ loaded: 3, total: 0, lengthComputable: false })
    xhr.answer(200)
    await putting
    expect(progress).toEqual([[2, 5], [3, 5]])
  })

  test('a refusal carries its status, no answer is 0, the signal aborts the request', async () => {
    const file = new File(['x'], 'a.bin')
    const refused = xhrPut('https://s/put', {}, file, {}, () => new FakeXhr())
    FakeXhr.last!.answer(403)
    expect(((await failureOf(refused)) as unknown as SignedPutError).status).toBe(403)

    const waits: number[] = []
    const lost = xhrPut('https://s/put', {}, file, {}, () => { const xhr = new FakeXhr(); setTimeout(() => xhr.onerror?.()); return xhr }, async (ms) => { waits.push(ms) })
    expect(((await failureOf(lost)) as unknown as SignedPutError).status).toBe(0)
    expect(waits).toEqual([1_000, 3_000])

    const controller = new AbortController()
    const cancelled = xhrPut('https://s/put', {}, file, { signal: controller.signal }, () => new FakeXhr())
    const xhr = FakeXhr.last!
    controller.abort()
    expect(xhr.aborted).toBe(1)
    expect(((await failureOf(cancelled)) as unknown as Error).name).toBe('AbortError')

    const already = new AbortController()
    already.abort()
    let made = 0
    await failureOf(xhrPut('https://s/put', {}, file, { signal: already.signal }, () => { made += 1; return new FakeXhr() }))
    expect(made).toBe(0)
  })

  test('a PUT that lost its network is sent again with the same bytes to the same address; one that storage refused is not, and Cancel ends the wait', async () => {
    const file = new File(['hello'], 'a.txt')
    const made: FakeXhr[] = []
    const make = () => { const xhr = new FakeXhr(); made.push(xhr); return xhr }
    const at = async (n: number) => { while (made.length < n) await new Promise(done => setTimeout(done, 0)); return made[n - 1]! }
    const seen: number[] = []
    const sent = xhrPut('https://s/put', { 'Content-Type': 'text/plain' }, file, { onProgress: done => seen.push(done) }, make, async () => {})
    ;(await at(1)).upload.onprogress?.({ loaded: 4, total: 5, lengthComputable: true })
    made[0]!.onerror?.()
    const second = await at(2)
    expect([second.opened, second.headers, second.sent]).toEqual([['PUT', 'https://s/put'], [['Content-Type', 'text/plain']], file])
    second.upload.onprogress?.({ loaded: 5, total: 5, lengthComputable: true })
    second.answer(200)
    await sent
    expect(seen).toEqual([4, 5])

    made.length = 0
    const refused = xhrPut('https://s/put', {}, file, {}, make, async () => {})
    made[0]!.onerror?.()
    ;(await at(2)).answer(403)
    expect(((await failureOf(refused)) as unknown as SignedPutError).status).toBe(403)
    expect(made).toHaveLength(2)

    made.length = 0
    const controller = new AbortController()
    const cancelled = xhrPut('https://s/put', {}, file, { signal: controller.signal }, make)
    made[0]!.onerror?.()
    await new Promise(done => setTimeout(done, 5))
    controller.abort()
    expect(((await failureOf(cancelled)) as unknown as Error).name).toBe('AbortError')
    expect(made).toHaveLength(1)
  })

  test('GET into memory as an ArrayBuffer', async () => {
    const getting = xhrGetBytes('https://s/get', {}, () => new FakeXhr())
    const xhr = FakeXhr.last!
    expect(xhr.opened).toEqual(['GET', 'https://s/get'])
    expect(xhr.responseType).toBe('arraybuffer')
    xhr.answer(200, new Uint8Array([1, 2]).buffer)
    expect(await getting).toEqual(new Uint8Array([1, 2]))
  })
})

describe('largeFileFailure', () => {
  test('client-side platform errors (network, timeout) are storage_unavailable; unknown errors are failed', () => {
    expect(largeFileFailure(platformError(0, 'network' as PlatformErrorCode), 'uploading').reason).toBe('storage_unavailable')
    expect(largeFileFailure(platformError(0, 'timeout' as PlatformErrorCode), 'uploading').reason).toBe('storage_unavailable')
    expect(largeFileFailure(new Error('boom'), 'export').reason).toBe('failed')
    expect(largeFileFailure(new SignedPutError(502), 'uploading').reason).toBe('storage_unavailable')
    expect(largeFileFailure(new DOMException('x', 'AbortError'), 'read').reason).toBe('cancelled')
  })
})

describe('uploadWithNotice (the progress notice)', () => {
  function noticeSetup() {
    const page = new FakePage()
    const crumbs: FileBreadcrumb[] = []
    let ids = 0
    return { page, crumbs, deps: { page, breadcrumb: (crumb: FileBreadcrumb) => { crumbs.push(crumb) }, newId: () => `n${(ids += 1)}` } }
  }

  test('one notice per file, moved through its phases with Pause and Cancel until the import; closed when done', async () => {
    const { page, deps } = noticeSetup()
    const { large } = setup()
    const path = await uploadWithNotice(bigFile(20 * MiB, 'big.csv'), large, deps)
    expect(path).toBe('/work/.nexgile/uploads/u1/data.bin')
    const shown = page.toasts.filter(t => t.id === 'n1')
    expect(shown.map(t => t.description)).toEqual([
      words('web.files.upload.hashing', { percent: 0 }),
      words('web.files.upload.hashing', { percent: 50 }),
      words('web.files.upload.hashing', { percent: 100 }),
      words('web.files.upload.uploading', { percent: 0 }),
      words('web.files.upload.uploading', { percent: 40 }),
      words('web.files.upload.uploading', { percent: 80 }),
      words('web.files.upload.uploading', { percent: 100 }),
      en['web.files.upload.checking'],
      words('web.files.upload.importing'),
    ])
    expect(shown.every(t => t.message === 'big.csv' && t.sticky)).toBe(true)
    expect(shown.slice(0, -1).every(t => t.action?.label === en['web.files.upload.pause'] && t.secondaryAction?.label === en['web.files.upload.cancel'])).toBe(true)
    expect(shown[shown.length - 1]!.action).toBeUndefined()
    expect(shown[shown.length - 1]!.secondaryAction).toBeUndefined()
    expect(page.dismissed).toEqual(['n1'])
    expect(page.current('n1')).toBeUndefined()
  })

  test('while nothing gets through, and while other uploads go first, the notice says so and keeps its buttons', async () => {
    const { page, deps } = noticeSetup()
    const { large } = setup({
      storage: {
        fail: ({ id }, times) => {
          if (id === 'fileTransfers.create' && times === 1) throw platformError(429, 'rate_limited', { retryAfterSeconds: 30 })
          if (id === 'objects.part' && times >= 2 && times <= 6) throw platformError(0, 'network')
        },
      },
    })
    expect(await uploadWithNotice(bigFile(40 * MiB, 'big.csv'), large, deps)).toBe('/work/.nexgile/uploads/u1/data.bin')
    const shown = page.toasts.filter(t => t.id === 'n1')
    for (const words of [en['web.files.upload.waits'], en['web.files.upload.lineGone']]) {
      expect(shown.find(t => t.description === words)).toMatchObject({ action: { label: en['web.files.upload.pause'] }, secondaryAction: { label: en['web.files.upload.cancel'] } })
    }
    expect(shown.at(-1)!.description).toBe(en['web.files.upload.importing'])
    expect(page.toasts.every(t => t.kind !== 'error')).toBe(true)
  })

  test('Pause stops sending and Go on sends the rest; no part that has arrived goes twice', async () => {
    const { page, deps } = noticeSetup()
    const paused = Promise.withResolvers<void>()
    const { large, store } = setup({
      storage: {
        fail: ({ id }, times) => {
          if (id !== 'objects.part' || times !== 4) return
          page.current('n1')!.action!.onClick()
          paused.resolve()
        },
      },
    })
    const uploading = uploadWithNotice(bigFile(80 * MiB, 'big.csv'), large, deps)
    await paused.promise
    await Bun.sleep(20)
    const sent = store.sent().length
    expect(page.current('n1')!.description).toMatch(/^Paused/)
    expect(page.current('n1')!.action).toMatchObject({ label: en['web.files.upload.goOn'], keepOpen: true })
    await Bun.sleep(20)
    expect(store.sent()).toHaveLength(sent)
    page.current('n1')!.action!.onClick()
    expect(await uploading).toBe('/work/.nexgile/uploads/u1/data.bin')
    expect(new Set(store.sent()).size).toBe(10)
    expect(store.of('objects.complete')).toHaveLength(1)
  })

  test('Cancel aborts the upload: a cancelled notice, nothing imported, no breadcrumb', async () => {
    const { page, crumbs, deps } = noticeSetup()
    const { large, invoked, store } = setup({
      storage: { fail: ({ id }, times) => { if (id === 'objects.part' && times === 2) page.current('n1')!.secondaryAction!.onClick() } },
    })
    expect(await uploadWithNotice(bigFile(90 * MiB, 'big.csv'), large, deps)).toBeNull()
    expect(invoked).toEqual([])
    expect(store.cancelled()).toEqual(['transfer-1'])
    expect(page.toasts[page.toasts.length - 1]).toEqual({ message: words('web.files.upload.cancelled', { name: 'big.csv' }) })
    expect(crumbs).toEqual([])
  })

  test('a failure that may pass: the reason with the reference and Retry; Retry goes on; closing gives up', async () => {
    const { page, crumbs, deps } = noticeSetup()
    const keeper = memoryKeeper({ userId: 'u', orgId: ORG, workspaceId: WS })
    // A server that fails again and again on one question
    const { large, store } = setup({ keeper: () => keeper, storage: { fail: ({ id }, times) => { if (id === 'objects.complete' && times <= 13) throw platformError(500, 'internal') } } })
    const uploading = uploadWithNotice(bigFile(30 * MiB, 'big.csv'), large, deps)
    while (!page.current('n1')?.kind) await Bun.sleep(1)
    const failed = page.current('n1')!
    expect(failed).toMatchObject({ kind: 'error', sticky: true, message: words('web.files.upload.storageUnavailable', { name: 'big.csv' }), description: words('web.files.upload.reference', { id: 'req-123' }) })
    expect(failed.action?.label).toBe(en['web.files.retry'])
    expect(crumbs).toEqual([{ message: 'file_transfer_failed', data: { area: 'files', direction: 'upload', phase: 'uploading', code: 'internal', sizeMb: 31 } }])
    expect(JSON.stringify(crumbs)).not.toContain('big.csv')
    failed.action!.onClick()
    expect(await uploading).toBe('/work/.nexgile/uploads/u1/data.bin')
    expect(store.sent()).toEqual([1, 2, 3, 4])
    expect(store.uploads.size).toBe(1)
    expect(page.dismissed).toContain('n2')

    const second = noticeSetup()
    const always = setup({ storage: { fail: ({ id }) => { if (id === 'fileTransfers.create') throw platformError(500, 'internal') } } })
    const givingUp = uploadWithNotice(bigFile(30 * MiB, 'x.bin'), always.large, second.deps)
    while (!second.page.current('n1')?.kind) await Bun.sleep(1)
    second.page.current('n1')!.onDismiss!()
    expect(await givingUp).toBeNull()
  })

  test('busy shows the wait the platform gave; out of space and too large have no Retry', async () => {
    const busy = new LargeFileError('busy', 'x', { retryAfterSeconds: 30 })
    expect(uploadFailureText(busy, 'a.bin')).toBe(words('web.files.upload.busy_other', { name: 'a.bin', count: 30 }))
    expect(uploadFailureText(new LargeFileError('busy', 'x', { retryAfterSeconds: 1 }), 'a.bin')).toBe(words('web.files.upload.busy_one', { name: 'a.bin', count: 1 }))
    expect(uploadFailureText(new LargeFileError('busy', 'x'), 'a.bin')).toBe(words('web.files.upload.busySoon', { name: 'a.bin' }))
    expect(uploadFailureText(new LargeFileError('disabled', 'x'), 'a.bin')).toBe(en['web.flags.disabled'])
    expect(uploadFailureText(new LargeFileError('too_large', 'x', { limit: WORKSPACE_UPLOAD_MAX_BYTES }), 'a.bin')).toBe(words('web.files.upload.tooLarge', { name: 'a.bin', limit: '1 GB' }))

    for (const [error, key] of [
      [Object.assign(new Error('full'), { code: 'DISK_FULL', data: { reason: 'disk_full' } }), 'web.files.upload.outOfSpace'],
      [platformError(413, 'payload_too_large'), 'web.files.upload.tooLarge'],
    ] as const) {
      const { page, deps, crumbs } = noticeSetup()
      const { large } = setup(key === 'web.files.upload.outOfSpace' ? { invoke: async () => { throw error } } : { storage: { fail: () => { throw error } } })
      expect(await uploadWithNotice(bigFile(30 * 1_000_000, 'a.bin'), large, deps)).toBeNull()
      const last = page.toasts[page.toasts.length - 1]!
      expect(last.kind).toBe('error')
      expect(last.action).toBeUndefined()
      expect(last.message.startsWith(en[key].split('{{')[0]!) || last.message.includes('a.bin')).toBe(true)
      expect(crumbs).toHaveLength(1)
    }
  })

  test('a progress notice the person closed is not brought back, and the result still shows', async () => {
    const { page, deps } = noticeSetup()
    const { large } = setup({
      storage: {
        fail: ({ id }, times) => {
          if (id === 'objects.part' && times === 2) page.current('n1')!.onDismiss!()
          if (id === 'objects.complete') throw platformError(403, 'forbidden')
        },
      },
    })
    expect(await uploadWithNotice(bigFile(30 * MiB, 'a.bin'), large, deps)).toBeNull()
    expect(page.toasts.some(t => t.description === words('web.files.upload.uploading', { percent: 100 }))).toBe(false)
    expect(page.toasts.at(-1)).toMatchObject({ kind: 'error', message: words('web.files.upload.forbidden', { name: 'a.bin' }) })
  })
})

describe('downloadWithNotice', () => {
  test('"Preparing" while the runner copies it to storage, then the browser\'s download; the notice closes', async () => {
    const page = new FakePage()
    const { large, followed } = setup()
    await downloadWithNotice('/work/out/build.tar', 300 * 1_000_000, large, { page, breadcrumb: () => {}, newId: () => 'd1' })
    expect(page.toasts).toEqual([{ id: 'd1', message: 'build.tar', description: en['web.files.download.preparing'], sticky: true }])
    expect(page.dismissed).toEqual(['d1'])
    expect(followed).toEqual(['https://storage.test/get/object?sig=y'])
  })

  test('over 2 GiB is refused before the runner is asked; a failure says why with Retry, which tries again', async () => {
    const page = new FakePage()
    const { large, invoked } = setup()
    await downloadWithNotice('/work/huge.bin', WORKSPACE_DOWNLOAD_MAX_BYTES + 1, large, { page, breadcrumb: () => {} })
    expect(invoked).toEqual([])
    expect(page.toasts[0]!.message).toBe(words('web.files.tooLargeToDownload', { limit: formatAttachmentBytes(WORKSPACE_DOWNLOAD_MAX_BYTES) }))

    const crumbs: FileBreadcrumb[] = []
    let fail = true
    const flaky = setup({ invoke: async () => { if (fail) throw Object.assign(new Error('down'), { code: 'HANDLER_ERROR', data: { reason: 'platform_unavailable' } }); return { transferId: 't', objectId: 'o', sizeBytes: 1 } } })
    const second = new FakePage()
    let ids = 0
    await downloadWithNotice('/work/out/a.zip', 20 * 1_000_000, flaky.large, { page: second, breadcrumb: crumb => { crumbs.push(crumb) }, newId: () => `d${(ids += 1)}` })
    const failed = second.current('d1')!
    expect(failed).toMatchObject({ kind: 'error', message: words('web.files.download.storageUnavailable', { name: 'a.zip' }) })
    expect(crumbs).toEqual([{ message: 'file_transfer_failed', data: { area: 'files', direction: 'download', phase: 'export', code: 'platform_unavailable', sizeMb: 20 } }])
    fail = false
    failed.action!.onClick()
    while (flaky.followed.length === 0) await Bun.sleep(1)
    expect(second.dismissed).toEqual(['d2'])
  })
})
