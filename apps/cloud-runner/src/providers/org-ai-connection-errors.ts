/**
 * WEB-17: a chat on one of the organisation's shared AI connections failed with an error about the connection (the
 * key, the account, the model, reaching the provider), so the organisation's admins see it on their AI page as the last
 * error reported by a workspace (docs/cloud/organisation-ai.md, "When a shared connection fails").
 *
 * The runner's session event sink hands every session event to {@link connectionErrorReporter}. For a `typed_error`
 * whose code is one of `AI_CONNECTION_ERROR_CODES`, on a session whose connection (or, without one, the workspace's
 * default) is an `org-` one, it sends `runner.warning` `org_ai_connection_error` with the connection's slug, the code
 * and the AI settings version applied, through the events outbox. Never the error's text, which can quote the
 * provider's answer. The person in the chat sees the error as before.
 *
 * At most one warning per connection and code every {@link CONNECTION_ERROR_REPORT_GAP_MS} (a key the provider refuses
 * fails every chat), and none before the organisation's settings were ever applied. `provider_error` is the engine's
 * general code (a chat's title, made beside the first turn, reports a refused key with it): it is not sent while a more
 * precise code for the same connection was sent within that time, so the admin's last error stays the precise one.
 * Log event: `org_ai_settings.connection_error` (`slug`, `code`, `sent`).
 */
import { randomUUID } from 'node:crypto'
import { AI_CONNECTION_ERROR_CODES } from '@nexgile/platform-client/schemas/ai-settings'
import { AI_CONNECTION_ERROR_WARNING, OrgConnectionWorkspaceSlug } from '@nexgile/platform-client/internal'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { logEvent } from '../log.ts'

/** Each connection and code is reported at most once in this time. */
export const CONNECTION_ERROR_REPORT_GAP_MS = 10 * 60_000

/** The general code, held back while a precise one was sent for the connection. */
const GENERAL_CODE = 'provider_error'

const REPORTED_CODES: ReadonlySet<string> = new Set(AI_CONNECTION_ERROR_CODES)

export interface ConnectionErrorReporterDeps {
  /** The connection a session uses; undefined when it uses the workspace's default. */
  connectionOf: (sessionId: string) => string | undefined
  /** The workspace's default connection. */
  defaultConnection: () => string | null
  /** The organisation AI settings version applied (null before the first). */
  settingsVersion: () => number | null
  emit: (events: RunnerEventEntry[]) => void
  now?: () => number
}

/** A session event as the engine sends it to the runner's sink (only the fields read here). */
export interface SessionEventLike {
  type?: unknown
  sessionId?: unknown
  error?: unknown
}

export function connectionErrorReporter(deps: ConnectionErrorReporterDeps): (event: SessionEventLike) => void {
  const now = deps.now ?? Date.now
  const lastSent = new Map<string, number>()
  /** When a code other than the general one was last sent, by connection. */
  const lastPrecise = new Map<string, number>()
  return (event) => {
    if (event?.type !== 'typed_error' || typeof event.sessionId !== 'string') return
    const code = event.error && typeof event.error === 'object' ? (event.error as { code?: unknown }).code : undefined
    if (typeof code !== 'string' || !REPORTED_CODES.has(code)) return
    let slug: string | null | undefined
    try {
      slug = deps.connectionOf(event.sessionId) ?? deps.defaultConnection()
    } catch {
      return
    }
    if (!slug || !OrgConnectionWorkspaceSlug.safeParse(slug).success) return
    const settingsVersion = deps.settingsVersion()
    if (settingsVersion === null) return
    const key = `${slug}\u0000${code}`
    const at = now()
    const before = code === GENERAL_CODE ? Math.max(lastSent.get(key) ?? -Infinity, lastPrecise.get(slug) ?? -Infinity) : lastSent.get(key)
    if (before !== undefined && at - before < CONNECTION_ERROR_REPORT_GAP_MS) {
      logEvent('org_ai_settings.connection_error', { slug, code, sent: false })
      return
    }
    lastSent.set(key, at)
    if (code !== GENERAL_CODE) lastPrecise.set(slug, at)
    deps.emit([{ id: randomUUID(), type: 'runner.warning', at: new Date(at).toISOString(), data: { code: AI_CONNECTION_ERROR_WARNING, connectionSlug: slug, errorCode: code, settingsVersion } }])
    logEvent('org_ai_settings.connection_error', { slug, code, sent: true })
  }
}
