import { describe, expect, test } from 'bun:test'
import { CallFailure } from '@nexgile/agent-runtime/connectors'
import { SecretUnreadable } from '@nexgile/agent-runtime/secrets'
import { readAreaForTests } from '../area-for-tests.ts'
import { connectionsForTests, connectionsSent, lentBy, withConnections } from '../connections-for-tests.ts'
import type { ConnectionSettings } from '../connectors-part.ts'
import type { Settings } from '../settings.ts'

const http = (name: string, more: Partial<ConnectionSettings> = {}): ConnectionSettings => ({ name, kind: 'http', settings: { url: `https://${name}.example.com`, sign_in: 'bearer' }, forTests: true, test: true, secret: 'stored', ...more })
/** `all`: what holds now. `file`: what the settings file says. */
function world(all: ConnectionSettings[], file: ConnectionSettings[] = [], values: Record<string, string | Error> = {}) {
  const looked: string[] = []
  const settings = { areas: [{ id: 'other', features: [], connections: [] }, { id: 'office', features: ['connections', 'settings'], connections: file }] } as unknown as Settings
  const deps = {
    settings,
    now: { look: async () => {}, of: () => ({ all }) as never, ofFile: (_: string, name: string) => file.find((one) => one.name === name) ?? null },
    secrets: {
      async look(_: string, name: string) {
        looked.push(name)
        const value = values[name] ?? new SecretUnreadable('not_there', `The area has no secret "${name}".`)
        if (value instanceof Error) throw value
        return { value, wasCut: false }
      },
    },
    accounts: {
      async lend(_: string, name: string) {
        const value = values[`${name} account`] ?? new CallFailure('not_sent', 'no_secret', `No account of the area is connected to "${name}" yet.`)
        if (value instanceof Error) throw value
        return { access: value, refresh: null, seconds: null, scope: 'read', others: { 'https://files/.default': 'other' } }
      },
    },
  }
  return { deps, settings, looked, sent: () => connectionsForTests(deps, 'office') }
}

describe('what the program of the tests is told of the connections of an area', () => {
  test('nothing of those that it reads in the settings file by itself, and no secret of one for real work', async () => {
    const [own, real] = [http('own', { secret: { env: 'OWN_KEY' } }), http('real', { test: undefined, forTests: false })]
    const { sent, looked } = world([own, real], [structuredClone(own)], { real: 'MARKER' })
    const { connections, secrets, noWay, features } = await sent()
    expect(connections).toEqual([{ name: 'real', kind: 'http', settings: real.settings, forTests: false, hasSecret: true }])
    expect([secrets, noWay, looked, features]).toEqual([{}, {}, [], ['connections', 'settings']])
  })

  test('one of a page, also in the place of one of the file, and one whose secret only the Runtime has', async () => {
    const file = [http('ledger', { secret: { env: 'OLD' } }), http('kept'), http('named', { secret: { named: 'ours' } })]
    const { sent, settings } = world([http('ledger', { settings: { url: 'https://new.example.com' } }), file[1]!, file[2]!, http('open', { secret: null })], file, { ledger: 'a', kept: 'b', named: 'c' })
    const now = await sent()
    expect(now.secrets).toEqual({ ledger: 'a', kept: 'b', named: 'c' })
    // it comes through a pipe
    const own = withConnections(settings, 'office', connectionsSent.parse(JSON.parse(JSON.stringify(now))))
    expect(own.areas[1]!.connections).toEqual([
      http('ledger', { settings: { url: 'https://new.example.com' }, secret: { env: 'connection ledger' } }), http('kept', { secret: { env: 'connection kept' } }), http('named', { secret: { env: 'connection named' } }), http('open', { secret: null }),
    ])
    expect(own.areas[0]).toBe(settings.areas[0]!)
    expect(JSON.stringify(own)).not.toMatch(/"(?:a|b|c)"/)
    expect(lentBy(now).secrets).toEqual({ 'connection ledger': 'a', 'connection kept': 'b', 'connection named': 'c' })
  })

  test('why one has no way: nobody has given its secret, it cannot be read, or it leads to a worker. Nothing of where a secret lies is said to Studio', async () => {
    const away = new SecretUnreadable('away', 'The key service at https://vault.inside.example.com does not answer.')
    const denied = new SecretUnreadable('not_allowed', 'https://vault.inside.example.com says no.')
    const { sent } = world([http('new'), http('slow'), http('shut'), { ...http('shop'), kind: 'worker', secret: null, settings: { functions: {} } }], [], { slow: away, shut: denied })
    const { noWay, connections } = await sent()
    expect(noWay).toEqual({
      new: 'Nobody has given the secret of the connection "new" yet. An administrator of the area does it on the page of the connection.',
      slow: 'The secret of the connection "slow" cannot be read at the moment. An administrator of the area sees on the page of the connection why.',
      shut: 'The secret of the connection "shut" cannot be read. An administrator of the area sees on the page of the connection why.',
      shop: expect.stringContaining('leads to a worker, and no worker comes to tests that somebody starts in Studio'),
    })
    expect(connections.find(({ name }) => name === 'shop')?.test).toBeUndefined()
    // the database is away: that is no mistake of the connection
    await expect(world([http('new')], [], { new: new Error('no database') }).sent()).rejects.toThrow('no database')
  })

  test('the account of the area at a system that all tests share, and none for a system that is made for each test', async () => {
    const consent = { app: 'todoist', sign_in: { area: { client_id: 'ours' } } }
    const ofFile = http('from-file', { kind: 'app', settings: consent, secret: { env: 'CLIENT' } })
    const made = http('made', { kind: 'app', settings: consent, test: { worlds: 'http://127.0.0.1:4154/_dev/worlds', system: 'todoist', leaveOut: [], account: 'nora' } })
    const { sent } = world([ofFile, http('todo', { kind: 'app', settings: consent }), http('nobody', { kind: 'app', settings: consent }), made], [ofFile], { 'from-file': 'client', 'from-file account': 'one', todo: 'client', 'todo account': 'two', nobody: 'client', made: 'client' })
    const { accounts, noWay } = await sent()
    expect(Object.entries(accounts).map(([name, { access, refresh, scope, others }]) => [name, access, refresh, scope, others])).toEqual(['one', 'two'].map((access, at) => [['from-file', 'todo'][at]!, access, null, 'read', { 'https://files/.default': 'other' }]))
    expect(noWay).toEqual({ nobody: 'No account of the area is connected to "nobody" yet.' })
  })

  test('what stands in the test itself comes without a secret: its sites and its settings are known', async () => {
    const web = http('web', { kind: 'web', settings: { sites: ['example.com'] }, secret: 'stored' })
    const { connections, secrets, noWay } = await world([web], [], { web: 'MARKER' }).sent()
    expect([connections.map(({ name, test: forTests, hasSecret }) => [name, forTests, hasSecret]), secrets, noWay]).toEqual([[['web', undefined, true]], {}, {}])
  })
})

test('a line that is no such line is refused', () => {
  expect(() => readAreaForTests('{}')).toThrow()
  expect(() => readAreaForTests('{"models":{},"connections":{"features":["nothing-like-this"]}}')).toThrow()
})
