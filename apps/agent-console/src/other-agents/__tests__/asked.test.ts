import { describe, expect, test } from 'bun:test'
import { type Caller, callersFor, canAsk, cardText, chosenOf, keyOf, matches, type Offer, offerPath, shortCard } from '../asked.ts'

const offer = (name: string, more: Partial<Offer> = {}): Offer =>
  ({ kind: 'workflow', package: 'refunds', name, title: `Title of ${name}`, packageTitle: 'Refunds', callers: [], on: false, release: { version: '1.0.0' }, forPrograms: true, forPeople: true, ...more }) as Offer
const caller = (key: string, more: Partial<Caller> = {}): Caller => ({ key, name: key, clientId: null, ...more }) as Caller

describe('which one is shown', () => {
  const offers = [offer('a'), offer('b', { on: true }), offer('c')]
  test('the one of the address, or the first that others can ask, or the first', () => {
    expect(chosenOf(offers, keyOf(offers[2]!))?.name).toBe('c')
    expect(chosenOf(offers, null)?.name).toBe('b')
    expect(chosenOf(offers, 'workflow/refunds/gone')?.name).toBe('b')
    expect(chosenOf([offers[0]!, offers[2]!], null)?.name).toBe('a')
    expect(chosenOf([], null)).toBeUndefined()
  })
  test('one that no active release has any more comes last, because it has no card', () => {
    const gone = offer('gone', { on: true, release: null })
    expect(chosenOf([gone, ...offers], null)?.name).toBe('b')
    expect(chosenOf([gone, offers[0]!], null)?.name).toBe('a')
    expect(chosenOf([gone], null)?.name).toBe('gone')
    expect(chosenOf([gone, ...offers], keyOf(gone))?.name).toBe('gone')
  })
  test('its address keeps the search for the agents that ours ask', () => {
    expect(offerPath('finance', offers[0]!, 'fréight & co')).toBe('areas/finance/connections?list=agents&search=fr%C3%A9ight+%26+co&card=workflow%2Frefunds%2Fa')
    expect(offerPath('finance', offers[0]!, '')).toBe('areas/finance/connections?list=agents&card=workflow%2Frefunds%2Fa')
  })
  test('found by title, package, name and whoever may ask, in any letters', () => {
    const one = offer('goodwill', { callers: [{ key: 'k', name: 'Partner Freight', clientId: null, hasEnded: false }] })
    for (const words of ['title of', 'refunds', 'goodwill', 'freight']) expect(matches(one, words)).toBe(true)
    expect(matches(one, 'invoice')).toBe(false)
  })
})

describe('the card', () => {
  const card = {
    name: 'Refund "a" customer\n',
    description: 'not in the short one',
    supportedInterfaces: [{ url: 'https://agents.acme.test/a2a/finance/refund', protocolBinding: 'JSONRPC', protocolVersion: '1.0' }, { url: 'https://agents.acme.test/a2a/finance/refund', protocolBinding: 'HTTP+JSON', protocolVersion: '1.0' }],
    skills: [{ id: 'refund', name: 'Refund', tags: ['finance', 'refund'] }],
    capabilities: { streaming: true, extensions: [] },
  }
  test('the short one is JSON, with the same values', () => {
    expect(JSON.parse(cardText(shortCard(card)))).toEqual({ name: card.name, supportedInterfaces: card.supportedInterfaces, skills: [{ id: 'refund', tags: ['finance', 'refund'] }], capabilities: { streaming: true } })
  })
  test('each part has a line of its own, and so has each thing of a long list', () => {
    expect(cardText(shortCard(card)).split('\n')).toEqual([
      '{',
      '  "name": "Refund \\"a\\" customer\\n",',
      '  "supportedInterfaces": [',
      '    { "url": "https://agents.acme.test/a2a/finance/refund", "protocolBinding": "JSONRPC", "protocolVersion": "1.0" },',
      '    { "url": "https://agents.acme.test/a2a/finance/refund", "protocolBinding": "HTTP+JSON", "protocolVersion": "1.0" }',
      '  ],',
      '  "skills": [{ "id": "refund", "tags": ["finance", "refund"] }],',
      '  "capabilities": { "streaming": true }',
      '}',
    ])
  })
  test('a card of another make is no mistake', () => {
    expect(cardText(shortCard({}))).toBe('{\n  "capabilities": {}\n}')
  })
})

describe('who may be named', () => {
  test('a program that stands for no person cannot ask what only people start', () => {
    expect(canAsk({ forPrograms: true }, { clientId: null })).toBe(true)
    expect(canAsk({ forPrograms: false }, { clientId: null })).toBe(false)
    expect(canAsk({ forPrograms: false }, { clientId: 'shop' })).toBe(true)
  })
  test('those who were named and have ended stand there too, by their names', () => {
    const all = callersFor({ callers: [{ key: 'old', name: 'Old one', clientId: null, hasEnded: true }, { key: 'b', name: 'b', clientId: null, hasEnded: false }] }, [caller('z'), caller('b')])
    expect(all.map(({ key, hasEnded }) => [key, hasEnded])).toEqual([['b', false], ['old', true], ['z', false]])
  })
})
