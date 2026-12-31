import { describe, expect, test } from 'bun:test'
import { textsOf } from '../../i18n/all.ts'
import { asked, canLook, type Given, given, goneOf, headersIn, kindOfText, missingIn, NAME, nameFor, problemWords, sameAddress, type Service, signInOf, turned, usesOwnClient, usesSecret, type WellKnown, wrongFields } from '../words.ts'

const service = (program: Service['program'], person: Service['person'] = program): Service => ({ issuer: 'https://sign-in.acme.test', host: 'sign-in.acme.test', program, person, scopes: [] })
const DOCUMENT = service('document')
const BY_HAND = service('by_hand')
const all = (way: Given['way'], more: Partial<Given> = {}): Given => ({ ...given(way), ...more })

describe('what goes to the Runtime', () => {
  test('of what somebody has typed, only what belongs to the way that is chosen', () => {
    const typed = { key: 'k', header: ' X-Key ', value: 'v', clientId: ' c ', clientSecret: 's' }
    expect(signInOf(all('none', typed), null)).toEqual({ way: 'none' })
    expect(signInOf(all('key', typed), null)).toEqual({ way: 'key', secret: 'k' })
    expect(signInOf(all('header', typed), null)).toEqual({ way: 'header', header: 'X-Key', secret: 'v' })
    expect(signInOf(all('program', typed), DOCUMENT)).toEqual({ way: 'program', issuer: 'https://sign-in.acme.test', client: null })
    expect(signInOf(all('program', { ...typed, isOwnClient: true }), DOCUMENT)).toEqual({ way: 'program', issuer: 'https://sign-in.acme.test', client: { id: 'c', secret: 's' } })
    expect(signInOf(all('person', typed), BY_HAND)).toEqual({ way: 'person', issuer: 'https://sign-in.acme.test', client: { id: 'c', secret: 's' } })
    expect(signInOf(all('person'), null)).toEqual({ way: 'person', issuer: null, client: null })
  })

  test('what is missing, by the names that the Runtime uses, in the order of the page', () => {
    expect(missingIn(all('none'), null)).toEqual([])
    expect(missingIn(all('key'), null)).toEqual(['signIn.secret'])
    expect(missingIn(all('header', { header: '  ' }), null)).toEqual(['signIn.header', 'signIn.secret'])
    expect(missingIn(all('program'), DOCUMENT)).toEqual([])
    expect(missingIn(all('program'), BY_HAND)).toEqual(['signIn.client.id', 'signIn.client.secret'])
    // a client of a person can be one without a secret
    expect(missingIn(all('person'), BY_HAND)).toEqual(['signIn.client.id'])
  })

  test('headers, however somebody puts them beside each other', () => {
    expect(headersIn(' X-Tenant,x-language;\n x-tenant  ')).toEqual(['x-tenant', 'x-language'])
    expect(headersIn(' ,; ')).toEqual([])
  })
})

test('a server is asked before it is saved, unless each person signs in or the service has to keep this program first', () => {
  expect(canLook(all('key'), DOCUMENT)).toBe(true)
  expect(canLook(all('program'), DOCUMENT)).toBe(true)
  expect(canLook(all('program'), service('registration'))).toBe(false)
  expect(canLook(all('program', { isOwnClient: true }), service('registration'))).toBe(true)
  expect(canLook(all('program'), BY_HAND)).toBe(true)
  expect(canLook(all('person'), DOCUMENT)).toBe(false)
  // who signs in is not known yet: asking finds it out
  expect(canLook(all('person'), null)).toBe(true)
  expect(usesOwnClient(all('key', { isOwnClient: true }), BY_HAND)).toBe(false)
})

test('two looks are the same when the server was asked in the same way, and not when only the key is another one', () => {
  expect(asked(all('program'), DOCUMENT)).toBe(asked(all('program'), null))
  expect(asked(all('key', { key: 'a' }), null)).toBe(asked(all('key', { key: 'a', value: 'typed before' }), null))
  expect(asked(all('key', { key: 'a' }), null)).not.toBe(asked(all('key', { key: 'b' }), null))
  expect(asked(all('key', { key: 'a' }), null)).not.toBe(asked(all('none'), null))
})

describe('the name that the page proposes', () => {
  const known = { id: 'github', name: 'GitHub', address: 'https://api.githubcopilot.com/mcp/' } as WellKnown
  test.each([
    ['https://api.githubcopilot.com/mcp/', known, [], 'github'],
    ['https://api.githubcopilot.com/mcp/', known, ['github', 'github-2'], 'github-3'],
    ['https://mcp.parts.acme.com/mcp', undefined, [], 'acme-parts'],
    ['https://www.acme.com', undefined, [], 'acme'],
    ['https://tools/mcp', undefined, [], 'tools'],
    ['http://127.0.0.1:4130/mcp', undefined, [], 'server'],
    ['https://1a.example', undefined, [], 'a'],
    ['not an address', undefined, [], 'server'],
    ['', undefined, ['server'], 'server-2'],
  ] as const)('%s', (address, one, taken, expected) => {
    const name = nameFor(address, one, taken)
    expect(name).toBe(expected)
    expect(name).toMatch(NAME)
  })

  test('is one that the Runtime takes, however long the address is', () => {
    const name = nameFor(`https://${'very-long-name-'.repeat(4)}x.${'other-'.repeat(8)}y.example`, undefined, [])
    expect(name).toMatch(NAME)
  })
})

test('one address, with or without a slash at its end', () => {
  expect(sameAddress(' https://a.test/mcp/ ', 'https://a.test/mcp')).toBe(true)
  expect(sameAddress('https://a.test/mcp', 'https://a.test/MCP')).toBe(false)
})

test('why a server did not answer, in words for this sign-in, in both languages', () => {
  for (const language of ['en', 'de'] as const) {
    const texts = textsOf(language)
    const words = [problemWords(texts, 'sign_in_needed', 'none'), problemWords(texts, 'sign_in_needed', 'key'), problemWords(texts, 'sign_in_needed', 'program'), problemWords(texts, 'not_reachable', 'key'), problemWords(texts, 'wants_model', 'none')]
    expect(new Set(words).size).toBe(5)
    expect(words).not.toContain(null)
    // only the Runtime has words for it
    expect(problemWords(texts, 'something_new', 'none')).toBeNull()
    expect(problemWords(texts, 'constructor', 'none')).toBeNull()
  }
})

test('what a text is', () => {
  const text = { address: 'shop://a', name: 'a', description: null, fields: [], mediaType: null, size: null, problem: null }
  expect(kindOfText(textsOf('en'), text)).toBe('Text')
  expect(kindOfText(textsOf('en'), { ...text, size: 41_000 })).toBe('Text, 41 kB')
  expect(kindOfText(textsOf('en'), { ...text, size: 41_000, fields: ['part'] })).toBe('Text with a value in its address')
})

test('the first mistake of each field counts', () => {
  const field = (name: string, message: string) => ({ field: name, message })
  expect(wrongFields({ fields: [field('address', 'one'), field('address', 'two'), field('passOn.0', 'three')] })).toEqual({ address: 'one', 'passOn.0': 'three' })
})

test('what is chosen, and what of it the server does not have any more', () => {
  expect(turned(['a'], ['b', 'a'], true)).toEqual(['a', 'b'])
  expect(turned(['a', 'b'], ['a'], false)).toEqual(['b'])
  expect(goneOf(['a', 'b'], ['b', 'c'])).toEqual(['a'])
})

test('with a secret of the area nothing is typed, and the server is asked when the connection is saved', () => {
  const shared = { ...given('key'), named: 'shop-key', key: 'typed before' }
  expect(signInOf(shared, null)).toEqual({ way: 'key', secret: null })
  expect([missingIn(shared, null), missingIn({ ...shared, named: null, key: '' }, null)]).toEqual([[], ['signIn.secret']])
  expect([canLook(shared, null), canLook({ ...shared, named: null }, null)]).toEqual([false, true])
  // a way without a secret does not use it
  expect([canLook({ ...shared, way: 'none' }, null), usesSecret({ ...shared, way: 'none' }, null)]).toEqual([true, false])
  const own = { ...given('program'), isOwnClient: true, clientId: 'agents', named: 'shop-key' }
  expect([usesSecret(own, null), missingIn(own, null), usesSecret(given('program'), null)]).toEqual([true, [], false])
})
