/**
 * Constants used across the SessionManager modules.
 *
 * Split out of SessionManager.ts (issue #90); SessionManager.ts re-exports the public names.
 */



/**
 * Feature flags for agent behavior
 */
export const AGENT_FLAGS = {
  /** Default modes enabled for new sessions */
  defaultModesEnabled: true,
} as const

export const MAX_ADMIN_REMEMBER_MINUTES = 60

export const MAX_ANNOTATIONS_PER_MESSAGE = 200

export const MAX_ANNOTATION_JSON_BYTES = 32 * 1024

// Window during which fs.watch metadata-revert events from our own atomic write
// are ignored, so the watcher does not roll back the in-memory mutation we
// just persisted. See onSessionMetadataChange.
export const METADATA_WRITE_GUARD_MS = 5000

/**
 * Text sent to the session when a plan is approved from outside the desktop
 * UI (e.g. Telegram button). Mirrors the English `plan.approved` i18n key
 * used by the desktop flow at `plan-approval-message.ts`. Not localized —
 * the agent reads this, not the end user.
 */
export const PLAN_APPROVAL_MESSAGE = 'Plan approved, please execute.'

export const PI_SDK_MESSAGE_ID_CACHE_LIMIT = 256

/** Longest chain of automation-created sessions that may trigger further automations (loop guard). */
export const MAX_AUTOMATION_CHAIN_DEPTH = 3

export const DEFAULT_TOKEN_USAGE = {
  inputTokens: 0, outputTokens: 0, totalTokens: 0,
  contextTokens: 0, costUsd: 0,
}

// Performance: Batch IPC delta events to reduce renderer load
export const DELTA_BATCH_INTERVAL_MS = 50

  // Flush batched deltas every 50ms

/**
 * How long the first turn of a session continued from another one (Coding mode switch) waits for
 * the earlier conversation's summary, which is generated in the background (a few seconds).
 */
export const HANDOFF_SUMMARY_WAIT_MS = 30_000
