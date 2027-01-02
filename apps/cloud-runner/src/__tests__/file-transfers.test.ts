/**
 * WEB-14 step 5: `file:importTransfer` and `file:exportTransfer` against a fake of PLT-15's five transfer routes (in
 * pieces of 64 KiB here, 5 MiB in production). Names, the temporary file and the rename, hash and length checks, a
 * full disk (`ENOSPC` from a write stub, and RUN-09's watcher), refusals of the platform, retries, path checks, the
 * queue of 2 + 8, a stop in the middle, and both channels through the channel guard with RUN-10's override.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { WORKSPACE_DOWNLOAD_MAX_BYTES, WORKSPACE_UPLOAD_MAX_BYTES } from '@nexgile/platform-client'
import { WORKSPACE_FOLDER_MAX_FILES } from '@nexgile/platform-client/schemas/file-transfers'
import { RunnerTransferCreateRequest, TRANSFER_PART_BYTES } from '@nexgile/platform-client/internal'
import type { HandlerFn, Principal, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import { CodedError, FILE_TRANSFER_TIMEOUT_MS, REQUEST_TIMEOUT_MS, RPC_CHANNELS, SLOW_CHANNEL_TIMEOUTS_MS } from '@nexgile/shared/protocol'
import { CLOUD_CHANNELS } from '@nexgile/shared/protocol/cloud-availability'
import { createChannelGuard } from '../channel-guard.ts'
import { createFileTransfers, exportFileName, nodeTransferFileSystem, registerFileTransferHandlers, TRANSFERS_RUNNING, TRANSFERS_WAITING, type FileTransferOptions, type TransferFileSystem } from '../file-transfers.ts'
import { setLogWriters } from '../log.ts'
import { CONFINED_PATH_CHANNELS, OUTSIDE_WORKSPACE_REFUSED, runnerOverrides, UPLOADS_FOLDER } from '../overrides.ts'

let lines: string[] = []
let restoreLog: () => void
beforeAll(() => { restoreLog = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) }) })
afterAll(() => restoreLog())
beforeEach(() => { lines = [] })

const posix = process.platform !== 'win32'
const PIECE = 64 * 1024
const TOKEN = 'nrs_test-session-token'
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

// ---- a fake of the platform's transfer routes ----

interface FakeUpload { bytes: Uint8Array; sha256: string; name: string | null; state: 'awaiting_upload' | 'stored' | 'claimed'; claimed?: { workspacePath: string; sha256: string } }
interface FakeDownload { request: RunnerTransferCreateRequest; idempotencyKey: string | null; parts: Map<number, Uint8Array>; partCount: number; objectId?: string; bytes?: Uint8Array }
type Intercept = (method: string, route: string) => Response | undefined | Promise<Response | undefined>

const apiError = (status: number, code: string, reason?: string) =>
  Response.json({ error: { code, message: 'refused', ...(reason ? { details: { reason } } : {}) } }, { status })

function startFakePlatform() {
  const uploads = new Map<string, FakeUpload>()
  const downloads = new Map<string, FakeDownload>()
  const calls: string[] = []
  let intercept: Intercept | null = null
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      const route = url.pathname.replace('/internal/v1/runner/', '')
      calls.push(`${req.method} ${route}${url.search}`)
      if (req.headers.get('authorization') !== `Bearer ${TOKEN}`) return apiError(401, 'unauthenticated', 'token_unknown')
      const injected = intercept ? await intercept(req.method, route) : undefined
      if (injected) return injected
      let m = /^file-transfers\/([^/]+)\/content$/.exec(route)
      if (m && req.method === 'GET') {
        const t = uploads.get(m[1]!)
        if (!t) return apiError(404, 'not_found')
        if (t.state !== 'stored') return apiError(409, 'conflict', t.state === 'claimed' ? 'transfer_claimed' : 'transfer_not_ready')
        const offset = Number(url.searchParams.get('offset') ?? 0)
        if (offset > t.bytes.length) return apiError(400, 'bad_request', 'offset_out_of_range')
        const piece = t.bytes.subarray(offset, Math.min(t.bytes.length, offset + PIECE))
        return new Response(piece, {
          headers: {
            'content-type': 'application/octet-stream',
            'x-transfer-size': String(t.bytes.length),
            'x-content-sha256': t.sha256,
            ...(t.name !== null ? { 'x-transfer-name': encodeURIComponent(t.name) } : {}),
          },
        })
      }
      m = /^file-transfers\/([^/]+)\/claimed$/.exec(route)
      if (m && req.method === 'POST') {
        const t = uploads.get(m[1]!)
        if (!t) return apiError(404, 'not_found')
        const body = await req.json() as { workspacePath: string; sha256: string }
        if (body.sha256 !== t.sha256) return apiError(422, 'checksum_mismatch')
        t.state = 'claimed'
        t.claimed = body
        return Response.json({ id: m[1], state: 'claimed' })
      }
      if (route === 'file-transfers' && req.method === 'POST') {
        const request = RunnerTransferCreateRequest.parse(await req.json())
        const id = randomUUID()
        const partCount = Math.max(1, Math.ceil(request.sizeBytes / PIECE))
        downloads.set(id, { request, idempotencyKey: req.headers.get('idempotency-key'), parts: new Map(), partCount })
        return Response.json({ id, partBytes: PIECE, partCount }, { status: 201 })
      }
      m = /^file-transfers\/([^/]+)\/parts\/(\d+)$/.exec(route)
      if (m && req.method === 'PUT') {
        const t = downloads.get(m[1]!)
        if (!t) return apiError(404, 'not_found')
        const n = Number(m[2])
        const bytes = new Uint8Array(await req.arrayBuffer())
        const expected = n < t.partCount ? PIECE : t.request.sizeBytes - (t.partCount - 1) * PIECE
        if (bytes.length !== expected) return apiError(400, 'bad_request', 'part_size')
        if (req.headers.get('x-content-sha256') !== sha(bytes)) return apiError(422, 'checksum_mismatch')
        t.parts.set(n, bytes)
        return Response.json({ partNumber: n, sizeBytes: bytes.length })
      }
      m = /^file-transfers\/([^/]+)\/complete$/.exec(route)
      if (m && req.method === 'POST') {
        const t = downloads.get(m[1]!)
        if (!t) return apiError(404, 'not_found')
        if (t.parts.size !== t.partCount) return apiError(409, 'conflict', 'parts_missing')
        const joined = Buffer.concat([...t.parts.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]))
        const body = await req.json() as { sha256: string }
        if (sha(joined) !== body.sha256) return apiError(422, 'checksum_mismatch')
        t.bytes = joined
        t.objectId ??= randomUUID()
        return Response.json({ id: m[1], objectId: t.objectId, state: 'stored' })
      }
      return apiError(404, 'not_found')
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    uploads,
    downloads,
    calls,
    /** An upload in `stored`, as after the browser's PUT and `storage.verify`. */
    addUpload(bytes: Uint8Array, name: string | null = 'report.bin', over: Partial<FakeUpload> = {}): string {
      const id = randomUUID()
      uploads.set(id, { bytes, sha256: sha(bytes), name, state: 'stored', ...over })
      return id
    },
    setIntercept(fn: Intercept | null) { intercept = fn },
    stop: () => server.stop(true),
  }
}

// ---- the workspace ----

// Outside the temporary folder and the home folder (validateFilePath always allows both), so "outside" means something
const outsideTmp = existsSync('/var/tmp') && !'/var/tmp'.startsWith(tmpdir()) ? realpathSync('/var/tmp') : join(import.meta.dir, '..', '..')
const base = join(outsideTmp, `runner-transfers-${process.pid}-${Date.now()}`)
const root = join(base, 'workspace')
const uploadsDir = join(root, UPLOADS_FOLDER)
const elsewhere = join(base, 'elsewhere')
const WS = 'ws-1'

const fake = startFakePlatform()
beforeAll(() => {
  mkdirSync(root, { recursive: true })
  mkdirSync(elsewhere, { recursive: true })
})
afterAll(() => {
  fake.stop()
  rmSync(base, { recursive: true, force: true })
})
beforeEach(() => {
  rmSync(uploadsDir, { recursive: true, force: true })
  fake.setIntercept(null)
  fake.calls.length = 0
})

const person = (role: Principal['role'] = 'editor', sub: string = randomUUID()): Principal => ({ sub, orgId: 'o', workspaceId: 'w', role, name: 'P', kind: 'person', tokenId: 't' })
const ctx = (principal: Principal | null = person(), workspaceId: string | null = WS): RequestContext => ({ clientId: 'c1', workspaceId, webContentsId: null, ...(principal ? { principal } : {}) })
const deps = { sessionManager: { getSessions: (id: string) => (id === WS ? [{ workingDirectory: root }] : []) } } as never

function transfers(over: Partial<FileTransferOptions> = {}) {
  return createFileTransfers({
    baseUrl: fake.url,
    token: () => TOKEN,
    workspaceRoot: id => (id === WS ? root : null),
    partBytes: PIECE,
    backoffMs: 1,
    ...over,
  })
}

async function failure(p: Promise<unknown>): Promise<{ code: string; data: Record<string, unknown>; message: string }> {
  try {
    await p
  } catch (error) {
    return { code: (error as CodedError).code ?? 'not-coded', data: (error as CodedError).data ?? {}, message: (error as Error).message }
  }
  throw new Error('expected a failure')
}

/** What is in the uploads folder, recursively, hidden files too. */
function uploadsTree(): string[] {
  if (!existsSync(uploadsDir)) return []
  return readdirSync(uploadsDir, { recursive: true }).map(String).sort()
}

const transferLines = () => lines.filter(l => l.includes(' runner.file_transfer ')).map(l => JSON.parse(l.slice(l.indexOf('{'))) as Record<string, unknown>)

// ---- import ----

describe('the transfer channels\' timeouts', () => {
  it('outlast the default request timeout and the runner\'s handler timeout, on the client and in the runner', () => {
    // WsRpcClient waits max(30 s, SLOW_CHANNEL_TIMEOUTS_MS) and WsRpcServer max(60 s, the same): a 1 GB import or a
    // 2 GiB export behind two others takes minutes, so without these entries the tab saw a timeout while the runner
    // went on writing the file.
    for (const channel of [RPC_CHANNELS.file.IMPORT_TRANSFER, RPC_CHANNELS.file.EXPORT_TRANSFER]) {
      expect([channel, SLOW_CHANNEL_TIMEOUTS_MS[channel]]).toEqual([channel, FILE_TRANSFER_TIMEOUT_MS])
    }
    expect(FILE_TRANSFER_TIMEOUT_MS).toBeGreaterThanOrEqual(30 * 60_000)
    expect(FILE_TRANSFER_TIMEOUT_MS).toBeGreaterThan(REQUEST_TIMEOUT_MS)
  })
})

describe.skipIf(!posix)('file:importTransfer', () => {
  it('writes the upload piece by piece into its own uploads folder, checks the hash, renames it and claims it', async () => {
    const bytes = randomBytes(3 * PIECE + 123)
    const id = fake.addUpload(bytes, 'Quarterly report.pdf')
    const got = await transfers().importUpload(ctx(), deps, WS, { transferId: id, dir: 'uploads' })
    expect(got.size).toBe(bytes.length)
    expect(got.sha256).toBe(sha(bytes))
    expect(got.path.startsWith(`${uploadsDir}/`)).toBe(true)
    expect(got.path.endsWith('/Quarterly report.pdf')).toBe(true)
    expect(sha(readFileSync(got.path))).toBe(sha(bytes))
    // One folder of its own, holding only the file (the temporary file is gone)
    const tree = uploadsTree()
    expect(tree).toHaveLength(2)
    expect(tree[1]).toMatch(/^[0-9a-f-]{36}\/Quarterly report\.pdf$/)
    expect(fake.uploads.get(id)?.claimed).toEqual({ workspacePath: got.path, sha256: sha(bytes) })
    // 4 pieces from their offsets, then the claim
    expect(fake.calls).toEqual([
      `GET file-transfers/${id}/content`,
      `GET file-transfers/${id}/content?offset=${PIECE}`,
      `GET file-transfers/${id}/content?offset=${2 * PIECE}`,
      `GET file-transfers/${id}/content?offset=${3 * PIECE}`,
      `POST file-transfers/${id}/claimed`,
    ])
    // One log line, without the name or the path
    const logged = transferLines()
    expect(logged).toEqual([expect.objectContaining({ direction: 'import', outcome: 'ok', transferId: id, bytes: bytes.length })])
    expect(lines.join('\n')).not.toContain('Quarterly')
  })

  it('takes an upload of exactly one piece, and a dir left out', async () => {
    const bytes = randomBytes(PIECE)
    const id = fake.addUpload(bytes, 'one.bin')
    const got = await transfers().importUpload(ctx(), deps, WS, { transferId: id })
    expect(sha(readFileSync(got.path))).toBe(sha(bytes))
    expect(fake.calls.filter(c => c.startsWith('GET'))).toHaveLength(1)
  })

  it('names the file by WEB-02\'s rules: no folders, no control characters, no leading dot, its last 120 characters', async () => {
    const cases: Array<[string | null, (name: string) => boolean]> = [
      ['../../etc/passwd', n => n === 'passwd'],
      ['..\\..\\evil.txt', n => !n.includes('\\') && !n.startsWith('.')],
      ['line\nbreak\u0000.txt', n => n === 'linebreak.txt'],
      ['.hidden', n => n === 'hidden'],
      ['...', n => /^asset_[0-9a-f]{8}$/.test(n)],
      [`${'a'.repeat(300)}.tar.gz`, n => n.length === 120 && n.endsWith('.tar.gz')],
      ['résumé 2026 ✓.pdf', n => n === 'résumé 2026 ✓.pdf'],
      [null, n => n === 'upload'],
    ]
    for (const [name, ok] of cases) {
      const id = fake.addUpload(randomBytes(10), name)
      const got = await transfers().importUpload(ctx(), deps, WS, { transferId: id })
      const written = got.path.slice(got.path.lastIndexOf('/') + 1)
      expect(ok(written)).toBe(true)
      expect(got.path.startsWith(`${uploadsDir}/`)).toBe(true)
    }
  })

  it('refuses a file whose bytes are not the declared hash, leaving nothing and claiming nothing', async () => {
    const bytes = randomBytes(2 * PIECE + 5)
    const id = fake.addUpload(bytes, 'x.bin', { sha256: sha(randomBytes(8)) })
    const f = await failure(transfers().importUpload(ctx(), deps, WS, { transferId: id }))
    expect(f.code).toBe('TRANSFER_VERIFICATION_FAILED')
    expect(f.data.reason).toBe('checksum_mismatch')
    expect(uploadsTree()).toEqual([])
    expect(fake.uploads.get(id)?.state).toBe('stored')
    expect(fake.calls.some(c => c.includes('/claimed'))).toBe(false)
    expect(transferLines()).toEqual([expect.objectContaining({ direction: 'import', outcome: 'failed', reason: 'checksum_mismatch' })])
  })

  it('refuses a piece shorter than it should be, and a piece whose size or hash header changed', async () => {
    const bytes = randomBytes(2 * PIECE)
    for (const intercept of [
      (offset: string) => new Response(new Uint8Array(PIECE - 1), { headers: { 'x-transfer-size': String(bytes.length), 'x-content-sha256': sha(bytes) } }),
      (offset: string) => new Response(new Uint8Array(PIECE), { headers: { 'x-transfer-size': String(bytes.length + 1), 'x-content-sha256': sha(bytes) } }),
      (offset: string) => new Response(new Uint8Array(PIECE), { headers: { 'x-transfer-size': String(bytes.length), 'x-content-sha256': sha(randomBytes(1)) } }),
    ]) {
      const id = fake.addUpload(bytes)
      fake.setIntercept((method, route) => (route.endsWith('/content') && fake.calls.at(-1)?.includes('offset=') ? intercept('') : undefined))
      const f = await failure(transfers().importUpload(ctx(), deps, WS, { transferId: id }))
      expect([f.code, f.data.reason]).toEqual(['TRANSFER_VERIFICATION_FAILED', 'short_piece'])
      expect(uploadsTree()).toEqual([])
    }
  })

  it('refuses an answer without a size or a hash, and an upload over the limit, before writing', async () => {
    const id = fake.addUpload(randomBytes(10))
    fake.setIntercept(() => new Response(new Uint8Array(10), { headers: { 'x-transfer-size': 'ten' } }))
    expect((await failure(transfers().importUpload(ctx(), deps, WS, { transferId: id }))).data.reason).toBe('bad_answer')
    fake.setIntercept(() => new Response(new Uint8Array(10), { headers: { 'x-transfer-size': String(WORKSPACE_UPLOAD_MAX_BYTES + 1), 'x-content-sha256': sha(new Uint8Array(1)) } }))
    const f = await failure(transfers().importUpload(ctx(), deps, WS, { transferId: id }))
    expect([f.code, f.data.reason, f.data.limit]).toEqual(['TRANSFER_TOO_LARGE', 'too_large', WORKSPACE_UPLOAD_MAX_BYTES])
    expect(uploadsTree()).toEqual([])
  })

  it('on a full disk (ENOSPC part way) removes the partial file and answers DISK_FULL with reason disk_full', async () => {
    const bytes = randomBytes(3 * PIECE)
    const id = fake.addUpload(bytes, 'big.bin')
    let writes = 0
    let partial = ''
    const fs: TransferFileSystem = {
      ...nodeTransferFileSystem,
      async create(path) {
        partial = path
        const real = await nodeTransferFileSystem.create(path)
        return {
          async write(chunk) {
            if (++writes === 2) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
            await real.write(chunk)
          },
          close: () => real.close(),
        }
      },
    }
    const f = await failure(transfers({ fs }).importUpload(ctx(), deps, WS, { transferId: id }))
    expect([f.code, f.data.reason]).toEqual(['DISK_FULL', 'disk_full'])
    expect(f.message).toContain('out of disk space')
    expect(partial).not.toBe('')
    expect(existsSync(partial)).toBe(false)
    expect(uploadsTree()).toEqual([])
    expect(fake.uploads.get(id)?.state).toBe('stored')
    // EDQUOT (a quota) is the same
    writes = 0
    const quota: TransferFileSystem = { ...fs, create: async () => ({ write: async () => { throw Object.assign(new Error('quota'), { code: 'EDQUOT' }) }, close: async () => {} }) }
    expect((await failure(transfers({ fs: quota }).importUpload(ctx(), deps, WS, { transferId: id }))).data.reason).toBe('disk_full')
  })

  it('answers DISK_FULL before fetching anything while RUN-09\'s watcher says full, and stops when it turns full part way', async () => {
    const id = fake.addUpload(randomBytes(3 * PIECE))
    expect((await failure(transfers({ diskFull: () => true }).importUpload(ctx(), deps, WS, { transferId: id }))).code).toBe('DISK_FULL')
    expect(fake.calls).toEqual([])
    let checks = 0
    const f = await failure(transfers({ diskFull: () => ++checks > 2 }).importUpload(ctx(), deps, WS, { transferId: id }))
    expect([f.code, f.data.reason]).toEqual(['DISK_FULL', 'disk_full'])
    expect(uploadsTree()).toEqual([])
  })

  it('passes the platform\'s refusals on by reason: not ready, claimed, unknown, rate limited', async () => {
    const notReady = fake.addUpload(randomBytes(10), 'x', { state: 'awaiting_upload' })
    expect(await failure(transfers().importUpload(ctx(), deps, WS, { transferId: notReady }))).toMatchObject({ code: 'HANDLER_ERROR', data: { reason: 'transfer_not_ready', status: 409 } })
    const claimed = fake.addUpload(randomBytes(10), 'x', { state: 'claimed' })
    expect((await failure(transfers().importUpload(ctx(), deps, WS, { transferId: claimed }))).data.reason).toBe('transfer_claimed')
    expect((await failure(transfers().importUpload(ctx(), deps, WS, { transferId: randomUUID() }))).data.reason).toBe('transfer_not_found')
    fake.setIntercept(() => apiError(429, 'rate_limited'))
    fake.calls.length = 0
    expect((await failure(transfers().importUpload(ctx(), deps, WS, { transferId: claimed }))).data.reason).toBe('rate_limited')
    // A 4xx is never retried
    expect(fake.calls.filter(c => c.startsWith('GET'))).toHaveLength(1)
    // A refused session token
    expect((await failure(transfers({ token: () => 'nrs_other' }).importUpload(ctx(), deps, WS, { transferId: claimed }))).data.reason).toBe('token_unknown')
    expect(uploadsTree()).toEqual([])
  })

  it('retries a piece on a 5xx answer, a body that breaks off and a body shorter than its length, and gives up after 3 retries', async () => {
    const bytes = randomBytes(2 * PIECE + 1)
    const id = fake.addUpload(bytes)
    let failures = 0
    fake.setIntercept((method, route) => {
      if (!route.endsWith('/content') || !fake.calls.at(-1)?.includes('offset=') || failures >= 2) return undefined
      failures++
      return apiError(503, 'unavailable')
    })
    // The connection drops after the headers (the body read fails), then a body ends early (fewer bytes than
    // Content-Length): both as the runner's fetch sees them
    const broken: string[] = []
    const fetchBreaking: FileTransferOptions['fetch'] = async (url, init) => {
      const response = await fetch(url, init)
      if (!url.includes('offset=') || !response.ok || broken.length >= 2) return response
      const headers = new Headers(response.headers)
      if (broken.push(url) === 1) return new Response(new ReadableStream({ pull(c) { c.error(new TypeError('socket closed')) } }), { headers })
      headers.set('content-length', String(PIECE))
      return new Response(new Uint8Array(100), { headers })
    }
    const got = await transfers({ fetch: fetchBreaking }).importUpload(ctx(), deps, WS, { transferId: id })
    expect(sha(readFileSync(got.path))).toBe(sha(bytes))
    expect([failures, broken.length]).toEqual([2, 2])
    expect(lines.filter(l => l.includes('body_broke_off'))).toHaveLength(2)

    rmSync(uploadsDir, { recursive: true, force: true })
    const again = fake.addUpload(bytes)
    fake.setIntercept(() => apiError(503, 'unavailable'))
    fake.calls.length = 0
    const f = await failure(transfers().importUpload(ctx(), deps, WS, { transferId: again }))
    expect([f.code, f.data.reason, f.data.status]).toEqual(['HANDLER_ERROR', 'platform_unavailable', 503])
    expect(fake.calls).toHaveLength(4)
    // No answer at all
    const nowhere = await failure(transfers({ baseUrl: 'http://127.0.0.1:9', retries: 1 }).importUpload(ctx(), deps, WS, { transferId: again }))
    expect(nowhere.data.reason).toBe('platform_unavailable')
    expect(uploadsTree()).toEqual([])
  })

  it('removes the written file when the platform refuses the claim', async () => {
    const id = fake.addUpload(randomBytes(100))
    fake.setIntercept((method, route) => (route.endsWith('/claimed') ? apiError(422, 'checksum_mismatch') : undefined))
    const f = await failure(transfers().importUpload(ctx(), deps, WS, { transferId: id }))
    expect([f.code, f.data.reason]).toEqual(['TRANSFER_VERIFICATION_FAILED', 'checksum_mismatch'])
    expect(uploadsTree()).toEqual([])
  })

  it('refuses bad arguments and another workspace before calling the platform', async () => {
    const id = fake.addUpload(randomBytes(10))
    const t = transfers()
    expect((await failure(t.importUpload(ctx(), deps, WS, { transferId: 'not-a-uuid' }))).data.reason).toBe('bad_request')
    expect((await failure(t.importUpload(ctx(), deps, WS, { transferId: id, dir: '../config' }))).data.reason).toBe('bad_request')
    expect((await failure(t.importUpload(ctx(), deps, WS, null))).data.reason).toBe('bad_request')
    expect((await failure(t.importUpload(ctx(), deps, '', { transferId: id }))).data.reason).toBe('bad_request')
    expect((await failure(t.importUpload(ctx(person(), 'ws-2'), deps, WS, { transferId: id }))).message).toContain('this window shows')
    expect((await failure(t.importUpload(ctx(person(), 'ws-2'), deps, 'ws-2', { transferId: id }))).data.reason).toBe('workspace_not_found')
    expect(fake.calls).toEqual([])
  })

  it('does not follow an uploads folder that is a link out of the workspace', async () => {
    mkdirSync(join(root, '.nexgile'), { recursive: true })
    symlinkSync(elsewhere, uploadsDir)
    try {
      const id = fake.addUpload(randomBytes(10))
      expect((await failure(transfers().importUpload(ctx(), deps, WS, { transferId: id }))).data.reason).toBe('outside_workspace')
      expect(readdirSync(elsewhere)).toEqual([])
    } finally {
      rmSync(uploadsDir, { force: true })
      rmSync(elsewhere, { recursive: true, force: true })
      mkdirSync(elsewhere)
    }
  })

  it('says how much room there is and the largest file, and refuses a file the volume has no room for before it writes', async () => {
    expect(transfers({ room: () => 9_000 }).room(ctx(), WS)).toEqual({ freeBytes: 9_000, maxBytes: WORKSPACE_UPLOAD_MAX_BYTES })
    expect(transfers().room(ctx(), WS).freeBytes).toBe(null)
    expect(transfers({ room: () => 9_000, diskFull: () => true }).room(ctx(), WS).freeBytes).toBe(0)
    const id = fake.addUpload(randomBytes(2 * PIECE))
    const f = await failure(transfers({ room: () => 2 * PIECE - 1 }).importUpload(ctx(), deps, WS, { transferId: id }))
    expect([f.code, f.data.reason]).toEqual(['DISK_FULL', 'disk_full'])
    expect(uploadsTree()).toEqual([])
  })
})

describe.skipIf(!posix)('file:importTransfer into a folder of the workspace (SHW-8)', () => {
  const src = join(root, 'src')
  const recordsDir = join(base, 'config', 'file-imports')
  beforeEach(() => {
    for (const folder of [src, recordsDir]) rmSync(folder, { recursive: true, force: true })
    mkdirSync(src, { recursive: true })
  })

  it('gives the file its own name, never over one that is there, and keeps nothing in the uploads', async () => {
    writeFileSync(join(src, 'plan.pdf'), 'mine')
    const bytes = randomBytes(2 * PIECE + 9)
    const t = transfers()
    const paths: string[] = []
    for (const name of ['plan.pdf', 'plan.pdf', '.eslintrc', `${'ä'.repeat(200)}.tar`]) paths.push((await t.importUpload(ctx(), deps, WS, { transferId: fake.addUpload(bytes, name), folder: src })).path)
    expect(paths.slice(0, 3)).toEqual(['plan (2).pdf', 'plan (3).pdf', '.eslintrc'].map(name => join(src, name)))
    expect(Buffer.byteLength(paths[3]!.slice(src.length + 1))).toBeLessThanOrEqual(255)
    expect(paths[3]!.endsWith('ä.tar')).toBe(true)
    expect(readFileSync(join(src, 'plan.pdf'), 'utf8')).toBe('mine')
    for (const path of paths) expect(sha(readFileSync(path))).toBe(sha(bytes))
    expect(uploadsTree()).toEqual([])
  })

  it('refuses a folder outside the workspace, Git\'s own, the settings of the app, one that is gone, and names that are not names', async () => {
    mkdirSync(join(root, '.git', 'hooks'), { recursive: true })
    mkdirSync(join(src, 'sub', '.nexgile'), { recursive: true })
    symlinkSync(join(root, '.git', 'hooks'), join(src, 'looks-harmless'))
    const id = fake.addUpload(randomBytes(10), 'pre-commit')
    const refused = async (folder: unknown, transferId = id) => failure(transfers().importUpload(ctx(), deps, WS, { transferId, folder }))
    expect((await refused(elsewhere)).message).toContain('Access denied')
    for (const folder of [join(root, '.git', 'hooks'), join(src, 'looks-harmless'), join(src, 'sub', '.nexgile')]) expect((await refused(folder)).data.reason).toBe('closed_folder')
    for (const folder of [join(src, 'gone'), 'src', 7, null]) expect((await refused(folder)).data.reason).toBe('bad_folder')
    expect(fake.calls).toEqual([])
    for (const name of ['.git', '..', '.env']) expect((await refused(src, fake.addUpload(randomBytes(10), name))).data.reason).toBe('bad_name')
    expect((await failure(transfers().importUpload(ctx(), deps, WS, { transferId: id, folder: src, dir: 'uploads' }))).data.reason).toBe('bad_request')
    expect(readdirSync(src).sort()).toEqual(['looks-harmless', 'sub'])
    expect(readdirSync(join(root, '.git', 'hooks'))).toEqual([])
    rmSync(join(root, '.git'), { recursive: true, force: true })
  })

  it('is one file however often it is asked: together, afterwards, and by a runner that started again', async () => {
    const bytes = randomBytes(3 * PIECE)
    const id = fake.addUpload(bytes, 'film.mp4')
    const t = transfers({ recordsDir })
    const answers = await Promise.all([1, 2, 3].map(() => t.importUpload(ctx(), deps, WS, { transferId: id, folder: src })))
    answers.push(await t.importUpload(ctx(), deps, WS, { transferId: id, folder: src }))
    answers.push(await transfers({ recordsDir }).importUpload(ctx(), deps, WS, { transferId: id, folder: src }))
    expect(new Set(answers.map(a => a.path))).toEqual(new Set([join(src, 'film.mp4')]))
    expect(readdirSync(src)).toEqual(['film.mp4'])
    expect(fake.calls.filter(c => c.startsWith('GET'))).toHaveLength(3)
  })

  it('a runner that was stopped after the file had its name reports it at the next start; half files go', async () => {
    const bytes = randomBytes(2 * PIECE)
    const id = fake.addUpload(bytes, 'film.mp4')
    // Stopped between the name and the claim: the record says "named", the platform knows nothing
    writeFileSync(join(src, 'film.mp4'), bytes)
    mkdirSync(recordsDir, { recursive: true })
    const entry = { state: 'named', path: join(src, 'film.mp4'), size: bytes.length, sha256: sha(bytes), at: new Date().toISOString() }
    writeFileSync(join(recordsDir, `${id}.json`), JSON.stringify(entry))
    // Stopped while it wrote: a half file of another transfer; and an upload that is whole
    const half = join(uploadsDir, randomUUID())
    const whole = join(uploadsDir, randomUUID())
    for (const folder of [half, whole]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(half, '.import-1.part'), 'half')
    writeFileSync(join(whole, 'kept.txt'), 'whole')
    // Written down, but the file never got its name; and one that is old
    const never = fake.addUpload(bytes, 'other.mp4')
    writeFileSync(join(recordsDir, `${never}.json`), JSON.stringify({ ...entry, path: join(src, 'other.mp4') }))
    writeFileSync(join(recordsDir, `${randomUUID()}.json`), JSON.stringify({ ...entry, state: 'done', at: '2020-01-01T00:00:00.000Z' }))

    const t = transfers({ recordsDir })
    await t.settle(WS)
    expect(fake.uploads.get(id)?.claimed).toEqual({ workspacePath: join(src, 'film.mp4'), sha256: sha(bytes) })
    expect(existsSync(half)).toBe(false)
    expect(readFileSync(join(whole, 'kept.txt'), 'utf8')).toBe('whole')
    expect(readdirSync(recordsDir)).toEqual([`${id}.json`])
    // The page asks again: the same file; and the one that never got its name is fetched
    expect((await t.importUpload(ctx(), deps, WS, { transferId: id, folder: src })).path).toBe(join(src, 'film.mp4'))
    expect((await t.importUpload(ctx(), deps, WS, { transferId: never, folder: src })).path).toBe(join(src, 'other.mp4'))
    expect(readdirSync(src).sort()).toEqual(['film.mp4', 'other.mp4'])
  })

  it('takes a file away again that the platform does not know any more, and keeps one while the platform is away', async () => {
    const bytes = randomBytes(PIECE)
    const id = fake.addUpload(bytes, 'film.mp4')
    const t = transfers({ recordsDir, retries: 0 })
    fake.setIntercept((method, route) => (route.endsWith('/claimed') ? apiError(422, 'checksum_mismatch') : undefined))
    expect((await failure(t.importUpload(ctx(), deps, WS, { transferId: id, folder: src }))).data.reason).toBe('checksum_mismatch')
    expect([readdirSync(src), uploadsTree(), readdirSync(recordsDir)]).toEqual([[], [], []])
    // The next start, with the platform away: nothing is lost, and the one after it reports the file
    writeFileSync(join(src, 'film.mp4'), bytes)
    writeFileSync(join(recordsDir, `${id}.json`), JSON.stringify({ state: 'named', path: join(src, 'film.mp4'), size: bytes.length, sha256: sha(bytes), at: new Date().toISOString() }))
    fake.setIntercept(() => apiError(503, 'unavailable'))
    await transfers({ recordsDir, retries: 0 }).settle(WS)
    expect(readdirSync(src)).toEqual(['film.mp4'])
    fake.setIntercept(null)
    await transfers({ recordsDir, retries: 0 }).settle(WS)
    expect(fake.uploads.get(id)?.state).toBe('claimed')
  })
})

// ---- export ----

describe.skipIf(!posix)('file:exportFolder: a folder as one .zip file', () => {
  let folder: string
  const put = (name: string, bytes: Uint8Array | string) => {
    mkdirSync(dirname(join(folder, name)), { recursive: true })
    writeFileSync(join(folder, name), bytes)
  }
  /** What is in the .zip file that the platform got, as another program unpacks it. */
  const unpacked = async (path = folder, t = transfers()) => {
    const answer = await t.exportFolder(ctx(), deps, WS, { path })
    const { bytes, request } = fake.downloads.get(answer.transferId)!
    const at = join(elsewhere, `${randomUUID()}.zip`)
    writeFileSync(at, bytes!)
    const names = JSON.parse(Bun.spawnSync(['python3', '-I', '-c', `import json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as z:
    assert z.testzip() is None
    print(json.dumps([[i.filename, i.file_size, z.read(i).hex() if i.file_size < 1000 else '', (i.external_attr >> 16) & 0o777] for i in z.infolist()]))`, at]).stdout.toString() || 'null') as [string, number, string, number][]
    return { answer, names, fileName: request.fileName, sizeBytes: request.sizeBytes, bytes: bytes! }
  }
  const textOf = (names: [string, number, string, number][]) => Object.fromEntries(names.map(([name, , hex]) => [name, Buffer.from(hex, 'hex').toString()]))

  beforeEach(() => {
    folder = join(root, 'repos', `invoices ${randomUUID().slice(0, 8)}`)
    mkdirSync(folder, { recursive: true })
  })

  it('holds every file with its folders, an empty folder too, and its size is known before', async () => {
    const top = basename(folder)
    put('March/Müller & Söhne.txt', '12 €')
    put('March/計画 ☕.txt', 'plan')
    put('total.csv', 'a;b')
    put('empty.txt', '')
    put('run.sh', '#!/bin/sh')
    chmodSync(join(folder, 'run.sh'), 0o755)
    mkdirSync(join(folder, 'April'))
    const { answer, names, fileName, sizeBytes, bytes } = await unpacked()
    expect(textOf(names)).toEqual({ [`${top}/April/`]: '', [`${top}/March/Müller & Söhne.txt`]: '12 €', [`${top}/March/計画 ☕.txt`]: 'plan', [`${top}/empty.txt`]: '', [`${top}/run.sh`]: '#!/bin/sh', [`${top}/total.csv`]: 'a;b' })
    expect(names.find(([name]) => name.endsWith('run.sh'))![3]).toBe(0o755)
    expect(names.find(([name]) => name.endsWith('total.csv'))![3]).toBe(0o644)
    expect([fileName, answer.left]).toEqual([`${top}.zip`, []])
    expect([sizeBytes, answer.sizeBytes]).toEqual([bytes.length, bytes.length])
  })

  it('of a folder with nothing in it is a .zip file with that folder', async () => {
    expect((await unpacked()).names).toEqual([[`${basename(folder)}/`, 0, '', 0o755]])
  })

  it('files of more than one part, and of more than is kept in memory, arrive byte for byte', async () => {
    const [large, small] = [randomBytes(9 * 1024 * 1024 + 7), randomBytes(700)]
    put('large.bin', large)
    put('small.bin', small)
    const { names, bytes } = await unpacked()
    expect(names.map(([name, size]) => [basename(name), size])).toEqual([['large.bin', large.length], ['small.bin', 700]])
    expect(Buffer.from(bytes).includes(large)).toBe(true)
  })

  it('a name that Windows does not take is changed, and no file takes the place of another there', async () => {
    for (const name of ['10:30.md', '10_30.md', 'Plan.md', 'plan.md', 'con.txt', 'end.', 'a\\b.txt', 'line\nbreak.txt']) put(name, name)
    const { names } = await unpacked()
    expect(names.map(([name]) => basename(name)).sort()).toEqual(['10_30 (2).md', '10_30.md', 'Plan.md', '_con.txt', 'a_b.txt', 'end_', 'line_break.txt', 'plan (2).md'])
  })

  it('leaves out what Git and the package manager make again, links, and says so', async () => {
    put('.git/HEAD', 'ref')
    put('node_modules/left-pad/index.js', 'x')
    put('src/index.ts', 'x')
    writeFileSync(join(elsewhere, 'secret.txt'), 'secret')
    symlinkSync(join(elsewhere, 'secret.txt'), join(folder, 'link.txt'))
    symlinkSync(elsewhere, join(folder, 'out'))
    const { names, answer, bytes } = await unpacked()
    expect(names.map(([name]) => basename(name))).toEqual(['index.ts'])
    expect(answer.left).toEqual(['.git', 'link.txt', 'node_modules', 'out'])
    expect(Buffer.from(bytes).toString('latin1')).not.toContain('secret')
  })

  it('refuses a folder outside the workspace, a file, a missing one, and too many files', async () => {
    symlinkSync(elsewhere, join(folder, 'out'))
    for (const path of [elsewhere, join(folder, 'out'), `${folder}/../../../elsewhere`]) expect((await failure(transfers().exportFolder(ctx(), deps, WS, { path }))).message).toContain('Access denied')
    put('a.txt', 'a')
    expect((await failure(transfers().exportFolder(ctx(), deps, WS, { path: join(folder, 'a.txt') }))).data.reason).toBe('not_a_folder')
    expect((await failure(transfers().exportFolder(ctx(), deps, WS, { path: join(folder, 'missing') }))).data.reason).toBe('not_found')
    expect((await failure(transfers().exportFolder(ctx(), deps, WS, {}))).data.reason).toBe('bad_request')
    expect((await failure(transfers().exportFolder(ctx(null), deps, WS, { path: folder }))).data.reason).toBe('no_person')
    for (let n = 0; n < WORKSPACE_FOLDER_MAX_FILES; n++) put(`many/${n}`, '')
    const f = await failure(transfers().exportFolder(ctx(), deps, WS, { path: folder }))
    expect([f.code, f.data.reason, f.data.limit]).toEqual(['TRANSFER_TOO_LARGE', 'too_many_files', WORKSPACE_FOLDER_MAX_FILES])
    truncateSync(join(folder, 'a.txt'), WORKSPACE_DOWNLOAD_MAX_BYTES)
    expect((await failure(transfers().exportFolder(ctx(), deps, WS, { path: folder }))).data.reason).toBe('folder_too_large')
    expect(fake.calls).toEqual([])
  })

  it('a log that grows while it is sent is there as it was, and a file that is gone ends it', async () => {
    put('a.bin', randomBytes(2 * PIECE))
    put('run.log', 'one\n')
    fake.setIntercept((method, route) => {
      if (route.endsWith('/parts/1')) appendFileSync(join(folder, 'run.log'), 'two\n')
      return undefined
    })
    expect(textOf((await unpacked()).names)[`${basename(folder)}/run.log`]).toBe('one\n')
    fake.setIntercept((method, route) => {
      if (route.endsWith('/parts/1')) rmSync(join(folder, 'run.log'))
      return undefined
    })
    expect((await failure(transfers().exportFolder(ctx(), deps, WS, { path: folder }))).data.reason).toBe('file_changed')
  })
})

describe.skipIf(!posix)('file:exportTransfer', () => {
  const exported = join(root, 'out')
  beforeAll(() => mkdirSync(exported, { recursive: true }))

  it('sends the file in parts, each with its hash, then completes with the whole file\'s hash', async () => {
    const bytes = randomBytes(3 * PIECE + 77)
    const path = join(exported, 'model output.csv')
    writeFileSync(path, bytes)
    const who = person('viewer')
    const got = await transfers().exportFile(ctx(who), deps, WS, { path })
    expect(got.sizeBytes).toBe(bytes.length)
    const d = fake.downloads.get(got.transferId)!
    expect(d.request).toEqual({ direction: 'download', fileName: 'model output.csv', sizeBytes: bytes.length, requestedBy: who.sub })
    expect(d.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/)
    expect(sha(d.bytes!)).toBe(sha(bytes))
    expect(got.objectId).toBe(d.objectId!)
    expect(fake.calls).toEqual([
      'POST file-transfers',
      ...[1, 2, 3, 4].map(n => `PUT file-transfers/${got.transferId}/parts/${n}`),
      `POST file-transfers/${got.transferId}/complete`,
    ])
    expect(transferLines()).toEqual([expect.objectContaining({ direction: 'export', outcome: 'ok', transferId: got.transferId, bytes: bytes.length })])
    expect(lines.join('\n')).not.toContain('model output')
  })

  it('sends an empty file as one empty part, and a file of exactly one part', async () => {
    for (const size of [0, PIECE]) {
      const path = join(exported, `size-${size}.bin`)
      const bytes = randomBytes(size)
      writeFileSync(path, bytes)
      const got = await transfers().exportFile(ctx(), deps, WS, { path })
      expect(fake.downloads.get(got.transferId)!.parts.size).toBe(1)
      expect(sha(fake.downloads.get(got.transferId)!.bytes!)).toBe(sha(bytes))
    }
  })

  it('makes the download for the person a platform caller acts for, and refuses a call with no person', async () => {
    const path = join(exported, 'a.txt')
    writeFileSync(path, 'a')
    const actingFor = randomUUID()
    const service: Principal = { sub: 'platform:automations', orgId: 'o', workspaceId: 'w', role: 'platform', name: 'automations', kind: 'platform', tokenId: 't', actingFor: { sub: actingFor } }
    const got = await transfers().exportFile(ctx(service), deps, WS, { path })
    expect(fake.downloads.get(got.transferId)!.request.requestedBy).toBe(actingFor)
    expect((await failure(transfers().exportFile(ctx(null), deps, WS, { path }))).data.reason).toBe('no_person')
    expect((await failure(transfers().exportFile(ctx({ ...service, actingFor: undefined }), deps, WS, { path }))).data.reason).toBe('no_person')
  })

  it('refuses a path outside the workspace\'s folders, a folder, a missing file and a file over 2 GiB', async () => {
    const outside = join(elsewhere, 'secret.txt')
    writeFileSync(outside, 'secret')
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path: outside }))).message).toContain('Access denied')
    // Through a link inside the workspace, too
    symlinkSync(outside, join(exported, 'link.txt'))
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path: join(exported, 'link.txt') }))).message).toContain('Access denied')
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path: `${exported}/../../elsewhere/secret.txt` }))).message).toContain('Access denied')
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path: 'relative.txt' }))).message).toContain('absolute')
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path: exported }))).data.reason).toBe('not_a_file')
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path: join(exported, 'missing.bin') }))).data.reason).toBe('not_found')
    expect((await failure(transfers().exportFile(ctx(), deps, WS, {}))).data.reason).toBe('bad_request')
    const huge: TransferFileSystem = { ...nodeTransferFileSystem, stat: async () => ({ isFile: () => true, size: WORKSPACE_DOWNLOAD_MAX_BYTES + 1 }) }
    const path = join(exported, 'a.txt')
    writeFileSync(path, 'a')
    const f = await failure(transfers({ fs: huge }).exportFile(ctx(), deps, WS, { path }))
    expect([f.code, f.data.size, f.data.limit]).toEqual(['TRANSFER_TOO_LARGE', WORKSPACE_DOWNLOAD_MAX_BYTES + 1, WORKSPACE_DOWNLOAD_MAX_BYTES])
    expect(fake.calls).toEqual([])
  })

  it('retries a part on a 5xx answer; a part the platform finds changed fails the export', async () => {
    const bytes = randomBytes(2 * PIECE + 9)
    const path = join(exported, 'retry.bin')
    writeFileSync(path, bytes)
    let failures = 0
    fake.setIntercept((method, route) => (route.endsWith('/parts/2') && failures++ < 1 ? apiError(502, 'bad_gateway') : undefined))
    const got = await transfers().exportFile(ctx(), deps, WS, { path })
    expect(sha(fake.downloads.get(got.transferId)!.bytes!)).toBe(sha(bytes))
    expect(fake.calls.filter(c => c.endsWith('/parts/2'))).toHaveLength(2)

    fake.setIntercept((method, route) => (route.endsWith('/parts/2') ? apiError(422, 'checksum_mismatch') : undefined))
    const f = await failure(transfers().exportFile(ctx(), deps, WS, { path }))
    expect([f.code, f.data.reason]).toEqual(['TRANSFER_VERIFICATION_FAILED', 'checksum_mismatch'])
    fake.setIntercept((method, route) => (route === 'file-transfers' ? apiError(403, 'forbidden') : undefined))
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path }))).data.reason).toBe('forbidden')
  })

  it('notices a file that shrank or grew while it was sent', async () => {
    const path = join(exported, 'changing.bin')
    writeFileSync(path, randomBytes(2 * PIECE))
    fake.setIntercept((method, route) => {
      if (route.endsWith('/parts/1')) writeFileSync(path, randomBytes(PIECE + 10))
      return undefined
    })
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path }))).data.reason).toBe('file_changed')
    writeFileSync(path, randomBytes(2 * PIECE))
    fake.setIntercept((method, route) => {
      if (route.endsWith('/parts/2')) writeFileSync(path, randomBytes(3 * PIECE))
      return undefined
    })
    expect((await failure(transfers().exportFile(ctx(), deps, WS, { path }))).data.reason).toBe('file_changed')
  })

  it('keeps the end of a name longer than 255 characters', () => {
    expect(exportFileName(`/w/${'n'.repeat(300)}.json`)).toHaveLength(255)
    expect(exportFileName(`/w/${'n'.repeat(300)}.json`).endsWith('.json')).toBe(true)
    expect(exportFileName('/w/a.txt')).toBe('a.txt')
  })
})

// ---- the queue and a stop ----

describe.skipIf(!posix)('two transfers at a time, eight waiting', () => {
  it('runs 2, queues 8, refuses the 11th as busy, then runs the waiting ones as slots free up', async () => {
    expect([TRANSFERS_RUNNING, TRANSFERS_WAITING]).toEqual([2, 8])
    let release!: () => void
    const gate = new Promise<void>(resolve => { release = resolve })
    let started = 0
    fake.setIntercept(async (method, route) => {
      if (route.endsWith('/content')) { started++; await gate }
      return undefined
    })
    const t = transfers()
    const ids = Array.from({ length: 10 }, () => fake.addUpload(randomBytes(PIECE + 1)))
    const running = ids.map(id => t.importUpload(ctx(), deps, WS, { transferId: id }))
    await Bun.sleep(50)
    expect(t.load()).toEqual({ running: 2, waiting: 8 })
    expect(started).toBe(2)
    const busy = await failure(t.importUpload(ctx(), deps, WS, { transferId: fake.addUpload(randomBytes(1)) }))
    expect([busy.code, busy.data.reason]).toEqual(['HANDLER_ERROR', 'busy'])
    release()
    const done = await Promise.all(running)
    expect(done).toHaveLength(10)
    expect(t.load()).toEqual({ running: 0, waiting: 0 })
    expect(uploadsTree().filter(p => !p.includes('/'))).toHaveLength(10)
  })

  it('a failed transfer gives its slot back', async () => {
    const t = transfers({ running: 1, waiting: 0 })
    expect((await failure(t.importUpload(ctx(), deps, WS, { transferId: randomUUID() }))).data.reason).toBe('transfer_not_found')
    const ok = await t.importUpload(ctx(), deps, WS, { transferId: fake.addUpload(randomBytes(5)) })
    expect(ok.size).toBe(5)
    expect(t.load()).toEqual({ running: 0, waiting: 0 })
  })

  it('a stop fails the transfers still moving and leaves no partial file', async () => {
    let reached!: () => void
    const atSecondPiece = new Promise<void>(resolve => { reached = resolve })
    fake.setIntercept(async (method, route) => {
      if (route.endsWith('/content') && fake.calls.at(-1)?.includes('offset=')) { reached(); await Bun.sleep(10_000) }
      return undefined
    })
    const t = transfers()
    const importing = failure(t.importUpload(ctx(), deps, WS, { transferId: fake.addUpload(randomBytes(3 * PIECE)) }))
    await atSecondPiece
    t.stop()
    const f = await importing
    expect([f.code, f.data.reason]).toEqual(['HANDLER_ERROR', 'runner_stopping'])
    expect(uploadsTree()).toEqual([])
    expect((await failure(t.importUpload(ctx(), deps, WS, { transferId: fake.addUpload(randomBytes(3)) }))).data.reason).toBe('runner_stopping')
  })
})

// ---- through the channel guard ----

function fakeServer() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer & { call(c: string, x: RequestContext, ...a: unknown[]): Promise<unknown> } = {
    handle(channel, fn) { handlers.set(channel, fn) },
    push() {},
    invokeClient: async () => undefined,
    hasClientCapability: () => false,
    findClientsWithCapability: () => [],
    async call(channel, x, ...args) {
      const fn = handlers.get(channel)
      if (!fn) throw new CodedError('CHANNEL_NOT_FOUND', `No handler for: ${channel}`)
      return await fn(x, ...args)
    },
  }
  return server
}

describe.skipIf(!posix)('the channels on the runner\'s guard', () => {
  it('lets a viewer export and not import; an editor imports', async () => {
    const raw = fakeServer()
    registerFileTransferHandlers(createChannelGuard(CLOUD_CHANNELS).wrap(raw, runnerOverrides(deps)), deps, transfers())
    const path = join(root, 'shared.txt')
    writeFileSync(path, 'hello')
    const viewer = person('viewer')
    expect(await raw.call(RPC_CHANNELS.file.EXPORT_TRANSFER, ctx(viewer), WS, { path })).toMatchObject({ sizeBytes: 5 })
    const id = fake.addUpload(randomBytes(10))
    expect((await failure(raw.call(RPC_CHANNELS.file.IMPORT_TRANSFER, ctx(viewer), WS, { transferId: id }))).code).toBe('FORBIDDEN_ROLE')
    expect(await raw.call(RPC_CHANNELS.file.IMPORT_TRANSFER, ctx(person('editor')), WS, { transferId: id })).toMatchObject({ size: 10 })
  })

  it('confines the export\'s path with RUN-10\'s override (the runner\'s home is refused there too)', async () => {
    expect(CONFINED_PATH_CHANNELS[RPC_CHANNELS.file.EXPORT_TRANSFER]).toBeDefined()
    const raw = fakeServer()
    registerFileTransferHandlers(createChannelGuard(CLOUD_CHANNELS).wrap(raw, runnerOverrides(deps)), deps, transfers())
    writeFileSync(join(elsewhere, 'x.txt'), 'x')
    expect((await failure(raw.call(RPC_CHANNELS.file.EXPORT_TRANSFER, ctx(person('owner')), WS, { path: join(elsewhere, 'x.txt') }))).message).toBe(OUTSIDE_WORKSPACE_REFUSED)
    expect(lines.some(l => l.includes(' rpc.path_refused ') && l.includes(RPC_CHANNELS.file.EXPORT_TRANSFER))).toBe(true)
    expect(fake.calls).toEqual([])
  })

  it('answers CAPABILITY_UNAVAILABLE on a runner without the platform', async () => {
    const raw = fakeServer()
    registerFileTransferHandlers(createChannelGuard(CLOUD_CHANNELS).wrap(raw, {}), deps, null)
    expect((await failure(raw.call(RPC_CHANNELS.file.IMPORT_TRANSFER, ctx(person('owner')), WS, { transferId: randomUUID() }))).code).toBe('CAPABILITY_UNAVAILABLE')
    expect((await failure(raw.call(RPC_CHANNELS.file.EXPORT_TRANSFER, ctx(person('owner')), WS, { path: join(root, 'shared.txt') }))).code).toBe('CAPABILITY_UNAVAILABLE')
  })

  it('production pieces are 5 MiB', () => {
    expect(TRANSFER_PART_BYTES).toBe(5 * 1024 * 1024)
  })
})
