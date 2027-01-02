import { describe, expect, it } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n/setupI18n'

// Bootstrap i18next with bundled English resources before importing the
// component-under-test so its top-level i18n.t() calls return real strings.
setupI18n()

import { RESTING_CLOSE_REASON } from '@nexgile/shared/protocol'
import {
  GATEWAY_CLOSE,
  getTransportBannerCopy,
  isConnectionGone,
  shouldShowTransportConnectionBanner,
} from '../TransportConnectionBanner'
import type { TransportConnectionState } from '../../../../shared/types'

function state(overrides: Partial<TransportConnectionState>): TransportConnectionState {
  return {
    mode: 'remote',
    status: 'connected',
    url: 'ws://example.com:9000',
    attempt: 0,
    updatedAt: Date.now(),
    ...overrides,
  }
}

describe('shouldShowTransportConnectionBanner', () => {
  it('is hidden for null state', () => {
    expect(shouldShowTransportConnectionBanner(null)).toBe(false)
  })

  it('is hidden when mode is local', () => {
    expect(shouldShowTransportConnectionBanner(state({ mode: 'local', status: 'failed' }))).toBe(false)
  })

  it('is hidden when remote connection is healthy', () => {
    expect(shouldShowTransportConnectionBanner(state({ status: 'connected' }))).toBe(false)
  })

  it('is shown when remote connection is reconnecting', () => {
    expect(shouldShowTransportConnectionBanner(state({ status: 'reconnecting' }))).toBe(true)
  })

  it('is shown when remote connection failed', () => {
    expect(shouldShowTransportConnectionBanner(state({ status: 'failed' }))).toBe(true)
  })

  it('says nothing of a connection that the page let rest itself, until it does not come back', () => {
    const resting = state({ status: 'reconnecting', lastClose: { code: 1006, reason: RESTING_CLOSE_REASON, wasClean: false } })
    expect(shouldShowTransportConnectionBanner(resting)).toBe(false)
    expect(shouldShowTransportConnectionBanner({ ...resting, status: 'connecting' })).toBe(false)
    expect(isConnectionGone(resting)).toBe(true)
    expect(shouldShowTransportConnectionBanner({ ...resting, status: 'failed', lastError: { kind: 'timeout', message: 'Connection timeout after 10000ms' } })).toBe(true)
  })
})

describe('getTransportBannerCopy', () => {
  it('maps auth failures to token guidance', () => {
    const copy = getTransportBannerCopy(state({
      status: 'failed',
      lastError: { kind: 'auth', message: 'Invalid token', code: 'AUTH_FAILED' },
    }))

    expect(copy.title).toContain('Cannot connect')
    expect(copy.description).toContain('NEXGILE_SERVER_TOKEN')
    expect(copy.showRetry).toBe(true)
    expect(copy.tone).toBe('error')
  })

  it('maps reconnecting state to warning with attempt info', () => {
    const copy = getTransportBannerCopy(state({
      status: 'reconnecting',
      attempt: 3,
      nextRetryInMs: 2000,
      lastError: { kind: 'network', message: 'Connection lost' },
    }))

    expect(copy.title).toContain('Reconnecting')
    expect(copy.description).toContain('attempt 3')
    expect(copy.description).toContain('2000ms')
    expect(copy.tone).toBe('warning')
  })
})

// HND-05 (#470): a cloud workspace opened from the desktop words the runner gateway's closes for the person
describe('getTransportBannerCopy for a cloud workspace', () => {
  const cloud = (overrides: Partial<TransportConnectionState>) => getTransportBannerCopy(state(overrides), { cloud: true })

  it('says the workspace is starting on 4101, with Retry', () => {
    const copy = cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.starting, reason: 'workspace_starting' } })
    expect(copy.title).toBe('Starting your workspace')
    expect(copy.showRetry).toBe(true)
    expect(copy.signIn).toBeUndefined()
  })

  it('says that the person is offline, without Retry, until the page connects again', () => {
    const lastClose = { code: 1006, reason: 'offline' }
    const copy = cloud({ status: 'reconnecting', lastClose })
    expect(copy.title).toBe('You are offline')
    expect(copy.description).toContain('as soon as your network is back')
    expect(copy.showRetry).toBe(false)
    expect(cloud({ status: 'connecting', lastClose }).title).toBe('Connecting to the cloud workspace')
    expect(cloud({ status: 'reconnecting', lastClose: { code: 1006, reason: '' } }).title).toBe('Reconnecting to the cloud workspace')
  })

  it('says the workspace is unavailable on 4102', () => {
    const copy = cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.unavailable, reason: 'workspace_unavailable' } })
    expect(copy.title).toBe('Workspace unavailable')
    expect(copy.tone).toBe('error')
  })

  it("says that the machine is away when the workspace is on a customer's machine without a connection", () => {
    const copy = cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.unavailable, reason: 'workspace_machine_away' } })
    expect(copy.title).toBe('The machine of this workspace is away')
    expect(copy.description).toContain('connects again by itself')
    expect(copy).toMatchObject({ showRetry: true, tone: 'warning' })
    expect(cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.unavailable, reason: 'workspace_machine' } }).title).toBe('Workspace unavailable')
  })

  it('asks to wait on 4105', () => {
    expect(cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.rateLimited, reason: 'rate_limited' } }).title).toBe('Too many connections')
  })

  it('offers Sign in when the gateway ended the session for the sign-in (4106 grant_revoked)', () => {
    const copy = cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.sessionEnded, reason: 'grant_revoked' } })
    expect(copy.title).toBe('Sign in to Nexgile Cloud again')
    expect(copy.signIn).toBe(true)
    expect(copy.showRetry).toBe(false)
  })

  it('says access ended, not sign in, when 4106 is about the workspace (access_removed, role_changed)', () => {
    for (const reason of ['access_removed', 'role_changed']) {
      const copy = cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.sessionEnded, reason } })
      expect(copy.title).toBe('You no longer have access to this workspace')
      expect(copy.signIn).toBeUndefined()
    }
  })

  it('only reconnects after 4106 token_expired: the next connect gets a fresh token by itself', () => {
    const copy = cloud({ status: 'reconnecting', lastClose: { code: GATEWAY_CLOSE.sessionEnded, reason: 'token_expired' } })
    expect(copy.title).toBe('Reconnecting to the cloud workspace')
    expect(copy.signIn).toBeUndefined()
  })

  it('offers Sign in when no gateway token could be had, with the main process message', () => {
    const copy = cloud({ status: 'failed', lastError: { kind: 'auth', message: 'Sign in to Nexgile Cloud first.', code: 'TOKEN_UNAVAILABLE' } })
    expect(copy.title).toBe('Sign in to Nexgile Cloud again')
    expect(copy.description).toBe('Sign in to Nexgile Cloud first.')
    expect(copy.signIn).toBe(true)
  })

  it('only reconnects while the cloud cannot be reached for a token: nobody has to sign in (#2305)', () => {
    for (const status of ['failed', 'reconnecting'] as const) {
      const copy = cloud({ status, lastError: { kind: 'network', message: 'WebSocket error during connection setup: Could not reach Nexgile Cloud at https://cloud.test.', code: 'WS_ERROR' } })
      expect(copy.signIn).toBeUndefined()
      expect(`${copy.title} ${copy.description}`).not.toMatch(/sign in|cloud\.test/i)
    }
  })

  it('never names a server address, a token variable or "remote"', () => {
    const states: Partial<TransportConnectionState>[] = [
      { status: 'connecting' },
      { status: 'reconnecting', lastError: { kind: 'network', message: 'Connection lost' } },
      { status: 'failed', lastError: { kind: 'auth', message: 'Invalid token', code: 'AUTH_FAILED' } },
      ...[4101, 4102, 4103, 4105, 4106, 4107, 4108].map((code) => ({ status: 'reconnecting' as const, lastClose: { code, reason: '' } })),
    ]
    for (const s of states) {
      const copy = cloud(s)
      const text = `${copy.title} ${copy.description}`
      expect(text).not.toContain('example.com')
      expect(text).not.toContain('NEXGILE_SERVER_TOKEN')
      expect(text.toLowerCase()).not.toContain('remote')
    }
  })
})
