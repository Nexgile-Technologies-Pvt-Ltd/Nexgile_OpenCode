/** WEB-05 step 3: what the workspace page does with each close (host/connectors/close-codes.ts). */
import { describe, expect, test } from 'bun:test'
import { GATEWAY_CLOSE_CODES } from '@nexgile/platform-client'
import { ABNORMAL_CLOSE, CLOSE_HANDLING, closeVerdict, WORKSPACE_ACCESS_CLOSE_REASONS } from '../close-codes'

describe('CLOSE_HANDLING', () => {
  test('has exactly one row per key of the gateway’s close codes (a new code without a row fails here)', () => {
    const keys = Object.values(GATEWAY_CLOSE_CODES).map(entry => entry.key).sort()
    expect(Object.keys(CLOSE_HANDLING).sort()).toEqual(keys)
  })

  test('each gateway code is handled as the issue’s table says', () => {
    const byCode = Object.fromEntries(Object.keys(GATEWAY_CLOSE_CODES).map(code => [code, closeVerdict({ code: Number(code) }, true).handling]))
    expect(byCode).toEqual({
      4101: 'waking',
      4102: 'workspace_state',
      4103: 'reconnect_now',
      4104: 'protocol_error',
      4105: 'limited',
      4106: 'sign_in',
      4107: 'limited',
      4108: 'reconnect_quietly',
    })
  })
})

describe('closeVerdict', () => {
  test('a gateway code carries its key and code, whether or not the socket had opened', () => {
    expect(closeVerdict({ code: 4106 }, true)).toEqual({ handling: 'sign_in', key: 'session_ended', code: 4106 })
    expect(closeVerdict({ code: 4106 }, false)).toEqual({ handling: 'sign_in', key: 'session_ended', code: 4106 })
  })

  test('4106 for the person’s access to the workspace (PLT-08’s role re-check) asks the platform, not the sign-in', () => {
    expect(WORKSPACE_ACCESS_CLOSE_REASONS).toEqual(['role_changed', 'access_removed'])
    for (const reason of WORKSPACE_ACCESS_CLOSE_REASONS) {
      expect(closeVerdict({ code: 4106, reason }, true)).toEqual({ handling: 'workspace_access', key: 'session_ended', code: 4106 })
    }
    // Other reasons of 4106 end the session as before; the same words on another code change nothing
    expect(closeVerdict({ code: 4106, reason: 'session_revoked' }, true).handling).toBe('sign_in')
    expect(closeVerdict({ code: 4106, reason: 'org_suspended' }, true).handling).toBe('sign_in')
    expect(closeVerdict({ code: 4106, reason: 'Role_Changed' }, true).handling).toBe('sign_in')
    expect(closeVerdict({ code: 4108, reason: 'role_changed' }, true).handling).toBe('reconnect_quietly')
  })

  test('1006 before the socket opened is a refused upgrade: ask the platform', () => {
    expect(closeVerdict({ code: ABNORMAL_CLOSE }, false)).toEqual({ handling: 'ask_platform', key: null, code: 1006 })
  })

  test('1006 after the socket opened is a dropped network: the client’s own reconnect', () => {
    expect(closeVerdict({ code: ABNORMAL_CLOSE }, true)).toEqual({ handling: 'reconnect', key: null, code: 1006 })
  })

  test('no code at all: a refused upgrade before opening, a reconnect after', () => {
    expect(closeVerdict(undefined, false)).toEqual({ handling: 'ask_platform', key: null, code: null })
    expect(closeVerdict({}, false).handling).toBe('ask_platform')
    expect(closeVerdict({}, true).handling).toBe('reconnect')
  })

  test('after opening, codes of no gateway row (1000, 1011, the server’s 4001 to 4008, 4109) reconnect', () => {
    for (const code of [1000, 1001, 1011, 4001, 4008, 4100, 4109, 4999]) {
      expect(closeVerdict({ code }, true)).toEqual({ handling: 'reconnect', key: null, code })
    }
  })

  test('before opening, any code of no gateway row is a refusal (Bun’s client says 1002 where a browser says 1006)', () => {
    for (const code of [1002, 1000, 1011, 4001]) {
      expect(closeVerdict({ code }, false)).toEqual({ handling: 'ask_platform', key: null, code })
    }
  })

  test('a code that is not a finite number counts as none', () => {
    expect(closeVerdict({ code: Number.NaN }, false)).toEqual({ handling: 'ask_platform', key: null, code: null })
    expect(closeVerdict({ code: Number.POSITIVE_INFINITY }, true)).toEqual({ handling: 'reconnect', key: null, code: null })
  })
})
