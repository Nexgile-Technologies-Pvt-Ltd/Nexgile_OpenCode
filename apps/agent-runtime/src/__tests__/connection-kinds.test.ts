/** What a connection to an agent of another platform means for whoever may save one on a page (OPN-3, #2059): where it leads, and what a second administrator has to agree to. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { allowsMore, kindOfPages, otherWay } from '../area-settings/connection-kinds.ts'
import type { ConnectionSettings } from '../connectors-part.ts'

const CARD = 'https://freight.partner.test/.well-known/agent-card.json'
const agent = (settings: JsonObject = {}, kind: ConnectionSettings['kind'] = 'a2a'): ConnectionSettings => ({ name: 'freight', kind, settings: { url: CARD, sign_in: 'none', ...settings }, secret: null, forTests: false })
const placesOf = (problems: ReadonlyArray<{ path: string[] }>): string[] => problems.map(({ path }) => path.join('.'))

describe('an agent of another platform', () => {
  test('every address to which something is sent is looked at: its card, where it works, and where the Runtime gets a token', () => {
    const { settings } = agent({ agent_at: 'https://agents.partner.test', sign_in: { oauth: { token_url: 'https://sign-in.partner.test/token', client_id: 'acme' } } })
    expect(kindOfPages('a2a').addresses(settings).map(({ address }) => address)).toEqual([CARD, 'https://sign-in.partner.test/token', 'https://agents.partner.test'])
    expect(kindOfPages('a2a').addresses(agent().settings).map(({ path }) => path)).toEqual([['settings', 'url']])
  })

  test('another host at which it works leads elsewhere, and skills and limits do not', () => {
    expect(placesOf(otherWay(agent(), agent({ agent_at: 'https://agents.partner.test' })))).toEqual(['settings.agent_at'])
    expect(placesOf(otherWay(agent({ agent_at: 'https://agents.partner.test' }), agent()))).toEqual(['settings.agent_at'])
    expect(otherWay(agent(), agent({ skills: { 'find-shipment': 'reads' }, a_minute: 3, hide: ['name'] }))).toEqual([])
  })

  test('what lets more happen there needs a second administrator, and what lets less happen does not', () => {
    const strict = agent({ signed: true, hide: ['name', 'address'], skills: { move: 'changes', find: 'reads' } })
    expect(placesOf(allowsMore(strict, agent({ hide: ['name'], skills: { move: 'reads', find: 'reads', more: 'changes' } })))).toEqual(['settings.signed', 'settings.hide', 'settings.skills.move'])
    expect(allowsMore(agent({ hide: ['name'], skills: { find: 'reads' } }), strict)).toEqual([])
    // a skill that was not allowed before counts as what the administrator says of it
    expect(allowsMore(agent(), agent({ skills: { move: 'reads' } }))).toEqual([])
  })

  test('another kind has nothing of it', () => {
    expect(allowsMore(agent({}, 'http'), agent({}, 'http'))).toEqual([])
    expect(allowsMore(agent({ signed: true }), agent({}, 'http'))).toEqual([])
    expect(placesOf(otherWay(agent(), agent({}, 'http')))).toEqual(['kind'])
  })
})
