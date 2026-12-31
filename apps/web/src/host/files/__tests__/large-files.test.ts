/**
 * WEB-14 step 6: large files through object storage, the web host's side (`../large-files.ts`,
 * `../hash.ts`, `../transfer-notices.ts`), with a stand-in platform client, PUT, hash and runner.
 */
import { createHash } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  PlatformApiError,
  WORKSPACE_DOWNLOAD_MAX_BYTES,
  WORKSPACE_PREVIEW_MAX_BYTES,
  WORKSPACE_UPLOAD_MAX_BYTES,
  type PlatformErrorCode,
} from '@nexgile/platform-client'
import { setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { formatAttachmentBytes, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { FakePage } from '../../__tests__/fakes'
import { hashBlob, hashInWorker, HASH_SLICE_BYTES, type HashReply, type HashRequest, type HashWorker } from '../hash'
import {
  createLargeFiles,
  largeFileFailure,
  LargeFileError,
  transferContentType,
  transferFileName,
  VERIFY_WAIT_MS,
  type LargeFilesDeps,
  type UploadProgress,
} from '../large-files'
import { SignedPutError, xhrGetBytes, xhrPut, type UploadFile, type XhrLike } from '../signed-request'
import type { FileBreadcrumb } from '../read-limits'
import { downloadWithNotice, uploadFailureText, uploadWithNotice } from '../transfer-notices'

setupI18n()

const ORG = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const RUNNER_WS = 'runner-ws'
const SHA = 'a'.repeat(64)
const MiB = 1024 * 1024

/** Words of a key with its values put in (i18next's `{{name}}`). */
const words = (key: keyof typeof en, values: Record<string, string | number> = {}) =>
  Object.entries(values).reduce<string>((text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)), en[key])

/** A file of `size` bytes that is never in memory (slices are empty Blobs). */
function bigFile(size: number, name = 'data.bin', type = 'application/octet-stream'): UploadFile {
  return { name, size, type, slice: () => new Blob([]) }
}

function platformError(status: number, code: PlatformErrorCode, extra: Partial<ConstructorParameters<typeof PlatformApiError>[0]> = {}) {
  return new PlatformApiError({ status, code, message: `${code} (test)`, requestId: 'req-123', ...extra })
}

interface Call {
  id: string
  input: any
  opts: any
}

/** The platform's routes WEB-14 calls, answered in order; `objectStates` is what `objects.get` answers, one per poll. */
function fakePlatform(options: { create?: (call: Call, index: number) => unknown; objectStates?: string[]; downloadUrl?: (call: Call) => unknown; cancel?: (call: Call) => unknown } = {}) {
  const calls: Call[] = []
  let creates = 0
  let polls = 0
  const states = options.objectStates ?? ['verifying', 'ready']
  return {
    calls,
    async call(id: string, input: unknown, opts?: unknown): Promise<any> {
      const call = { id, input, opts }
      calls.push(call)
      if (id === 'fileTransfers.create') {
        const index = creates++
        if (options.create) return options.create(call, index)
        return { transfer: { id: `transfer-${index + 1}`, state: 'awaiting_upload' }, objectId: `object-${index + 1}`, upload: { url: `https://storage.test/put/${index + 1}?sig=x`, method: 'PUT', headers: { 'Content-Type': 'application/octet-stream' }, expiresAt: '2026-12-01T00:15:00Z' } }
      }
      if (id === 'objects.complete') return { object: { id: 'object-1', state: 'verifying' } }
      if (id === 'objects.get') return { state: states[Math.min(polls++, states.length - 1)] }
      if (id === 'objects.downloadUrl') return options.downloadUrl ? options.downloadUrl(call) : { url: 'https://storage.test/get/object?sig=y', expiresAt: '2026-12-01T00:05:00Z' }
      if (id === 'fileTransfers.cancel') return options.cancel ? options.cancel(call) : { id: (input as any).params.transferId, state: 'failed' }
      throw new Error(`no answer for ${id}`)
    },
  }
}

function setup(overrides: Partial<LargeFilesDeps> & { platformOptions?: Parameters<typeof fakePlatform>[0] } = {}) {
  const platform = fakePlatform(overrides.platformOptions)
  const invoked: Array<[string, unknown[]]> = []
  const puts: Array<{ url: string; headers: Record<string, string> }> = []
  const followed: string[] = []
  let clock = 0
  let keys = 0
  const deps: LargeFilesDeps = {
    platform: platform as unknown as LargeFilesDeps['platform'],
    target: () => ({ orgId: ORG, workspaceId: WS }),
    runnerWorkspaceId: () => RUNNER_WS,
    invoke: async (channel, ...args) => {
      invoked.push([channel, args])
      if (channel === RPC_CHANNELS.file.IMPORT_TRANSFER) return { path: '/work/.nexgile/uploads/u1/data.bin', size: 1, sha256: SHA }
      if (channel === RPC_CHANNELS.file.EXPORT_TRANSFER) return { transferId: 'transfer-d', objectId: 'object-d', sizeBytes: 300 * 1_000_000 }
      throw new Error(`no answer for ${channel}`)
    },
    hash: async (_file, options) => {
      options.onProgress?.(50, 100)
      options.onProgress?.(100, 100)
      return SHA
    },
    put: async (url, headers, _file, options) => {
      puts.push({ url, headers })
      options.onProgress?.(25, 100)
      options.onProgress?.(100, 100)
    },
    downloadUrl: url => { followed.push(url) },
    newKey: () => `key-${(keys += 1)}`,
    sleep: async ms => { clock += ms },
    now: () => clock,
    ...overrides,
  }
  return { large: createLargeFiles(deps), platform, invoked, puts, followed, deps }
}

/** The transfers the page cancelled, in order. */
const cancelled = (platform: ReturnType<typeof fakePlatform>) => platform.calls.filter(c => c.id === 'fileTransfers.cancel').map(c => c.input.params.transferId as string)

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

  test('the worker\'s error, a worker that fails to run, and an abort reject and end it', async () => {
    const failing = new FakeWorker()
    const first = hashInWorker(new Blob(['a']), { worker: () => failing })
    failing.reply({ type: 'error', message: 'NotReadableError' })
    expect((await failureOf(first) as unknown as Error).message).toBe('NotReadableError')
    expect(failing.terminated).toBe(1)

    const broken = new FakeWorker()
    const second = hashInWorker(new Blob(['a']), { worker: () => broken })
    broken.onerror?.(new Event('error'))
    expect((await failureOf(second) as unknown as Error).message).toBe('The file could not be read')

    const controller = new AbortController()
    const stopped = new FakeWorker()
    const third = hashInWorker(new Blob(['a']), { worker: () => stopped, signal: controller.signal })
    controller.abort()
    expect((await failureOf(third) as unknown as Error).name).toBe('AbortError')
    expect(stopped.terminated).toBe(1)
    // A late answer after the abort changes nothing
    stopped.reply({ type: 'done', sha256: SHA })
  })

  test('without a worker (or one that cannot start) the page hashes the file itself', async () => {
    const expected = createHash('sha256').update('hello').digest('hex')
    expect(await hashInWorker(new Blob(['hello']), { worker: () => null })).toBe(expected)
    expect(await hashInWorker(new Blob(['hello']), { worker: () => { throw new Error('CSP') } })).toBe(expected)
  })
})

describe('uploadLarge', () => {
  test('hash, create with the file\'s facts and a new key, PUT with the signed headers, complete, poll until ready, import; phases in order', async () => {
    const { large, platform, invoked, puts } = setup({ platformOptions: { objectStates: ['pending', 'verifying', 'ready'] } })
    const progress: UploadProgress[] = []
    const result = await large.uploadLarge(bigFile(90 * 1_000_000, 'Data set.csv', 'text/csv;charset=utf-8'), { onProgress: p => progress.push(p) })
    expect(result).toEqual({ path: '/work/.nexgile/uploads/u1/data.bin', sha256: SHA })
    expect(platform.calls.map(c => c.id)).toEqual(['fileTransfers.create', 'objects.complete', 'objects.get', 'objects.get', 'objects.get'])
    const create = platform.calls[0]!
    expect(create.input).toEqual({ params: { orgId: ORG, workspaceId: WS }, body: { fileName: 'Data set.csv', contentType: 'text/csv', sizeBytes: 90 * 1_000_000, sha256: SHA } })
    expect(create.opts.idempotencyKey).toBe('key-1')
    expect(platform.calls[1]!.input).toEqual({ params: { orgId: ORG, objectId: 'object-1' } })
    expect(puts).toEqual([{ url: 'https://storage.test/put/1?sig=x', headers: { 'Content-Type': 'application/octet-stream' } }])
    expect(invoked).toEqual([[RPC_CHANNELS.file.IMPORT_TRANSFER, [RUNNER_WS, { transferId: 'transfer-1', dir: 'uploads' }]]])
    expect(progress).toEqual([
      { phase: 'hashing', percent: 0 }, { phase: 'hashing', percent: 50 }, { phase: 'hashing', percent: 100 },
      { phase: 'uploading', percent: 0 }, { phase: 'uploading', percent: 25 }, { phase: 'uploading', percent: 100 }, { phase: 'uploading', percent: 100 },
      { phase: 'importing' },
    ])
  })

  test('a new Idempotency-Key for each picked file', async () => {
    const { large, platform } = setup()
    await large.uploadLarge(bigFile(20 * MiB, 'a.bin'))
    await large.uploadLarge(bigFile(20 * MiB, 'b.bin'))
    const keys = platform.calls.filter(c => c.id === 'fileTransfers.create').map(c => c.opts.idempotencyKey)
    expect(keys).toEqual(['key-1', 'key-2'])
  })

  test('over WORKSPACE_UPLOAD_MAX_BYTES: refused before it is read or anything is asked', async () => {
    let hashed = 0
    const { large, platform } = setup({ hash: async () => { hashed += 1; return SHA } })
    const failure = await failureOf(large.uploadLarge(bigFile(WORKSPACE_UPLOAD_MAX_BYTES + 1)))
    expect(failure.reason).toBe('too_large')
    expect(failure.detail.limit).toBe(WORKSPACE_UPLOAD_MAX_BYTES)
    expect(hashed).toBe(0)
    expect(platform.calls).toEqual([])
    // Exactly at the limit goes
    expect((await large.uploadLarge(bigFile(WORKSPACE_UPLOAD_MAX_BYTES))).path).toContain('uploads')
  })

  test('a signed URL refused with 403 (expired) starts again once with a new create and key, then fails', async () => {
    let putCount = 0
    const once = setup({ put: async () => { putCount += 1; if (putCount === 1) throw new SignedPutError(403) } })
    await once.large.uploadLarge(bigFile(20 * MiB))
    expect(once.platform.calls.filter(c => c.id === 'fileTransfers.create').map(c => c.opts.idempotencyKey)).toEqual(['key-1', 'key-2'])
    expect(once.invoked[0]![1][1]).toEqual({ transferId: 'transfer-2', dir: 'uploads' })
    // The first transfer, whose URL expired, is cancelled before the second create
    expect(once.platform.calls.map(c => c.id).slice(0, 3)).toEqual(['fileTransfers.create', 'fileTransfers.cancel', 'fileTransfers.create'])
    expect(once.platform.calls[1]!.input).toEqual({ params: { orgId: ORG, workspaceId: WS, transferId: 'transfer-1' } })
    expect(cancelled(once.platform)).toEqual(['transfer-1'])

    const always = setup({ put: async () => { throw new SignedPutError(403) } })
    const failure = await failureOf(always.large.uploadLarge(bigFile(20 * MiB)))
    expect(failure.reason).toBe('failed')
    expect(failure.detail).toMatchObject({ code: 'storage_403', phase: 'uploading', transferId: 'transfer-2' })
    expect(always.platform.calls.filter(c => c.id === 'fileTransfers.create')).toHaveLength(2)
    expect(always.invoked).toEqual([])
    expect(cancelled(always.platform)).toEqual(['transfer-1', 'transfer-2'])
  })

  test('the PUT gets no answer (storage stopped): storage_unavailable with the transfer for reference; no import', async () => {
    const { large, invoked, platform } = setup({ put: async () => { throw new SignedPutError(0) } })
    const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB)))
    expect(failure.reason).toBe('storage_unavailable')
    expect(failure.detail.transferId).toBe('transfer-1')
    expect(invoked).toEqual([])
    expect(cancelled(platform)).toEqual(['transfer-1'])
  })

  test('the create route\'s refusals: 429 busy with the wait, 503 storage with the request id, 403 switched off, 409 stopped, 413 too large', async () => {
    const cases: Array<[PlatformApiError, string, Record<string, unknown>]> = [
      [platformError(429, 'rate_limited', { retryAfterSeconds: 42 }), 'busy', { retryAfterSeconds: 42, requestId: 'req-123' }],
      [platformError(503, 'unavailable'), 'storage_unavailable', { requestId: 'req-123', code: 'unavailable' }],
      [platformError(403, 'feature_disabled', { details: { flag: 'cloud.uploads' } }), 'disabled', {}],
      [platformError(409, 'conflict', { details: { reason: 'workspace_not_running' } }), 'stopped', { code: 'workspace_not_running' }],
      [platformError(413, 'payload_too_large', { details: { maxBytes: 123 } }), 'too_large', { limit: 123 }],
      [platformError(403, 'forbidden'), 'failed', { code: 'forbidden' }],
    ]
    for (const [error, reason, detail] of cases) {
      const { large, invoked, platform } = setup({ platformOptions: { create: () => { throw error } } })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB)))
      expect(failure.reason).toBe(reason as LargeFileError['reason'])
      expect(failure.detail).toMatchObject({ ...detail, phase: 'uploading' })
      expect(invoked).toEqual([])
      // No transfer was made, so there is nothing to cancel
      expect(cancelled(platform)).toEqual([])
    }
  })

  test('storage\'s check: a rejected object is `rejected`; no answer in 2 minutes fails; the import never starts', async () => {
    const rejected = setup({ platformOptions: { objectStates: ['verifying', 'rejected'] } })
    expect((await failureOf(rejected.large.uploadLarge(bigFile(20 * MiB)))).reason).toBe('rejected')
    expect(rejected.invoked).toEqual([])
    expect(cancelled(rejected.platform)).toEqual(['transfer-1'])

    const slow = setup({ platformOptions: { objectStates: ['verifying'] } })
    const failure = await failureOf(slow.large.uploadLarge(bigFile(20 * MiB)))
    expect(failure.detail.code).toBe('verify_timeout')
    // One poll per second for two minutes, then one more look
    expect(slow.platform.calls.filter(c => c.id === 'objects.get')).toHaveLength(VERIFY_WAIT_MS / 1000 + 1)
    expect(slow.invoked).toEqual([])
    expect(cancelled(slow.platform)).toEqual(['transfer-1'])
  })

  test('the runner\'s refusals: full disk, busy queue, storage hash, a viewer, another hash in the answer', async () => {
    const cases: Array<[unknown, string]> = [
      [Object.assign(new Error('The workspace is out of space'), { code: 'DISK_FULL', data: { reason: 'disk_full' } }), 'out_of_space'],
      [Object.assign(new Error('busy'), { code: 'HANDLER_ERROR', data: { reason: 'busy' } }), 'busy'],
      [Object.assign(new Error('hash'), { code: 'TRANSFER_VERIFICATION_FAILED', data: { reason: 'checksum_mismatch' } }), 'rejected'],
      [Object.assign(new Error('role'), { code: 'FORBIDDEN_ROLE' }), 'failed'],
      [Object.assign(new Error('down'), { code: 'HANDLER_ERROR', data: { reason: 'platform_unavailable' } }), 'storage_unavailable'],
    ]
    for (const [error, reason] of cases) {
      const { large, platform } = setup({ invoke: async () => { throw error } })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB)))
      expect(failure.reason).toBe(reason as LargeFileError['reason'])
      expect(failure.detail.phase).toBe('importing')
      expect(failure.detail.transferId).toBe('transfer-1')
      // The stored copy the runner did not take is cancelled, so it frees the person's place
      expect(cancelled(platform)).toEqual(['transfer-1'])
    }
    const other = setup({ invoke: async () => ({ path: '/work/x', size: 1, sha256: 'b'.repeat(64) }) })
    expect((await failureOf(other.large.uploadLarge(bigFile(20 * MiB)))).detail.code).toBe('checksum_mismatch')
  })

  test('Cancel in any phase before the import: cancelled, and nothing is imported', async () => {
    for (const phase of ['hashing', 'uploading', 'verifying'] as const) {
      const controller = new AbortController()
      const { large, invoked, platform } = setup({
        hash: async () => { if (phase === 'hashing') controller.abort(); return SHA },
        put: async (_url, _headers, _file, options) => {
          if (phase === 'uploading') {
            controller.abort()
            throw options.signal?.reason
          }
        },
        sleep: async () => { if (phase === 'verifying') controller.abort() },
        platformOptions: { objectStates: ['verifying', 'verifying', 'ready'] },
      })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB), { signal: controller.signal }))
      expect(failure.reason).toBe('cancelled')
      expect(invoked).toEqual([])
      // Cancelled before its create, nothing to cancel on the platform; after it, the transfer is cancelled there,
      // without the page's own (aborted) signal
      const cancels = platform.calls.filter(c => c.id === 'fileTransfers.cancel')
      expect(cancels.map(c => c.input.params.transferId)).toEqual(phase === 'hashing' ? [] : ['transfer-1'])
      for (const c of cancels) expect(c.opts.signal).not.toBe(controller.signal)
    }
  })

  test('a cancel the platform refuses or never answers does not change the failure the person reads', async () => {
    for (const cancel of [() => { throw platformError(503, 'unavailable') }, () => { throw new Error('offline') }]) {
      const { large, platform } = setup({ put: async () => { throw new SignedPutError(0) }, platformOptions: { cancel } })
      const failure = await failureOf(large.uploadLarge(bigFile(20 * MiB)))
      expect([failure.reason, failure.detail.transferId]).toEqual(['storage_unavailable', 'transfer-1'])
      expect(cancelled(platform)).toEqual(['transfer-1'])
    }
  })

  test('a successful upload cancels nothing', async () => {
    const { large, platform } = setup()
    await large.uploadLarge(bigFile(20 * MiB))
    expect(cancelled(platform)).toEqual([])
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
    const { large, invoked, platform, followed } = setup()
    await large.downloadLarge('/work/out/build.tar')
    expect(invoked).toEqual([[RPC_CHANNELS.file.EXPORT_TRANSFER, [RUNNER_WS, { path: '/work/out/build.tar' }]]])
    expect(platform.calls.map(c => [c.id, c.input])).toEqual([['objects.downloadUrl', { params: { orgId: ORG, objectId: 'object-d' } }]])
    expect(followed).toEqual(['https://storage.test/get/object?sig=y'])
  })

  test('the runner\'s too-large answer says 2 GiB; a refused link fails in the link phase', async () => {
    const big = setup({ invoke: async () => { throw Object.assign(new Error('too large'), { code: 'TRANSFER_TOO_LARGE' }) } })
    const failure = await failureOf(big.large.downloadLarge('/work/huge.bin'))
    expect(failure.reason).toBe('too_large')
    expect(failure.detail.limit).toBe(WORKSPACE_DOWNLOAD_MAX_BYTES)
    expect(big.followed).toEqual([])

    const refused = setup({ platformOptions: { downloadUrl: () => { throw platformError(404, 'not_found') } } })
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

  test('one notice per file, moved through its phases with Cancel until the import; closed when done', async () => {
    const { page, deps } = noticeSetup()
    const { large } = setup()
    const path = await uploadWithNotice(bigFile(90 * 1_000_000, 'big.csv'), large, deps)
    expect(path).toBe('/work/.nexgile/uploads/u1/data.bin')
    const shown = page.toasts.filter(t => t.id === 'n1')
    expect(shown.map(t => t.description)).toEqual([
      words('web.files.upload.hashing', { percent: 0 }),
      words('web.files.upload.hashing', { percent: 50 }),
      words('web.files.upload.hashing', { percent: 100 }),
      words('web.files.upload.uploading', { percent: 0 }),
      words('web.files.upload.uploading', { percent: 25 }),
      words('web.files.upload.uploading', { percent: 100 }),
      words('web.files.upload.importing'),
    ])
    expect(shown.every(t => t.message === 'big.csv' && t.sticky)).toBe(true)
    expect(shown.slice(0, -1).every(t => t.action?.label === en['web.files.upload.cancel'])).toBe(true)
    expect(shown[shown.length - 1]!.action).toBeUndefined()
    expect(page.dismissed).toEqual(['n1'])
    expect(page.current('n1')).toBeUndefined()
  })

  test('Cancel aborts the upload: a cancelled notice, nothing imported, no breadcrumb', async () => {
    const { page, crumbs, deps } = noticeSetup()
    let pressCancel: (() => void) | undefined
    const { large, invoked } = setup({
      put: (_url, _headers, _file, options) => new Promise((_resolve, reject) => {
        options.signal?.addEventListener('abort', () => reject(options.signal?.reason))
        pressCancel = () => page.current('n1')?.action?.onClick()
        options.onProgress?.(50, 100)
      }),
    })
    const uploading = uploadWithNotice(bigFile(90 * 1_000_000, 'big.csv'), large, deps)
    while (!pressCancel) await Bun.sleep(1)
    expect(page.current('n1')?.description).toBe(words('web.files.upload.uploading', { percent: 50 }))
    pressCancel()
    expect(await uploading).toBeNull()
    expect(invoked).toEqual([])
    expect(page.toasts[page.toasts.length - 1]).toEqual({ message: words('web.files.upload.cancelled', { name: 'big.csv' }) })
    expect(crumbs).toEqual([])
  })

  test('storage not available: the reason with the request id and Retry; Retry goes again with a new create; closing gives up', async () => {
    const { page, crumbs, deps } = noticeSetup()
    let creates = 0
    const { large, platform } = setup({
      platformOptions: {
        create: (_call, index) => {
          creates += 1
          if (index === 0) throw platformError(503, 'unavailable')
          return { transfer: { id: 'transfer-2', state: 'awaiting_upload' }, objectId: 'object-2', upload: { url: 'https://s/put/2', method: 'PUT', headers: {}, expiresAt: 'x' } }
        },
      },
    })
    const uploading = uploadWithNotice(bigFile(30 * 1_000_000, 'big.csv'), large, deps)
    while (!page.current('n1')?.kind) await Bun.sleep(1)
    const failed = page.current('n1')!
    expect(failed).toMatchObject({ kind: 'error', sticky: true, message: words('web.files.upload.storageUnavailable', { name: 'big.csv' }), description: words('web.files.upload.reference', { id: 'req-123' }) })
    expect(failed.action?.label).toBe(en['web.files.retry'])
    expect(crumbs).toEqual([{ message: 'file_transfer_failed', data: { area: 'files', direction: 'upload', phase: 'uploading', code: 'unavailable', sizeMb: 30 } }])
    expect(JSON.stringify(crumbs)).not.toContain('big.csv')
    failed.action!.onClick()
    expect(await uploading).toBe('/work/.nexgile/uploads/u1/data.bin')
    expect(creates).toBe(2)
    expect(platform.calls.filter(c => c.id === 'fileTransfers.create').map(c => c.opts.idempotencyKey)).toEqual(['key-1', 'key-2'])
    expect(page.dismissed).toContain('n2')

    const second = noticeSetup()
    const always = setup({ platformOptions: { create: () => { throw platformError(503, 'unavailable') } } })
    const givingUp = uploadWithNotice(bigFile(30 * 1_000_000, 'x.bin'), always.large, second.deps)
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
    expect(uploadFailureText(new LargeFileError('too_large', 'x', { limit: WORKSPACE_UPLOAD_MAX_BYTES }), 'a.bin')).toBe(words('web.files.upload.tooLarge', { name: 'a.bin', limit: formatAttachmentBytes(WORKSPACE_UPLOAD_MAX_BYTES) }))

    for (const [error, key] of [
      [Object.assign(new Error('full'), { code: 'DISK_FULL', data: { reason: 'disk_full' } }), 'web.files.upload.outOfSpace'],
      [platformError(413, 'payload_too_large'), 'web.files.upload.tooLarge'],
    ] as const) {
      const { page, deps, crumbs } = noticeSetup()
      const { large } = setup(key === 'web.files.upload.outOfSpace' ? { invoke: async () => { throw error } } : { platformOptions: { create: () => { throw error } } })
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
      put: async (_url, _headers, _file, options) => {
        page.current('n1')!.onDismiss!()
        options.onProgress?.(60, 100)
        throw new SignedPutError(500)
      },
    })
    const result = uploadWithNotice(bigFile(30 * 1_000_000, 'a.bin'), large, deps)
    while (!page.toasts.some(t => t.kind === 'error')) await Bun.sleep(1)
    expect(page.toasts.some(t => t.description === words('web.files.upload.uploading', { percent: 60 }))).toBe(false)
    page.toasts.find(t => t.kind === 'error')!.onDismiss!()
    expect(await result).toBeNull()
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
