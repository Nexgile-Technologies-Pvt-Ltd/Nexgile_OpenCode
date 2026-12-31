import type { SourceConnectionStatus } from '../../../shared/types'

/**
 * What a source's place shows. `own_sign_in`: each person signs in to it with their own account (CTL-7), so whether it is connected is another answer for
 * each of them, and the source itself does not know it.
 */
export type ShownSourceStatus = SourceConnectionStatus | 'own_sign_in'

const KNOWN_STATUSES: ReadonlySet<string> = new Set<SourceConnectionStatus>([
  'connected', 'needs_auth', 'failed', 'untested', 'local_disabled',
])

/**
 * `source_test` (session-tools-core) persists its own vocabulary — 'connected' | 'disconnected' |
 * 'error' | 'unknown' — into the same `connectionStatus` field. Without mapping, a source whose
 * test failed looked healthy in the sources list (no status entry for 'error') while its detail
 * page showed it broken. Map those values onto the app's states so every surface agrees.
 */
export function normalizeStoredStatus(stored: string): SourceConnectionStatus {
  if (KNOWN_STATUSES.has(stored)) return stored as SourceConnectionStatus
  if (stored === 'error' || stored === 'disconnected') return 'failed'
  return 'untested'
}

/**
 * Derive connection status from source config
 * This is a convenience function to determine status from existing fields
 *
 * @param source - The source config
 * @param localMcpEnabled - Whether local MCP servers are enabled (default: true)
 */
export function deriveConnectionStatus(source: {
  config: {
    isAuthenticated?: boolean
    connectionStatus?: SourceConnectionStatus
    type?: string
    mcp?: { authType?: string; transport?: string }
    api?: { authType?: string }
  }
  ownSignIn?: { mode: 'own' | 'both' }
}, localMcpEnabled = true): ShownSourceStatus {
  // Check if this is a stdio source and local MCP is disabled
  const mcp = source.config.mcp
  if (mcp?.transport === 'stdio' && !localMcpEnabled) {
    return 'local_disabled'
  }

  // Where the workspace has a sign-in as well (`both`), its state is that one's
  if (source.ownSignIn?.mode === 'own') return 'own_sign_in'

  // If explicit status is set, use it — in the app's vocabulary (see normalizeStoredStatus)
  if (source.config.connectionStatus) {
    return normalizeStoredStatus(source.config.connectionStatus)
  }

  // Derive from auth state
  const api = source.config.api
  const authType = mcp?.authType ?? api?.authType
  const isAuthenticated = authType === 'none' || authType === undefined
    ? true
    : source.config['isAuthenticated'] === true

  // No stored status: local and no-auth sources count as connected
  return isAuthenticated ? 'connected' : 'needs_auth'
}

/**
 * The state a source's page shows after it asked the server for its tools. A server nobody tested yet counts as
 * connected; one that just did not answer does not, or the page would say "Connected" above "Failed to load tools".
 */
export function statusAfterToolsRequest(status: ShownSourceStatus, serverFailed: boolean): ShownSourceStatus {
  return serverFailed && status === 'connected' ? 'failed' : status
}

type OfSignIns = { ownSignIn?: { id: string; mode: 'own' | 'both' } }

/** Whether a page that shows one of them has nothing to draw anew for the other. */
export function isSameSource<S extends OfSignIns & { config: object }>(a: S, b: S): boolean {
  return JSON.stringify([a.config, a.ownSignIn]) === JSON.stringify([b.config, b.ownSignIn])
}

/** The source with what the host says of whose sign-in is used there (CTL-7); null: the host says nothing. */
export function withWhoseSignIn<S extends OfSignIns>(source: S | null, mode: 'all' | 'own' | 'both' | null): S | null {
  if (!source || mode === null || mode === (source.ownSignIn?.mode ?? 'all')) return source
  return { ...source, ownSignIn: mode === 'all' ? undefined : { id: source.ownSignIn?.id ?? '', mode } }
}
