/**
 * A stand-in for the platform's uploads in parts (SHW-8): it keeps which parts of which upload have arrived, checks each part's hash, and
 * answers each route the way platform-api does. A test puts a failure in front of a route with `fail`.
 */
import { createHash } from 'node:crypto'
import { PlatformApiError, type PlatformErrorCode } from '@nexgile/platform-client'
import type { LargeFilesDeps } from '../large-files'

export const ORG = '11111111-1111-4111-8111-111111111111'
export const WS = '22222222-2222-4222-8222-222222222222'
export const RUNNER_WS = 'runner-ws'
export const MiB = 1024 * 1024

export const sha = (bytes: Uint8Array | string): string => createHash('sha256').update(bytes).digest('hex')

export function platformError(status: number, code: PlatformErrorCode, extra: Partial<ConstructorParameters<typeof PlatformApiError>[0]> = {}): PlatformApiError {
  return new PlatformApiError({ status, code, message: `${code} (test)`, requestId: 'req-123', ...extra })
}

export interface Call {
  id: string
  // oxlint-disable-next-line typescript/no-explicit-any
  input: any
  // oxlint-disable-next-line typescript/no-explicit-any
  opts: any
}

export interface Stored {
  objectId: string
  transferId: string
  key: string
  size: number
  sha256: string
  parts: Map<number, Uint8Array>
  state: 'pending' | 'verifying' | 'ready' | 'rejected'
  transferState: 'awaiting_upload' | 'stored' | 'claimed' | 'failed'
  workspacePath: string | null
}

export interface StorageOptions {
  partBytes?: number
  /** Whether what arrives is compared with the hash of the file; not for a file whose bytes a test makes up. */
  checks?: boolean
  /** How often `objects.get` says `verifying` before it says what became of it. */
  looks?: number
  /** Thrown in front of a route; a route that answers nothing goes on. */
  fail?: (call: Call, times: number) => unknown
}

export function storage({ partBytes = 8 * MiB, checks = false, looks = 1, fail }: StorageOptions = {}) {
  const calls: Call[] = []
  const uploads = new Map<string, Stored>()
  const times = new Map<string, number>()
  const looked = new Map<string, number>()
  const byTransfer = (id: string) => [...uploads.values()].find((one) => one.transferId === id)
  const found = (one: Stored | undefined): Stored => {
    if (!one) throw platformError(404, 'not_found')
    return one
  }
  // oxlint-disable-next-line typescript/no-explicit-any
  const answer = (id: string, input: any, opts: any): unknown => {
    const p = input.params
    switch (id) {
      case 'fileTransfers.create': {
        const before = [...uploads.values()].find((one) => one.key === opts.idempotencyKey)
        const at = uploads.size + 1
        const one: Stored = before ?? { objectId: `object-${at}`, transferId: `transfer-${at}`, key: opts.idempotencyKey, size: input.body.sizeBytes, sha256: input.body.sha256, parts: new Map(), state: 'pending', transferState: 'awaiting_upload', workspacePath: null }
        uploads.set(one.objectId, one)
        return { transfer: { id: one.transferId, state: one.transferState }, objectId: one.objectId, upload: { url: 'https://storage.test/put', method: 'PUT', headers: {}, expiresAt: '2026-12-01T00:15:00Z' } }
      }
      case 'fileTransfers.get': {
        const one = found(byTransfer(p.transferId))
        return { id: one.transferId, state: one.transferState, objectId: one.objectId, workspacePath: one.workspacePath }
      }
      case 'fileTransfers.cancel': {
        const one = byTransfer(p.transferId)
        if (one && one.transferState !== 'claimed') one.transferState = 'failed'
        return { id: p.transferId, state: one?.transferState ?? 'failed' }
      }
      case 'objects.get': {
        const one = found(uploads.get(p.objectId))
        if (one.state === 'verifying') {
          const n = (looked.get(one.objectId) ?? 0) + 1
          looked.set(one.objectId, n)
          if (n > looks) {
            const whole = checks ? sha(Buffer.concat([...one.parts].sort(([a], [b]) => a - b).map(([, bytes]) => bytes))) : one.sha256
            one.state = whole === one.sha256 ? 'ready' : 'rejected'
            if (one.state === 'ready') one.transferState = 'stored'
          }
        }
        return { state: one.state }
      }
      case 'objects.parts': {
        const one = found(uploads.get(p.objectId))
        if (one.state !== 'pending') throw platformError(404, 'not_found')
        return { partBytes, parts: Math.max(1, Math.ceil(one.size / partBytes)), here: [...one.parts.keys()].sort((a, b) => a - b) }
      }
      case 'objects.part': {
        const one = found(uploads.get(p.objectId))
        // The browser reads it while it is sent: the page has no bytes of its own for it
        return (opts.rawBody.file as Blob).arrayBuffer().then((read) => {
          const bytes = new Uint8Array(read)
          if (sha(bytes) !== input.query.sha256) throw platformError(400, 'checksum_mismatch')
          one.parts.set(p.part, bytes)
          return { part: p.part }
        })
      }
      case 'objects.complete': {
        const one = found(uploads.get(p.objectId))
        if (one.state === 'pending') one.state = 'verifying'
        return { object: { id: one.objectId, state: one.state } }
      }
      case 'objects.downloadUrl':
        return { url: 'https://storage.test/get/object?sig=y', expiresAt: '2026-12-01T00:05:00Z' }
      default:
        throw new Error(`no answer for ${id}`)
    }
  }
  const platform = {
    // oxlint-disable-next-line typescript/no-explicit-any
    async call(id: string, input: any, opts: any = {}): Promise<unknown> {
      const call = { id, input, opts }
      calls.push(call)
      const n = (times.get(id) ?? 0) + 1
      times.set(id, n)
      if (opts.signal?.aborted) throw opts.signal.reason
      const instead = await fail?.(call, n)
      if (instead !== undefined) return instead
      return answer(id, input, opts)
    },
  } as unknown as LargeFilesDeps['platform']
  return {
    platform,
    calls,
    uploads,
    of: (id: string) => calls.filter((call) => call.id === id),
    /** The numbers of the parts that were sent, in order. */
    sent: () => calls.filter((call) => call.id === 'objects.part').map((call) => call.input.params.part as number),
    /** The uploads that the page cancelled. */
    cancelled: () => calls.filter((call) => call.id === 'fileTransfers.cancel').map((call) => call.input.params.transferId as string),
  }
}

/** What the workspace answers for `file:importTransfer`: it takes the upload, as the runner does. */
export const taking = (store: ReturnType<typeof storage>, folder = '/work/.nexgile/uploads/u1') => (transferId: string, name = 'data.bin') => {
  const one = [...store.uploads.values()].find((upload) => upload.transferId === transferId)!
  one.transferState = 'claimed'
  one.workspacePath = `${folder}/${name}`
  return { path: one.workspacePath, size: one.size, sha256: one.sha256 }
}
