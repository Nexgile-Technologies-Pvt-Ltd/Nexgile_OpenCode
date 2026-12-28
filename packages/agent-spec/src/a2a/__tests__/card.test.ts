import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../mcp/canonical.ts'
import { addressToAsk, readCard, signedTexts, skillDigest, type AgentCard } from '../index.ts'

const find = { id: 'find-shipment', name: 'Find a shipment', description: 'Says where it is.', tags: ['read'], examples: ['Where is 88213?'], outputModes: ['application/pdf'] }
const move = { id: 'change-delivery-day', name: 'Change a delivery day', description: 'Moves it.', tags: ['change'] }
const now: JsonObject = {
  name: 'Freight agent', description: 'Finds shipments.', version: '3.1', provider: { organization: 'Partner Freight', url: 'https://partner.test' },
  supportedInterfaces: [{ url: 'https://freight.test/a2a/v1', protocolBinding: 'JSONRPC', protocolVersion: '1.0.2', tenant: 'north' }, { url: 'https://freight.test/a2a/rest', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
  capabilities: { streaming: true, pushNotifications: false, extendedAgentCard: true, extensions: [{ uri: 'urn:needed', required: true }, { uri: 'urn:nice' }] },
  securitySchemes: { program: { oauth2SecurityScheme: { flows: { clientCredentials: { tokenUrl: 'https://sign-in.test/token', scopes: { 'agents.ask': 'Ask' } } } } } },
  securityRequirements: [{ schemes: { program: { list: ['agents.ask'] } } }],
  defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain', 'application/json'], skills: [find, move],
}
const old: JsonObject = {
  protocolVersion: '0.3.0', name: 'Freight agent', description: 'Finds shipments.', version: '3.1', provider: { organization: 'Partner Freight', url: 'https://partner.test' },
  url: 'https://freight.test/a2a/v0.3', preferredTransport: 'JSONRPC', additionalInterfaces: [{ url: 'https://freight.test/a2a/v0.3', transport: 'JSONRPC' }, { url: 'https://freight.test/grpc', transport: 'GRPC' }],
  capabilities: { streaming: true, extensions: [{ uri: 'urn:needed', required: true }] }, supportsAuthenticatedExtendedCard: true,
  securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'X-Freight-Key' } }, security: [{ key: [] }],
  defaultInputModes: ['text/plain'], defaultOutputModes: ['text/plain', 'application/json'], skills: [move, find],
}
const cardIn = (said: unknown): AgentCard => {
  const read = readCard(said)
  if (!read.ok) throw new Error(read.problem)
  return read.card
}

describe('A card is read', () => {
  test('in version 1.0', () => {
    const card = cardIn(now)
    expect(card).toMatchObject({ name: 'Freight agent', version: '3.1', provider: { name: 'Partner Freight', url: 'https://partner.test' }, canStream: true, canCallBack: false, hasMore: true, needs: ['urn:needed'], signatures: [] })
    expect(card.addresses).toEqual([{ url: 'https://freight.test/a2a/v1', binding: 'JSONRPC', version: '1.0', tenant: 'north' }, { url: 'https://freight.test/a2a/rest', binding: 'HTTP+JSON', version: '1.0', tenant: null }])
    expect(card.signIns).toEqual([{ way: 'program', tokenUrl: 'https://sign-in.test/token', scopes: ['agents.ask'] }])
    expect(card.skills.map(({ id, takes, gives, examples }) => [id, takes, gives, examples])).toEqual([
      ['find-shipment', ['text/plain'], ['application/pdf'], ['Where is 88213?']],
      ['change-delivery-day', ['text/plain'], ['text/plain', 'application/json'], []],
    ])
  })
  test('and in version 0.3, where one address stands for all', () => {
    const card = cardIn(old)
    expect(card).toMatchObject({ canStream: true, canCallBack: false, hasMore: true, needs: ['urn:needed'], signIns: [{ way: 'header', header: 'X-Freight-Key' }] })
    expect(card.addresses).toEqual([{ url: 'https://freight.test/a2a/v0.3', binding: 'JSONRPC', version: '0.3', tenant: null }, { url: 'https://freight.test/grpc', binding: 'GRPC', version: '0.3', tenant: null }])
  })
  test('without a word that somebody else made up', () => {
    expect(cardIn({ name: 'A', url: 'https://a.test', skills: [{ name: 'no id' }, 'x', { id: 'a', tags: [1, 'b'] }], capabilities: 'all', provider: [], signatures: 'mine' })).toMatchObject({
      description: '', version: '', provider: null, canStream: false, signIns: [{ way: 'none' }], signatures: [], skills: [{ id: 'a', name: 'a', description: '', tags: ['b'], takes: [], gives: [] }],
    })
  })
  test.each([
    ['a text', 'card', 'no JSON object'],
    ['a list', [now], 'no JSON object'],
    ['a card without a name', { ...now, name: ' '.trim() }, 'it has no name'],
    ['a card without an address', { ...now, supportedInterfaces: [] }, 'no address'],
    ['a card that is too large', { ...now, description: 'x'.repeat(600_000) }, 'more than 512 KB'],
    ['a card with too many skills', { ...now, skills: Array.from({ length: 1_001 }, (_, at) => ({ id: `s${at}` })) }, 'more than 1000 skills'],
    ['a card that is too deep', { ...now, deep: Array.from({ length: 60 }).reduce<unknown>((inside) => [inside], 'x') }, 'more than 40 levels'],
  ])('and not %s', (_, said, why) => {
    const read = readCard(said)
    expect(read.ok ? 'read' : read.problem).toContain(why)
  })
})

describe('Of its addresses is taken', () => {
  const at = (...addresses: Array<[binding: string, version: string]>) => addressToAsk({ addresses: addresses.map(([binding, version]) => ({ url: `https://a.test/${binding}/${version}`, binding, version, tenant: null })) })?.url ?? null
  test('the newer version first, and then the one that stands first', () => {
    expect(at(['JSONRPC', '0.3'], ['HTTP+JSON', '1.0'], ['JSONRPC', '1.0'])).toBe('https://a.test/HTTP+JSON/1.0')
    expect(at(['GRPC', '1.0'], ['JSONRPC', '0.3'])).toBe('https://a.test/JSONRPC/0.3')
  })
  test('none that the Runtime cannot speak', () => {
    expect(at(['GRPC', '1.0'], ['HTTP+JSON', '0.3'], ['JSONRPC', '2.0'], ['JSONRPC', ''])).toBeNull()
  })
})

describe('The sign-in that a card asks for', () => {
  const ways = (securitySchemes: JsonObject, securityRequirements?: JsonObject[]) => cardIn({ ...now, securitySchemes, securityRequirements: securityRequirements! }).signIns
  test('in each form that the Runtime has', () => {
    expect(ways({ a: { httpAuthSecurityScheme: { scheme: 'Bearer' } } })).toEqual([{ way: 'bearer' }])
    expect(ways({ a: { httpAuthSecurityScheme: { scheme: 'basic' } } })).toEqual([{ way: 'basic' }])
    expect(ways({ a: { mtlsSecurityScheme: {} } })).toEqual([{ way: 'certificate' }])
    expect(ways({ a: { type: 'mutualTLS' }, b: { type: 'http', scheme: 'bearer' } })).toEqual([{ way: 'certificate' }, { way: 'bearer' }])
  })
  test('one that it does not have goes by its name', () => {
    expect(ways({ key: { apiKeySecurityScheme: { location: 'query', name: 'key' } }, who: { openIdConnectSecurityScheme: {} }, app: { oauth2SecurityScheme: { flows: { authorizationCode: { tokenUrl: 'x' } } } } })).toEqual([
      { way: 'other', name: 'key' }, { way: 'other', name: 'who' }, { way: 'other', name: 'app' },
    ])
  })
  test('what it asks for counts before what it has', () => {
    expect(ways({ a: { httpAuthSecurityScheme: { scheme: 'bearer' } }, b: { httpAuthSecurityScheme: { scheme: 'basic' } } }, [{ schemes: { b: {} } }])).toEqual([{ way: 'basic' }])
    expect(ways({}, [{ schemes: { gone: {} } }])).toEqual([{ way: 'other', name: 'gone' }])
  })
})

describe('The digest of a skill', () => {
  const of = (said: JsonObject, id = 'find-shipment') => skillDigest(cardIn(said), id)
  test('stays when only the way to the agent, its signature or another skill changes', async () => {
    const digest = await of(now)
    expect(digest).toMatch(/^sha256:[0-9a-f]{64}$/)
    for (const same of [{ ...now, skills: [find] }, { ...now, signatures: [{ protected: 'a', signature: 'b' }] }, { ...now, supportedInterfaces: [{ url: 'https://test.freight.test', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }] }, { ...now, x_seen: 7 }, old]) expect(await of(same)).toBe(digest)
  })
  test('is another one when the agent says something else about itself or the skill', async () => {
    const digests = await Promise.all([
      of(now), of(now, 'change-delivery-day'), of({ ...now, version: '3.2' }), of({ ...now, name: 'Freight  agent' }), of({ ...now, description: '' }), of({ ...now, provider: { organization: 'Another', url: 'https://partner.test' } }),
      of({ ...now, capabilities: {} }), of({ ...now, skills: [{ ...find, description: 'Says where it is, and changes it.' }] }), of({ ...now, skills: [{ ...find, tags: [] }] }), of({ ...now, defaultInputModes: ['text/csv'] }),
    ])
    expect(new Set(digests).size).toBe(digests.length)
  })
  test('is none for a skill that is not there or stands there twice', async () => {
    expect(await of(now, 'get-invoice')).toBeNull()
    expect(await of({ ...now, skills: [find, { ...find, name: 'Another' }] })).toBeNull()
    expect(await of({ ...now, skills: [find, find] })).toBe((await of(now))!)
  })
})

describe('A signature covers', () => {
  const signed = (more: JsonObject) => signedTexts({ name: 'A', description: '', supportedInterfaces: [], version: '1', capabilities: { streaming: false, pushNotifications: true }, defaultInputModes: [], defaultOutputModes: [], skills: [], ...more })
  test('the card without its signatures and without what has its usual value, in the order of the names', () => {
    const [text] = signed({ signatures: [{ protected: 'x', signature: 'y' }], provider: { url: '', organization: 'O' }, securityRequirements: [], x_empty: '', skills: [{ id: 's', name: '', description: '', tags: [], examples: [], inputModes: ['a'] }] })
    expect(text).toBe('{"capabilities":{"pushNotifications":true,"streaming":false},"defaultInputModes":[],"defaultOutputModes":[],"description":"","name":"A","provider":{"organization":"O","url":""},"skills":[{"description":"","id":"s","inputModes":["a"],"name":"","tags":[]}],"supportedInterfaces":[],"version":"1"}')
  })
  test('or, as the kits of the protocol do it, without everything that is empty', () => {
    expect(signed({ securitySchemes: { a: { mtlsSecurityScheme: {} } } })).toEqual([
      '{"capabilities":{"pushNotifications":true,"streaming":false},"defaultInputModes":[],"defaultOutputModes":[],"description":"","name":"A","securitySchemes":{"a":{"mtlsSecurityScheme":{}}},"skills":[],"supportedInterfaces":[],"version":"1"}',
      '{"capabilities":{"pushNotifications":true,"streaming":false},"name":"A","version":"1"}',
    ])
  })
})
