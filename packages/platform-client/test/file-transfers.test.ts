/** WEB-14's file transfer schemas and routes: the limits, what the create body accepts, and the runner routes. */
import { describe, expect, test } from 'bun:test'
import {
  CONTENT_SHA256_HEADER,
  RUNNER_MAX_BODY_BYTES,
  RUNNER_ROUTES,
  RunnerTransferClaimedRequest,
  RunnerTransferCompleteRequest,
  RunnerTransferContentQuery,
  RunnerTransferCreateRequest,
  RunnerTransferCreateResponse,
  RunnerTransferPartParams,
  TRANSFER_CONTENT_TYPE,
  TRANSFER_PART_BYTES,
  TRANSFER_PART_TIMEOUT_SECONDS,
  TRANSFER_NAME_HEADER,
  TRANSFER_SIZE_HEADER,
  transferPartCount,
  transferPartLength,
} from '../src/internal/index.ts'
import { ROUTES } from '../src/routes.ts'
import {
  CreateFileTransferRequest,
  CreateFileTransferResponse,
  FILE_TRANSFER_ROUTES,
  FILE_TRANSFER_STATES,
  FILE_TRANSFERS_IN_FLIGHT_PER_PERSON,
  FILE_TRANSFERS_PER_WORKSPACE_HOUR,
  FileTransferSummary,
  WORKSPACE_DOWNLOAD_MAX_BYTES,
  WORKSPACE_PREVIEW_MAX_BYTES,
  WORKSPACE_UPLOAD_MAX_BYTES,
} from '../src/schemas/file-transfers.ts'

const SHA = 'a'.repeat(64)
const ID = '0195d8a4-6c1e-7a00-8000-000000000001'
const MiB = 1024 * 1024

describe('limits', () => {
  test('480 MiB up (one signed PUT, the Library limit), 2 GiB down, 200 MiB into a preview', () => {
    expect(WORKSPACE_UPLOAD_MAX_BYTES).toBe(480 * MiB)
    expect(WORKSPACE_DOWNLOAD_MAX_BYTES).toBe(2 * 1024 * MiB)
    expect(WORKSPACE_PREVIEW_MAX_BYTES).toBe(200 * MiB)
    expect(FILE_TRANSFERS_IN_FLIGHT_PER_PERSON).toBe(4)
    expect(FILE_TRANSFERS_PER_WORKSPACE_HOUR).toBe(60)
    expect(FILE_TRANSFER_STATES).toEqual(['awaiting_upload', 'stored', 'claimed', 'failed', 'expired'])
  })
})

describe('the create body', () => {
  const good = { fileName: 'dataset.csv', contentType: 'text/csv', sizeBytes: 94_371_840, sha256: SHA }

  test('takes a name, a bare lower-case media type, a size and a lower-case hex SHA-256', () => {
    expect(CreateFileTransferRequest.parse(good)).toEqual(good)
    expect(CreateFileTransferRequest.safeParse({ ...good, contentType: 'application/octet-stream' }).success).toBe(true)
  })

  test('a size over the upload limit passes the schema: the server answers it with 413 and the limit', () => {
    expect(CreateFileTransferRequest.safeParse({ ...good, sizeBytes: WORKSPACE_UPLOAD_MAX_BYTES + 1 }).success).toBe(true)
  })

  test('refuses an empty file, a type with parameters or capitals, a short or upper-case hash, extra fields and long names', () => {
    for (const [label, bad] of [
      ['empty', { ...good, sizeBytes: 0 }],
      ['fraction', { ...good, sizeBytes: 1.5 }],
      ['parameters', { ...good, contentType: 'text/csv; charset=utf-8' }],
      ['capitals', { ...good, contentType: 'Text/CSV' }],
      ['no subtype', { ...good, contentType: 'text' }],
      ['short hash', { ...good, sha256: 'a'.repeat(63) }],
      ['upper-case hash', { ...good, sha256: 'A'.repeat(64) }],
      ['no name', { ...good, fileName: '' }],
      ['long name', { ...good, fileName: 'x'.repeat(256) }],
      ['extra field', { ...good, workspacePath: '/etc/passwd' }],
    ] as const) {
      expect([label, CreateFileTransferRequest.safeParse(bad).success]).toEqual([label, false])
    }
  })

  test('the answer carries the transfer, the object and a PUT with its headers', () => {
    const answer = {
      transfer: { id: ID, state: 'awaiting_upload' },
      objectId: ID,
      upload: { url: 'https://storage.example/orgs/x?X-Amz-Signature=1', method: 'PUT', headers: { 'Content-Type': 'text/csv' }, expiresAt: '2026-12-01T00:15:00.000Z' },
    }
    expect(CreateFileTransferResponse.parse(answer)).toEqual(answer as never)
    expect(CreateFileTransferResponse.safeParse({ ...answer, upload: { ...answer.upload, method: 'POST' } }).success).toBe(false)
  })

  test('a transfer read back names no path before it is claimed', () => {
    const summary = { id: ID, direction: 'upload', state: 'stored', objectId: ID, fileName: 'dataset.csv', sizeBytes: 5, workspacePath: null }
    expect(FileTransferSummary.parse(summary)).toEqual(summary as never)
    expect(FileTransferSummary.safeParse({ ...summary, state: 'uploading' }).success).toBe(false)
  })
})

describe('the routes', () => {
  test('the public routes: session only, organisation scope, under the workspace, the create idempotent and answering 201', () => {
    expect(Object.fromEntries(Object.values(FILE_TRANSFER_ROUTES).map((r) => [r.id, `${r.method} ${r.path}`]))).toEqual({
      'fileTransfers.create': 'POST /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers',
      'fileTransfers.get': 'GET /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId',
      'fileTransfers.cancel': 'POST /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId/cancel',
    })
    const cancel = FILE_TRANSFER_ROUTES['fileTransfers.cancel']
    expect([cancel.auth, cancel.scope, 'idempotency' in cancel ? cancel.idempotency : undefined, 'body' in cancel]).toEqual(['session', 'org', undefined, false])
    const create = FILE_TRANSFER_ROUTES['fileTransfers.create']
    expect([create.auth, create.scope, create.status, create.idempotency]).toEqual(['session', 'org', 201, 'supported'])
    for (const r of Object.values(FILE_TRANSFER_ROUTES)) expect(ROUTES[r.id]).toBe(r as never)
  })

  test("the runner's routes move one part at a time: the GET answers a piece from an offset, the PUT takes one part", () => {
    const get = RUNNER_ROUTES['runner.fileTransfers.content']
    expect(get.response).toEqual({ kind: 'stream', contentTypes: [TRANSFER_CONTENT_TYPE] })
    expect(get.query).toBe(RunnerTransferContentQuery)
    const put = RUNNER_ROUTES['runner.fileTransfers.upload']
    expect([put.method, put.maxBodyBytes, put.rawBody.contentTypes, put.rawBody.timeoutSeconds]).toEqual(['PUT', TRANSFER_PART_BYTES, [TRANSFER_CONTENT_TYPE], TRANSFER_PART_TIMEOUT_SECONDS])
    expect(put.params).toBe(RunnerTransferPartParams)
    const complete = RUNNER_ROUTES['runner.fileTransfers.complete']
    expect([complete.method, complete.maxBodyBytes, complete.body]).toEqual(['POST', RUNNER_MAX_BODY_BYTES, RunnerTransferCompleteRequest])
    expect([CONTENT_SHA256_HEADER, TRANSFER_SIZE_HEADER, TRANSFER_NAME_HEADER]).toEqual(['X-Content-Sha256', 'X-Transfer-Size', 'X-Transfer-Name'])
    // The runner's create is retried with an Idempotency-Key, so a lost answer makes no second row.
    expect(RUNNER_ROUTES['runner.fileTransfers.create'].idempotency).toBe('supported')
  })

  test("a part is 5 MiB (S3's smallest), the last one what is left; an empty file is one empty part", () => {
    expect(TRANSFER_PART_BYTES).toBe(5 * MiB)
    expect([transferPartCount(0), transferPartLength(0, 1)]).toEqual([1, 0])
    expect([transferPartCount(1), transferPartLength(1, 1)]).toEqual([1, 1])
    expect([transferPartCount(5 * MiB), transferPartLength(5 * MiB, 1)]).toEqual([1, 5 * MiB])
    expect([transferPartCount(5 * MiB + 1), transferPartLength(5 * MiB + 1, 1), transferPartLength(5 * MiB + 1, 2)]).toEqual([2, 5 * MiB, 1])
    // The largest download: 410 parts, the last one 3 MiB.
    expect([transferPartCount(WORKSPACE_DOWNLOAD_MAX_BYTES), transferPartLength(WORKSPACE_DOWNLOAD_MAX_BYTES, 410)]).toEqual([410, 3 * MiB])
    expect(RunnerTransferPartParams.safeParse({ transferId: ID, partNumber: '410' }).success).toBe(true)
    for (const partNumber of ['0', '411', '1.5', '-1', 'x']) expect([partNumber, RunnerTransferPartParams.safeParse({ transferId: ID, partNumber }).success]).toEqual([partNumber, false])
    expect(RunnerTransferContentQuery.parse({})).toEqual({ offset: 0 })
    expect(RunnerTransferContentQuery.safeParse({ offset: '-1' }).success).toBe(false)
    expect(RunnerTransferCreateResponse.safeParse({ id: ID, partBytes: TRANSFER_PART_BYTES, partCount: 3 }).success).toBe(true)
    expect(RunnerTransferCompleteRequest.safeParse({ sha256: SHA.toUpperCase() }).success).toBe(false)
  })

  test('the runner says where it wrote an upload and its hash; a download names the person and never a path', () => {
    expect(RunnerTransferClaimedRequest.safeParse({ workspacePath: '/workspace/.nexgile/uploads/x/data.csv', sha256: SHA }).success).toBe(true)
    expect(RunnerTransferClaimedRequest.safeParse({ workspacePath: '', sha256: SHA }).success).toBe(false)
    expect(RunnerTransferCreateRequest.safeParse({ direction: 'download', fileName: 'build.zip', sizeBytes: 5, requestedBy: ID }).success).toBe(true)
    expect(RunnerTransferCreateRequest.safeParse({ direction: 'upload', fileName: 'build.zip', sizeBytes: 5, requestedBy: ID }).success).toBe(false)
    expect(RunnerTransferCreateRequest.safeParse({ direction: 'download', fileName: 'build.zip', sizeBytes: 5, requestedBy: ID, path: '/x' }).success).toBe(false)
  })
})
