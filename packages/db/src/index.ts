/**
 * @nexgile/db: the data layer of apps/platform-api (PostgreSQL 16 through Bun's SQL client).
 *
 * Only apps/platform-api uses it. Runners and clients never connect to the database directly. The test harness is
 * imported by path in tests: `@nexgile/db/src/testing.ts`.
 */
export { createDb, isSuperuserUrl, DEV_APP_ROLE, type CreateDbOptions, type DbEnv } from './connect.ts'
export { NEXGILE_MODEL, NOTIFY_CHANNEL, SYSTEM_TASKS, UNKNOWN_MODEL, type Db, type DbObserver, type FileReader, type ListenOptions, type ModelReader, type NotifyChannel, type OrgTx, type OrgTxOptions, type PrivateAreas, type SystemTask, type Tx, type TxOptions } from './db.ts'
export { addressProblem, type AddressSetting, checkAddresses, DatabaseAddressError, databasePlace } from './addresses.ts'
export { DbClosedError, DbDeadlockError, DbNewShapeError, DbPoolTimeoutError, DbStatementTimeoutError, DbUnavailableError, isBehindPooler, isConnectionError, isDbUnavailable, isRowGone, sqlState, takesNoChanges } from './errors.ts'
export { OUTAGE_MS, patiently, throughOutage, type OutageOptions } from './outage.ts'
export { asOneRequest } from './waited.ts'
export { asUpkeep, onlyReads } from './upkeep.ts'
export { checkMigrations, MIGRATIONS_DIR, readMigrationFiles, runMigrations, verifyMigrations, type MigrationCheck } from './migrate.ts'
export { backoffMs, createJobQueue, errorText, JOB_KIND, JOBS_SOON_CHANNEL, MAX_PAYLOAD_BYTES, scheduleKey, type ClaimedJob, type EnqueueInput, type JobQueue, type JobsRan, type Schedule } from './jobs.ts'
export { openTransaction } from './open.ts'
export { ownRolesOn, ownRolesSetting, useOwnRolesSwitch } from './own-roles.ts'
export { asPlatform, asReader, currentlyLeftOut, currentModel, currentPrivateArea, currentReader, currentRepositoryReader, forModel, forNobody, forRepositoriesOf, showRepositoriesOf, wholeProject, withEveryRepository, withoutFiles, withoutPrivateArea, withPrivateArea, type Reader, type RepositoryReader } from './reader.ts'
export { fixedWindow, PostgresRateLimitStore, type RateLimitResult } from './rate-limit-store.ts'
export { createAuditWriter, type AuditActorType, type AuditEventInput, type AuditOutcome, type AuditWriter } from './audit-writer.ts'
export { assertAppRole, UNSAFE_ROLE_MESSAGE, UnsafeDatabaseRoleError } from './roles.ts'
export { databasePassword, databaseUser, redactDatabaseUrl, sslMode } from './url.ts'
export { readVectorSupport, vectorIndexName, VECTOR_EXTENSION, VECTOR_GUIDE, VECTOR_LENGTHS, VECTOR_MIN_VERSION, vectorAdvice, type VectorState, type VectorSupport } from './vector.ts'
export { wholeJson, wholeText, wholeValue } from './whole-text.ts'
export type { FragmentTag, QueryResult, Row, SqlFragment, SqlTag } from './sql-tag.ts'
export type {
  SpecActivityRow,
  SpecActivitySource,
  SpecCollabAccess,
  SpecCollabTicketRow,
  SpecDocClientRow,
  SpecDocumentKindName,
  SpecDocumentRow,
  SpecDocumentSnapshotRow,
  SpecDocumentUpdateRow,
  SpecDocumentUpdateSource,
  SpecDocumentVersionKind,
  SpecDocumentVersionRow,
  SpecProjectMemberRow,
  SpecProjectRepositoryRow,
  SpecProjectKind,
  SpecProjectRow,
  SpecProjectVisibility,
  SpecRow,
  SpecsRoleName,
} from './schema/specs.ts'
