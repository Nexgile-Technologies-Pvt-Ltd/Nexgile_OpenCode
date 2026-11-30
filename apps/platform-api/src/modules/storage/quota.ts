/**
 * The storage quota (PLT-17 step 8). `StorageQuotaPolicy` decides whether an organisation may add bytes; PLT-11
 * replaces the default (one limit for every organisation, `PLATFORM_DEFAULT_STORAGE_BYTES_MAX`) with its plan limit
 * on `storage.bytes.max` by passing its own policy to the service.
 *
 * The default locks the organisation's `storage_usage` row (`select … for update`), counts the `pending`, `verifying`
 * and `ready` objects of the classes that count, and compares. The lock is held until the upload's row is inserted,
 * so two uploads at the same moment cannot both take the last bytes. `storage_usage.bytes` changes in the same
 * transaction as each state change of a counted object (`adjustUsage`).
 */
import type { OrgTx } from '@nexgile/db'
import { ApiError } from '../../http/errors.ts'
import { OBJECT_CLASSES, type ObjectClassRegistry, type ObjectState } from './classes.ts'

export const QUOTA_LIMIT_KEY = 'storage.bytes.max'

/** The states whose bytes count: everything that is or may become a stored object. */
export const COUNTED_STATES: readonly ObjectState[] = ['pending', 'verifying', 'ready']

export interface QuotaCheck {
  allowed: boolean
  /** Null: no limit. */
  limit: number | null
  /** Bytes the organisation has now, before the addition. */
  used: number
}

export interface StorageQuotaPolicy {
  /** Whether `addingBytes` more fit; holds the organisation's lock until the transaction ends. */
  check(tx: OrgTx, orgId: string, addingBytes: number): Promise<QuotaCheck>
  /** The organisation's limit, for the usage route (null: none). */
  limit(tx: OrgTx, orgId: string): Promise<number | null>
}

/** The classes whose objects count toward the quota. */
export function countingClasses(classes: ObjectClassRegistry = OBJECT_CLASSES): string[] {
  return Object.entries(classes)
    .filter(([, spec]) => spec.countsTowardQuota)
    .map(([name]) => name)
    .sort()
}

export function decideQuota(used: number, addingBytes: number, limit: number | null): QuotaCheck {
  return { allowed: limit === null || used + addingBytes <= limit, limit, used }
}

/** A Postgres array literal of names that are `a-z` and `_` only (Bun binds a JS array as comma text). */
export function namesLiteral(names: readonly string[]): string {
  for (const n of names) if (!/^[a-z_]{1,40}$/.test(n)) throw new TypeError(`storage: ${JSON.stringify(n)} is not a class or state name`)
  return `{${names.join(',')}}`
}

/** Bytes of the counted objects of an organisation (the default policy's count; `storage.usage` compares with it). */
export async function countedBytes(tx: OrgTx, orgId: string, classes: ObjectClassRegistry = OBJECT_CLASSES): Promise<number> {
  const counting = countingClasses(classes)
  if (counting.length === 0) return 0
  const rows = await tx.sql`
    select coalesce(sum(size_bytes), 0)::text as used from objects
    where org_id = ${orgId} and state = any(${namesLiteral(COUNTED_STATES)}::text[]) and class = any(${namesLiteral(counting)}::text[])`
  return Number(rows[0]?.used ?? 0)
}

/** Lock (creating it when missing) the organisation's `storage_usage` row until the transaction ends. */
export async function lockUsage(tx: OrgTx, orgId: string): Promise<void> {
  await tx.sql`insert into storage_usage (org_id) values (${orgId}) on conflict (org_id) do nothing`
  await tx.sql`select bytes from storage_usage where org_id = ${orgId} for update`
}

/** Add `delta` (negative to release) to the organisation's counted bytes, never below zero. */
export async function adjustUsage(tx: OrgTx, orgId: string, delta: number): Promise<void> {
  if (delta === 0) return
  await tx.sql`
    insert into storage_usage (org_id, bytes, updated_at) values (${orgId}, ${Math.max(0, delta)}, now())
    on conflict (org_id) do update set bytes = greatest(0, storage_usage.bytes + ${delta}), updated_at = now()`
}

/** The default policy: one limit for every organisation. */
export function defaultStorageQuota(opts: { limitBytes: number; classes?: ObjectClassRegistry }): StorageQuotaPolicy {
  return {
    async check(tx, orgId, addingBytes) {
      await lockUsage(tx, orgId)
      return decideQuota(await countedBytes(tx, orgId, opts.classes), addingBytes, opts.limitBytes)
    },
    async limit() {
      return opts.limitBytes
    },
  }
}

/** 402 `quota_exceeded` with the limit and what is used. */
export function quotaExceeded(check: QuotaCheck): ApiError {
  return new ApiError('quota_exceeded', undefined, {
    // the shape of every plan limit's refusal (PLT-11); stored bytes do not reset
    details: { limitKey: QUOTA_LIMIT_KEY, limit: check.limit, used: check.used, resetsAt: null },
  })
}
