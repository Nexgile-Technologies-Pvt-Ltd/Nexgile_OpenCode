/**
 * Runner credentials without a database (PLT-15 step 1): token format, hashing, and the order of the refusal reasons
 * (expiry, single use, refresh overlap, a stopped instance). runner-control.integration.ts covers the stored rows.
 */
import { describe, expect, test } from 'bun:test'
import { RUNNER_AUTH_REFUSALS } from '@nexgile/platform-client/internal'
import {
  BOOTSTRAP_TTL_MS,
  credentialProblem,
  hashRunnerToken,
  newRunnerToken,
  REFRESH_OVERLAP_MS,
  runnerTokenKind,
  SESSION_TTL_MS,
  TOKEN_PREFIX,
  type CredentialRow,
} from './credentials.ts'

const T0 = new Date('2026-11-29T10:00:00.000Z')
const at = (ms: number) => new Date(T0.getTime() + ms)

function row(over: Partial<CredentialRow> = {}): CredentialRow {
  return {
    id: '0193a000-0000-7000-8000-000000000001',
    orgId: '0193a000-0000-7000-8000-000000000002',
    workspaceId: '0193a000-0000-7000-8000-000000000003',
    homeWorkspaceId: '0193a000-0000-7000-8000-000000000003',
    runnerInstanceId: '0193a000-0000-7000-8000-000000000004',
    kind: 'bootstrap',
    expiresAt: at(BOOTSTRAP_TTL_MS),
    usedAt: null,
    revokedAt: null,
    instanceStoppedAt: null,
    ownMachineId: null,
    ...over,
  }
}

describe('runner tokens', () => {
  test('nrb_ and nrs_ followed by 43 base64url characters (32 random bytes), never the same twice', () => {
    const seen = new Set<string>()
    for (let i = 0; i < 200; i++) {
      const b = newRunnerToken('bootstrap')
      const s = newRunnerToken('session')
      expect(b).toMatch(/^nrb_[A-Za-z0-9_-]{43}$/)
      expect(s).toMatch(/^nrs_[A-Za-z0-9_-]{43}$/)
      expect(Buffer.from(b.slice(4), 'base64url')).toHaveLength(32)
      seen.add(b).add(s)
    }
    expect(seen.size).toBe(400)
    expect(TOKEN_PREFIX).toEqual({ bootstrap: 'nrb_', session: 'nrs_' })
  })

  test('runnerTokenKind reads the prefix of a well-formed token only', () => {
    expect(runnerTokenKind(newRunnerToken('bootstrap'))).toBe('bootstrap')
    expect(runnerTokenKind(newRunnerToken('session'))).toBe('session')
    const good = newRunnerToken('session')
    for (const bad of [
      '',
      'nrs_',
      good.slice(0, -1),
      `${good}A`,
      `nrx_${good.slice(4)}`,
      `NRS_${good.slice(4)}`,
      `${good.slice(0, 10)}+${good.slice(11)}`,
      `${good.slice(0, 10)}=${good.slice(11)}`,
      ` ${good}`,
      `${good}\n`,
      `Bearer ${good}`,
      'nps_0123456789012345678901234567890123456789012',
    ]) {
      expect([bad, runnerTokenKind(bad)]).toEqual([bad, null])
    }
  })

  test('the stored hash is SHA-256 of the token: 32 bytes, stable, and different for one changed character', () => {
    const t = newRunnerToken('bootstrap')
    const h = hashRunnerToken(t)
    expect(h).toBeInstanceOf(Uint8Array)
    expect(h).toHaveLength(32)
    expect(Buffer.from(hashRunnerToken(t)).equals(Buffer.from(h))).toBe(true)
    const other = `${t.slice(0, -1)}${t.endsWith('A') ? 'B' : 'A'}`
    expect(Buffer.from(hashRunnerToken(other)).equals(Buffer.from(h))).toBe(false)
    expect(Buffer.from(h).toString('hex')).toBe(new Bun.CryptoHasher('sha256').update(t).digest('hex'))
    // The hash never contains the token.
    expect(Buffer.from(h).toString('latin1')).not.toContain(t.slice(4, 12))
  })

  test('lifetimes: bootstrap 10 minutes, session 24 hours, refresh overlap 60 s', () => {
    expect([BOOTSTRAP_TTL_MS, SESSION_TTL_MS, REFRESH_OVERLAP_MS]).toEqual([600_000, 86_400_000, 60_000])
  })
})

describe('credentialProblem', () => {
  test('a fresh bootstrap credential is usable until the last millisecond of its 10 minutes', () => {
    expect(credentialProblem(row(), 'bootstrap', T0)).toBeNull()
    expect(credentialProblem(row(), 'bootstrap', at(BOOTSTRAP_TTL_MS - 1))).toBeNull()
    expect(credentialProblem(row(), 'bootstrap', at(BOOTSTRAP_TTL_MS))).toBe('token_expired')
    expect(credentialProblem(row(), 'bootstrap', at(BOOTSTRAP_TTL_MS + 1))).toBe('token_expired')
  })

  test('single use: a spent bootstrap token is token_used, even before it expires', () => {
    expect(credentialProblem(row({ usedAt: at(1000) }), 'bootstrap', at(2000))).toBe('token_used')
    // token_used wins over expiry: the runner learns its token was spent, not merely late.
    expect(credentialProblem(row({ usedAt: at(1000) }), 'bootstrap', at(BOOTSTRAP_TTL_MS + 5000))).toBe('token_used')
  })

  test('no row, or a token of the other kind, is token_invalid (a bootstrap token cannot heartbeat, a session token cannot register)', () => {
    expect(credentialProblem(null, 'bootstrap', T0)).toBe('token_invalid')
    expect(credentialProblem(null, 'session', T0)).toBe('token_invalid')
    expect(credentialProblem(row(), 'session', T0)).toBe('token_invalid')
    expect(credentialProblem(row({ kind: 'session', expiresAt: at(SESSION_TTL_MS) }), 'bootstrap', T0)).toBe('token_invalid')
  })

  test('a stopped instance comes before every other reason', () => {
    const stopped = { instanceStoppedAt: at(5000) }
    expect(credentialProblem(row(stopped), 'bootstrap', at(6000))).toBe('instance_stopped')
    expect(credentialProblem(row({ ...stopped, usedAt: at(1000), revokedAt: at(5000) }), 'bootstrap', at(BOOTSTRAP_TTL_MS * 2))).toBe('instance_stopped')
    expect(credentialProblem(row({ ...stopped, kind: 'session', expiresAt: at(SESSION_TTL_MS) }), 'session', at(6000))).toBe('instance_stopped')
  })

  test('refresh overlap: a session revoked at now + 60 s works until then, and token_revoked from that moment', () => {
    const refreshedAt = 3_600_000
    const s = row({ kind: 'session', expiresAt: at(SESSION_TTL_MS), revokedAt: at(refreshedAt + REFRESH_OVERLAP_MS) })
    expect(credentialProblem(s, 'session', at(refreshedAt))).toBeNull()
    expect(credentialProblem(s, 'session', at(refreshedAt + REFRESH_OVERLAP_MS - 1))).toBeNull()
    expect(credentialProblem(s, 'session', at(refreshedAt + REFRESH_OVERLAP_MS))).toBe('token_revoked')
    // Revoked and expired at once: revoked is named.
    expect(credentialProblem(s, 'session', at(SESSION_TTL_MS + 1))).toBe('token_revoked')
  })

  test('a session token expires after 24 hours', () => {
    const s = row({ kind: 'session', expiresAt: at(SESSION_TTL_MS) })
    expect(credentialProblem(s, 'session', at(SESSION_TTL_MS - 1))).toBeNull()
    expect(credentialProblem(s, 'session', at(SESSION_TTL_MS))).toBe('token_expired')
  })

  test('every reason it returns is one of RUNNER_AUTH_REFUSALS', () => {
    const reasons = new Set<string>()
    for (const kind of ['bootstrap', 'session'] as const) {
      for (const want of ['bootstrap', 'session'] as const) {
        for (const usedAt of [null, at(1)]) {
          for (const revokedAt of [null, at(2), at(SESSION_TTL_MS * 2)]) {
            for (const instanceStoppedAt of [null, at(3)]) {
              for (const now of [T0, at(BOOTSTRAP_TTL_MS + 1), at(SESSION_TTL_MS + 1)]) {
                const p = credentialProblem(row({ kind, usedAt, revokedAt, instanceStoppedAt, expiresAt: at(kind === 'bootstrap' ? BOOTSTRAP_TTL_MS : SESSION_TTL_MS) }), want, now)
                if (p) reasons.add(p)
              }
            }
          }
        }
      }
    }
    expect([...reasons].sort()).toEqual([...RUNNER_AUTH_REFUSALS].sort())
  })
})
