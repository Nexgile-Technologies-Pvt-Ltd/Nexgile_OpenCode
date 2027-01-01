/**
 * Object storage (PLT-17): the store this service uses, from the configuration (`config.storage`, step 2).
 * - `s3`: the S3-compatible service (`s3-store.ts`);
 * - `gcs`: Google Cloud Storage with workload identity (`gcs-store.ts`, PLT-19);
 * - `azure-blob`: Azure Blob Storage with Entra Workload ID (`azure-blob-store.ts`, PLT-19);
 * - `fs`: files under OBJECT_STORAGE_FS_DIR, resolved from the folder platform-api runs in (`apps/platform-api`);
 * - `memory`: unit tests.
 * `fs` and `memory` sign URLs to the development route of `baseUrl` (PLATFORM_PUBLIC_URL); the config refuses both
 * outside development and test.
 */
import { resolve } from 'node:path'
import type { StorageConfig } from '../../config.ts'
import { AzureCredentialError, createAzureBlobStore, workloadIdentityCredentials, type AzureCredentials } from './azure-blob-store.ts'
import { createGcsStore, metadataCredentials } from './gcs-store.ts'
import { createFsStore, createMemoryStore } from './local-stores.ts'
import type { ReadinessRegistry } from '../health/readiness.ts'
import { ObjectStoreUnavailableError, type ObjectStore } from './object-store.ts'
import { createS3Store } from './s3-store.ts'

export type { BucketName, ObjectHead, ObjectStore, PutResult } from './object-store.ts'
export { ObjectStoreUnavailableError } from './object-store.ts'

export function createObjectStore(config: StorageConfig, options: { baseUrl: string; now?: () => number; cwd?: string }): ObjectStore {
  switch (config.driver) {
    case 's3':
      return createS3Store({
        endpoint: config.endpoint,
        publicEndpoint: config.publicEndpoint,
        region: config.region,
        buckets: config.buckets,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        forcePathStyle: config.forcePathStyle,
      })
    case 'gcs':
      return createGcsStore({
        endpoint: config.endpoint,
        publicEndpoint: config.publicEndpoint,
        buckets: config.buckets,
        credentials: gcsCredentials(config),
      })
    case 'azure-blob':
      return createAzureBlobStore({
        account: config.azure?.account ?? '',
        endpoint: config.endpoint,
        publicEndpoint: config.publicEndpoint,
        buckets: config.buckets,
        credentials: azureCredentials(config),
      })
    case 'fs':
      return createFsStore(resolve(options.cwd ?? process.cwd(), config.fsDir), { baseUrl: options.baseUrl, ...(options.now ? { now: options.now } : {}) })
    case 'memory':
      return createMemoryStore({ baseUrl: options.baseUrl, ...(options.now ? { now: options.now } : {}) })
  }
}

/** The `gcs` driver's credentials: the metadata server (GCE_METADATA_HOST, else metadata.google.internal) and IAM `signBlob`. */
export function gcsCredentials(config: StorageConfig) {
  return metadataCredentials({
    ...(config.gcs.metadataHost ? { metadataOrigin: `http://${config.gcs.metadataHost}` } : {}),
    ...(config.gcs.iamEndpoint ? { iamEndpoint: config.gcs.iamEndpoint } : {}),
    serviceAccount: config.gcs.serviceAccount,
  })
}

/** The `azure-blob` driver's credentials: AKS workload identity's federated token, exchanged at Entra. */
export function azureCredentials(config: StorageConfig): AzureCredentials {
  const a = config.azure
  if (!a) return { token: () => Promise.reject(new AzureCredentialError('not_configured')) }
  return workloadIdentityCredentials({ tenantId: a.tenantId, clientId: a.clientId, federatedTokenFile: a.federatedTokenFile, authorityHost: a.authorityHost })
}

/**
 * OPS-06's replica of the `objects` bucket (OBJECT_STORAGE_REPLICA_*), where deletions are repeated (steps 3 and 12);
 * null when it is not set (development, test) or the driver is not `s3`. Only its `objects` role is used.
 */
export function createReplicaStore(config: StorageConfig): ObjectStore | null {
  if (!config.replica || config.driver !== 's3') return null
  return createS3Store({
    endpoint: config.replica.endpoint ?? config.endpoint,
    publicEndpoint: null,
    region: config.replica.region,
    buckets: { objects: config.replica.bucket, exports: config.replica.bucket },
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    forcePathStyle: config.forcePathStyle,
  })
}

/** Problems with both buckets (startup and the readiness check); none when both answer. `isAway`: the store has trouble of its own, and nothing here is set wrong. */
export async function storageState(store: ObjectStore): Promise<{ problems: string[]; isAway: boolean }> {
  const bad = (await Promise.all((['objects', 'exports'] as const).map((b) => store.check(b)))).flatMap((r) => (r.ok ? [] : [r]))
  return { problems: bad.map((r) => r.problem), isAway: bad.length > 0 && bad.every((r) => r.isAway === true) }
}

export const storageProblems = async (store: ObjectStore): Promise<string[]> => (await storageState(store)).problems

/** Startup stops when a bucket does not answer (PLT-17 step 2): the problems name each bucket, never a credential. */
export class ObjectStorageUnusableError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Object storage is not usable: ${problems.join('; ')}. Check the OBJECT_STORAGE_* settings (docs/cloud/object-storage.md).`)
    this.name = 'ObjectStorageUnusableError'
  }
}

/**
 * A store that refuses every call (the default of `createDeps` outside development and test, like `notConnectedDb`):
 * the process builds the real one from `config.storage`.
 */
export function unavailableStore(reason = 'no object store is configured'): ObjectStore {
  const refuse = (op: string, bucket: 'objects' | 'exports' = 'objects') => Promise.reject(new ObjectStoreUnavailableError(op, bucket, reason))
  return {
    driver: 's3',
    put: (bucket) => refuse('put', bucket),
    get: (bucket) => refuse('get', bucket),
    head: (bucket) => refuse('head', bucket),
    deleteObject: (bucket) => refuse('delete', bucket),
    deleteKeys: (bucket) => refuse('delete', bucket),
    deletePrefix: (bucket) => refuse('delete_prefix', bucket),
    list: (bucket) => refuse('list', bucket),
    presignPut: (bucket) => refuse('presign_put', bucket),
    presignGet: (bucket) => refuse('presign_get', bucket),
    check: async (bucket) => ({ ok: false, problem: `the ${bucket} bucket is not reachable (${reason})` }),
    createMultipart: (bucket) => refuse('multipart_create', bucket),
    uploadPart: (bucket) => refuse('multipart_part', bucket),
    completeMultipart: (bucket) => refuse('multipart_complete', bucket),
    abortMultipart: (bucket) => refuse('multipart_abort', bucket),
  }
}

/**
 * GET /readyz `object_storage` (PLT-17 step 2): both buckets answer (the registry gives the check 2 s). Every instance has the same store, so one that
 * reached it before stays in rotation while it is away: people read and write their chats, and only what needs a file says that it cannot (LST-4).
 */
export function registerObjectStorageReadiness(readiness: ReadinessRegistry, store: ObjectStore): void {
  readiness.register({
    name: 'object_storage',
    isSharedByAll: true,
    async check() {
      const problems = await storageProblems(store)
      if (problems.length > 0) throw new ObjectStorageUnusableError(problems)
    },
  })
}
