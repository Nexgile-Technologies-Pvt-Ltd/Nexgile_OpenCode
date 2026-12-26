/**
 * TST-4.3: the test environment's address of Run with agent (`checkEnvironmentUrl`). The agent's browser reaches web
 * ports 80 and 443 only; in development, the local stack's own test site (`host.docker.internal:4120`, the fake
 * model's front that serves a test's fixture web app at `/_dev/sites/<id>/`) passes too, as RUN-09's gateway and the
 * runner's browser let it through there. Nowhere else.
 */
import { describe, expect, test } from 'bun:test'
import { ApiError } from '../../http/errors.ts'
import { checkEnvironmentUrl, developmentTestHosts } from '../agent-run.ts'

const ruleOf = (value: string, env: Parameters<typeof checkEnvironmentUrl>[1]): string | null => {
  try {
    checkEnvironmentUrl(value, env)
    return null
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError)
    return String(((error as ApiError).details as { rule?: unknown } | undefined)?.rule)
  }
}

describe("the test environment's address", () => {
  test('web ports only, in every environment', () => {
    for (const env of ['production', 'staging', 'development', 'test'] as const) {
      expect(ruleOf('https://qa.acme.test/', env)).toBeNull()
      expect(ruleOf('http://qa.acme.test:80/', env)).toBeNull()
      expect(ruleOf('https://qa.acme.test:443/x?y=z', env)).toBeNull()
      expect(ruleOf('https://qa.acme.test:8443/', env)).toBe('port')
      expect(ruleOf('http://host.docker.internal:4100/', env)).toBe('port')
    }
  })

  test("the stack's own test site passes in development only, on its port only", () => {
    expect(developmentTestHosts('development')).toEqual(['host.docker.internal:4120'])
    for (const env of ['production', 'staging', 'test'] as const) expect(developmentTestHosts(env)).toEqual([])
    const site = 'http://host.docker.internal:4120/_dev/sites/site-0123abcd/'
    expect(ruleOf(site, 'development')).toBeNull()
    expect(ruleOf('http://HOST.DOCKER.INTERNAL:4120/_dev/sites/site-0123abcd/', 'development')).toBeNull()
    for (const env of ['production', 'staging', 'test'] as const) expect(ruleOf(site, env)).toBe('port')
    // the address form of the same host is not a host (127.0.0.1:4120 is the runner itself)
    expect(ruleOf('http://127.0.0.1:4120/', 'development')).toBe('port')
    expect(ruleOf('http://host.docker.internal:4121/', 'development')).toBe('port')
    expect(ruleOf('http://evil.example:4120/', 'development')).toBe('port')
    // an omitted environment is production's rule
    expect(ruleOf(site, undefined)).toBe('port')
  })

  test('an address of a private network is refused for what it is: no list of hosts opens it', () => {
    for (const env of ['production', 'development'] as const) {
      for (const inside of ['http://169.254.169.254/latest/', 'https://10.0.0.5/', 'http://192.168.1.20', 'http://127.0.0.1/', 'http://localhost/', 'http://app.localhost/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'http://2130706433/']) {
        expect([inside, ruleOf(inside, env)]).toEqual([inside, 'private_address'])
      }
      for (const outside of ['https://8.8.8.8/', 'https://localhost.example.com/', 'https://10.0.0.5.example.com/']) expect([outside, ruleOf(outside, env)]).toEqual([outside, null])
    }
  })

  test('the other rules keep their order: scheme, user name, length', () => {
    expect(ruleOf('ftp://host.docker.internal:4120/', 'development')).toBe('url')
    expect(ruleOf('http://a:b@host.docker.internal:4120/', 'development')).toBe('userinfo')
    expect(ruleOf(`http://host.docker.internal:4120/${'a'.repeat(2100)}`, 'development')).toBe('max_chars')
  })
})
