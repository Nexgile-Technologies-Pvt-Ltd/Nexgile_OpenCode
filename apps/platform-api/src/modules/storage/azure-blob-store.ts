/**
 * The `azure-blob` driver (PLT-19 step 3): Azure Blob Storage through its REST API, with Entra Workload ID and no
 * account key. `NEXGILE_CLOUD=azure` makes it the default. A bucket is a container of one storage account.
 *
 * - Credentials (`workloadIdentityCredentials`): the pod's projected service account token (AKS workload identity
 *   writes it to `AZURE_FEDERATED_TOKEN_FILE`) is exchanged at Entra for an access token, kept until five minutes
 *   before it expires. The identity needs blob read, write, delete and `deleteBlobVersion/action` on both containers
 *   (Contributor cannot delete a previous version; OPS-02 grants a role with those four) and `Storage Blob Delegator`
 *   on the account, for the user delegation key signed URLs are made with.
 * - `put`: an array (or a stream that ends within one block) as one `Put Blob`; a longer stream as blocks of
 *   `BLOCK_BYTES` (`Put Block`) joined by `Put Block List`, so no more than about one block is held. A failed stream
 *   leaves uncommitted blocks, which Azure drops after 7 days. `versionId` is the blob's version id (blob versioning).
 * - `get`: a range, or a whole blob as ranges pinned to the first answer's ETag (`store-http.ts`).
 * - `deleteObject`, `deleteKeys`, `deletePrefix`: the blob is deleted (Azure refuses its current version by id, 403
 *   `OperationNotAllowedOnRootBlob`, and keeps it as a previous version), then every version listed
 *   (`include=versions`) is deleted by its id, which deletes it for good (with blob soft delete off, `bucket-check.ts`).
 * - Multipart (WEB-14): parts are blocks of the blob itself (`Put Block`, the block id names the upload and the part,
 *   so a part written again replaces its block), and `completeMultipart` commits them with `Put Block List`. The upload's
 *   key and type are a small blob `.uploads/<upload id>`: its absence means the upload is gone. An abort deletes it and
 *   the uncommitted blocks of a key with no blob yet; Azure drops the rest after 7 days.
 * - `presignPut` and `presignGet`: user delegation SAS (`azure-sas.ts`), with a user delegation key the service issues
 *   for the Entra identity and that this driver keeps for a day. A SAS signs permissions, times, the blob and the
 *   answer's headers, but not a request's headers: an upload of another length or type is not refused by Azure, but by
 *   ObjectsService's `storage.verify` after `complete`, which compares the stored blob with what was declared and
 *   deletes it (`size_mismatch`, `type_mismatch`).
 *   The signed PUT carries `x-ms-blob-type: BlockBlob`, which the account's CORS rule must allow.
 *
 * Every call has a time limit and fails with `ObjectStoreUnavailableError`, whose reason is an Azure error code or a
 * short code: never a URL (a SAS), a token or a key.
 */
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import {
  assertKey,
  awayOf,
  assertPart,
  assertPartSize,
  assertPrefix,
  assertRange,
  contentDisposition,
  MARKER_KEY,
  MULTIPART_MIN_PART_BYTES,
  MultipartIncompleteError,
  ObjectStoreUnavailableError,
  PartLengthError,
  STORE_CALL_TIMEOUT_MS,
  STORE_STREAM_IDLE_MS,
  type BucketName,
  type ObjectHead,
  type ObjectStore,
} from './object-store.ts'
import { AZURE_SAS_MAX_SECONDS, AZURE_STORAGE_VERSION, parseUserDelegationKey, sasTime, userDelegationSas, type UserDelegationKey } from './azure-sas.ts'
import { GET_RANGE_BYTES, emptyStream, fetchReasonOf, guardedBody, partBytes, readWhole, readWithin } from './store-http.ts'

export const AZURE_AUTHORITY_HOST = 'https://login.microsoftonline.com/'
/** The Entra scope of Azure Storage data requests. */
export const AZURE_STORAGE_SCOPE = 'https://storage.azure.com/.default'

/** The block a streamed `put` sends at a time: the most it holds. */
export const BLOCK_BYTES = 8 * 1024 * 1024
/** Where a multipart upload keeps its key and type until it is joined (`bucket-check.ts` checks its lifecycle rule). */
export const AZURE_UPLOADS_PREFIX = '.uploads/'
/** Deletes sent at once. */
const DELETE_CONCURRENCY = 8
/** A user delegation key is asked for a day (or as long as a SAS needs, at most 7 days less 15 minutes). */
const KEY_DAY_MS = 86_400_000
const KEY_MAX_MS = 7 * KEY_DAY_MS - 15 * 60_000

/** Where the driver's tokens come from. Implementations throw `AzureCredentialError`. */
export interface AzureCredentials {
  /** An Entra access token for `scope` (`AZURE_STORAGE_SCOPE`, or Azure Resource Manager's for `storage.ts check`). */
  token(scope: string): Promise<string>
}

/** A token could not be had; `reason` is a short code (never a token, assertion or response body). */
export class AzureCredentialError extends Error {
  constructor(readonly reason: string) {
    super(`azure credentials: ${reason}`)
    this.name = 'AzureCredentialError'
  }
}

/**
 * Entra Workload ID (AKS): the projected service account token in `federatedTokenFile` (read again for each new token,
 * as the kubelet renews it) is a client assertion for the app registration or managed identity `clientId` in
 * `tenantId`.
 */
export function workloadIdentityCredentials(opts: {
  tenantId: string
  clientId: string
  federatedTokenFile: string
  authorityHost?: string | null
  timeoutMs?: number
  now?: () => number
  fetch?: typeof fetch
}): AzureCredentials {
  const authority = (opts.authorityHost ?? AZURE_AUTHORITY_HOST).replace(/\/*$/, '/')
  const timeoutMs = opts.timeoutMs ?? STORE_CALL_TIMEOUT_MS
  const now = opts.now ?? Date.now
  const f = opts.fetch ?? fetch
  const cached = new Map<string, { token: string; until: number }>()
  const pending = new Map<string, Promise<string>>()

  const fetchToken = async (scope: string): Promise<string> => {
    let assertion: string
    try {
      assertion = (await readFile(opts.federatedTokenFile, 'utf8')).trim()
    } catch {
      throw new AzureCredentialError('federated_token_unreadable')
    }
    if (assertion === '') throw new AzureCredentialError('federated_token_empty')
    let res: Response
    try {
      res = await f(`${authority}${encodeURIComponent(opts.tenantId)}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: opts.clientId,
          scope,
          client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
          client_assertion: assertion,
        }).toString(),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      throw new AzureCredentialError(`entra_token_${fetchReasonOf(err)}`)
    }
    const body = (await res.json().catch(() => null)) as { access_token?: unknown; expires_in?: unknown; error?: unknown; error_codes?: unknown } | null
    if (res.status !== 200) {
      // Entra's error and AADSTS code say what to fix (an unknown client, a subject the federation does not trust …).
      const error = typeof body?.error === 'string' && /^[a-z_]{1,40}$/.test(body.error) ? `_${body.error}` : ''
      const code = Array.isArray(body?.error_codes) && Number.isInteger(body.error_codes[0]) ? `_AADSTS${body.error_codes[0]}` : ''
      throw new AzureCredentialError(`entra_token_status_${res.status}${error}${code}`)
    }
    const expiresIn = typeof body?.expires_in === 'number' ? body.expires_in : Number(body?.expires_in)
    if (typeof body?.access_token !== 'string' || body.access_token === '' || !Number.isFinite(expiresIn) || expiresIn <= 0) throw new AzureCredentialError('entra_token_malformed')
    const keepSeconds = expiresIn > 600 ? expiresIn - 300 : expiresIn / 2
    cached.set(scope, { token: body.access_token, until: now() + keepSeconds * 1000 })
    return body.access_token
  }

  return {
    async token(scope) {
      const hit = cached.get(scope)
      if (hit && now() < hit.until) return hit.token
      let p = pending.get(scope)
      if (!p) {
        p = fetchToken(scope).finally(() => pending.delete(scope))
        pending.set(scope, p)
      }
      return p
    },
  }
}

export interface AzureBlobStoreConfig {
  /** The storage account's name (signed into each SAS). */
  account: string
  /** The blob endpoint (default `https://<account>.blob.core.windows.net`; Azurite's is `…/devstoreaccount1`). */
  endpoint: string | null
  /** The origin and path of SAS URLs, reachable from browsers (default: `endpoint`). */
  publicEndpoint: string | null
  /** Container names. */
  buckets: Readonly<Record<BucketName, string>>
  credentials: AzureCredentials
  /** Time limits (tests lower them). */
  callTimeoutMs?: number
  streamIdleMs?: number
  /** The size of each range a whole read is made of (`GET_RANGE_BYTES`). */
  getRangeBytes?: number
  /** The block of a streamed `put` (`BLOCK_BYTES`). */
  blockBytes?: number
  /** The clock of SAS and user delegation keys (tests). */
  now?: () => Date
  /** The HTTP client (tests trust Azurite's per-run certificate through it). */
  fetch?: typeof fetch
}

/** A blob of a listing. */
interface ListedBlob {
  name: string
  versionId?: string
  isCurrent: boolean
}

const unescapeXml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const tagOf = (xml: string, tag: string) => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(xml)
  return m ? unescapeXml(m[1] as string) : undefined
}

/** The blobs and next marker of a `List Blobs` answer. */
export function parseBlobList(xml: string): { blobs: ListedBlob[]; nextMarker?: string } {
  const blobs: ListedBlob[] = []
  for (const m of xml.matchAll(/<Blob>([\s\S]*?)<\/Blob>/g)) {
    const inner = m[1] as string
    const name = tagOf(inner, 'Name')
    if (name === undefined) continue
    const versionId = tagOf(inner, 'VersionId')
    blobs.push({ name, ...(versionId ? { versionId } : {}), isCurrent: !versionId || tagOf(inner, 'IsCurrentVersion') === 'true' })
  }
  const nextMarker = tagOf(xml, 'NextMarker')
  return { blobs, ...(nextMarker ? { nextMarker } : {}) }
}

/** The uncommitted blocks of a `Get Block List` answer: base64 id and size. */
function parseUncommitted(xml: string): Array<{ id: string; size: number }> {
  const section = /<UncommittedBlocks>([\s\S]*?)<\/UncommittedBlocks>/.exec(xml)?.[1] ?? ''
  return [...section.matchAll(/<Block>([\s\S]*?)<\/Block>/g)].map((m) => ({ id: tagOf(m[1] as string, 'Name') ?? '', size: Number(tagOf(m[1] as string, 'Size') ?? Number.NaN) }))
}

/** The Azure error code of a failed answer (`x-ms-error-code`, else the body's `<Code>`), else `status_<n>`. */
async function errorCodeOf(res: Response): Promise<string> {
  const header = res.headers.get('x-ms-error-code')
  const text = header ? '' : await res.text().catch(() => '')
  if (header) await res.body?.cancel().catch(() => undefined)
  const code = header ?? tagOf(text.slice(0, 8192), 'Code')
  return code && /^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : `status_${res.status}`
}

const credentialReason = (err: unknown) => (err instanceof AzureCredentialError ? `credentials_${err.reason}` : 'credentials_error')

/** A block id: the same length for every block of a blob (Azure's rule), base64 of `<uuid>-<5 digits>`. */
const blockId = (nonce: string, n: number) => Buffer.from(`${nonce}-${String(n).padStart(5, '0')}`).toString('base64')

const blockListXml = (ids: readonly string[]) => `<?xml version="1.0" encoding="utf-8"?><BlockList>${ids.map((id) => `<Uncommitted>${id}</Uncommitted>`).join('')}</BlockList>`

async function eachLimited<T>(items: readonly T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await fn(items[next++] as T)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

export function createAzureBlobStore(config: AzureBlobStoreConfig): ObjectStore {
  const callTimeout = config.callTimeoutMs ?? STORE_CALL_TIMEOUT_MS
  const idleMs = config.streamIdleMs ?? STORE_STREAM_IDLE_MS
  const rangeBytes = config.getRangeBytes ?? GET_RANGE_BYTES
  const blockBytes = config.blockBytes ?? BLOCK_BYTES
  if (!Number.isInteger(blockBytes) || blockBytes < 1 || blockBytes > 4000 * 1024 * 1024) throw new RangeError('azure-blob: a block is 1 byte to 4000 MiB')
  if (!/^[a-z0-9]{3,24}$/.test(config.account)) throw new RangeError('azure-blob: a storage account name is 3 to 24 lower-case letters and digits')
  const endpoint = (config.endpoint ?? `https://${config.account}.blob.core.windows.net`).replace(/\/+$/, '')
  const publicBase = (config.publicEndpoint ?? endpoint).replace(/\/+$/, '')
  const publicHttps = new URL(publicBase).protocol === 'https:'
  const creds = config.credentials
  const now = config.now ?? (() => new Date())
  const f = config.fetch ?? fetch
  const name = (bucket: BucketName) => config.buckets[bucket]
  const blobPath = (bucket: BucketName, blob: string) => `/${encodeURIComponent(name(bucket))}/${blob.split('/').map(encodeURIComponent).join('/')}`
  const blobUrl = (bucket: BucketName, blob: string, query = '') => `${endpoint}${blobPath(bucket, blob)}${query ? `?${query}` : ''}`
  const containerUrl = (bucket: BucketName, query: string) => `${endpoint}/${encodeURIComponent(name(bucket))}?${query}`

  async function bearer(op: string, bucket: BucketName): Promise<string> {
    try {
      return await creds.token(AZURE_STORAGE_SCOPE)
    } catch (err) {
      throw new ObjectStoreUnavailableError(op, bucket, credentialReason(err))
    }
  }

  const headersOf = (token: string, extra: Record<string, string> = {}) => ({ ...extra, authorization: `Bearer ${token}`, 'x-ms-version': AZURE_STORAGE_VERSION, 'x-ms-date': new Date().toUTCString() })

  /**
   * One authorised request; `read` takes the answer inside the time limit (`callTimeout`, which also covers reading
   * it). Failures carry a reason only: no cause, since Bun's fetch errors carry the URL.
   */
  async function request<T>(op: string, bucket: BucketName, url: string, init: { method?: string; headers?: Record<string, string>; body?: Uint8Array | string }, read: (res: Response) => Promise<T>): Promise<T> {
    const token = await bearer(op, bucket)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), callTimeout)
    try {
      const res = await f(url, { method: init.method ?? 'GET', headers: headersOf(token, init.headers), ...(init.body !== undefined ? { body: init.body } : {}), signal: ctrl.signal })
      return await read(res)
    } catch (err) {
      if (err instanceof ObjectStoreUnavailableError || err instanceof MultipartIncompleteError) throw err
      throw new ObjectStoreUnavailableError(op, bucket, ctrl.signal.aborted ? 'timeout' : fetchReasonOf(err))
    } finally {
      clearTimeout(timer)
    }
  }

  /** Reads nothing more of an answer whose status is one of `ok`; any other is an error with its Azure code. */
  const expect =
    (op: string, bucket: BucketName, ok: readonly number[]) =>
    async (res: Response): Promise<Response> => {
      if (!ok.includes(res.status)) throw new ObjectStoreUnavailableError(op, bucket, await errorCodeOf(res))
      await res.body?.cancel().catch(() => undefined)
      return res
    }

  /** A blob GET whose body is left to the caller (`guardedBody` guards it); `callTimeout` bounds the wait for headers. */
  async function fetchBlob(op: string, bucket: BucketName, blob: string, opts: { versionId?: string; range?: { offset: number; length: number }; ifMatch?: string }): Promise<Response> {
    const token = await bearer(op, bucket)
    const extra: Record<string, string> = {}
    if (opts.range) extra['x-ms-range'] = `bytes=${opts.range.offset}-${opts.range.offset + opts.range.length - 1}`
    if (opts.ifMatch) extra['if-match'] = opts.ifMatch
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), callTimeout)
    try {
      return await f(blobUrl(bucket, blob, opts.versionId ? `versionid=${encodeURIComponent(opts.versionId)}` : ''), { headers: headersOf(token, extra), signal: ctrl.signal })
    } catch (err) {
      throw new ObjectStoreUnavailableError(op, bucket, ctrl.signal.aborted ? 'timeout' : fetchReasonOf(err))
    } finally {
      clearTimeout(timer)
    }
  }

  /** `Put Blob`: a whole block blob in one request; its version id when the account keeps versions. */
  const putBlob = (op: string, bucket: BucketName, blob: string, bytes: Uint8Array | string, contentType: string) =>
    request(op, bucket, blobUrl(bucket, blob), { method: 'PUT', headers: { 'x-ms-blob-type': 'BlockBlob', 'content-type': contentType, 'x-ms-blob-content-type': contentType }, body: bytes }, async (res) => {
      await expect(op, bucket, [201])(res)
      return res.headers.get('x-ms-version-id') ?? undefined
    })

  const putBlock = (op: string, bucket: BucketName, blob: string, id: string, bytes: Uint8Array) =>
    request(op, bucket, blobUrl(bucket, blob, `comp=block&blockid=${encodeURIComponent(id)}`), { method: 'PUT', body: bytes }, expect(op, bucket, [201]))

  /** `Put Block List`: the blocks in order become the blob; its version id when the account keeps versions. */
  const putBlockList = (op: string, bucket: BucketName, blob: string, ids: readonly string[], contentType: string, onInvalid?: () => Error) =>
    request(op, bucket, blobUrl(bucket, blob, 'comp=blocklist'), { method: 'PUT', headers: { 'content-type': 'application/xml', 'x-ms-blob-content-type': contentType }, body: blockListXml(ids) }, async (res) => {
      if (res.status === 400 && onInvalid) {
        const code = await errorCodeOf(res)
        if (code === 'InvalidBlockList') throw onInvalid()
        throw new ObjectStoreUnavailableError(op, bucket, code)
      }
      await expect(op, bucket, [201])(res)
      return res.headers.get('x-ms-version-id') ?? undefined
    })

  /**
   * A stream as one `Put Blob` when it ends within a block, else as blocks of `blockBytes` and one `Put Block List`.
   */
  async function putStream(bucket: BucketName, key: string, body: ReadableStream<Uint8Array>, contentType: string, hash: ReturnType<typeof createHash>): Promise<{ size: number; versionId?: string }> {
    const reader = body.getReader()
    const nonce = randomUUID()
    const ids: string[] = []
    const queue: Uint8Array[] = []
    let queued = 0
    let total = 0
    const take = (n: number): Uint8Array => {
      const out = new Uint8Array(n)
      let at = 0
      while (at < n) {
        const head = queue[0] as Uint8Array
        const k = Math.min(head.byteLength, n - at)
        out.set(head.subarray(0, k), at)
        at += k
        if (k === head.byteLength) queue.shift()
        else queue[0] = head.subarray(k)
      }
      queued -= n
      return out
    }
    try {
      for (;;) {
        const chunk = await readWithin(reader, 'put', bucket, idleMs)
        if (chunk.done) break
        hash.update(chunk.value)
        total += chunk.value.byteLength
        queue.push(chunk.value)
        queued += chunk.value.byteLength
        while (queued >= blockBytes) {
          const id = blockId(nonce, ids.length + 1)
          await putBlock('put', bucket, key, id, take(blockBytes))
          ids.push(id)
        }
      }
      if (ids.length === 0) return { size: total, versionId: await putBlob('put', bucket, key, take(queued), contentType) }
      if (queued > 0) {
        const id = blockId(nonce, ids.length + 1)
        await putBlock('put', bucket, key, id, take(queued))
        ids.push(id)
      }
      return { size: total, versionId: await putBlockList('put', bucket, key, ids, contentType) }
    } catch (err) {
      await reader.cancel().catch(() => undefined)
      if (err instanceof ObjectStoreUnavailableError) throw err
      throw new ObjectStoreUnavailableError('put', bucket, fetchReasonOf(err))
    }
  }

  const listPage = (op: string, bucket: BucketName, opts: { prefix: string; versions?: boolean; max?: number; marker?: string }) =>
    request(
      op,
      bucket,
      containerUrl(
        bucket,
        [
          'restype=container',
          'comp=list',
          `prefix=${encodeURIComponent(opts.prefix)}`,
          ...(opts.versions ? ['include=versions'] : []),
          `maxresults=${opts.max ?? 1000}`,
          ...(opts.marker ? [`marker=${encodeURIComponent(opts.marker)}`] : []),
        ].join('&'),
      ),
      {},
      async (res) => {
        if (res.status !== 200) throw new ObjectStoreUnavailableError(op, bucket, await errorCodeOf(res))
        return parseBlobList(await res.text())
      },
    )

  /** Deletes the blob (`versionId` undefined) or one version for good; false when it was already gone. */
  const deleteOne = (bucket: BucketName, blob: string, versionId?: string) =>
    request('delete_versions', bucket, blobUrl(bucket, blob, versionId ? `versionid=${encodeURIComponent(versionId)}` : ''), { method: 'DELETE' }, async (res) => {
      if (res.status === 202 || res.status === 200) {
        await res.body?.cancel().catch(() => undefined)
        return true
      }
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined)
        return false
      }
      throw new ObjectStoreUnavailableError('delete_versions', bucket, await errorCodeOf(res))
    })

  /**
   * Every version of the blobs under `prefix` (exactly `prefix` when `exact`; those in `wanted` when given), page by
   * page; `stopAfter` ends the listing once a page goes past that name (listings are in name order). A blob's current
   * version is deleted as the blob first (Azure then keeps it as a previous version), then each version by its id.
   */
  async function deleteVersions(bucket: BucketName, prefix: string, opts: { exact?: boolean; wanted?: ReadonlySet<string>; stopAfter?: string } = {}): Promise<{ keys: number; versions: number }> {
    const keys = new Set<string>()
    let versions = 0
    let marker: string | undefined
    for (;;) {
      const page = await listPage('list_versions', bucket, { prefix, versions: true, marker })
      const doomed = page.blobs.filter((b) => (opts.exact ? b.name === prefix : true) && (!opts.wanted || opts.wanted.has(b.name)))
      const byName = new Map<string, ListedBlob[]>()
      for (const b of doomed) byName.set(b.name, [...(byName.get(b.name) ?? []), b])
      await eachLimited([...byName], DELETE_CONCURRENCY, async ([blob, items]) => {
        let gone = 0
        // The blob itself: a listing without version ids (no versioning) or a current version.
        if (items.some((i) => i.isCurrent)) {
          const deleted = await deleteOne(bucket, blob)
          if (deleted) gone += items.filter((i) => !i.versionId).length
        }
        for (const v of items.filter((i) => i.versionId)) if (await deleteOne(bucket, blob, v.versionId)) gone++
        if (gone > 0) keys.add(blob)
        versions += gone
      })
      if (!page.nextMarker || (opts.stopAfter !== undefined && page.blobs.some((b) => b.name > (opts.stopAfter as string)))) break
      marker = page.nextMarker
    }
    return { keys: keys.size, versions }
  }

  /** The record of a multipart upload, or null when it is gone (also when it belongs to another key). */
  const uploadRecord = (uploadId: string) => `${AZURE_UPLOADS_PREFIX}${uploadId}`
  async function uploadMeta(op: string, bucket: BucketName, uploadId: string, key: string): Promise<{ key: string; contentType: string } | 'other' | null> {
    const res = await fetchBlob(op, bucket, uploadRecord(uploadId), {})
    if (res.status === 404) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    if (res.status !== 200) throw new ObjectStoreUnavailableError(op, bucket, await errorCodeOf(res))
    const meta = (await res.json().catch(() => null)) as { key?: unknown; contentType?: unknown } | null
    if (typeof meta?.key !== 'string' || typeof meta.contentType !== 'string') throw new ObjectStoreUnavailableError(op, bucket, 'upload_meta_malformed')
    return meta.key === key ? { key: meta.key, contentType: meta.contentType } : 'other'
  }

  /** The uncommitted blocks of `key` that belong to `uploadId`, by part number. */
  async function uploadBlocks(op: string, bucket: BucketName, key: string, uploadId: string): Promise<Map<number, { id: string; size: number }>> {
    const blocks = await request(op, bucket, blobUrl(bucket, key, 'comp=blocklist&blocklisttype=uncommitted'), {}, async (res) => {
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined)
        return []
      }
      if (res.status !== 200) throw new ObjectStoreUnavailableError(op, bucket, await errorCodeOf(res))
      return parseUncommitted(await res.text())
    })
    const parts = new Map<number, { id: string; size: number }>()
    for (const b of blocks) {
      const m = /^(.+)-(\d{5})$/.exec(Buffer.from(b.id, 'base64').toString('utf8'))
      if (m && m[1] === uploadId) parts.set(Number(m[2]), b)
    }
    return parts
  }

  /** A user delegation key that outlives `until` (kept and reused while it does). */
  let delegation: { key: UserDelegationKey; expiresAt: number } | null = null
  let delegationPending: Promise<UserDelegationKey> | null = null
  async function delegationKey(op: string, bucket: BucketName, until: number): Promise<UserDelegationKey> {
    if (delegation && delegation.expiresAt >= until + 60_000) return delegation.key
    delegationPending ??= (async () => {
      const at = now().getTime()
      const start = new Date(at - 15 * 60_000)
      const expiry = new Date(Math.min(at + KEY_MAX_MS, Math.max(at + KEY_DAY_MS, until + 3_600_000)))
      const body = `<?xml version="1.0" encoding="utf-8"?><KeyInfo><Start>${sasTime(start)}</Start><Expiry>${sasTime(expiry)}</Expiry></KeyInfo>`
      return request(op, bucket, `${endpoint}/?restype=service&comp=userdelegationkey`, { method: 'POST', headers: { 'content-type': 'application/xml' }, body }, async (res) => {
        if (res.status !== 200) throw new ObjectStoreUnavailableError(op, bucket, await errorCodeOf(res))
        const key = parseUserDelegationKey(await res.text())
        const expiresAt = key ? Date.parse(key.signedExpiry) : Number.NaN
        if (!key || !Number.isFinite(expiresAt)) throw new ObjectStoreUnavailableError(op, bucket, 'delegation_key_malformed')
        delegation = { key, expiresAt }
        return key
      })
    })().finally(() => {
      delegationPending = null
    })
    const key = await delegationPending
    if (!delegation || delegation.expiresAt < until) throw new ObjectStoreUnavailableError(op, bucket, 'delegation_key_short')
    return key
  }

  async function sasUrl(op: 'presign_put' | 'presign_get', bucket: BucketName, key: string, expiresInSeconds: number, sas: { permissions: string; versionId?: string; contentDisposition?: string; contentType?: string }): Promise<string> {
    if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > AZURE_SAS_MAX_SECONDS) throw new RangeError('azure-blob: a signed URL lives 1 second to 6 days')
    const expiry = new Date(now().getTime() + expiresInSeconds * 1000)
    const delegated = await delegationKey(op, bucket, expiry.getTime())
    const query = userDelegationSas({ account: config.account, container: name(bucket), blob: key, expiry, key: delegated, ...(publicHttps ? { protocol: 'https' as const } : {}), ...sas })
    return `${publicBase}${blobPath(bucket, key)}?${query}`
  }

  return {
    driver: 'azure-blob',

    async put(bucket, key, body, meta) {
      assertKey(key)
      const hash = createHash('sha256')
      if (body instanceof Uint8Array) {
        hash.update(body)
        const versionId = await putBlob('put', bucket, key, body, meta.contentType)
        return { sizeBytes: body.byteLength, sha256: hash.digest('hex'), ...(versionId ? { versionId } : {}) }
      }
      const { size, versionId } = await putStream(bucket, key, body, meta.contentType, hash)
      return { sizeBytes: size, sha256: hash.digest('hex'), ...(versionId ? { versionId } : {}) }
    },

    async get(bucket, key, opts = {}) {
      assertKey(key)
      assertRange(opts.range)
      const versionId = opts.versionId
      if (!opts.range) {
        return readWhole({
          bucket,
          idleMs,
          rangeBytes,
          ask: (offset, length, etag) => fetchBlob('get', bucket, key, { ...(versionId ? { versionId } : {}), range: { offset, length }, ...(etag ? { ifMatch: etag } : {}) }),
          pinOf: (res) => res.headers.get('etag') ?? undefined,
          // Written again (412) or deleted (404) under the read.
          changedStatuses: [404, 412],
          errorCodeOf,
        })
      }
      const res = await fetchBlob('get', bucket, key, { ...(versionId ? { versionId } : {}), range: opts.range })
      if (res.status === 404) {
        await res.body?.cancel().catch(() => undefined)
        return null
      }
      // A range that starts at or past the end (an empty blob has no byte 0): nothing to read.
      if (res.status === 416) {
        await res.body?.cancel().catch(() => undefined)
        return emptyStream()
      }
      const length = Number(res.headers.get('content-length') ?? Number.NaN)
      if (res.status === 200 && opts.range.offset === 0 && length <= opts.range.length) return res.body ? guardedBody(res.body, bucket, idleMs) : emptyStream()
      if (res.status !== 206) throw new ObjectStoreUnavailableError('get', bucket, await errorCodeOf(res))
      return res.body ? guardedBody(res.body, bucket, idleMs) : emptyStream()
    },

    async head(bucket, key) {
      assertKey(key)
      return request('head', bucket, blobUrl(bucket, key), { method: 'HEAD' }, async (res) => {
        if (res.status === 404) return null
        if (res.status !== 200) throw new ObjectStoreUnavailableError('head', bucket, await errorCodeOf(res))
        const versionId = res.headers.get('x-ms-version-id')
        return {
          sizeBytes: Number(res.headers.get('content-length') ?? 0),
          contentType: res.headers.get('content-type'),
          etag: res.headers.get('etag') ?? '',
          ...(versionId ? { versionId } : {}),
        } satisfies ObjectHead
      })
    },

    async deleteObject(bucket, key) {
      assertKey(key)
      const r = await deleteVersions(bucket, key, { exact: true })
      return { deletedVersions: r.versions }
    },

    async deleteKeys(bucket, keys) {
      for (const key of keys) assertKey(key)
      // As the s3 driver: keys of one folder are listed together over their common prefix, a folder of few key by key.
      const folders = new Map<string, string[]>()
      for (const key of new Set(keys)) {
        const folder = key.slice(0, key.lastIndexOf('/') + 1)
        folders.set(folder, [...(folders.get(folder) ?? []), key])
      }
      let versions = 0
      for (const list of folders.values()) {
        list.sort()
        if (list.length < 8) {
          for (const key of list) versions += (await deleteVersions(bucket, key, { exact: true })).versions
          continue
        }
        const first = list[0] as string
        const last = list[list.length - 1] as string
        let common = 0
        while (common < first.length && first[common] === last[common]) common++
        versions += (await deleteVersions(bucket, first.slice(0, common), { wanted: new Set(list), stopAfter: last })).versions
      }
      return { deletedVersions: versions }
    },

    async deletePrefix(bucket, prefix) {
      assertPrefix(prefix)
      const r = await deleteVersions(bucket, prefix)
      return { deletedObjects: r.keys, deletedVersions: r.versions }
    },

    async list(bucket, prefix, opts = {}) {
      assertPrefix(prefix)
      const page = await listPage('list', bucket, { prefix, max: Math.min(1000, opts.limit ?? 1000) })
      return page.blobs.map((b) => b.name)
    },

    async presignPut(bucket, key, opts) {
      assertKey(key)
      try {
        const url = await sasUrl('presign_put', bucket, key, opts.expiresInSeconds, { permissions: 'cw' })
        return { url, headers: { 'Content-Type': opts.contentType, 'x-ms-blob-type': 'BlockBlob' } }
      } catch (err) {
        if (err instanceof RangeError || err instanceof ObjectStoreUnavailableError) throw err
        throw new ObjectStoreUnavailableError('presign_put', bucket, fetchReasonOf(err))
      }
    },

    async presignGet(bucket, key, opts) {
      assertKey(key)
      try {
        const url = await sasUrl('presign_get', bucket, key, opts.expiresInSeconds, {
          permissions: 'r',
          ...(opts.versionId ? { versionId: opts.versionId } : {}),
          contentDisposition: contentDisposition(opts.downloadName),
          contentType: opts.contentType,
        })
        return { url }
      } catch (err) {
        if (err instanceof RangeError || err instanceof ObjectStoreUnavailableError) throw err
        throw new ObjectStoreUnavailableError('presign_get', bucket, fetchReasonOf(err))
      }
    },

    async createMultipart(bucket, key, meta) {
      assertKey(key)
      const uploadId = randomUUID()
      await putBlob('multipart_create', bucket, uploadRecord(uploadId), JSON.stringify({ key, contentType: meta.contentType }), 'application/json')
      return { uploadId }
    },

    async uploadPart(bucket, key, uploadId, partNumber, body, sizeBytes) {
      assertKey(key)
      assertPart(uploadId, partNumber)
      assertPartSize(sizeBytes)
      if (body instanceof Uint8Array && body.byteLength !== sizeBytes) throw new PartLengthError(sizeBytes)
      const meta = await uploadMeta('multipart_part', bucket, uploadId, key)
      if (!meta || meta === 'other') {
        if (!(body instanceof Uint8Array)) await body.cancel().catch(() => undefined)
        throw new MultipartIncompleteError('upload_gone')
      }
      // Gathered first (at most `MULTIPART_MAX_PART_BYTES`, as the s3 driver), so a body of another length stores nothing.
      const bytes = await partBytes(body, sizeBytes)
      await putBlock('multipart_part', bucket, key, blockId(uploadId, partNumber), bytes)
    },

    async completeMultipart(bucket, key, uploadId, partCount) {
      assertKey(key)
      assertPart(uploadId, partCount)
      const meta = await uploadMeta('multipart_complete', bucket, uploadId, key)
      if (!meta || meta === 'other') throw new MultipartIncompleteError('upload_gone')
      const parts = await uploadBlocks('multipart_complete', bucket, key, uploadId)
      const ids: string[] = []
      let sizeBytes = 0
      for (let n = 1; n <= partCount; n++) {
        const p = parts.get(n)
        if (!p) throw new MultipartIncompleteError('part_missing')
        if (n < partCount && p.size < MULTIPART_MIN_PART_BYTES) throw new MultipartIncompleteError('part_too_small')
        sizeBytes += p.size
        ids.push(p.id)
      }
      // A block that went meanwhile (an abort): the list is refused as invalid.
      const versionId = await putBlockList('multipart_complete', bucket, key, ids, meta.contentType, () => new MultipartIncompleteError('upload_gone'))
      // The upload is gone once its record is; uncommitted blocks of other parts went with the commit.
      await deleteVersions(bucket, uploadRecord(uploadId), { exact: true }).catch(() => undefined)
      return { sizeBytes, ...(versionId ? { versionId } : {}) }
    },

    async abortMultipart(bucket, key, uploadId) {
      assertKey(key)
      assertPart(uploadId, 1)
      const meta = await uploadMeta('multipart_abort', bucket, uploadId, key)
      // Another key's upload is not this call's to drop.
      if (meta === 'other') return
      if (meta) await deleteVersions(bucket, uploadRecord(uploadId), { exact: true })
      // Blocks of a key that has no blob yet go with it; those of a blob that exists wait for Azure (7 days at most).
      const blocks = await uploadBlocks('multipart_abort', bucket, key, uploadId)
      if (blocks.size > 0) {
        const exists = await request('multipart_abort', bucket, blobUrl(bucket, key), { method: 'HEAD' }, async (res) => res.status !== 404)
        if (!exists) await deleteOne(bucket, key)
      }
    },

    async check(bucket) {
      const problem = (detail: string, status = 0) => ({ ok: false as const, problem: `the ${bucket} bucket "${name(bucket)}" ${detail}`, ...awayOf(status) })
      try {
        const marker = await request('check', bucket, blobUrl(bucket, MARKER_KEY), { method: 'HEAD' }, async (res) => ({ status: res.status, code: res.headers.get('x-ms-error-code') ?? `status_${res.status}` }))
        if (marker.status === 200) return { ok: true }
        if (marker.status === 404 && marker.code === 'BlobNotFound') return { ok: true }
        if (marker.status === 404 && marker.code === 'ContainerNotFound') return problem('does not exist')
        // A HEAD answer has no body, and some carry no error code: the container's properties tell.
        const props = await request('check', bucket, containerUrl(bucket, 'restype=container'), { method: 'HEAD' }, async (res) => ({ status: res.status, code: res.headers.get('x-ms-error-code') ?? `status_${res.status}` }))
        if (props.status === 200 && marker.status === 404) return { ok: true }
        if (props.status === 404) return problem('does not exist')
        return problem(`is not reachable (${marker.status === 404 ? props.code : marker.code})`, marker.status === 404 ? props.status : marker.status)
      } catch (err) {
        return problem(`is not reachable (${err instanceof ObjectStoreUnavailableError ? err.reason : 'error'})`)
      }
    },
  }
}
