/**
 * Metrics and logs of object storage (PLT-17 step 13):
 * - `storage_objects{class,state}` and `storage_bytes{class}` (gauges, set by the daily storage.usage job over every
 *   organisation: objects by state, and bytes of pending, verifying and ready objects);
 * - `storage_signed_urls_total{class,method}` (PUT for uploads, GET for download links);
 * - `storage_operation_seconds{op}` and `storage_errors_total{op}` for every store call (`instrumentStore`); OPS-04
 *   alerts when errors pass 1 percent of operations for 10 minutes.
 * A failed call logs `storage_operation_failed` with the operation, the bucket's name, the S3 error code and the
 * duration: never a signed URL, a key's file name or a credential (store errors carry none).
 */
import type { Logger } from '../../observability/logger.ts'
import type { Counter, Gauge, Histogram, MetricsRegistry } from '../../observability/metrics.ts'
import { MultipartIncompleteError, ObjectStoreUnavailableError, PartLengthError, type BucketName, type ObjectStore } from './object-store.ts'

export interface StorageMetrics {
  objects: Gauge
  bytes: Gauge
  signedUrls: Counter
  operationSeconds: Histogram
  errors: Counter
}

const OPERATION_BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60] as const

const byRegistry = new WeakMap<MetricsRegistry, StorageMetrics>()

export function createStorageMetrics(registry: MetricsRegistry): StorageMetrics {
  let m = byRegistry.get(registry)
  if (!m) {
    m = {
      objects: registry.gauge('storage_objects', 'Stored objects of every organisation, by class and state (storage.usage, daily).', ['class', 'state']),
      bytes: registry.gauge('storage_bytes', 'Bytes of pending, verifying and ready objects of every organisation, by class (storage.usage, daily).', ['class']),
      signedUrls: registry.counter('storage_signed_urls_total', 'Signed object storage URLs issued, by class and method (PUT uploads, GET downloads).', ['class', 'method']),
      operationSeconds: registry.histogram('storage_operation_seconds', 'Duration of object storage calls, by operation.', ['op'], OPERATION_BUCKETS),
      errors: registry.counter('storage_errors_total', 'Object storage calls that failed (the service did not answer or refused), by operation.', ['op']),
    }
    byRegistry.set(registry, m)
  }
  return m
}

type Op = 'put' | 'get' | 'head' | 'delete' | 'delete_prefix' | 'list' | 'presign_put' | 'presign_get' | 'check' | 'multipart_create' | 'multipart_part' | 'multipart_complete' | 'multipart_abort'

/** The leading code of a failure (an S3 error code such as NoSuchBucket, or `timeout`): one word, nothing after it. */
const codeOf = (err: unknown): string => {
  const raw = err instanceof ObjectStoreUnavailableError ? err.reason : err instanceof Error ? err.name : 'error'
  return /^[A-Za-z][A-Za-z0-9_]{0,63}/.exec(raw)?.[0] ?? 'error'
}

/**
 * The store with every call timed and every failure counted and logged. `bucketNames` maps the roles to the bucket
 * names for the log line (operators look buckets up by name); a programming error (a bad key) is rethrown as is.
 */
export function instrumentStore(store: ObjectStore, opts: { metrics: StorageMetrics; log?: Logger; bucketNames?: Readonly<Record<BucketName, string>> }): ObjectStore {
  const { metrics, log } = opts
  const timed = async <T>(op: Op, bucket: BucketName, fn: () => Promise<T>): Promise<T> => {
    const started = performance.now()
    try {
      return await fn()
    } catch (err) {
      // A programming error, or a multipart upload the caller left incomplete, is not the storage service failing.
      if (!(err instanceof TypeError) && !(err instanceof MultipartIncompleteError) && !(err instanceof PartLengthError)) {
        const durationSeconds = (performance.now() - started) / 1000
        metrics.errors.inc({ op })
        log?.warn('Object storage call failed', {
          event: 'storage_operation_failed',
          op,
          bucket: opts.bucketNames?.[bucket] ?? bucket,
          code: codeOf(err),
          duration_ms: Math.round(durationSeconds * 1000),
        })
      }
      throw err
    } finally {
      metrics.operationSeconds.observe({ op }, (performance.now() - started) / 1000)
    }
  }
  const wrapped: ObjectStore = {
    driver: store.driver,
    put: (b, k, body, meta) => timed('put', b, () => store.put(b, k, body, meta)),
    get: (b, k, o) => timed('get', b, () => store.get(b, k, o)),
    head: (b, k) => timed('head', b, () => store.head(b, k)),
    deleteObject: (b, k) => timed('delete', b, () => store.deleteObject(b, k)),
    deleteKeys: (b, keys) => timed('delete', b, () => store.deleteKeys(b, keys)),
    deletePrefix: (b, p) => timed('delete_prefix', b, () => store.deletePrefix(b, p)),
    list: (b, p, o) => timed('list', b, () => store.list(b, p, o)),
    presignPut: (b, k, o) => timed('presign_put', b, () => store.presignPut(b, k, o)),
    presignGet: (b, k, o) => timed('presign_get', b, () => store.presignGet(b, k, o)),
    check: (b) => timed('check', b, () => store.check(b)),
    createMultipart: (b, k, m) => timed('multipart_create', b, () => store.createMultipart(b, k, m)),
    uploadPart: (b, k, u, n, body, size) => timed('multipart_part', b, () => store.uploadPart(b, k, u, n, body, size)),
    completeMultipart: (b, k, u, n) => timed('multipart_complete', b, () => store.completeMultipart(b, k, u, n)),
    abortMultipart: (b, k, u) => timed('multipart_abort', b, () => store.abortMultipart(b, k, u)),
  }
  // The development stores answer their own signed URLs; keep that reachable through the wrapper.
  const signed = (store as { handleSigned?: (r: Request) => Promise<Response> }).handleSigned
  if (typeof signed === 'function') Object.assign(wrapped, { handleSigned: signed.bind(store) })
  return wrapped
}
