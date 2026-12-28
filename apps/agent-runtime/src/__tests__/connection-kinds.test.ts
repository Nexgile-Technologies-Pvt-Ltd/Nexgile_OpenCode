/** What a connection means for whoever may save one on a page: where it leads, and what a second administrator has to agree to. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { allowsMore, identityOf, kindOfPages, otherWay } from '../area-settings/connection-kinds.ts'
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

describe('a service account that works in the name of people', () => {
  const mail = (acts_for: string[], more: JsonObject = {}): ConnectionSettings => ({ ...agent({}, 'app'), settings: { app: 'mail', sign_in: { service_account: { acts_for } }, ...more } })
  const [desk, mia, ben] = ['service-desk@acme.test', 'mia@acme.test', 'ben@acme.test'] as const

  test('somebody else on its list needs a second administrator, and the key stays', () => {
    const more = allowsMore(mail([desk]), mail([desk, mia, ben]))
    expect(placesOf(more)).toEqual(['settings.sign_in.service_account.acts_for'])
    expect(more[0]!.message).toBe('has more in it: it would work in the name of mia@acme.test, ben@acme.test, too')
    expect(allowsMore(mail([desk]), mail([desk, 'a@acme.test', 'b@acme.test', 'c@acme.test', 'd@acme.test', 'e@acme.test']))[0]!.message).toEndWith('a@acme.test, b@acme.test, c@acme.test and 2 more, too')
    expect(otherWay(mail([desk]), mail([desk, mia]))).toEqual([])
    expect(identityOf(mail([desk]).settings)).toBe(identityOf(mail([mia]).settings))
  })

  test('whoever goes from the list, another order and other letters need nobody', () => {
    expect(allowsMore(mail([desk, mia]), mail([mia]))).toEqual([])
    expect(allowsMore(mail([desk, mia]), mail([mia, 'Service-Desk@Acme.test']))).toEqual([])
  })

  test('another way to sign in leads elsewhere, and another program is somebody else', () => {
    const program = (client_id: string): ConnectionSettings => ({ ...mail([]), settings: { app: 'mail', sign_in: { program: { client_id } } } })
    expect(placesOf(otherWay(program('one'), mail([desk])))).toEqual(['settings.sign_in'])
    expect(otherWay(program('one'), program('two'))).toEqual([])
    expect(identityOf(program('one').settings)).not.toBe(identityOf(program('two').settings))
    expect(allowsMore(program('one'), mail([desk]))).toEqual([])
  })
})
