/**
 * `ObjectsService` (PLT-17 steps 6 and 8): what consumers call, after their own permission check, to store and serve
 * files. Every other module goes through it, never through a store.
 *
 * Upload from a browser: the consumer's route calls `createUpload` in its transaction (a `pending` row, expiring in an
 * hour, and a signed PUT valid 15 minutes with the content type and length bound into the signature); the browser
 * PUTs the bytes to the storage service and calls `complete`, which makes the row `verifying` and queues
 * `storage.verify`. That job checks size, type and SHA-256 of the stored version: `ready` (with `onReady` in the same
 * transaction) or `rejected` and deleted. Downloads are signed GETs, always as an attachment, pinned to the version
 * the job checked, so a signed PUT used again after `ready` changes nothing that is served.
 *
 * A large file (EAS-4: at least `OBJECT_IN_PARTS_BYTES`) comes in parts instead, so that one that stopped goes on where it stopped: the
 * browser asks `partsOf` which have arrived and sends the others one by one (`putPart`, through this service, which checks each part's
 * SHA-256 as it passes). `complete` wants them all, and the job joins them before its checks. Each part gives the row a new hour.
 *
 * Upload from the server: `putFromServer` streams a body the service already holds. A large body that arrives from
 * outside (WEB-14: a file the runner sends from the workspace) comes in parts, one request each, so no request holds
 * more than a part: `beginServerUpload`, `putServerPart` for each part, then `finishServerUpload`, which joins them
 * and adds the `ready` row (or `abortServerUpload`). `read` takes a byte range, for the same reason.
 *
 * Files of an organisation whose data lies under its own key (CTL-9) are encrypted on their way into the storage and opened on their way out (sealed.ts), whatever
 * brings or reads them. Nobody but this service can read them there, so their links lead here (`sealedLink`, `/api/v1/sealed-files/:token`) instead of to the storage.
 *
 * The service never returns a bucket name, an endpoint other than the signed URL's, or a credential.
 */
import { type Db, type FileReader, type JobQueue, type OrgTx, sqlState, type Tx } from '@nexgile/db'
import { OBJECT_PART_BYTES, type ObjectPart, type ObjectParts, partsOfObject } from '@nexgile/platform-client'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import type { AuditSink } from '../../audit/sink.ts'
import type { NexgileEnv } from '../../config.ts'
import { ApiError } from '../../http/errors.ts'
import type { Logger } from '../../observability/logger.ts'
import {
  acceptsType,
  DEFAULT_DOWNLOAD_LINK_SECONDS,
  expiryOf,
  mediaTypeOf,
  OBJECT_CLASSES,
  objectClassesFor,
  type ObjectClass,
  type ObjectClassRegistry,
  type ObjectClassSpec,
  type ObjectRow,
  type ObjectState,
  type RejectReason,
} from './classes.ts'
import { bodyBytesMoved } from './body-gc.ts'
import { objectKey } from './keys.ts'
import { type ByteRange, MultipartIncompleteError, type ObjectStore, PartLengthError, type PutResult, sanitizeFileName } from './object-store.ts'
import type { StorageMetrics } from './metrics.ts'
import { type FileLinks, type FileSeal, type FileSeals, opening, sealedLength, SealedFileError, sealing } from './sealed.ts'
import { adjustUsage, COUNTED_STATES, defaultStorageQuota, quotaExceeded, type StorageQuotaPolicy } from './quota.ts'

/** A signed upload URL lives 15 minutes; a `pending` row an hour (then `storage.sweep` removes it). */
export const UPLOAD_URL_SECONDS = 900
export const PENDING_LIFETIME_MS = 3_600_000
/** When an upload that is not finished is given up: some time after its last part, or after it began (`goesOnHours`). */
export const pendingUntil = (spec: Pick<ObjectClassSpec, 'goesOnHours'> | undefined, createdAt: Date, now: number): Date =>
  new Date(spec?.goesOnHours ? createdAt.getTime() + spec.goesOnHours * 3_600_000 : now + PENDING_LIFETIME_MS)
/** Uploads whose parts are joined at the same time. */
const JOINED_TOGETHER = 8

export const VERIFY_JOB = 'storage.verify'
export const DELETE_JOB = 'storage.delete'

/** The `createUpload` input (400 `validation_failed` naming the field otherwise). */
export const CreateUploadInput = z.strictObject({
  orgId: z.uuid(),
  class: z.string().max(40),
  fileName: z.string().min(1).max(255),
  contentType: z.string().min(1).max(255),
  sizeBytes: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  sha256: z.string().regex(/^[0-9a-f]{64}$/, 'must be 64 lower-case hex characters'),
  createdBy: z.uuid(),
  workspaceId: z.uuid().optional(),
  ownerRef: z.string().min(1).max(200).optional(),
})
export type CreateUploadInput = z.infer<typeof CreateUploadInput>

export interface SignedUpload {
  url: string
  method: 'PUT'
  /** `Content-Type` only: a browser sets `Content-Length` itself (it is signed too). */
  headers: Record<string, string>
  expiresAt: string
}

export interface PutFromServerInput {
  /** Null only for `personal_export`, with `ownerUserId`. */
  orgId: string | null
  ownerUserId?: string
  class: ObjectClass
  fileName: string
  contentType: string
  body: ReadableStream<Uint8Array> | Uint8Array
  createdBy: string | null
  ownerRef?: string
  workspaceId?: string
  /** As of an upload in parts. */
  lock?: FinishServerUploadInput['lock']
}

/** A server upload in parts: the object's id (its key is built from it) and the store's upload id. */
export interface ServerUploadRef {
  orgId: string
  class: ObjectClass
  objectId: string
  uploadId: string
}

export interface FinishServerUploadInput extends ServerUploadRef {
  partCount: number
  /** The size the caller expects; the joined object must have it (else it is dropped). */
  sizeBytes: number
  /** Lower-case hex SHA-256 of the whole object, from the caller (each part was checked as it arrived); null: it has none. */
  sha256: string | null
  fileName: string
  contentType: string
  createdBy: string | null
  ownerRef?: string
  workspaceId?: string
  /** SRC-6: whose knowledge files `onInsert` sees. */
  files?: FileReader
  /** The person the row's transaction is for, and whether a service token acts: what `onInsert` sees is what they see (`OrgTxOptions`). */
  userId?: string
  isServiceToken?: boolean
  /**
   * Runs first in the row's transaction, before the quota, which locks the organisation's plan until the end. A lock that others
   * hold while they ask for storage goes here and not into `onInsert`: taken after the plan's, each could wait for the other.
   */
  lock?: (tx: OrgTx) => Promise<void>
}

export interface PartToPut {
  /** From 1. */
  part: number
  /** Of the part, lower-case hex. */
  sha256: string
  /** The `Content-Length` of the request. */
  declaredLength: string | null
  body: ReadableStream<Uint8Array> | null | undefined
}

export interface VerifyResult {
  state: ObjectState | null
  reason?: RejectReason
}

export interface ObjectsService {
  readonly classes: ObjectClassRegistry
  createUpload(tx: OrgTx, input: CreateUploadInput): Promise<{ object: ObjectRow; upload: SignedUpload }>
  /**
   * A new signed upload of a `pending` object (SRC-1: the same bytes asked for again before they came), with a new hour
   * to finish it; null for one that is not waiting for its bytes any more. The caller checked who may send them.
   */
  renewUpload(tx: OrgTx, objectId: string): Promise<SignedUpload | null>
  /** Moves the caller's own `pending` object to `verifying` and queues `storage.verify`; anyone else gets 404. */
  complete(tx: OrgTx, objectId: string, userId: string): Promise<{ id: string; state: ObjectState }>
  /** What has arrived of the caller's own `pending` object that is sent in parts (EAS-4); anyone else gets 404. */
  partsOf(tx: OrgTx, objectId: string, userId: string): Promise<ObjectParts>
  /**
   * Takes one part of the caller's own `pending` object, streamed into storage; the same part again replaces it. Without a transaction,
   * because it can take minutes. The object then has a new hour to be finished.
   */
  putPart(orgId: string, objectId: string, userId: string, part: PartToPut): Promise<ObjectPart>
  /** `storage.verify`: joins the parts, if it came in parts, and does the checks of step 8 on the stored object. Safe to run twice. */
  verify(orgId: string, objectId: string): Promise<VerifyResult>
  /** Stores a body and adds its `ready` row; `onInsert` runs in the row's transaction, and what it throws leaves nothing. */
  putFromServer(input: PutFromServerInput, onInsert?: (tx: OrgTx, row: ObjectRow) => Promise<void>): Promise<ObjectRow>
  /** Starts a server upload in parts for a class uploaded by the server; nothing is visible until it is finished. */
  beginServerUpload(input: { orgId: string; class: ObjectClass; contentType: string }): Promise<ServerUploadRef>
  /**
   * Stores one part (1-based; every part but the last at least 5 MiB), streamed: exactly `sizeBytes` bytes, or
   * `PartLengthError` and nothing kept. The same part again replaces it.
   */
  putServerPart(ref: ServerUploadRef, partNumber: number, body: ReadableStream<Uint8Array> | Uint8Array, sizeBytes: number): Promise<void>
  /**
   * Joins parts 1..`partCount` and adds the `ready` row (quota and audit as `putFromServer`); `onInsert` runs in the
   * row's transaction. `MultipartIncompleteError` when a part is missing (nothing changes: the caller may send it and
   * finish again); any later failure drops the joined object.
   */
  finishServerUpload(input: FinishServerUploadInput, onInsert?: (tx: OrgTx, row: ObjectRow) => Promise<void>): Promise<ObjectRow>
  /**
   * `finishServerUpload` for several uploads of one organisation that belong together: `onInsert` runs in the one transaction that adds all
   * their rows, and also without any upload. Whatever fails, none of them is there, joined or not.
   */
  finishServerUploads<T>(as: Pick<FinishServerUploadInput, 'orgId' | 'files' | 'userId' | 'isServiceToken' | 'lock'>, uploads: ReadonlyArray<Omit<FinishServerUploadInput, 'files' | 'userId' | 'isServiceToken' | 'lock'>>, onInsert: (tx: OrgTx, rows: ObjectRow[]) => Promise<T>): Promise<T>
  /** Drops the parts of an unfinished server upload; one already gone is fine. */
  abortServerUpload(ref: ServerUploadRef): Promise<void>
  /**
   * `abortServerUpload` for the upload of a program that was stopped: it may have joined the parts a moment before the row came to be, and then the object goes
   * too. Only where that program can add no row any more, because the caller has what the row depends on (a claim, a lock).
   */
  dropServerUpload(ref: ServerUploadRef): Promise<void>
  /** The bytes of a `ready` object (the version that was checked), or `range` of them, for server-side processing. */
  read(orgId: string, objectId: string, opts?: { range?: ByteRange }): Promise<ReadableStream<Uint8Array>>
  /** A row of the transaction's organisation, or null. */
  find(tx: OrgTx, objectId: string): Promise<ObjectRow | null>
  /** A person's own `personal_export` row, or null. */
  findPersonal(userId: string, objectId: string): Promise<ObjectRow | null>
  /** A download link of a `ready` object, after the caller's permission check (409 `object_not_ready` otherwise). */
  signDownload(object: ObjectRow, opts?: { expiresInSeconds?: number }): Promise<{ url: string; expiresAt: string }>
  /** `downloadUrl(orgId, id)`, or `downloadUrl(null, id, { asUser })` for a person's `personal_export`. */
  downloadUrl(orgId: string | null, objectId: string, opts?: { expiresInSeconds?: number; asUser?: string }): Promise<{ url: string; expiresAt: string }>
  /** What a link to a file that only this service can open asks for (CTL-9); null: it is no such link, or its time is over. */
  sealedLink(token: string, method: 'GET' | 'PUT'): Promise<ObjectRow | null>
  /** The bytes that somebody sends to such a link, in place of a signed PUT of the storage. Only once, and only while the object waits for them. */
  putSealed(object: ObjectRow, body: ReadableStream<Uint8Array>): Promise<void>
  /**
   * Encrypts a `ready` file that is not, or writes one in the clear again (CTL-9): under a new key in the storage, and the old one is deleted `OLD_COPY_MS` later,
   * because somebody may be reading it. `later`: it is on its way in. `lost`: what lies in the storage is missing or not what was checked once, so it stays as it is.
   * Safe to run twice.
   */
  reseal(orgId: string, objectId: string, sealed: boolean): Promise<'done' | 'later' | 'lost'>
  /** Marks the object `deleting` in `tx` (its bytes freed at once) and queues `storage.delete`, which removes every version and the row. */
  delete(tx: OrgTx, orgId: string, objectId: string): Promise<void>
  /** `storage.delete`: removes every version of a `deleting` object, then its row. Safe to run twice. */
  purge(orgId: string, objectId: string): Promise<{ deletedVersions: number }>
  /** 402 `quota_exceeded` when `bytes` more would pass the organisation's limit: for work that stores several files, before it starts. Holds the organisation's lock until the transaction ends. */
  assertRoom(tx: OrgTx, bytes: number): Promise<void>
  /** The organisation's `storage.bytes.max` (null: none), for the usage route. */
  quotaLimit(tx: OrgTx): Promise<number | null>
}

export interface ObjectsServiceOptions {
  db: Db
  store: ObjectStore
  env: NexgileEnv
  queue: JobQueue
  /** PLT-11 passes its plan limit; the default is one limit for every organisation. */
  quota?: StorageQuotaPolicy
  /** PLATFORM_DEFAULT_STORAGE_BYTES_MAX, for the default quota. */
  defaultBytesMax?: number
  /** The most seconds that a link to a file of this organisation works, whatever its class says; null: as long as that (CTL-4). */
  mostLinkSeconds?(orgId: string): number | null
  auditSink?: AuditSink
  /** The keys of files that are encrypted here, and where their links lead (CTL-9). Without them no file is. */
  seals?: { files: FileSeals; links: FileLinks }
  /** Every class by default (tests add their own); development-only classes are dropped outside development and test. */
  classes?: ObjectClassRegistry
  now?: () => number
  log?: Logger
  /** `storage_signed_urls_total` (the caller instruments the store for the operation metrics). */
  metrics?: StorageMetrics
  /** Called by storage.verify for an upload that passed its checks (step 11); none is registered at launch. */
  scanner?: ObjectScanner
}

/**
 * A malware scanner (PLT-17 step 11, Proposed). `infected` rejects the upload (`reject_reason` infected); `unknown`
 * fails the verify attempt, which runs again with PLT-02's backoff (after 2 hours storage.sweep closes it as
 * `verify_timeout`). Until scanning is decided, uploads are only ever served as attachments and never executed.
 */
export interface ObjectScanner {
  scan(object: ObjectRow, body: ReadableStream<Uint8Array>): Promise<'clean' | 'infected' | 'unknown'>
}

/** The columns of an `ObjectRow`, as a fragment of the transaction's query. */
const columns = (tx: Tx) => tx.fragment`id, org_id, owner_user_id, class, bucket, key, workspace_id, owner_ref, file_name,
  content_type, size_bytes::text as size_bytes, encode(sha256, 'hex') as sha256, version_id, etag, upload_id, state, reject_reason,
  created_by, created_at, ready_at, expires_at, exists (select 1 from object_seals s where s.org_id = objects.org_id and s.object_id = objects.id) as sealed`

type RawRow = Record<string, unknown>

const date = (v: unknown): Date | null => (v === null || v === undefined ? null : v instanceof Date ? v : new Date(String(v)))

export function objectFromRow(r: RawRow): ObjectRow {
  return {
    id: r.id as string,
    orgId: (r.org_id as string | null) ?? null,
    ownerUserId: (r.owner_user_id as string | null) ?? null,
    class: r.class as ObjectClass,
    bucket: r.bucket as ObjectRow['bucket'],
    key: r.key as string,
    workspaceId: (r.workspace_id as string | null) ?? null,
    ownerRef: (r.owner_ref as string | null) ?? null,
    fileName: r.file_name as string,
    contentType: r.content_type as string,
    sizeBytes: Number(r.size_bytes),
    sha256: (r.sha256 as string | null) ?? null,
    versionId: (r.version_id as string | null) ?? null,
    etag: (r.etag as string | null) ?? null,
    uploadId: (r.upload_id as string | null) ?? null,
    state: r.state as ObjectState,
    rejectReason: (r.reject_reason as RejectReason | null) ?? null,
    createdBy: (r.created_by as string | null) ?? null,
    createdAt: date(r.created_at) as Date,
    readyAt: date(r.ready_at),
    expiresAt: date(r.expires_at),
    ...(r.sealed === true && { isSealed: true }),
  }
}

/** One row by id: of `orgId` (locked with `forUpdate`), or, without `orgId`, whatever the transaction's policies show. */
async function selectObject(tx: Tx, where: { id: string; orgId?: string; forUpdate?: boolean }): Promise<ObjectRow | null> {
  const rows = where.orgId
    ? where.forUpdate
      ? await tx.sql`select ${columns(tx)} from objects where id = ${where.id} and org_id = ${where.orgId} for update`
      : await tx.sql`select ${columns(tx)} from objects where id = ${where.id} and org_id = ${where.orgId}`
    : await tx.sql`select ${columns(tx)} from objects where id = ${where.id}`
  const r = (rows as RawRow[])[0]
  return r ? objectFromRow(r) : null
}

const counted = (spec: ObjectClassSpec | undefined, state: ObjectState) => Boolean(spec?.countsTowardQuota) && COUNTED_STATES.includes(state)

const limitOf = (spec: ObjectClassSpec, orgId: string | null | undefined, mediaType: string | null): number => (orgId && mediaType ? spec.limitOf?.(orgId, mediaType) : undefined) ?? spec.maxBytes

/** A stream that errors once more than `maxBytes` pass through it, and tells `onTooLong` why: a store names every stream that breaks off its own failure. */
function limitBytes(body: ReadableStream<Uint8Array> | Uint8Array, maxBytes: number, onTooLong: (why: ApiError) => void): ReadableStream<Uint8Array> | Uint8Array {
  const tooLong = () => new ApiError('payload_too_large', undefined, { details: { maxBytes } })
  if (body instanceof Uint8Array) {
    if (body.byteLength > maxBytes) throw tooLong()
    return body
  }
  let seen = 0
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength
        if (seen <= maxBytes) return controller.enqueue(chunk)
        const why = tooLong()
        onTooLong(why)
        controller.error(why)
      },
    }),
  )
}

/** An object under its old key in the storage stays for so long after it was written under a new one. */
export const OLD_COPY_MS = 3_600_000
export const DROP_COPY_JOB = 'storage.drop_copy'
/** One file that was sent while its organisation changed over. */
export const RESEAL_JOB = 'storage.reseal'

/** Counts what passes, and its SHA-256: what the storage counts of an encrypted file is not the file. */
function counting(): { stream: TransformStream<Uint8Array, Uint8Array>; result(): { sizeBytes: number; sha256: string } } {
  const hash = createHash('sha256')
  let sizeBytes = 0
  return {
    stream: new TransformStream({
      transform(chunk, controller) {
        sizeBytes += chunk.byteLength
        hash.update(chunk)
        controller.enqueue(chunk)
      },
    }),
    result: () => ({ sizeBytes, sha256: hash.digest('hex') }),
  }
}
const streamOf = (body: ReadableStream<Uint8Array> | Uint8Array): ReadableStream<Uint8Array> => (body instanceof Uint8Array ? new Response(body).body! : body)

const GIVE_WAY_MS = 300
const GIVE_WAY_TIMES = 5

/**
 * What became of an upload is noted on the object first, and then by its class on what the file belongs to. Whoever deletes that at this moment
 * holds it already and takes the object next, so each would wait for the other until PostgreSQL ends one of them after a second: the person's
 * request as easily as this job. So the job waits less than that, lets go of the object, and begins again. `attemptOnce` is one
 * whole transaction, which calls `waitBriefly` first.
 */
export async function givingWay<T>(attemptOnce: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await attemptOnce()
    } catch (error) {
      if (sqlState(error) !== '55P03' || attempt === GIVE_WAY_TIMES) throw error
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt))
    }
  }
}

export const waitBriefly = async (tx: OrgTx | Tx): Promise<void> => {
  await tx.sql`select set_config('lock_timeout', ${String(GIVE_WAY_MS)}, true)`
}
const ofOrgGivingWay = <T>(db: Db, orgId: string, run: (tx: OrgTx) => Promise<T>, options: { name: string }): Promise<T> =>
  givingWay(() => db.withOrg(orgId, async (tx) => waitBriefly(tx).then(() => run(tx)), options))

export function createObjectsService(options: ObjectsServiceOptions): ObjectsService {
  const { db, store, queue } = options
  const now = options.now ?? Date.now
  const classes = objectClassesFor(options.env, options.classes ?? OBJECT_CLASSES)
  const quota = options.quota ?? defaultStorageQuota({ limitBytes: options.defaultBytesMax ?? 10 * 1024 ** 3, classes })

  const specOf = (name: string): ObjectClassSpec => {
    const spec = classes[name]
    if (!spec) throw new TypeError(`objects: no object class ${JSON.stringify(name)} in ${options.env}`)
    return spec
  }

  const notFound = () => new ApiError('not_found')
  const notReady = () => new ApiError('conflict', 'The object is not ready.', { details: { reason: 'object_not_ready' } })

  const seals = options.seals
  /** What only this service can read is of no type for the storage. */
  const SEALED_TYPE = 'application/octet-stream'
  const sealOf = async (tx: OrgTx, object: Pick<ObjectRow, 'id' | 'isSealed'>): Promise<FileSeal | null> => {
    if (!object.isSealed) return null
    const seal = await seals?.files.find(tx, object.id)
    if (!seal) throw new Error('objects: the key of an encrypted file is not there')
    return seal
  }
  /** Of an upload by the server, which has no row yet. */
  const sealOfUpload = (ref: Pick<ServerUploadRef, 'orgId' | 'objectId'>): Promise<FileSeal | null> =>
    seals ? db.withOrg(ref.orgId, (tx) => seals.files.find(tx, ref.objectId), { name: 'storage.seal_find' }) : Promise.resolve(null)
  const wantsSeal = async (tx: OrgTx): Promise<boolean> => (await seals?.files.wanted(tx)) === true
  /** The stored bytes of an object, opened when they are encrypted: all, or a range of them. */
  const stored = async (object: ObjectRow, seal: FileSeal | null, opts: { versionId?: string; range?: ByteRange }): Promise<ReadableStream<Uint8Array> | null> => {
    if (!seal) return store.get(object.bucket, object.key, opts)
    const part = opening(seal, object.sizeBytes, opts.range)
    if (!part) return new Response(new Uint8Array(0)).body
    return (await store.get(object.bucket, object.key, { ...opts, range: part.range }))?.pipeThrough(part.stream) ?? null
  }
  const putLink = async (object: Pick<ObjectRow, 'id' | 'bucket' | 'key' | 'contentType' | 'sizeBytes' | 'isSealed'>, orgId: string): Promise<{ url: string; headers: Record<string, string> }> =>
    object.isSealed
      ? { url: await seals!.links.url({ method: 'PUT', orgId, objectId: object.id }, UPLOAD_URL_SECONDS), headers: { 'Content-Type': object.contentType } }
      : store.presignPut(object.bucket, object.key, { expiresInSeconds: UPLOAD_URL_SECONDS, contentType: object.contentType, sizeBytes: object.sizeBytes })

  const audit = async (tx: Tx, event: Parameters<AuditSink['record']>[0]) => {
    if (options.auditSink) await options.auditSink.record(event, tx)
  }

  /** A class the server uploads, with the owner its rules ask for and a type it takes (a programming error otherwise). */
  const serverClass = (input: { class: ObjectClass; orgId: string | null; ownerUserId?: string; contentType: string }) => {
    const spec = specOf(input.class)
    if (spec.uploadedBy === 'browser') throw new TypeError(`objects: class ${input.class} is uploaded by a browser (createUpload)`)
    const personal = input.class === 'personal_export'
    if (personal ? input.orgId !== null || !input.ownerUserId : !input.orgId) {
      throw new TypeError('objects: a personal_export has ownerUserId and no orgId; every other class has an orgId')
    }
    const mediaType = mediaTypeOf(input.contentType)
    if (!mediaType || !acceptsType(spec, mediaType)) throw new TypeError(`objects: class ${input.class} does not take ${JSON.stringify(input.contentType)}`)
    return { spec, mediaType, personal }
  }

  const serverKey = (ref: Pick<ServerUploadRef, 'class' | 'orgId' | 'objectId'>) => objectKey({ class: ref.class, orgId: ref.orgId, ownerUserId: null, id: ref.objectId })

  type StoredInput = Omit<PutFromServerInput, 'body'> & { id: string; key: string; mediaType: string; personal: boolean; put: Omit<PutResult, 'sha256'> & { sha256: string | null } }
  type RowsAs = Pick<FinishServerUploadInput, 'files' | 'userId' | 'isServiceToken' | 'lock'>

  /** The `ready` row of bytes the server stored, audited as `object.uploaded`. */
  const insertRow = async (tx: Tx, input: StoredInput): Promise<ObjectRow> => {
    const spec = specOf(input.class)
    const { id, key, put: p } = input
    const created = new Date(now())
    const rows = await tx.sql`
          insert into objects (id, org_id, owner_user_id, class, bucket, key, workspace_id, owner_ref, file_name, content_type,
            size_bytes, sha256, version_id, state, created_by, created_at, ready_at, expires_at)
          values (${id}, ${input.orgId}, ${input.personal ? input.ownerUserId : null}, ${input.class}, ${spec.bucket}, ${key},
            ${input.workspaceId ?? null}, ${input.ownerRef ?? null}, ${sanitizeFileName(input.fileName)}, ${input.mediaType}, ${p.sizeBytes},
            decode(${p.sha256}, 'hex'), ${p.versionId ?? null}, 'ready', ${input.createdBy}, ${created}, ${created},
            ${expiryOf(spec, created)})
          returning ${columns(tx)}`
    const row = objectFromRow((rows as RawRow[])[0]!)
    if (!spec.partOfAnother) await audit(tx, {
      action: 'object.uploaded',
      orgId: input.orgId,
      actor: input.createdBy ? { type: 'user', id: input.createdBy } : { type: 'system', id: 'storage.put_from_server' },
      target: { type: 'object', id },
      outcome: 'success',
      details: { class: input.class, size_bytes: p.sizeBytes },
    })
    return row
  }

  const dropSeal = async (ref: Pick<ServerUploadRef, 'orgId' | 'objectId'>): Promise<void> => {
    if (seals) await db.withOrg(ref.orgId, (tx) => seals.files.drop(tx, ref.objectId), { name: 'storage.seal_drop' })
  }

  /** One transaction that adds the rows of all of these (their quota checked and counted) and runs `onInsert`. */
  const insertTogether = <T>(as: RowsAs & { orgId: string }, inputs: readonly StoredInput[], onInsert: (tx: OrgTx, rows: ObjectRow[]) => Promise<T>): Promise<T> => {
    const { orgId } = as
    return db.withOrg(
      orgId,
      async (tx) => {
        await as.lock?.(tx)
        const inQuota = inputs.filter((input) => specOf(input.class).countsTowardQuota)
        const bytes = inQuota.reduce((n, input) => n + input.put.sizeBytes, 0)
        if (inQuota.length > 0) {
          const check = await quota.check(tx, orgId, bytes)
          if (!check.allowed) throw quotaExceeded(check)
        }
        const rows: ObjectRow[] = []
        for (const input of inputs) rows.push(await insertRow(tx, input))
        // the organisation changed over while this was sent: the work that goes through its files looks once more
        if (seals && rows.length > 0) {
          const wanted = await wantsSeal(tx)
          for (const { id } of rows.filter((row) => (row.isSealed === true) !== wanted)) await queue.enqueue({ kind: RESEAL_JOB, payload: { object_id: id, sealed: wanted }, dedupeKey: `${RESEAL_JOB}:${id}:${wanted}` }, tx)
        }
        if (inQuota.length > 0) await adjustUsage(tx, orgId, bytes)
        return onInsert(tx, rows)
      },
      { name: 'storage.put_from_server', ...(as.files ? { files: as.files } : {}), ...(as.userId ? { userId: as.userId } : {}), ...(as.isServiceToken ? { isServiceToken: true } : {}) },
    )
  }

  const insertStored = async (input: StoredInput & RowsAs, onInsert?: (tx: OrgTx, row: ObjectRow) => Promise<void>): Promise<ObjectRow> => {
    if (input.personal) return db.withUser(input.ownerUserId!, (tx) => insertRow(tx, input), { name: 'storage.put_from_server' })
    return insertTogether({ ...input, orgId: input.orgId! }, [input], async (tx, [row]) => {
      await onInsert?.(tx, row!)
      return row!
    })
  }

  /** Joins the parts of an upload. A missing part throws before anything is joined: the upload stays, so the part can still come. */
  const joinParts = async (input: FinishServerUploadInput): Promise<StoredInput> => {
    const { spec, mediaType } = serverClass(input)
    const maxBytes = limitOf(spec, input.orgId, mediaType)
    if (input.sizeBytes > maxBytes) throw new ApiError('payload_too_large', undefined, { details: { maxBytes } })
    const key = serverKey(input)
    const seal = await sealOfUpload(input)
    const joined = await store.completeMultipart(spec.bucket, key, input.uploadId, input.partCount)
    if (joined.sizeBytes !== (seal ? sealedLength(seal, input.sizeBytes) : input.sizeBytes)) {
      await store.deleteObject(spec.bucket, key).catch(() => {})
      throw new Error(`objects: the joined parts have ${joined.sizeBytes} bytes, not those of a file of ${input.sizeBytes}`)
    }
    return { ...input, id: input.objectId, key, mediaType, personal: false, put: { sizeBytes: joined.sizeBytes, sha256: input.sha256, ...(joined.versionId ? { versionId: joined.versionId } : {}) } }
  }
  /**
   * What was joined goes when its row did not come to be. Two calls that finish one upload at once can both join it, into the same object:
   * the slower one finds the row of the other, whose object it is then. Not known: it stays, since a file that is missing is worse than one too many.
   */
  const dropJoined = async (input: StoredInput) => {
    try {
      const orgId = input.orgId!
      if (await db.withOrg(orgId, (tx) => selectObject(tx, { id: input.id, orgId }), { name: 'storage.joined_twice' })) return
      await store.deleteObject(specOf(input.class).bucket, input.key)
      await dropSeal({ orgId, objectId: input.id })
    } catch {
      options.log?.warn('An object that was joined and has no row may have stayed in the storage', { event: 'storage_joined_left', class: input.class, object_id: input.id })
    }
  }

  /** Without a version (a bucket without versioning), the stored object must still be the one that was checked: its signed PUT works for 15 minutes. */
  const stillChecked = async (object: ObjectRow): Promise<void> => {
    if (object.versionId || !object.etag || specOf(object.class).uploadedBy === 'server') return
    const head = await store.head(object.bucket, object.key)
    if (!head || head.etag !== object.etag) throw new ApiError('conflict', 'The object changed after it was checked.', { details: { reason: 'object_changed' } })
  }

  const signDownload: ObjectsService['signDownload'] = async (object, opts = {}) => {
    if (object.state !== 'ready') throw notReady()
    const spec = specOf(object.class)
    await stillChecked(object)
    const expiresInSeconds = Math.min(opts.expiresInSeconds ?? spec.downloadLinkSeconds ?? DEFAULT_DOWNLOAD_LINK_SECONDS, (object.orgId && options.mostLinkSeconds?.(object.orgId)) || Infinity)
    options.metrics?.signedUrls.inc({ class: object.class, method: 'GET' })
    if (object.isSealed) return { url: await seals!.links.url({ method: 'GET', orgId: object.orgId!, objectId: object.id }, expiresInSeconds), expiresAt: new Date(now() + expiresInSeconds * 1000).toISOString() }
    const signed = await store.presignGet(object.bucket, object.key, {
      expiresInSeconds,
      downloadName: object.fileName,
      contentType: object.contentType,
      ...(object.versionId ? { versionId: object.versionId } : {}),
    })
    return { url: signed.url, expiresAt: new Date(now() + expiresInSeconds * 1000).toISOString() }
  }

  /** Removes the stored versions of an object and what arrived of its parts (again, after a crash); the row stays for the caller or storage.sweep. */
  const dropStored = async (object: ObjectRow) => {
    if (object.uploadId) await store.abortMultipart(object.bucket, object.key, object.uploadId)
    return store.deleteObject(object.bucket, object.key)
  }

  /** The caller's own object that waits for its bytes. */
  const awaited = async (tx: OrgTx, objectId: string, userId: string): Promise<ObjectRow> => {
    const object = await selectObject(tx, { id: objectId, orgId: tx.orgId })
    if (!object || object.createdBy !== userId || object.state !== 'pending' || classes[object.class]?.uploadedBy === 'server') throw notFound()
    await classes[object.class]?.mayGoOn?.(tx, object, userId)
    return object
  }
  const arrivedParts = async (tx: OrgTx, objectId: string): Promise<number[]> => {
    const [row] = await tx.sql`select to_json(coalesce(parts, '{}')) as parts from objects where id = ${objectId} and org_id = ${tx.orgId}`
    return (row?.parts as number[] | undefined) ?? []
  }
  const uploadGone = () => new ApiError('conflict', 'What was sent of this file is gone. Send it again.', { details: { reason: 'upload_gone' } })
  const forgetUpload = (orgId: string, objectId: string, uploadId: string) =>
    db.withOrg(orgId, (tx) => tx.sql`update objects set upload_id = null, parts = null where id = ${objectId} and org_id = ${orgId} and state = 'pending' and upload_id = ${uploadId}`, { name: 'storage.part_gone' })
  /** The upload in parts of an object, begun with its first part: of two that begin it at once, one upload is kept. */
  const uploadOf = async (orgId: string, object: ObjectRow, userId: string): Promise<string> => {
    if (object.uploadId) return object.uploadId
    const { uploadId } = await store.createMultipart(object.bucket, object.key, { contentType: object.isSealed ? SEALED_TYPE : object.contentType })
    const kept = await db.withOrg(
      orgId,
      async (tx) => {
        await tx.sql`update objects set upload_id = ${uploadId}, parts = '{}' where id = ${object.id} and org_id = ${orgId} and state = 'pending' and upload_id is null`
        return awaited(tx, object.id, userId)
      },
      { name: 'storage.part_begin' },
    ).catch(async (error: unknown) => {
      await store.abortMultipart(object.bucket, object.key, uploadId).catch(() => {})
      throw error
    })
    if (kept.uploadId !== uploadId) await store.abortMultipart(object.bucket, object.key, uploadId).catch(() => {})
    if (!kept.uploadId) throw uploadGone()
    return kept.uploadId
  }

  const service: ObjectsService = {
    classes,

    async createUpload(tx, raw) {
      const parsed = CreateUploadInput.safeParse(raw)
      if (!parsed.success) {
        throw new ApiError('validation_failed', undefined, {
          details: parsed.error.issues.slice(0, 50).map((i) => ({ path: ['body', ...i.path.map(String)].join('.'), message: i.message })),
        })
      }
      const input = parsed.data
      if (input.orgId !== tx.orgId) throw new TypeError('objects: createUpload must run in the transaction of input.orgId')
      const spec = specOf(input.class)
      if (spec.uploadedBy === 'server') throw new TypeError(`objects: class ${input.class} is uploaded by the server (putFromServer)`)
      const mediaType = mediaTypeOf(input.contentType)
      const maxBytes = limitOf(spec, input.orgId, mediaType)
      if (input.sizeBytes > maxBytes) throw new ApiError('payload_too_large', undefined, { details: { maxBytes } })
      if (!mediaType || mediaType !== input.contentType.trim().toLowerCase() || !acceptsType(spec, mediaType)) {
        throw new ApiError('unsupported_media_type', undefined, { details: { accepted: spec.contentTypes === 'any' ? ['*/*'] : [...spec.contentTypes] } })
      }
      if (await spec.refuses?.(input.orgId, mediaType)) throw new ApiError('unsupported_media_type', 'Files of this type cannot be read here at the moment.', { details: { reason: 'cannot_read_here' } })
      if (spec.countsTowardQuota) {
        const check = await quota.check(tx, input.orgId, input.sizeBytes)
        if (!check.allowed) throw quotaExceeded(check)
      }
      const id = Bun.randomUUIDv7()
      const cls = input.class as ObjectClass
      const key = objectKey({ class: cls, orgId: input.orgId, id })
      const created = new Date(now())
      if (await wantsSeal(tx)) await seals!.files.make(tx, id, created)
      const rows = await tx.sql`
        insert into objects (id, org_id, class, bucket, key, workspace_id, owner_ref, file_name, content_type, size_bytes, sha256,
          state, created_by, created_at, expires_at)
        values (${id}, ${input.orgId}, ${cls}, ${spec.bucket}, ${key}, ${input.workspaceId ?? null}, ${input.ownerRef ?? null},
          ${sanitizeFileName(input.fileName)}, ${mediaType}, ${input.sizeBytes}, decode(${input.sha256}, 'hex'), 'pending',
          ${input.createdBy}, ${created}, ${pendingUntil(spec, created, created.getTime())})
        returning ${columns(tx)}`
      if (spec.countsTowardQuota) await adjustUsage(tx, input.orgId, input.sizeBytes)
      const object = objectFromRow((rows as RawRow[])[0]!)
      const signed = await putLink(object, input.orgId)
      options.metrics?.signedUrls.inc({ class: cls, method: 'PUT' })
      return {
        object,
        upload: { url: signed.url, method: 'PUT', headers: signed.headers, expiresAt: new Date(created.getTime() + UPLOAD_URL_SECONDS * 1000).toISOString() },
      }
    },

    async renewUpload(tx, objectId) {
      const object = await selectObject(tx, { id: objectId, orgId: tx.orgId, forUpdate: true })
      if (!object || object.state !== 'pending' || classes[object.class]?.uploadedBy === 'server') return null
      const from = now()
      await tx.sql`update objects set expires_at = ${pendingUntil(classes[object.class], object.createdAt, from)} where id = ${objectId} and org_id = ${tx.orgId} and state = 'pending'`
      const signed = await putLink(object, tx.orgId)
      options.metrics?.signedUrls.inc({ class: object.class, method: 'PUT' })
      return { url: signed.url, method: 'PUT', headers: signed.headers, expiresAt: new Date(from + UPLOAD_URL_SECONDS * 1000).toISOString() }
    },

    async complete(tx, objectId, userId) {
      const object = await selectObject(tx, { id: objectId, orgId: tx.orgId, forUpdate: true })
      if (!object || object.createdBy !== userId || classes[object.class]?.uploadedBy === 'server') throw notFound()
      if (object.state !== 'pending') return { id: object.id, state: object.state }
      await classes[object.class]?.mayGoOn?.(tx, object, userId)
      if (object.uploadId) {
        const parts = partsOfObject(object.sizeBytes)
        if ((await arrivedParts(tx, objectId)).length < parts) throw new ApiError('conflict', 'Send every part of the file first.', { details: { reason: 'parts_missing', parts } })
      }
      await tx.sql`update objects set state = 'verifying', verifying_since = ${new Date(now())} where id = ${objectId} and state = 'pending'`
      await queue.enqueue({ kind: VERIFY_JOB, payload: { object_id: objectId }, dedupeKey: `${VERIFY_JOB}:${objectId}` }, tx)
      return { id: object.id, state: 'verifying' }
    },

    async partsOf(tx, objectId, userId) {
      const object = await awaited(tx, objectId, userId)
      return { partBytes: OBJECT_PART_BYTES, parts: partsOfObject(object.sizeBytes), here: await arrivedParts(tx, objectId) }
    },

    async putPart(orgId, objectId, userId, p) {
      const { object, seal } = await db.withOrg(orgId, async (tx) => {
        const object = await awaited(tx, objectId, userId)
        return { object, seal: await sealOf(tx, object) }
      }, { name: 'storage.part_read' })
      const parts = partsOfObject(object.sizeBytes)
      if (p.part > parts) throw new ApiError('bad_request', `This file has ${parts} parts.`, { details: { reason: 'part_number', parts } })
      const expected = p.part < parts ? OBJECT_PART_BYTES : object.sizeBytes - (parts - 1) * OBJECT_PART_BYTES
      const wrongSize = () => new ApiError('bad_request', `Part ${p.part} is ${expected} bytes long.`, { details: { reason: 'part_size', expectedBytes: expected } })
      if (p.declaredLength !== null && p.declaredLength !== String(expected)) throw wrongSize()
      const uploadId = await uploadOf(orgId, object, userId)
      const hash = createHash('sha256')
      const hashed = (p.body ?? new Response(new Uint8Array(0)).body!).pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            hash.update(chunk)
            controller.enqueue(chunk)
          },
        }),
      )
      try {
        if (seal) await store.uploadPart(object.bucket, object.key, uploadId, p.part, hashed.pipeThrough(sealing(seal, p.part)), sealedLength({ parts: null }, expected)!)
        else await store.uploadPart(object.bucket, object.key, uploadId, p.part, hashed, expected)
      } catch (error) {
        if (error instanceof PartLengthError) throw wrongSize()
        if (!(error instanceof MultipartIncompleteError)) throw error
        await forgetUpload(orgId, objectId, uploadId)
        throw uploadGone()
      }
      bodyBytesMoved(expected)
      const isAsSent = hash.digest('hex') === p.sha256
      await db.withOrg(
        orgId,
        async (tx) => {
          // what was stored for this part before is replaced, so a part that came with other bytes is not here any more
          const [kept] = await tx.sql`
            update objects set expires_at = ${pendingUntil(classes[object.class], object.createdAt, now())},
              parts = (select coalesce(array_agg(n order by n), '{}') from (select unnest(parts) as n except select ${p.part}::int union select ${p.part}::int where ${isAsSent}) x)
            where id = ${objectId} and org_id = ${orgId} and state = 'pending' and upload_id = ${uploadId} returning id`
          if (kept && seal) await seals!.files.came(tx, objectId, p.part, expected)
          if (kept) return
          await awaited(tx, objectId, userId)
          throw uploadGone()
        },
        { name: 'storage.part_here' },
      )
      if (!isAsSent) throw new ApiError('checksum_mismatch', `Part ${p.part} did not arrive as it was sent. Send it again.`)
      return { part: p.part, sizeBytes: expected }
    },

    async verify(orgId, objectId) {
      const { object, seal } = await db.withOrg(orgId, async (tx) => {
        const object = await selectObject(tx, { id: objectId, orgId })
        return { object, seal: object?.state === 'verifying' ? await sealOf(tx, object) : null }
      }, { name: 'storage.verify.read' })
      if (!object) return { state: null }
      if (object.state === 'rejected') {
        // A run that marked it rejected and stopped before the delete: delete again (storage.sweep also would).
        await dropStored(object)
        return { state: 'rejected', ...(object.rejectReason ? { reason: object.rejectReason } : {}) }
      }
      if (object.state !== 'verifying') return { state: object.state }

      let reason: RejectReason | null = null
      if (object.uploadId) {
        // an upload that is gone was joined by a run before this one, or never had all of its parts: the look at the object tells
        await store.completeMultipart(object.bucket, object.key, object.uploadId, partsOfObject(object.sizeBytes)).catch((error: unknown) => {
          if (!(error instanceof MultipartIncompleteError)) throw error
        })
      }
      const head = await store.head(object.bucket, object.key)
      if (!head) reason = 'missing'
      else if (head.sizeBytes !== (seal ? sealedLength(seal, object.sizeBytes) : object.sizeBytes)) reason = 'size_mismatch'
      else if (!seal && mediaTypeOf(head.contentType) !== mediaTypeOf(object.contentType)) reason = 'type_mismatch'
      else {
        const body = await stored(object, seal, head.versionId ? { versionId: head.versionId } : {})
        if (!body) reason = 'missing'
        else {
          const hash = createHash('sha256')
          let seen = 0
          try {
            for await (const chunk of body) {
              seen += chunk.byteLength
              hash.update(chunk)
              bodyBytesMoved(chunk.byteLength)
            }
          } catch (error) {
            // what lies there is not what this service wrote
            if (!(error instanceof SealedFileError)) throw error
            reason = 'checksum_mismatch'
          }
          if (reason !== null) { /* said already */ }
          else if (seen !== object.sizeBytes) reason = 'size_mismatch'
          else if (hash.digest('hex') !== object.sha256) reason = 'checksum_mismatch'
        }
      }
      if (reason === null && options.scanner) {
        const again = await stored(object, seal, head?.versionId ? { versionId: head.versionId } : {})
        const verdict = again ? await options.scanner.scan(object, again) : 'unknown'
        if (verdict === 'infected') reason = 'infected'
        else if (verdict !== 'clean') throw new Error('storage.verify: the scanner could not decide; the job runs again')
      }

      const spec = specOf(object.class)
      if (reason === null) {
        const ready = await ofOrgGivingWay(
          db,
          orgId,
          async (tx) => {
            const readyAt = new Date(now())
            const rows = await tx.sql`
              update objects set state = 'ready', ready_at = ${readyAt}, version_id = ${head?.versionId ?? null}, etag = ${head?.etag ?? null}, upload_id = null, parts = null,
                expires_at = ${expiryOf(spec, object.createdAt)}
              where id = ${objectId} and org_id = ${orgId} and state = 'verifying' returning ${columns(tx)}`
            const row = (rows as RawRow[])[0]
            if (!row) return null
            const readyRow = objectFromRow(row)
            if (spec.onReady) await spec.onReady(tx, readyRow)
            await audit(tx, {
              action: 'object.uploaded',
              orgId,
              actor: readyRow.createdBy ? { type: 'user', id: readyRow.createdBy } : { type: 'system', id: VERIFY_JOB },
              target: { type: 'object', id: objectId },
              outcome: 'success',
              details: { class: readyRow.class, size_bytes: readyRow.sizeBytes },
            })
            return readyRow
          },
          { name: 'storage.verify.ready' },
        )
        return { state: ready ? 'ready' : ((await db.withOrg(orgId, (tx) => selectObject(tx, { id: objectId, orgId })))?.state ?? null) }
      }

      const rejected = await ofOrgGivingWay(
        db,
        orgId,
        async (tx) => {
          const rows = await tx.sql`
            update objects set state = 'rejected', reject_reason = ${reason}
            where id = ${objectId} and org_id = ${orgId} and state = 'verifying' returning id`
          if (rows.length === 0) return false
          if (spec.onRejected) await spec.onRejected(tx, object)
          if (counted(spec, 'verifying')) await adjustUsage(tx, orgId, -object.sizeBytes)
          await audit(tx, {
            action: 'object.rejected',
            orgId,
            actor: { type: 'system', id: VERIFY_JOB },
            target: { type: 'object', id: objectId },
            outcome: 'success',
            details: { class: object.class, reason },
          })
          return true
        },
        { name: 'storage.verify.reject' },
      )
      if (!rejected) {
        // Another run decided first: answer what it decided.
        const now = await db.withOrg(orgId, (tx) => selectObject(tx, { id: objectId, orgId }), { name: 'storage.verify.read' })
        return { state: now?.state ?? null, ...(now?.rejectReason ? { reason: now.rejectReason } : {}) }
      }
      options.log?.info('Upload rejected', { event: 'storage_object_rejected', object_id: objectId, class: object.class, reason })
      await dropStored(object)
      return { state: 'rejected', reason }
    },

    async putFromServer(input, onInsert) {
      const { spec, mediaType, personal } = serverClass(input)
      const id = Bun.randomUUIDv7()
      const key = objectKey({ class: input.class, orgId: input.orgId, ownerUserId: input.ownerUserId ?? null, id })
      let tooLong: ApiError | null = null
      const body = limitBytes(input.body, limitOf(spec, input.orgId, mediaType), (why) => (tooLong = why))
      const orgId = input.orgId
      const seal = seals && orgId ? await db.withOrg(orgId, async (tx) => ((await wantsSeal(tx)) ? seals.files.make(tx, id, new Date(now())) : null), { name: 'storage.seal_make' }) : null
      try {
        let put: StoredInput['put']
        if (seal) {
          const plain = counting()
          const { versionId } = await store.put(spec.bucket, key, streamOf(body).pipeThrough(plain.stream).pipeThrough(sealing(seal)), { contentType: SEALED_TYPE })
          put = { ...plain.result(), ...(versionId ? { versionId } : {}) }
        } else put = await store.put(spec.bucket, key, body, { contentType: mediaType })
        return await insertStored({ ...input, id, key, mediaType, personal, put }, onInsert)
      } catch (err) {
        // No row (or a write that stopped part-way): the stored bytes go too.
        await store.deleteObject(spec.bucket, key).catch(() => {})
        if (seal) await dropSeal({ orgId: orgId!, objectId: id }).catch(() => {})
        throw tooLong ?? err
      }
    },

    async beginServerUpload(input) {
      const { spec, mediaType } = serverClass({ ...input, orgId: input.orgId })
      const objectId = Bun.randomUUIDv7()
      const key = objectKey({ class: input.class, orgId: input.orgId, ownerUserId: null, id: objectId })
      const isSealed = seals !== undefined && (await db.withOrg(input.orgId, async (tx) => (await wantsSeal(tx)) && (await seals.files.make(tx, objectId, new Date(now()))) !== null, { name: 'storage.seal_make' }))
      const { uploadId } = await store.createMultipart(spec.bucket, key, { contentType: isSealed ? SEALED_TYPE : mediaType })
      return { orgId: input.orgId, class: input.class, objectId, uploadId }
    },

    async putServerPart(ref, partNumber, body, sizeBytes) {
      const spec = specOf(ref.class)
      const seal = await sealOfUpload(ref)
      if (!seal) return store.uploadPart(spec.bucket, serverKey(ref), ref.uploadId, partNumber, body, sizeBytes)
      await store.uploadPart(spec.bucket, serverKey(ref), ref.uploadId, partNumber, streamOf(body).pipeThrough(sealing(seal, partNumber)), sealedLength({ parts: null }, sizeBytes)!)
      await db.withOrg(ref.orgId, (tx) => seals!.files.came(tx, ref.objectId, partNumber, sizeBytes), { name: 'storage.seal_part' })
    },

    async finishServerUpload(input, onInsert) {
      const stored = await joinParts(input)
      try {
        return await insertStored({ ...input, ...stored }, onInsert)
      } catch (err) {
        await dropJoined(stored)
        throw err
      }
    },

    async finishServerUploads(as, uploads, onInsert) {
      const waiting = [...uploads]
      const stored = new Map<string, StoredInput>()
      const failures: unknown[] = []
      const work = async () => {
        for (let upload = waiting.shift(); upload && failures.length === 0; upload = waiting.shift()) {
          try {
            stored.set(upload.objectId, await joinParts(upload))
          } catch (error) {
            failures.push(error)
          }
        }
      }
      try {
        await Promise.all(Array.from({ length: JOINED_TOGETHER }, work))
        if (failures.length > 0) throw failures[0]
        return await insertTogether(as, uploads.map((upload) => stored.get(upload.objectId)!), onInsert)
      } catch (err) {
        for (const upload of uploads) {
          const joined = stored.get(upload.objectId)
          await (joined ? dropJoined(joined) : service.abortServerUpload(upload).catch(() => {}))
        }
        throw err
      }
    },

    async abortServerUpload(ref) {
      const spec = specOf(ref.class)
      await store.abortMultipart(spec.bucket, serverKey(ref), ref.uploadId)
      // its key goes only if it did not become a file: of two calls that finish one upload, one may stop this late
      if (seals) await db.withOrg(ref.orgId, async (tx) => { if (!(await selectObject(tx, { id: ref.objectId, orgId: ref.orgId }))) await seals.files.drop(tx, ref.objectId) }, { name: 'storage.seal_drop' })
    },

    async dropServerUpload(ref) {
      await service.abortServerUpload(ref)
      if (await db.withOrg(ref.orgId, (tx) => selectObject(tx, { id: ref.objectId, orgId: ref.orgId }), { name: 'storage.left_joined' })) return
      await store.deleteObject(specOf(ref.class).bucket, serverKey(ref))
    },

    async read(orgId, objectId, opts = {}) {
      const { object, seal } = await db.withOrg(orgId, async (tx) => {
        const object = await selectObject(tx, { id: objectId, orgId })
        return { object, seal: object?.state === 'ready' ? await sealOf(tx, object) : null }
      }, { name: 'storage.read' })
      if (!object) throw notFound()
      if (object.state !== 'ready') throw notReady()
      await stillChecked(object)
      const body = await stored(object, seal, { ...(object.versionId ? { versionId: object.versionId } : {}), ...(opts.range ? { range: opts.range } : {}) })
      if (!body) throw notFound()
      return body
    },

    find(tx, objectId) {
      return selectObject(tx, { id: objectId, orgId: tx.orgId })
    },

    findPersonal(userId, objectId) {
      return db.withUser(
        userId,
        async (tx) => {
          const object = await selectObject(tx, { id: objectId })
          return object && object.orgId === null && object.ownerUserId === userId ? object : null
        },
        { name: 'storage.find_personal' },
      )
    },

    signDownload,

    async downloadUrl(orgId, objectId, opts = {}) {
      let object: ObjectRow | null
      if (orgId === null) {
        if (!opts.asUser) throw new TypeError('objects: downloadUrl(null, …) needs asUser (a personal_export is checked against the caller)')
        object = await service.findPersonal(opts.asUser, objectId)
      } else {
        object = await db.withOrg(orgId, (tx) => selectObject(tx, { id: objectId, orgId }), { name: 'storage.download_url' })
      }
      if (!object) throw notFound()
      return signDownload(object, opts.expiresInSeconds === undefined ? {} : { expiresInSeconds: opts.expiresInSeconds })
    },

    async delete(tx, orgId, objectId) {
      if (orgId !== tx.orgId) throw new TypeError('objects: delete must run in the transaction of its organisation')
      const object = await selectObject(tx, { id: objectId, orgId, forUpdate: true })
      if (!object || object.state === 'deleting') return
      await tx.sql`update objects set state = 'deleting' where id = ${objectId} and org_id = ${orgId}`
      if (counted(classes[object.class], object.state)) await adjustUsage(tx, orgId, -object.sizeBytes)
      await queue.enqueue({ kind: DELETE_JOB, payload: { object_id: objectId }, dedupeKey: `${DELETE_JOB}:${objectId}` }, tx)
      if (!classes[object.class]?.partOfAnother) await audit(tx, {
        action: 'object.deleted',
        orgId,
        actor: { type: 'system', id: 'storage.delete' },
        target: { type: 'object', id: objectId },
        outcome: 'success',
        details: { class: object.class },
      })
    },

    async assertRoom(tx, bytes) {
      const check = await quota.check(tx, tx.orgId, bytes)
      if (!check.allowed) throw quotaExceeded(check)
    },

    quotaLimit(tx) {
      return quota.limit(tx, tx.orgId)
    },

    async purge(orgId, objectId) {
      const object = await db.withOrg(orgId, (tx) => selectObject(tx, { id: objectId, orgId }), { name: 'storage.purge.read' })
      if (!object || object.state !== 'deleting') return { deletedVersions: 0 }
      const r = await dropStored(object)
      await db.withOrg(orgId, async (tx) => {
        await tx.sql`delete from objects where id = ${objectId} and org_id = ${orgId} and state = 'deleting'`
        await seals?.files.drop(tx, objectId)
      }, { name: 'storage.purge.row' })
      return r
    },

    async sealedLink(token, method) {
      const grant = await seals?.links.read(token, method)
      if (!grant) return null
      const object = await db.withOrg(grant.orgId, (tx) => selectObject(tx, { id: grant.objectId, orgId: grant.orgId }), { name: 'storage.sealed_link' })
      return object?.isSealed && object.state === (method === 'GET' ? 'ready' : 'pending') ? object : null
    },

    async putSealed(object, body) {
      const seal = await db.withOrg(object.orgId!, (tx) => sealOf(tx, object), { name: 'storage.sealed_put' })
      const plain = counting()
      const wrongSize = () => new ApiError('bad_request', `This file is ${object.sizeBytes} bytes long.`, { details: { reason: 'size', expectedBytes: object.sizeBytes } })
      await store.put(object.bucket, object.key, body.pipeThrough(plain.stream).pipeThrough(sealing(seal!)), { contentType: SEALED_TYPE })
      // a file of another length would be refused when it is checked; whoever sends it hears it now
      if (plain.result().sizeBytes !== object.sizeBytes) throw wrongSize()
    },

    async reseal(orgId, objectId, sealed) {
      const { object, seal } = await db.withOrg(orgId, async (tx) => {
        const object = await selectObject(tx, { id: objectId, orgId })
        return { object, seal: object?.state === 'ready' ? await sealOf(tx, object) : null }
      }, { name: 'storage.reseal_read' })
      // one that is on its way in or out is looked at again when it is there
      if (!object || object.state === 'deleting' || object.state === 'rejected' || (object.isSealed === true) === sealed) return 'done'
      if (object.state !== 'ready' || !seals) return 'later'
      await stillChecked(object)
      const body = await stored(object, seal, object.versionId ? { versionId: object.versionId } : {})
      if (!body) return 'lost'
      const key = objectKey({ class: object.class, orgId, id: Bun.randomUUIDv7() })
      const plain = counting()
      const counted = body.pipeThrough(plain.stream)
      const next: FileSeal | null = sealed ? { orgId, objectId, key: seals.files.newKey(), parts: null } : null
      try {
        const { versionId } = next
          ? await store.put(object.bucket, key, counted.pipeThrough(sealing(next)), { contentType: SEALED_TYPE })
          : await store.put(object.bucket, key, counted, { contentType: object.contentType })
        const { sizeBytes, sha256 } = plain.result()
        if (sizeBytes !== object.sizeBytes || (object.sha256 !== null && object.sha256 !== sha256)) throw new SealedFileError('changed')
        const etag = versionId ? null : ((await store.head(object.bucket, key))?.etag ?? null)
        const isMine = await db.withOrg(orgId, async (tx) => {
          const now_ = await selectObject(tx, { id: objectId, orgId, forUpdate: true })
          if (!now_ || now_.state !== 'ready' || now_.key !== object.key) return false
          await seals.files.drop(tx, objectId)
          if (next) await seals.files.keep(tx, next, new Date(now()))
          await tx.sql`update objects set key = ${key}, version_id = ${versionId ?? null}, etag = ${etag} where id = ${objectId} and org_id = ${orgId}`
          await queue.enqueue({ kind: DROP_COPY_JOB, payload: { bucket: object.bucket, key: object.key }, runAt: new Date(now() + OLD_COPY_MS), dedupeKey: `${DROP_COPY_JOB}:${object.key}` }, tx)
          return true
        }, { name: 'storage.reseal' })
        if (!isMine) await store.deleteObject(object.bucket, key)
        return isMine ? 'done' : 'later'
      } catch (error) {
        await store.deleteObject(object.bucket, key).catch(() => {})
        if (error instanceof SealedFileError) return 'lost'
        throw error
      }
    },
  }
  return service
}
