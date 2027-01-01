/** What a connection means for whoever may save one on a page: where it leads, and what a second administrator has to agree to. */
import { describe, expect, test } from 'bun:test'
import { formsOfArea } from '@nexgile/agent-runtime/connectors'
import type { JsonObject } from '@nexgile/agent-runtime/contracts'
import { allowsMore, identityOf, kindOfPages, otherWay } from '../area-settings/connection-kinds.ts'
import type { ConnectionSettings } from '../connectors-part.ts'
import { ConnectionForms } from '../routes/connections.ts'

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

test('another authority for the certificate of a server of the company leads elsewhere, as another server does', () => {
  const n8n = (more: JsonObject = {}): ConnectionSettings => ({ ...agent({}, 'app'), settings: { app: 'n8n', sign_in: 'key', fields: { host: 'flows.acme.test' }, ...more } })
  const ca = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----'
  expect(placesOf(otherWay(n8n(), n8n({ ca })))).toEqual(['settings.ca'])
  expect(placesOf(otherWay(n8n({ ca }), n8n({ fields: { host: 'other.acme.test' }, ca })))).toEqual(['settings.fields'])
  expect(otherWay(n8n({ ca }), n8n({ ca, at_once: 3 }))).toEqual([])
})

test('what waits for the yes of a person now goes out without it only when a second administrator agrees', () => {
  const github = (asks_nobody?: string[]): ConnectionSettings => ({ ...agent({}, 'app'), settings: { app: 'github', ...(asks_nobody && { asks_nobody }) } as JsonObject })
  const more = allowsMore(github(), github(['publish-release']))
  expect(placesOf(more)).toEqual(['settings.asks_nobody'])
  expect(more[0]!.message).toBe('has more in it: nobody would be asked before "publish-release" any longer')
  expect(allowsMore(github(['a']), github(['a', 'b', 'c', 'd', 'e']))[0]!.message).toEndWith('before "b", "c", "d" and 1 more any longer')
  for (const [from, to] of [[['a', 'b'], ['b']], [['a'], undefined], [['a', 'b'], ['b', 'a']]] as const) expect(allowsMore(github([...from]), github(to && [...to]))).toEqual([])
})

describe('mailboxes of a program and beside an account', () => {
  const office = (way: string, acts_for?: string[], client_id = 'one'): ConnectionSettings => ({ ...agent({}, 'app'), settings: { app: 'microsoft-365', sign_in: { [way]: { client_id, ...(acts_for && { acts_for }) } } } as JsonObject })
  const [desk, invoices] = ['service-desk@acme.test', 'invoices@acme.test'] as const

  test('a program gets one more only from a second administrator, also the first one', () => {
    for (const way of ['program', 'certificate']) {
      expect(placesOf(allowsMore(office(way, [desk]), office(way, [desk, invoices])))).toEqual([`settings.sign_in.${way}.acts_for`])
      expect(placesOf(allowsMore(office(way), office(way, [desk])))).toEqual([`settings.sign_in.${way}.acts_for`])
      expect(allowsMore(office(way, [desk, invoices]), office(way, [invoices]))).toEqual([])
    }
  })

  test('an account reaches only what somebody has opened to it, so one administrator is enough', () => {
    for (const way of ['area', 'person']) expect(allowsMore(office(way, [desk]), office(way, [desk, invoices]))).toEqual([])
  })

  test('the secret stays with another list, and not with another program', () => {
    for (const way of ['program', 'certificate', 'area', 'person']) {
      expect(otherWay(office(way), office(way, [desk]))).toEqual([])
      expect(identityOf(office(way).settings)).toBe(identityOf(office(way, [desk]).settings))
      expect(identityOf(office(way, [desk]).settings)).not.toBe(identityOf(office(way, [desk], 'two').settings))
    }
  })
})

describe('the web', () => {
  const web = (settings: JsonObject): ConnectionSettings => ({ ...agent({}, 'web'), settings: { search: 'brave', sites: ['post.example.com', '*.customs.example.com'], ...settings } })

  test('something is sent only to the search, wherever it is, and no site is asked for', () => {
    const { addresses } = kindOfPages('web')
    expect(addresses(web({}).settings)).toEqual([{ path: ['settings', 'search'], address: 'https://api.search.brave.com/res/v1' }])
    expect(addresses(web({ url: 'https://search.example.com/v1' }).settings)).toEqual([{ path: ['settings', 'url'], address: 'https://search.example.com/v1' }])
    expect(addresses({ sites: ['post.example.com'] })).toEqual([])
    expect(kindOfPages('web').inside!(web({ inside: ['a.example.com', 'b.example.com'] }).settings)).toEqual([{ path: ['settings', 'inside', '0'], host: 'a.example.com' }, { path: ['settings', 'inside', '1'], host: 'b.example.com' }])
  })

  test('another search leads elsewhere, also under the same address, and other sites do not', () => {
    expect(placesOf(otherWay(web({}), web({ search: 'tavily' })))).toEqual(['settings.search', 'settings.url'])
    expect(placesOf(otherWay(web({}), web({ url: 'https://search.example.com/v1' })))).toEqual(['settings.url'])
    expect(otherWay(web({}), web({ url: 'https://api.search.brave.com/res/v1' }))).toEqual([])
    expect(placesOf(otherWay(web({}), web({ tls: 'off' })))).toEqual(['settings.tls'])
    expect(otherWay(web({}), web({ sites: ['*'], country: 'DE', at_once: 2 }))).toEqual([])
  })

  test('a site more, a rule less and a browser need a second administrator, and the other way round nobody is needed', () => {
    const strict = web({ never: ['old.customs.example.com'], hide: ['iban', 'name'] })
    const more = allowsMore(strict, web({ sites: ['post.example.com', '*.customs.example.com', 'news.example.com'], inside: ['post.example.com'], hide: ['iban'], browser: true, forms: ['post.example.com'] }))
    expect(more.map(({ path, message }) => `${path.join('.')} ${message}`)).toEqual([
      'settings.sites has more in it: news.example.com', 'settings.inside has more in it: post.example.com', 'settings.forms has more in it: post.example.com',
      'settings.never has less in it: old.customs.example.com could be opened', 'settings.hide has less in it: a search could say name', 'settings.browser is new: pages would be opened in a browser, too',
    ])
    expect(allowsMore(web({ inside: ['post.example.com'], browser: true, forms: ['post.example.com'] }), strict).map(({ path }) => path)).toEqual([['settings', 'hide']])
    expect(allowsMore(web({ hide: ['iban'], browser: true }), web({ hide: ['iban', 'name'] }))).toEqual([])
    // one page below what was allowed is no more, and all below one page is
    expect(allowsMore(web({}), web({ sites: ['post.example.com', 'import.customs.example.com', '*.import.customs.example.com'] }))).toEqual([])
    expect(placesOf(allowsMore(web({ sites: ['post.example.com'] }), web({ sites: ['*.post.example.com'] })))).toEqual(['settings.sites'])
    expect(placesOf(allowsMore(web({}), web({ sites: ['*'] })))).toEqual(['settings.sites'])
    expect(allowsMore(web({ sites: ['*'] }), web({}))).toEqual([])
    // what is hidden anyway counts as written
    expect(placesOf(allowsMore(web({}), web({ hide: [] })))).toEqual(['settings.hide'])
  })
})

describe('a document system from which sources of knowledge bases read', () => {
  const SITE = 'https://fabrikam.sharepoint.com/sites/it'
  const documents = (settings: JsonObject): ConnectionSettings => ({ ...agent({}, 'document_system'), settings })
  const sharepoint = (more: JsonObject = {}) => documents({ system: 'sharepoint', tenant: 'fabrikam.test', client_id: 'reader', sites: [SITE], sign_in: 'certificate', ...more })
  const wiki = (more: JsonObject = {}) => documents({ system: 'confluence_data_center', url: 'https://confluence.acme.test/wiki', sign_in: 'token', ...more })

  test('only an address that somebody has written is looked at, because the clouds have addresses that the Runtime knows', () => {
    const { addresses, switch: part, machineAt } = kindOfPages('document_system')
    expect([sharepoint(), documents({ system: 'google_drive', sign_in: 'key' }), wiki()].map(({ settings }) => addresses(settings))).toEqual([[], [], [{ path: ['settings', 'url'], address: 'https://confluence.acme.test/wiki' }]])
    expect(part).toBe('knowledge')
    // the machine signs in with an identity of its own, which nobody has given for this connection
    expect([sharepoint(), sharepoint({ sign_in: { machine: { identity: 'reader' } } })].map(({ settings }) => machineAt!(settings))).toEqual([null, 'graph.microsoft.com'])
  })

  test('another system, tenant, account or address leads elsewhere, and a site more needs a second administrator', () => {
    expect(placesOf(otherWay(sharepoint(), sharepoint({ tenant: 'other.test', client_id: 'other' })))).toEqual(['settings.tenant', 'settings.client_id'])
    expect(placesOf(otherWay(sharepoint(), sharepoint({ sign_in: 'secret' })))).toEqual(['settings.sign_in'])
    expect(placesOf(otherWay(wiki(), wiki({ url: 'https://wiki.acme.test' })))).toEqual(['settings.url'])
    expect(placesOf(otherWay(wiki(), wiki({ tls: 'off' })))).toEqual(['settings.tls'])
    expect(otherWay(wiki(), wiki({ tls: 'verify' }))).toEqual([])
    expect(otherWay(sharepoint(), sharepoint({ sites: ['https://fabrikam.sharepoint.com/sites/board'] }))).toEqual([])

    const more = allowsMore(sharepoint(), sharepoint({ sites: [SITE, 'https://fabrikam.sharepoint.com/sites/board'] }))
    expect(more.map(({ path, message }) => `${path.join('.')} ${message}`)).toEqual(['settings.sites has more in it: https://fabrikam.sharepoint.com/sites/board'])
    // the same site in other words, and one less
    expect(allowsMore(sharepoint({ sites: [SITE, 'https://fabrikam.sharepoint.com'] }), sharepoint({ sites: [`${SITE}/Documents/`] }))).toEqual([])
    expect(allowsMore(wiki(), wiki())).toEqual([])
  })
})

test('the answer about the forms leaves out no field, however deep it lies', () => {
  const all = formsOfArea({ hasFiles: true, hasBrowser: true, hasKnowledge: true, hasApps: true, hasComputers: true, hasWorkbench: true })
  expect(ConnectionForms.parse(all) as unknown).toEqual(all)
  const web = all.forms.find(({ kind }) => kind === 'web')!
  const at = (fields: typeof web.fields, [name, ...rest]: string[]): unknown => {
    const one = fields.find((field) => field.name === name)
    return rest.length === 0 ? one : at(one!.fields!, rest)
  }
  expect(at(web.fields, ['packages', 'pypi', 'login', 'name'])).toMatchObject({ type: 'text', isRequired: true })
})
