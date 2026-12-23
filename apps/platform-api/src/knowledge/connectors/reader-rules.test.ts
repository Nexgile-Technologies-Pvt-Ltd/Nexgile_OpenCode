/**
 * SRC-7 (#910): the table "Who reads the copy" of docs/specs/knowledge-sources.md and `READER_RULES` are the same, and each of its
 * rows is tried: the made-up SharePoint or Confluence gets a permission of that kind, and what a connector makes of it is who the
 * row says. How deep a group goes and how many people are in it is worked out over what is stored:
 * ../__tests__/knowledge-reader-rules.integration.ts has that, and what a person finds.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { resolve } from 'node:path'
import { createFakeConfluence, type ConfluenceSpace, type Reader } from '../../../test/fakes/fake-confluence.ts'
import type { FakeSiteGroup, FakePerson, ItemGrant } from '../../../test/fakes/fake-graph.ts'
import { askFor, CONFLUENCE_READER_SCOPES, openReadersWorld, READERS_APP, READERS_CERTIFICATE, soon, whoReads, type ReadersWorld } from '../../../test/helpers/readers-world.ts'
import { READER_RULES, type ReaderRule, type ReaderRuleId } from './reader-rules.ts'
import { NOTHING_KNOWN, type FileReaders, type ReadersFound } from './readers.ts'

let world: ReadersWorld
beforeAll(async () => {
  world = await openReadersWorld()
})
afterAll(() => world.stop())
beforeEach(() => world.clean())

const COMPANY_RIGHT = 'User.Read.All'
const at = (name: string) => `${name.toLowerCase()}@fabrikam.test`
/** Who comes in, by name; `closed`: the file is closed because of this permission. */
type Expected = readonly string[] | 'closed'

// ── SharePoint ───────────────────────────────────────────────────────────────

/** Ada, Mia and Taro work at the company, Gil is a guest and Old's account is off. Ada has a permission of her own on every file. */
interface Company {
  ada: FakePerson
  mia: FakePerson
  taro: FakePerson
  gil: FakePerson
  graph: ReadersWorld['graph']
}
interface SharePointCase {
  rule: ReaderRuleId
  what: string
  grants(c: Company): ItemGrant[]
  /** The people of a group of the site that has a permission too. */
  siteGroup?(c: Company): FakeSiteGroup['members']
  /** Besides Ada. */
  lets: Expected
  anyoneLink?: true
}
const claim = (loginName: string): ItemGrant => ({ unknown: { grantedToV2: { siteUser: { loginName, displayName: 'x' }, user: { displayName: 'x' } } } })
const EVERYONE_CLAIM = 'c:0(.s|true'
const MEMBERS = ['mia', 'taro'] as const

const SHAREPOINT: readonly SharePointCase[] = [
  { rule: 'person', what: 'a person', grants: ({ mia }) => [{ person: mia }], lets: ['mia'] },
  { rule: 'person', what: 'a person in a group of the site', grants: () => [], siteGroup: ({ mia }) => [mia], lets: ['mia'] },
  { rule: 'guest', what: 'a guest, by the address and not by the sign-in name the company gives them', grants: ({ gil }) => [{ person: gil }], lets: ['gil'] },
  {
    rule: 'guest', what: 'somebody from outside who was invited and has to sign in', lets: ['gil'],
    grants: () => [{ unknown: { invitation: { email: at('Gil'), signInRequired: true } } }],
  },
  { rule: 'guest', what: 'somebody invited by a link that asks for no sign-in', grants: () => [{ unknown: { invitation: { email: at('Gil'), signInRequired: false } } }], lets: [] },
  { rule: 'group', what: 'a group of Entra ID', grants: ({ graph, mia }) => [{ group: graph.group('HR', [mia]) }], lets: ['mia'] },
  { rule: 'group', what: 'a group of Entra ID in a group of the site', grants: () => [], siteGroup: ({ graph, mia }) => [graph.group('HR', [mia])], lets: ['mia'] },
  { rule: 'nested_group', what: 'three groups in each other', grants: ({ graph, mia, taro }) => [{ group: graph.group('Outer', [graph.group('Middle', [graph.group('Inner', [mia])]), taro]) }], lets: ['mia', 'taro'] },
  { rule: 'dynamic_group', what: 'a group that a rule fills', grants: ({ graph, mia }) => [{ group: graph.group('All of HR', [mia], { dynamic: true }) }], lets: ['mia'] },
  { rule: 'group_owners', what: 'the owners of a group', grants: ({ graph, mia }) => [claim(`c:0o.c|federateddirectoryclaimprovider|${graph.group('HR', [mia]).id}_o`)], lets: [] },
  { rule: 'group_owners', what: 'the owners of a group in a group of the site', grants: () => [], siteGroup: ({ graph, mia, taro }) => [{ login: `c:0o.c|federateddirectoryclaimprovider|${graph.group('HR', [mia]).id}_o` }, taro], lets: ['taro'] },
  { rule: 'link_people', what: 'a link for certain people, a guest too', grants: ({ mia, gil }) => [{ link: 'users', people: [mia, gil] }], lets: ['gil', 'mia'] },
  { rule: 'link_people', what: 'a link for a group', grants: ({ graph, mia }) => [{ link: 'users', people: [graph.group('HR', [mia])] }], lets: ['mia'] },
  { rule: 'link_company', what: 'a link for people in the company', grants: () => [{ link: 'organization' }], lets: MEMBERS },
  { rule: 'link_anyone', what: 'a link for anyone who has it', grants: () => [{ link: 'anonymous' }], lets: [], anyoneLink: true },
  { rule: 'link_anyone', what: 'a link for anyone, with the people it was used by', grants: ({ mia }) => [{ link: 'anonymous', people: [mia] }], lets: [], anyoneLink: true },
  { rule: 'link_existing', what: 'a link for who has access already', grants: ({ mia }) => [{ link: 'existingAccess', people: [mia] }], lets: [] },
  { rule: 'everyone_but_guests', what: 'everyone except external users', grants: () => [{ everyoneExceptExternal: true }], lets: MEMBERS },
  { rule: 'everyone_but_guests', what: 'the same in a group of the site', grants: () => [], siteGroup: () => ['everyone-except-external'], lets: MEMBERS },
  { rule: 'everyone', what: 'Everyone', grants: () => [claim(EVERYONE_CLAIM)], lets: MEMBERS },
  { rule: 'everyone', what: 'All users, in a group of the site', grants: () => [], siteGroup: () => [{ login: 'c:0!.s|windows' }], lets: MEMBERS },
  { rule: 'app', what: 'an app', grants: () => [{ unknown: { grantedToV2: { application: { id: 'x', displayName: 'Bot' } } } }], lets: [] },
  { rule: 'app', what: 'the system account and an app in a group of the site', grants: () => [], siteGroup: ({ mia }) => [{ login: 'SHAREPOINT\\system' }, { login: 'i:0i.t|00000003-0000-0ff1-ce00-000000000000|app@sharepoint' }, mia], lets: ['mia'] },
  { rule: 'unknown', what: 'a role that is not described', grants: ({ mia }) => [{ unknown: { grantedToV2: { user: { id: mia.id, email: mia.email } } }, role: 'sp.full mystery' }], lets: 'closed' },
  { rule: 'unknown', what: 'a link for a scope that is not described', grants: () => [{ unknown: { link: { scope: 'partners', type: 'view' } } }], lets: 'closed' },
  { rule: 'unknown', what: 'a permission for something that is neither a person, a group nor an app', grants: () => [{ unknown: { grantedToV2: { agent: { id: 'x' } } } }], lets: 'closed' },
  { rule: 'unknown', what: 'a class of people without a rule', grants: () => [claim('c:0q.t|partners')], lets: 'closed' },
  { rule: 'unknown', what: 'the same in a group of the site', grants: () => [], siteGroup: ({ mia }) => [mia, { login: 'c:0q.t|partners' }], lets: 'closed' },
]

async function inSharePoint(c: SharePointCase, o: { wide?: boolean; right?: boolean } = {}): Promise<{ found: ReadersFound; id: string }> {
  const place = world.sharePoint(o.right === false ? [] : [COMPANY_RIGHT])
  const { graph } = world
  const person = (name: string, more: { guest?: boolean; enabled?: boolean } = {}) => graph.person(name, at(name), more)
  const company: Company = { graph, ada: person('Ada', {}), mia: person('Mia'), taro: person('Taro'), gil: person('Gil', { guest: true }) }
  person('Old', { enabled: false })
  const members = c.siteGroup?.(company)
  if (members) place.site.siteGroup('HR Members', members)
  place.library.permissions('HR/Pay.docx', [{ person: company.ada }, ...c.grants(company), ...(members ? [{ siteGroup: 'HR Members' }] : [])])
  return { found: await (await world.sharePointReaders(place)).of([askFor(place.id)], NOTHING_KNOWN, soon(), o.wide ?? true), id: place.id }
}

// ── Confluence ───────────────────────────────────────────────────────────────

interface ConfluenceCase {
  rule: ReaderRuleId
  what: string
  on: ReadonlyArray<'cloud' | 'datacenter'>
  readers(w: { wiki: ReadersWorld['wiki']; person(name: string): ReturnType<ReadersWorld['wiki']['person']> }): Reader[]
  /** The site lets people in without an account. */
  anonymous?: true
  /** Besides Ada and the connection's account. */
  lets: Expected
}
const BOTH = ['cloud', 'datacenter'] as const
const CONFLUENCE: readonly ConfluenceCase[] = [
  { rule: 'person', what: 'a person', on: BOTH, readers: ({ person }) => [{ person: person('Mia') }], lets: ['mia'] },
  { rule: 'guest', what: 'a guest, who has an account there like everybody', on: BOTH, readers: ({ person }) => [{ person: person('Gil') }], lets: ['gil'] },
  { rule: 'group', what: 'a group', on: BOTH, readers: ({ wiki, person }) => [{ group: wiki.group('staff', [person('Mia')]) }], lets: ['mia'] },
  { rule: 'nested_group', what: 'three groups in each other', on: ['datacenter'], readers: ({ wiki, person }) => [{ group: wiki.group('outer', [person('Taro'), wiki.group('middle', [wiki.group('inner', [person('Mia')])])]) }], lets: ['mia', 'taro'] },
  { rule: 'anonymous', what: 'a space that is open without an account', on: BOTH, readers: () => [{ anonymous: true }], anonymous: true, lets: ['everyone'] },
  { rule: 'anonymous', what: 'a space with that right on a site that is closed', on: BOTH, readers: () => [{ anonymous: true }], lets: [] },
  { rule: 'site_users', what: 'All Confluence users', on: ['cloud'], readers: ({ person }) => (person('Mia'), [{ class: 'all-licensed-users' }]), lets: ['mia', 'wiki-author'] },
  { rule: 'site_admins', what: 'All Confluence admins', on: ['cloud'], readers: () => [{ class: 'all-product-admins' }], lets: [] },
  { rule: 'unknown', what: 'a class of people without a rule', on: ['cloud'], readers: () => [{ class: 'all-partners' }], lets: 'closed' },
]

async function inConfluence(c: ConfluenceCase, product: 'cloud' | 'datacenter', o: { wide?: boolean; right?: boolean } = {}): Promise<{ found: ReadersFound; id: string }> {
  const wiki = (world.wiki = createFakeConfluence({ product, now: () => world.clock }))
  const person = (name: string) => wiki.person(name, at(name))
  const reader = wiki.person('Reader', at('Reader'), { admin: true })
  wiki.anonymousAccess = c.anonymous ?? false
  wiki.token('t', { account: reader, ...(product === 'cloud' ? { scopes: [...CONFLUENCE_READER_SCOPES, ...(o.right === false ? [] : ['read:content-details:confluence'])] } : {}) })
  const space: ConfluenceSpace = wiki.space('HR', 'People', { readers: [{ person: reader }, { person: person('Ada') }, ...c.readers({ wiki, person })] })
  const id = space.addPage({ title: 'Pay' })
  return { found: await (await world.confluenceReaders(space)).of([askFor(id)], NOTHING_KNOWN, soon(), o.wide ?? true), id }
}

// ── the tests ────────────────────────────────────────────────────────────────

/** What was asked without a sign-in; where a site of Cloud is, is always asked so. */
const unsigned = () => world.server.seen.filter((s) => s.signIn === 'none' && s.path !== '/_edge/tenant_info').map((s) => s.path)
const lettingIn = (names: readonly string[]) => [[...names.map((n) => (n === 'everyone' ? n : at(n)))].sort()]
function expectReaders({ found, id }: { found: ReadersFound; id: string }, always: readonly string[], lets: Expected): void {
  expect(found.stopped).toBeNull()
  // a group of the site with a member that has no rule is found out where it is stored
  const closed = [...found.groups.values()].some((g) => g.problem === 'unknown_kind') ? 'unknown_kind' : whoReads(found, id)
  expect(closed).toEqual(lets === 'closed' ? 'unknown_kind' : lettingIn([...always, ...lets]))
  expect([...(found.unknownKinds ?? [])]).toHaveLength(lets === 'closed' ? 1 : 0)
}

test('the guide has the same table in the same words', async () => {
  const guide = await Bun.file(resolve(import.meta.dir, '../../../../../docs/specs/knowledge-sources.md')).text()
  const section = guide.split('\n## Who reads the copy\n')[1]!.split('\n## ')[0]!
  const [, , ...rows] = section.split('\n').filter((line) => line.startsWith('|'))
  const cells = rows.map((row) => row.split('|').slice(1, -1).map((cell) => cell.trim()))
  expect(cells).toEqual(Object.values(READER_RULES).map((r) => [r.kind, r.where, r.readers]))
})

test('each row of the table is tried at each system it is about', () => {
  const tried = (id: string) => ({ SharePoint: SHAREPOINT.some((c) => c.rule === id), Confluence: CONFLUENCE.some((c) => c.rule === id) })
  const wanted = ({ where }: ReaderRule) => ({ SharePoint: where === 'All' || where.includes('SharePoint'), Confluence: where === 'All' || where.includes('Confluence') })
  expect(Object.fromEntries(Object.keys(READER_RULES).map((id) => [id, tried(id)]))).toEqual(Object.fromEntries(Object.entries(READER_RULES).map(([id, rule]) => [id, wanted(rule)])))
})

describe('SharePoint', () => {
  test.each(SHAREPOINT.map((c) => [c.rule, c.what, c] as const))('%s: %s', async (_rule, _what, c) => {
    const read = await inSharePoint(c)
    expectReaders(read, ['ada'], c.lets)
    if (c.lets !== 'closed') expect((read.found.files.get(read.id) as Extract<FileReaders, { layers: unknown }>).anyoneLink ?? false).toBe(c.anyoneLink ?? false)
  })

  const ofCompany = SHAREPOINT.filter((c) => READER_RULES[c.rule].lets === 'company')
  test.each(ofCompany.map((c) => [c.what, c] as const))('%s lets nobody in while the switch is off or the right is missing', async (_what, c) => {
    expectReaders(await inSharePoint(c, { wide: false }), ['ada'], [])
    expect(world.server.seen.filter((s) => s.path.includes('/users?'))).toHaveLength(0)
    const without = await inSharePoint(c, { right: false })
    expectReaders(without, ['ada'], [])
    expect(without.found.groups.get('company')).toMatchObject({ problem: 'unread', members: [] })
    expect(world.noted).toEqual([])
  })

  test('the word for what has no rule says the kind, and not who it is for', async () => {
    const words = async (rows: ItemGrant[]) => [...(await inSharePoint({ rule: 'unknown', what: '', grants: () => rows, lets: 'closed' })).found.unknownKinds!]
    expect(await words([claim('c:0q.t|partners|ada@fabrikam.test')])).toEqual(['claim c:0q.t'])
    expect(await words([{ unknown: { link: { scope: 'partners' } } }])).toEqual(['link partners'])
    expect(await words([{ unknown: { grantedToV2: { agent: { displayName: 'Ada' } } } }])).toEqual(['identity agent'])
    expect(await words([{ unknown: { grantedToV2: {} }, role: 'sp.a role\n"with" <signs>' }])).toEqual(['role sp.a role__with_ _signs_'])
  })

  test('people of a group whom the app may not read are not nobody', async () => {
    const place = world.sharePoint()
    world.graph.app({ clientId: READERS_APP, certificate: READERS_CERTIFICATE, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })
    const hr = world.graph.group('HR', [world.graph.person('Mia', at('Mia'))])
    place.library.permissions('HR/Pay.docx', [{ group: hr }])
    const found = await (await world.sharePointReaders(place)).of([askFor(place.id)], NOTHING_KNOWN, soon())
    expect(found.groups.get(`group:${hr.id}`)).toMatchObject({ problem: 'unread', members: [] })
  })
})

for (const product of BOTH) {
  describe(`Confluence, ${product}`, () => {
    const cases = CONFLUENCE.filter((c) => c.on.includes(product))
    test.each(cases.map((c) => [c.rule, c.what, c] as const))('%s: %s', async (_rule, _what, c) => {
      expectReaders(await inConfluence(c, product), ['ada', 'reader'], c.lets)
      // whether a space is open is asked without the token
      expect(unsigned().length).toBeGreaterThan(0)
      expect(unsigned().every((path) => /\/space(?:s\/\d+|\/HR)$/.test(path))).toBe(true)
    })

    test.each(cases.filter((c) => ['company', 'everyone'].includes(READER_RULES[c.rule].lets)).map((c) => [c.what, c] as const))('%s lets nobody in while the switch is off', async (_what, c) => {
      expectReaders(await inConfluence(c, product, { wide: false }), ['ada', 'reader'], [])
      expect(unsigned()).toHaveLength(0)
    })

    if (product === 'cloud') {
      test('all people of the site need a right of the token, and are at most what the search tells', async () => {
        const users = CONFLUENCE.find((c) => c.rule === 'site_users')!
        const without = await inConfluence(users, 'cloud', { right: false })
        expectReaders(without, ['ada', 'reader'], [])
        expect(without.found.groups.get('company')).toMatchObject({ problem: 'unread' })
        const many: ConfluenceCase = { ...users, readers: ({ person }) => (Array.from({ length: 10_000 }, (_, i) => person(`P${i}`)), [{ class: 'all-licensed-users' }]) }
        expect((await inConfluence(many, 'cloud')).found.groups.get('company')).toMatchObject({ problem: 'group_too_large', members: [] })
        expect(world.noted).toEqual([])
      }, 60_000)
    }

    test('when nobody says whether the space is open, what was open within a day is asked again, and nothing else is taken for open', async () => {
      const open = CONFLUENCE.find((c) => c.rule === 'anonymous' && c.anonymous)!
      const { id } = await inConfluence(open, product)
      const space = world.wiki.space('HR', 'People')
      const ask = async (known: boolean) => {
        const found = await (await world.confluenceReaders(space)).of([askFor(id)], { groups: async () => new Set(), people: async () => new Set(known ? ['everyone'] : []) }, soon())
        return whoReads(found, id)
      }
      world.server.fail({ path: product === 'cloud' ? /^\/wiki\/api\/v2\/spaces\/\d+$/ : /\/rest\/api\/space\/HR$/, times: 100 }, { kind: 'status', status: 503 })
      expect(await ask(true)).toBe('not read: unavailable')
      expect(await ask(false)).toEqual(lettingIn(['ada', 'reader']))
      world.server.clearFaults()
      expect(await ask(true)).toEqual(lettingIn(['ada', 'everyone', 'reader']))
      expect(world.noted).toEqual([])
    })
  })
}
