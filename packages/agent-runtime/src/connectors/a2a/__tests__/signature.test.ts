import { describe, expect, test } from 'bun:test'
import { type AgentCard, readCard } from '@nexgile/agent-spec/a2a'
import { signatureOf } from '../signature.ts'
import type { Json, JsonObject } from '../../../contracts/index.ts'
// one agent, signed with the kits that the protocol has for agents, and as each of them sends it. The private keys were never kept
import signed from './signed-by-kits.json'

const CARDS = signed as unknown as Array<{ kit: string; keys: Json; card: JsonObject }>
const HOST = 'https://freight.partner.test'
const read = (card: Json): AgentCard | null => {
  const said = readCard(card)
  return said.ok ? said.card : null
}
const stateOf = (card: AgentCard, keys: Json) => signatureOf(card, `${HOST}/.well-known/agent-card.json`, async (url) => (url === `${HOST}/.well-known/jwks.json` ? keys : null))
/** Everything that anybody here learns from a card. */
const learned = ({ whole: _, signatures: __, ...card }: AgentCard) => JSON.stringify(card)

const withoutScopes = (one: AgentCard['signIns'][number]) => ({ ...one, scopes: null })

/** The card once for each change that somebody on the way could make: each value another one, each field gone, and in each part a field more. */
function* changed(card: JsonObject): Generator<[what: string, card: JsonObject]> {
  const places: string[][] = []
  const walk = (value: Json, at: string[]): void => {
    if (at[0] === 'signatures') return
    places.push(at)
    if (typeof value === 'object' && value !== null) for (const [name, one] of Object.entries(value)) walk(one, [...at, name])
  }
  walk(card, [])
  const more: JsonObject = {
    url: 'https://elsewhere.test/a2a', preferredTransport: 'HTTP+JSON', protocolVersion: '1.0', additionalInterfaces: [{ url: 'https://elsewhere.test/a2a', transport: 'JSONRPC' }], supportsAuthenticatedExtendedCard: true,
    security: [{ word: [] }], type: 'http', scheme: { $case: 'httpAuthSecurityScheme', value: { scheme: 'basic' } }, httpAuthSecurityScheme: { scheme: 'basic' }, required: true, stateTransitionHistory: true, inputModes: ['image/png'],
  }
  for (const place of places) {
    const copy = (change: (holder: any, name: string) => void): JsonObject => {
      const whole = { card: structuredClone(card) } as any
      const way = ['card', ...place]
      change(way.slice(0, -1).reduce((value, name) => value[name], whole), way.at(-1)!)
      return whole.card
    }
    const at = place.join('.')
    yield [`${at} is another text`, copy((holder, name) => (holder[name] = typeof holder[name] === 'boolean' ? !holder[name] : typeof holder[name] === 'string' ? `${holder[name]}x` : 'x'))]
    if (place.length > 0) yield [`${at} is gone`, copy((holder, name) => (Array.isArray(holder) ? holder.splice(Number(name), 1) : delete holder[name]))]
    for (const [name, value] of Object.entries(more)) yield [`${at} has ${name}`, copy((holder, own) => holder[own] !== null && typeof holder[own] === 'object' && !Array.isArray(holder[own]) && (holder[own][name] = value))]
  }
}

describe.each(CARDS.map((one) => [one.kit, one] as const))('A card signed with the kit for %s', (_, { card, keys }) => {
  test('has the right signature, and says what the agent is', async () => {
    const own = read(card)!
    expect(await stateOf(own, keys)).toBe('right')
    expect(own).toMatchObject({ name: 'Freight agent', description: 'Frächter', version: '3.1', skills: [{ id: 'find-shipment', takes: ['text/plain'] }] })
    expect(own.addresses[0]!.url).toStartWith(`${HOST}/a2a/`)
  })
  test('tells nobody anything that was changed on the way: the signature is wrong, or nobody reads the change', async () => {
    const own = read(card)!
    const before = learned(own)
    let count = 0
    for (const [what, other] of changed(card)) {
      count++
      const now = read(other)
      if (now === null || learned(now) === before || (await stateOf(now, keys)) === 'wrong') continue
      // no kit signs a name with nothing beside it, such as which of the ways to sign in the agent wants. What a way is stays signed
      expect([what, learned({ ...now, signIns: own.signIns })]).toEqual([what, before])
      expect([what, now.signIns.filter((one) => one.way !== 'other').map(withoutScopes)]).toEqual([what, own.signIns.map(withoutScopes).filter((one) => now.signIns.some((other) => other.way === one.way) && one.way !== 'other')])
    }
    expect(count).toBeGreaterThan(300)
  })
})

test('A way to sign in that a kit writes in its own form is read when nobody has signed the card, and else only named', () => {
  const { card } = CARDS.find(({ kit }) => kit === 'JavaScript 1.3.0')!
  expect(read(card)!.signIns).toEqual([{ way: 'other', name: 'key' }, { way: 'other', name: 'program' }])
  expect(read({ ...card, signatures: [] })!.signIns).toEqual([{ way: 'header', header: 'X-Freight-Key' }, { way: 'program', tokenUrl: 'https://sign-in.partner.test/token', scopes: ['odd', 'agents.ask'] }])
})

test('A way to sign in of version 0.3 that has another type than the one that was signed makes the signature wrong', async () => {
  const { card, keys } = CARDS.find(({ kit }) => kit === 'Python 0.3.26')!
  const schemes = card.securitySchemes as Record<string, JsonObject>
  for (const [name, scheme] of Object.entries(schemes)) {
    for (const type of ['apiKey', 'http', 'oauth2', 'openIdConnect', 'mutualTLS'].filter((one) => one !== scheme.type)) {
      expect([name, type, await stateOf(read({ ...card, securitySchemes: { ...schemes, [name]: { ...scheme, type } } })!, keys)]).toEqual([name, type, 'wrong'])
    }
  }
})
