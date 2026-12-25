/**
 * The Runtime's own database (RTM-1). Each file holds the functions of one group of tables; docs/agents/database.md describes the
 * tables. A function takes the transaction of an area first (`store.inArea`), so several can share one transaction. The
 * functions of `admin.ts` are over all areas.
 */
export { StoreError, type StoreProblem } from './errors.ts'
export type { AdminTx, AreaTx } from './internal.ts'
export { FolderObjects, S3Objects, sha256, type ObjectStore, type S3ObjectsOptions } from './objects.ts'
export { ACQUIRE_TIMEOUT_MS, assertAreaId, migrateStore, openStore, PROGRAM_ROLE, STORE_MIGRATIONS_DIR, type MigrateStoreOptions, type OpenStoreOptions, type Store } from './open.ts'
export { INLINE_BYTES, type Kept, type Owner } from './values.ts'
export { getArea, type AreaRow } from './areas.ts'
export * from './admin.ts'
export * from './attempts.ts'
export * from './case-keys.ts'
export * from './connections.ts'
export * from './entries.ts'
export * from './events.ts'
export * from './hidden-values.ts'
export * from './inbox.ts'
export * from './limits.ts'
export * from './observations.ts'
export * from './people.ts'
export * from './record-deletion.ts'
export * from './record-lists.ts'
export * from './releases.ts'
export * from './runs.ts'
export * from './stops.ts'
export * from './triggers.ts'
export * from './troubles.ts'
