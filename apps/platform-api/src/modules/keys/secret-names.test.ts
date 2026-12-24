/**
 * PLT-09 step 4: secret names (per kind, reserved names), value size and the value hint. The rules live in
 * @nexgile/platform-client (the web app checks them before sending); the server checks them again in handlers.ts.
 */
import { describe, expect, test } from 'bun:test'
import {
  ENV_SECRET_NAME,
  OrgSecretParams,
  PutSecretBody,
  RESERVED_SECRET_NAME_PREFIXES,
  RESERVED_SECRET_NAMES,
  SECRET_KINDS,
  SECRET_VALUE_MAX_BYTES,
  secretNameProblem,
  utf8Length,
} from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { checkSecretName } from './handlers.ts'
import { valueHintOf } from './secrets-service.ts'

describe('secret names', () => {
  test('env secrets take environment variable names', () => {
    for (const name of ['DEPLOY_TOKEN', '_PRIVATE', 'A', 'X1', `A${'B'.repeat(127)}`]) expect([name, secretNameProblem(name, 'env')]).toEqual([name, null])
    for (const name of ['lower-case', 'deploy_token', '1ABC', 'A-B', 'A.B', 'A B', '', `A${'B'.repeat(128)}`, 'ÄBC']) {
      expect([name, secretNameProblem(name, 'env')]).toEqual([name, expect.stringContaining('environment variable name')])
    }
  })

  test('other kinds take lower-case names with . _ -', () => {
    for (const kind of SECRET_KINDS.filter((k) => k !== 'env')) {
      for (const name of ['github.com', 'openai-key', 'a', '0day', 'mcp_server.token-1']) expect([kind, name, secretNameProblem(name, kind)]).toEqual([kind, name, null])
      for (const name of ['UPPER', '-start', '.start', '_start', 'with space', 'a/b', '', `a${'b'.repeat(128)}`]) {
        expect([kind, name, secretNameProblem(name, kind)]).toEqual([kind, name, expect.stringContaining('lower-case')])
      }
    }
  })

  test('names the platform sets in runners are refused, in any kind and any case', () => {
    expect([...RESERVED_SECRET_NAME_PREFIXES]).toEqual(['NEXGILE_', 'GH_', 'GITHUB_', 'GIT_', 'BUN_', 'LD_'])
    expect([...RESERVED_SECRET_NAMES]).toEqual(['PATH', 'HOME', 'NODE_OPTIONS'])
    for (const name of ['NEXGILE_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN', 'GIT_ASKPASS', 'BUN_INSTALL', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'PATH', 'HOME', 'NODE_OPTIONS', 'NEXGILE_']) {
      expect([name, secretNameProblem(name, 'env')]).toEqual([name, expect.stringContaining('reserved for the platform')])
    }
    for (const name of ['nexgile_token', 'gh_token', 'path', 'home', 'node_options', 'ld_preload', 'git_credentials']) {
      expect([name, secretNameProblem(name, 'provider_key')]).toEqual([name, expect.stringContaining('reserved for the platform')])
    }
    // a reserved word inside a name is fine
    for (const name of ['MY_PATH', 'HOMEPAGE_URL', 'NOT_GH_TOKEN', 'GHOST', 'LDAP_URL']) expect([name, secretNameProblem(name, 'env')]).toEqual([name, null])
  })

  test('the server answers 400 validation_failed naming params.name', () => {
    for (const [name, kind] of [
      ['NEXGILE_TOKEN', 'env'],
      ['GH_TOKEN', 'env'],
      ['PATH', 'env'],
      ['LD_PRELOAD', 'env'],
      ['lower-case', 'env'],
    ] as const) {
      let err: unknown
      try {
        checkSecretName(name, kind)
      } catch (e) {
        err = e
      }
      expect(err).toBeInstanceOf(ApiError)
      expect((err as ApiError).code).toBe('validation_failed')
      expect(JSON.stringify((err as ApiError).details)).toContain('params.name')
    }
    expect(() => checkSecretName('DEPLOY_TOKEN', 'env')).not.toThrow()
  })

  test('the path segment takes the union of both rules (the kind is in the body)', () => {
    const orgId = '0190a000-0000-7000-8000-00000000000a'
    for (const name of ['DEPLOY_TOKEN', 'github.com', 'lower-case']) expect(OrgSecretParams.safeParse({ orgId, name }).success).toBe(true)
    for (const name of ['a/b', '../x', '', 'A B', '-x', 'x'.repeat(129)]) expect(OrgSecretParams.safeParse({ orgId, name }).success).toBe(false)
    expect(ENV_SECRET_NAME.test('DEPLOY_TOKEN')).toBe(true)
  })
})

describe('secret values', () => {
  test('a value is 1 byte to 64 KiB of UTF-8', () => {
    expect(PutSecretBody.safeParse({ value: 'x', kind: 'env' }).success).toBe(true)
    expect(PutSecretBody.safeParse({ value: 'x'.repeat(SECRET_VALUE_MAX_BYTES), kind: 'env' }).success).toBe(true)
    expect(PutSecretBody.safeParse({ value: 'x'.repeat(SECRET_VALUE_MAX_BYTES + 1), kind: 'env' }).success).toBe(false)
    // 65 KiB
    expect(PutSecretBody.safeParse({ value: 'x'.repeat(65 * 1024), kind: 'env' }).success).toBe(false)
    expect(PutSecretBody.safeParse({ value: '', kind: 'env' }).success).toBe(false)
    // counted in bytes: 21,846 three-byte characters are 65,538 bytes
    const wide = '€'.repeat(21_846)
    expect(utf8Length(wide)).toBe(65_538)
    expect(PutSecretBody.safeParse({ value: wide, kind: 'env' }).success).toBe(false)
  })

  test('the body is strict: no unknown field, a known kind, an RFC 3339 expiry or null', () => {
    expect(PutSecretBody.safeParse({ value: 'x', kind: 'env', extra: 1 }).success).toBe(false)
    expect(PutSecretBody.safeParse({ value: 'x', kind: 'password' }).success).toBe(false)
    expect(PutSecretBody.safeParse({ value: 'x', kind: 'env', expiresAt: '2030-01-01T00:00:00Z' }).success).toBe(true)
    expect(PutSecretBody.safeParse({ value: 'x', kind: 'env', expiresAt: '2030-01-01T00:00:00+05:30' }).success).toBe(true)
    expect(PutSecretBody.safeParse({ value: 'x', kind: 'env', expiresAt: null }).success).toBe(true)
    expect(PutSecretBody.safeParse({ value: 'x', kind: 'env', expiresAt: 'tomorrow' }).success).toBe(false)
  })

  test('the hint is the last 4 characters of a value of at least 16, else null', () => {
    expect(valueHintOf('manual-secret-value-123456')).toBe('3456')
    expect(valueHintOf('0123456789abcdef')).toBe('cdef')
    expect(valueHintOf('0123456789abcde')).toBeNull()
    expect(valueHintOf('ten-chars!')).toBeNull()
    // characters, not UTF-16 units: an emoji counts once and is not cut in half
    expect(valueHintOf(`${'x'.repeat(12)}ab😀c`)).toBe('ab😀c')
    expect(valueHintOf('😀'.repeat(15))).toBeNull()
    // A key file: not the "----" (or the line break) every one of them ends with
    expect(valueHintOf('-----BEGIN DEMO KEY-----\r\nMIIdemoLineOne0123\r\nMIIdemoLineTwo98a7\r\n-----END DEMO KEY-----\r\n')).toBe('98a7')
  })
})
