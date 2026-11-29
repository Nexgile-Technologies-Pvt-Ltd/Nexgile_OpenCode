/**
 * PLT-15's runner events (`POST /internal/v1/runner/events`, step 2): the envelope a runner sends and the one
 * registry of event types, `RUNNER_EVENT_TYPES`, with the schema of each type's `data`. An issue that needs a
 * new type adds it here with its schema (PLT-15 step 2); RUN-05 started the file with its three repository
 * trust types before PLT-15's intake exists, and PLT-15 adds its launch types next to them.
 *
 * `data` is at most 8 KiB of JSON. Events carry names, paths, commits and counts, never message or tool
 * content. Browser-safe: zod only, no Node imports.
 */
import { z } from 'zod'

/** The most `data` may hold, as UTF-8 JSON. */
export const RUNNER_EVENT_DATA_MAX_BYTES = 8 * 1024
/** At most this many events per `events` call. */
export const RUNNER_EVENTS_PER_CALL = 100

const iso = z.iso.datetime({ offset: true })
/** A Git commit id: SHA-1 (40 hex) or SHA-256 (64 hex). */
const CommitSha = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/)
/** `owner/name` of a connected repository (PLT-15's `RunnerRepository.fullName`). */
const RepositoryName = z.string().min(1).max(200)
/** A checkout's path on the runner; left out when longer (PLT-10's audit `details.path` holds 200). */
const CheckoutPath = z.string().min(1).max(200)

/**
 * RUN-05: a person trusted a repository checkout at the commit they reviewed. Audit row `repository.trusted`
 * (PLT-10's `auditRunnerEventSink`); the event's `userId` is the person.
 */
export const RepositoryTrustedData = z.strictObject({
  repository: RepositoryName,
  path: CheckoutPath.optional(),
  /** Absent for a repository without a commit yet. */
  commitSha: CommitSha.optional(),
})

/**
 * RUN-05: a checkout lost its trust: a person took it back (`taken_back`, `userId` is the person), or the
 * trust list and the trust record disagreed at start (`record_mismatch`, no person). Audit row `repository.untrusted`.
 */
export const RepositoryUntrustedData = z.strictObject({
  repository: RepositoryName,
  path: CheckoutPath.optional(),
  reason: z.enum(['taken_back', 'record_mismatch']),
})

/** The most file names `repository.trust_files_changed` lists (`fileCount` counts them all). */
export const TRUST_FILES_CHANGED_MAX_FILES = 100

/**
 * RUN-05: files that trust loads (hooks, agents, steering, skills, context files, commands, modes) differ between
 * the trusted commit and the checkout's HEAD or its default branch after a fetch. Trust stays; PLT-12 may tell
 * the workspace's admins.
 */
export const RepositoryTrustFilesChangedData = z.strictObject({
  repository: RepositoryName,
  path: CheckoutPath.optional(),
  /** The commit that was trusted. */
  commitSha: CommitSha.optional(),
  files: z.array(z.string().min(1).max(512)).max(TRUST_FILES_CHANGED_MAX_FILES),
  fileCount: z.number().int().min(0),
  /** Fewer names than `fileCount` (the list was cut to fit). */
  truncated: z.boolean(),
})

/** Every event type and the schema of its `data`. */
export const RUNNER_EVENT_TYPES = {
  'repository.trusted': RepositoryTrustedData,
  'repository.untrusted': RepositoryUntrustedData,
  'repository.trust_files_changed': RepositoryTrustFilesChangedData,
} as const satisfies Record<string, z.ZodType>

export type RunnerEventType = keyof typeof RUNNER_EVENT_TYPES
export type RunnerEventData<T extends RunnerEventType> = z.infer<(typeof RUNNER_EVENT_TYPES)[T]>

/** One event as a runner sends it. `id` is the idempotency key (a repeated id is accepted and ignored). */
export const RunnerEvent = z.strictObject({
  id: z.uuid(),
  type: z.string().min(1).max(100),
  at: iso,
  sessionId: z.string().min(1).max(200).optional(),
  threadId: z.string().min(1).max(200).optional(),
  /** The person the event is about (`principal.sub`); the platform keeps it only for a member of the workspace. */
  userId: z.string().min(1).max(200).nullable().optional(),
  title: z.string().max(200).optional(),
  data: z.record(z.string(), z.unknown()),
})
export type RunnerEvent = z.infer<typeof RunnerEvent>

export const RunnerEventsRequest = z.strictObject({ events: z.array(RunnerEvent).min(1).max(RUNNER_EVENTS_PER_CALL) })

export const RunnerEventRejectReason = z.enum(['unknown_type', 'invalid_data', 'too_large'])
export type RunnerEventRejectReason = z.infer<typeof RunnerEventRejectReason>

export const RunnerEventsResponse = z.object({
  accepted: z.number().int().min(0),
  rejected: z.array(z.object({ id: z.string(), reason: RunnerEventRejectReason })),
})
export type RunnerEventsResponse = z.infer<typeof RunnerEventsResponse>

export function isRunnerEventType(type: string): type is RunnerEventType {
  return Object.prototype.hasOwnProperty.call(RUNNER_EVENT_TYPES, type)
}

/** The size of `data` as the platform counts it: UTF-8 bytes of its JSON. */
export function runnerEventDataBytes(data: unknown): number {
  return new TextEncoder().encode(JSON.stringify(data) ?? '').length
}

/** What the platform answers for one event (PLT-15 step 2): null when accepted, else the reason it is rejected. */
export function runnerEventRejection(event: unknown): RunnerEventRejectReason | null {
  const envelope = RunnerEvent.safeParse(event)
  if (!envelope.success) return 'invalid_data'
  const { type, data } = envelope.data
  if (!isRunnerEventType(type)) return 'unknown_type'
  if (runnerEventDataBytes(data) > RUNNER_EVENT_DATA_MAX_BYTES) return 'too_large'
  return RUNNER_EVENT_TYPES[type].safeParse(data).success ? null : 'invalid_data'
}
