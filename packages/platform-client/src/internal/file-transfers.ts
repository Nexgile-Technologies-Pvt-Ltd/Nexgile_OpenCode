/**
 * The runner's side of WEB-14's file transfers, under `/internal/v1/runner/file-transfers` on the internal listener
 * (PLT-15's runner session token; the workspace and organisation come from the credential, and a transfer of
 * another workspace answers 404).
 *
 * GET  /internal/v1/runner/file-transfers/:transferId/content?offset=<n>  runner.fileTransfers.content   a piece of an upload in `stored`
 * POST /internal/v1/runner/file-transfers/:transferId/claimed             runner.fileTransfers.claimed   the upload is in the workspace
 * POST /internal/v1/runner/file-transfers                                 runner.fileTransfers.create    a download for a person
 * PUT  /internal/v1/runner/file-transfers/:transferId/parts/:partNumber   runner.fileTransfers.upload    one part of a download
 * POST /internal/v1/runner/file-transfers/:transferId/complete            runner.fileTransfers.complete  the download's parts are all sent
 *
 * No request carries more than `TRANSFER_PART_BYTES` either way, so platform-api never holds more than a part per
 * transfer (Bun 1.3.10 reads a request body off the socket as fast as it comes, and its S3 writer takes every chunk
 * at once, so one streamed request of 2 GiB could sit in memory). An import reads the upload piece by piece: each
 * answer has at most `TRANSFER_PART_BYTES` from `offset`, with `Content-Length`, the whole file's size in
 * `X-Transfer-Size`, its declared SHA-256 in `X-Content-Sha256` and its name in `X-Transfer-Name`. An export sends parts 1..n in any order (a part
 * sent again replaces it), each exactly `partBytes` long but the last, with the part's own SHA-256 in
 * `X-Content-Sha256`, then `complete` with the whole file's SHA-256. The part route takes a raw body
 * (PLT-15 step 10) of at most `TRANSFER_PART_BYTES`.
 *
 * Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'
import { Sha256Hex, WORKSPACE_DOWNLOAD_MAX_BYTES } from '../schemas/file-transfers.ts'

/** The SHA-256 (lower-case hex) of the whole upload on a content answer, and of the part on a part request. */
export const CONTENT_SHA256_HEADER = 'X-Content-Sha256'

/** The whole upload's size on a content answer. */
export const TRANSFER_SIZE_HEADER = 'X-Transfer-Size'

/**
 * The upload's file name on a content answer, percent-encoded (`encodeURIComponent`, so any name is a valid header
 * value): the name the browser gave at create, which the runner sanitises again with WEB-02's rules.
 */
export const TRANSFER_NAME_HEADER = 'X-Transfer-Name'

/** The media type of the content answer and of a part. */
export const TRANSFER_CONTENT_TYPE = 'application/octet-stream'

/**
 * The most bytes one request carries: a piece of an import, a part of an export. 5 MiB is S3's smallest part (every
 * part but the last), and the smallest is the best here: Bun 1.3.10 holds a request body before the handler reads it,
 * so platform-api's memory grows with the part size times the parts in flight. 2 GiB is 410 parts.
 */
export const TRANSFER_PART_BYTES = 5 * 1024 * 1024

/** How long one part request may take: 5 MiB at a slow 100 kB/s is under 60 seconds. */
export const TRANSFER_PART_TIMEOUT_SECONDS = 120

/** How many parts a download of `sizeBytes` has (an empty file is one empty part). */
export function transferPartCount(sizeBytes: number, partBytes = TRANSFER_PART_BYTES): number {
  return Math.max(1, Math.ceil(sizeBytes / partBytes))
}

/** The exact length of part `partNumber` (1-based) of a download of `sizeBytes`. */
export function transferPartLength(sizeBytes: number, partNumber: number, partBytes = TRANSFER_PART_BYTES): number {
  const count = transferPartCount(sizeBytes, partBytes)
  return partNumber < count ? partBytes : sizeBytes - (count - 1) * partBytes
}

export const RunnerTransferContentQuery = z.strictObject({
  /** Where the piece starts (default 0); at most `TRANSFER_PART_BYTES` come back. */
  offset: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
})
export type RunnerTransferContentQuery = z.infer<typeof RunnerTransferContentQuery>

export const RunnerTransferClaimedRequest = z.strictObject({
  /** Where the runner wrote the file, inside the workspace. */
  workspacePath: z.string().min(1).max(4096),
  /** The SHA-256 the runner computed while writing; it must be the declared one (422 otherwise). */
  sha256: Sha256Hex,
})
export type RunnerTransferClaimedRequest = z.infer<typeof RunnerTransferClaimedRequest>

export const RunnerTransferClaimedResponse = z.object({ id: z.uuid(), state: z.literal('claimed') })
export type RunnerTransferClaimedResponse = z.infer<typeof RunnerTransferClaimedResponse>

export const RunnerTransferCreateRequest = z.strictObject({
  direction: z.literal('download'),
  /** The file's name for `Content-Disposition` (never a path). */
  fileName: z.string().min(1).max(255),
  sizeBytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  /** The person who asked (RUN-01's principal `sub`): a member of the credential's workspace with any role. */
  requestedBy: z.uuid(),
})
export type RunnerTransferCreateRequest = z.infer<typeof RunnerTransferCreateRequest>

export const RunnerTransferCreateResponse = z.object({
  id: z.uuid(),
  /** The length of every part but the last (`TRANSFER_PART_BYTES`), and how many parts to send. */
  partBytes: z.number().int().min(1),
  partCount: z.number().int().min(1),
})
export type RunnerTransferCreateResponse = z.infer<typeof RunnerTransferCreateResponse>

export const RunnerTransferPartResponse = z.object({ partNumber: z.number().int().min(1), sizeBytes: z.number().int().min(0) })
export type RunnerTransferPartResponse = z.infer<typeof RunnerTransferPartResponse>

export const RunnerTransferCompleteRequest = z.strictObject({
  /** The SHA-256 of the whole file, computed by the runner while it sent the parts (each part was checked on arrival). */
  sha256: Sha256Hex,
})
export type RunnerTransferCompleteRequest = z.infer<typeof RunnerTransferCompleteRequest>

export const RunnerTransferCompleteResponse = z.object({ id: z.uuid(), objectId: z.uuid(), state: z.literal('stored') })
export type RunnerTransferCompleteResponse = z.infer<typeof RunnerTransferCompleteResponse>

/** Path parameters of the routes about one transfer. */
export const RunnerTransferParams = z.strictObject({ transferId: z.uuid() })

/** Path parameters of a part (410 parts make the largest download). */
export const RunnerTransferPartParams = z.strictObject({
  transferId: z.uuid(),
  partNumber: z.coerce.number().int().min(1).max(Math.ceil(WORKSPACE_DOWNLOAD_MAX_BYTES / TRANSFER_PART_BYTES)),
})
