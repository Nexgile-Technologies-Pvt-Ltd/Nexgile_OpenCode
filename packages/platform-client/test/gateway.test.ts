import { afterEach, describe, expect, test } from 'bun:test'
import { isPlatformApiError } from '../src/errors.ts'
import { GATEWAY_CLOSE_CODES, gatewayCloseInfo, workspaceRpcUrl } from '../src/gateway.ts'
import { ORG, WS } from './helpers.ts'

const g = globalThis as { location?: unknown }
const savedLocation = g.location

afterEach(() => {
  if (savedLocation === undefined) delete g.location
  else g.location = savedLocation
})

describe('workspaceRpcUrl', () => {
  test('ws:// for an http base (development) and wss:// for https', () => {
    expect(workspaceRpcUrl('http://localhost:5180', ORG, WS)).toBe(`ws://localhost:5180/api/v1/orgs/${ORG}/workspaces/${WS}/rpc`)
    expect(workspaceRpcUrl('https://app.example.test', ORG, WS)).toBe(`wss://app.example.test/api/v1/orgs/${ORG}/workspaces/${WS}/rpc`)
  })

  test('a path prefix of the base is kept, trailing slashes are not doubled, and a query or hash is dropped', () => {
    expect(workspaceRpcUrl('https://x.test/platform/', ORG, WS)).toBe(`wss://x.test/platform/api/v1/orgs/${ORG}/workspaces/${WS}/rpc`)
    expect(workspaceRpcUrl('https://x.test/', ORG, WS)).toBe(`wss://x.test/api/v1/orgs/${ORG}/workspaces/${WS}/rpc`)
    expect(workspaceRpcUrl('https://x.test:8443?a=1#h', ORG, WS)).toBe(`wss://x.test:8443/api/v1/orgs/${ORG}/workspaces/${WS}/rpc`)
  })

  test('an empty base uses the page origin', () => {
    g.location = { origin: 'https://app.example.test' }
    expect(workspaceRpcUrl('', ORG, WS)).toBe(`wss://app.example.test/api/v1/orgs/${ORG}/workspaces/${WS}/rpc`)
    delete g.location
    expect(() => workspaceRpcUrl('', ORG, WS)).toThrow(TypeError)
  })

  test('ids with "/", "?", "#" or anything that is not a UUID are refused before any connection', () => {
    for (const bad of [`${ORG}/x`, `${ORG}?a=1`, `${ORG}#x`, '..', '', 'not-a-uuid', `${ORG} `]) {
      let error: unknown
      try {
        workspaceRpcUrl('https://x.test', bad, WS)
      } catch (e) {
        error = e
      }
      expect(isPlatformApiError(error)).toBe(true)
      expect((error as { code: string; status: number }).code).toBe('validation_failed')
      expect((error as { status: number }).status).toBe(0)
      expect(() => workspaceRpcUrl('https://x.test', ORG, bad)).toThrow(/workspaceId/)
    }
  })

  test('bases that are not http(s), or carry a user name, are refused', () => {
    for (const bad of ['ftp://x.test', 'ws://x.test', 'javascript:alert(1)', 'not a url', 'https://u:p@x.test']) {
      expect(() => workspaceRpcUrl(bad, ORG, WS)).toThrow(TypeError)
    }
  })
})

describe('GATEWAY_CLOSE_CODES', () => {
  test('the eight gateway codes of PLT-08, each with a stable key and a reconnect rule', () => {
    expect(Object.keys(GATEWAY_CLOSE_CODES).map(Number)).toEqual([4101, 4102, 4103, 4104, 4105, 4106, 4107, 4108])
    expect(Object.values(GATEWAY_CLOSE_CODES).map((v) => v.key)).toEqual([
      'workspace_starting',
      'workspace_unavailable',
      'runner_disconnected',
      'protocol_violation',
      'rate_limited',
      'session_ended',
      'too_slow',
      'gateway_restarting',
    ])
  })

  test('codes stay in the gateway range and never clash with WsRpcServer (4001 to 4008)', () => {
    for (const code of Object.keys(GATEWAY_CLOSE_CODES).map(Number)) {
      expect(code).toBeGreaterThanOrEqual(4100)
      expect(code).toBeLessThanOrEqual(4199)
    }
    const keys = Object.values(GATEWAY_CLOSE_CODES).map((v) => v.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  test('gatewayCloseInfo returns the entry or null', () => {
    expect(gatewayCloseInfo(4106)).toEqual({ code: 4106, key: 'session_ended', reconnect: 'sign_in' })
    expect(gatewayCloseInfo(4101)?.reconnect).toBe('backoff')
    expect(gatewayCloseInfo(4104)?.reconnect).toBe('never')
    for (const other of [1000, 1006, 4001, 4008, 4100, 4109]) expect(gatewayCloseInfo(other)).toBeNull()
  })
})
