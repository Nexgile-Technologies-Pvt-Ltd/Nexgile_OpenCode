/**
 * Large files between a person's browser and their workspace's runner (WEB-14). A file larger than one runner
 * gateway message travels through object storage (PLT-17): the browser sends it in parts (`objects.part`, SHW-8), the runner fetches it
 * over PLT-15's internal API and writes it into the workspace; a download goes the other way. The gateway never
 * carries the bytes. The limits below are the numbers the browser checks before the first byte and the server
 * enforces, so both refuse with the same number.
 *
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers               fileTransfers.create   the owner or an editor
 * GET  /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId   fileTransfers.get      the person who asked
 * POST /api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId/cancel   fileTransfers.cancel   the person who asked
 *
 * After the last part the browser calls PLT-17's `objects.complete`, polls `objects.get` until `ready` (the transfer turns
 * `stored`) or `rejected`, and asks the runner to import it (`file:importTransfer`). The runner's side is in
 * `@nexgile/platform-client/internal` (internal/file-transfers.ts).
 *
 * The browser cancels an upload it gives up on (the person's Cancel, a failed PUT, a rejected object, a refused
 * import) with `fileTransfers.cancel`: the upload turns `failed`, its object is deleted, and it no longer counts
 * toward `FILE_TRANSFERS_IN_FLIGHT_PER_PERSON`. A runner still importing it is refused its next piece and its claim,
 * and removes what it wrote. An upload already `claimed` stays claimed (the file is in the workspace).
 */
import { z } from 'zod'
import { defineRoute } from '../define.ts'
import { Id, Timestamp } from './common.ts'

const MiB = 1024 * 1024

/**
 * The largest file a browser uploads to a workspace (SHW-8), the same as the project Library's per file (`LIBRARY_FILE_LIMITS`, counted in MiB). An
 * installation (`PLATFORM_FILE_UPLOAD_MAX_MB`) and an organisation (`orgs.fileLimit.set`) can allow less.
 */
export const WORKSPACE_UPLOAD_MAX_BYTES = 1024 * MiB
/** An upload that is not finished can go on for so long after it began; then its parts are deleted. */
export const FILE_UPLOAD_GOES_ON_HOURS = 24
/** The largest file a person downloads from a workspace. */
export const WORKSPACE_DOWNLOAD_MAX_BYTES = 2 * 1024 * MiB
/** The most files of a folder that a person downloads as one .zip file, which may be as large as a file. */
export const WORKSPACE_FOLDER_MAX_FILES = 10_000
/** The largest file the web app reads into the page for a preview (a PDF); larger ones offer Download. */
export const WORKSPACE_PREVIEW_MAX_BYTES = 200 * MiB

/** Uploads one person may have in flight (created within the last hour, not yet imported, failed or cancelled). */
export const FILE_TRANSFERS_IN_FLIGHT_PER_PERSON = 4
/** Uploads one workspace may start in an hour. */
export const FILE_TRANSFERS_PER_WORKSPACE_HOUR = 60

export const FILE_TRANSFER_DIRECTIONS = ['upload', 'download'] as const
export type FileTransferDirection = (typeof FILE_TRANSFER_DIRECTIONS)[number]

/**
 * - `awaiting_upload`: created; the bytes are not in storage yet (the browser's PUT, or the runner's for a download);
 * - `stored`: the object is `ready` (an upload passed `storage.verify`; a download was streamed in);
 * - `claimed`: the runner wrote an upload into the workspace and the object was deleted;
 * - `failed`: the object was rejected (another size, type or hash), or the person cancelled the upload;
 * - `expired`: one day passed (the object is gone with PLT-17's sweep).
 */
export const FILE_TRANSFER_STATES = ['awaiting_upload', 'stored', 'claimed', 'failed', 'expired'] as const
export type FileTransferState = (typeof FILE_TRANSFER_STATES)[number]
export const FileTransferStateSchema = z.enum(FILE_TRANSFER_STATES)

/** Lower-case hex SHA-256 of the file. */
export const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/, 'must be 64 lower-case hex characters').max(64)

/** A media type without parameters, lower case (`application/octet-stream` when the browser knows none). */
export const TransferContentType = z
  .string()
  .max(255)
  .regex(/^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/, 'must be a lower-case media type without parameters')

export const CreateFileTransferRequest = z.strictObject({
  /** The picked file's name; the runner sanitises it again (WEB-02's name rules). */
  fileName: z.string().min(1).max(255),
  contentType: TransferContentType,
  /** At most what the organisation allows (`orgs.fileLimit.get`), never over `WORKSPACE_UPLOAD_MAX_BYTES`; a larger one is refused with 413 `payload_too_large` (`details.maxBytes`). */
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: Sha256Hex,
})
export type CreateFileTransferRequest = z.infer<typeof CreateFileTransferRequest>

export const CreateFileTransferResponse = z.strictObject({
  transfer: z.strictObject({ id: Id, state: FileTransferStateSchema }),
  objectId: Id,
  /** For whoever sends the file in one request. A page sends parts instead (`objects.parts`, `objects.part`), which go on after a cut. */
  upload: z.strictObject({
    /** A signed URL of the storage service, valid 15 minutes, bound to the size and type. */
    url: z.string().max(8192),
    method: z.literal('PUT'),
    /** Headers the PUT must send as they are (`Content-Type`); the browser sets `Content-Length` itself. */
    headers: z.record(z.string().max(64), z.string().max(1024)),
    expiresAt: Timestamp,
  }),
})
export type CreateFileTransferResponse = z.infer<typeof CreateFileTransferResponse>

export const FileTransferSummary = z.strictObject({
  id: Id,
  direction: z.enum(FILE_TRANSFER_DIRECTIONS),
  state: FileTransferStateSchema,
  /** Null once the object is deleted (after the import, or when it expired). */
  objectId: Id.nullable(),
  fileName: z.string().max(255),
  sizeBytes: z.number().int().min(0),
  /** Where the runner wrote an upload (`claimed`); null before, and for downloads. */
  workspacePath: z.string().max(4096).nullable(),
})
export type FileTransferSummary = z.infer<typeof FileTransferSummary>

export const CancelFileTransferResponse = z.strictObject({
  id: Id,
  /** `failed` once cancelled; an upload already past cancelling answers its own state (`claimed`, `failed`, `expired`). */
  state: FileTransferStateSchema,
})
export type CancelFileTransferResponse = z.infer<typeof CancelFileTransferResponse>

const WorkspaceParams = z.strictObject({ orgId: Id, workspaceId: Id })
const TransferParams = z.strictObject({ orgId: Id, workspaceId: Id, transferId: Id })

export const FILE_TRANSFER_ROUTES = {
  'fileTransfers.create': defineRoute({
    id: 'fileTransfers.create',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers',
    params: WorkspaceParams,
    body: CreateFileTransferRequest,
    response: CreateFileTransferResponse,
    status: 201,
    auth: 'session',
    scope: 'org',
    idempotency: 'supported',
  }),
  'fileTransfers.get': defineRoute({
    id: 'fileTransfers.get',
    method: 'GET',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId',
    params: TransferParams,
    response: FileTransferSummary,
    auth: 'session',
    scope: 'org',
  }),
  /** Idempotent by itself: cancelling again answers the same state. Not behind `cloud.uploads`, so it always works. */
  'fileTransfers.cancel': defineRoute({
    id: 'fileTransfers.cancel',
    method: 'POST',
    path: '/api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers/:transferId/cancel',
    params: TransferParams,
    response: CancelFileTransferResponse,
    auth: 'session',
    scope: 'org',
  }),
} as const
