import { describe, expect, test } from 'bun:test'
import { loadConfig } from '../../../config.ts'
import { parseAttackTestDomains } from '../settings.ts'

const OWN = ['app.acme.example', 'x.previews.example.net']
const read = (value: string | undefined) => {
  const problems: string[] = []
  return { domains: [...parseAttackTestDomains(value, OWN, problems)], problems }
}

describe('PLATFORM_ATTACK_TEST_DOMAINS', () => {
  test('unset or empty: none, so only names under .test may be a target', () => {
    for (const value of [undefined, '', ' , ']) expect(read(value)).toEqual({ domains: [], problems: [] })
  })

  test('domains as somebody writes them, each once', () => {
    expect(read('Staging.Example.org, example.co.uk,staging.example.org.')).toEqual({ domains: ['staging.example.org', 'example.co.uk'], problems: [] })
  })

  test.each([
    ['org', 'is not a domain'], ['*.example.org', 'is not a domain'], ['https://example.org', 'is not a domain'], ['example.org:8443', 'is not a domain'], ['example.org/shop', 'is not a domain'],
    ['10.0.0.1', 'is not a domain'], ['::1', 'is not a domain'], ['-a.example.org', 'is not a domain'], ['a b.org', 'is not a domain'], [`${'a'.repeat(64)}.org`, 'is not a domain'],
    ['co.uk', 'many people have names under'], ['com.au', 'many people have names under'],
    ['acme.example', 'belongs to this installation'], ['test.acme.example', 'belongs to this installation'], ['previews.example.net', 'belongs to this installation'],
  ])('%s is refused, and the message says why', (value, why) => {
    const { domains, problems } = read(value)
    expect(domains).toEqual([])
    expect(problems).toHaveLength(1)
    expect(problems[0]).toStartWith('PLATFORM_ATTACK_TEST_DOMAINS: ')
    expect(problems[0]).toContain(why)
  })

  test('platform-api starts with it, and does not with a wrong one or its own domain', () => {
    const key = Buffer.alloc(32, 7).toString('base64')
    const base = { DATABASE_URL: 'postgres://nexgile_app:x@127.0.0.1:5442/nexgile', PLATFORM_MASTER_KEY: key, PLATFORM_UNSUBSCRIBE_KEY: key }
    expect(loadConfig(base).attackTestDomains).toEqual([])
    expect(loadConfig({ ...base, PLATFORM_ATTACK_TEST_DOMAINS: 'staging.example.org' }).attackTestDomains).toEqual(['staging.example.org'])
    expect(() => loadConfig({ ...base, PLATFORM_ATTACK_TEST_DOMAINS: 'org' })).toThrow('PLATFORM_ATTACK_TEST_DOMAINS')
    expect(() => loadConfig({ ...base, PLATFORM_PUBLIC_URL: 'https://app.acme.example', PLATFORM_ATTACK_TEST_DOMAINS: 'staging.acme.example' })).toThrow('belongs to this installation')
  })
})
