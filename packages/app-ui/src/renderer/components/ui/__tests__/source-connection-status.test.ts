import { describe, it, expect } from 'bun:test'
import { deriveConnectionStatus, normalizeStoredStatus, statusAfterToolsRequest } from '../source-connection-status'
import type { SourceConnectionStatus } from '../../../../shared/types'

const withStatus = (connectionStatus: string) =>
  ({ config: { type: 'mcp', mcp: { authType: 'none' }, connectionStatus: connectionStatus as SourceConnectionStatus } })

describe('normalizeStoredStatus', () => {
  it('keeps the app statuses', () => {
    for (const s of ['connected', 'needs_auth', 'failed', 'untested', 'local_disabled']) {
      expect(normalizeStoredStatus(s)).toBe(s as SourceConnectionStatus)
    }
  })

  it("maps source_test's vocabulary onto the app's", () => {
    expect(normalizeStoredStatus('error')).toBe('failed')
    expect(normalizeStoredStatus('disconnected')).toBe('failed')
    expect(normalizeStoredStatus('unknown')).toBe('untested')
    expect(normalizeStoredStatus('something-new')).toBe('untested')
  })
})

describe('deriveConnectionStatus', () => {
  it('reports a failed source_test as failed, not healthy', () => {
    expect(deriveConnectionStatus(withStatus('error'))).toBe('failed')
  })

  it('still derives from auth when nothing was stored', () => {
    expect(deriveConnectionStatus({ config: { type: 'api', api: { authType: 'bearer' }, isAuthenticated: false } })).toBe('needs_auth')
    expect(deriveConnectionStatus({ config: { type: 'mcp', mcp: { authType: 'none' } } })).toBe('connected')
  })

  it('reports disabled local MCP servers before any stored status', () => {
    expect(deriveConnectionStatus({ config: { type: 'mcp', mcp: { transport: 'stdio' }, connectionStatus: 'connected' } }, false)).toBe('local_disabled')
  })
})

describe('a source that each person signs in to themselves', () => {
  it('has no state of its own, whatever was stored of the one sign-in before', () => {
    const own = { ownSignIn: { mode: 'own' as const } }
    for (const stored of ['connected', 'needs_auth', 'failed', 'untested', 'error']) expect(deriveConnectionStatus({ ...withStatus(stored), ...own })).toBe('own_sign_in')
    expect(deriveConnectionStatus({ config: { mcp: { transport: 'stdio' } }, ...own }, false)).toBe('local_disabled')
    expect(statusAfterToolsRequest('own_sign_in', true)).toBe('own_sign_in')
  })

  it('with the one of the workspace as well, it is in the state of that one', () => {
    for (const stored of ['connected', 'needs_auth'] as const) expect(deriveConnectionStatus({ ...withStatus(stored), ownSignIn: { mode: 'both' } })).toBe(stored)
  })
})

describe('statusAfterToolsRequest', () => {
  it('does not call a server connected that did not give its tools', () => {
    const untestedServer = deriveConnectionStatus({ config: { type: 'mcp', mcp: { transport: 'stdio' } } })
    expect(untestedServer).toBe('connected')
    expect(statusAfterToolsRequest(untestedServer, true)).toBe('failed')
    expect(statusAfterToolsRequest(untestedServer, false)).toBe('connected')
  })

  it('keeps what is known better: a sign-in that is missing, a server that is switched off', () => {
    for (const status of ['needs_auth', 'untested', 'local_disabled'] as const) expect(statusAfterToolsRequest(status, true)).toBe(status)
  })
})
