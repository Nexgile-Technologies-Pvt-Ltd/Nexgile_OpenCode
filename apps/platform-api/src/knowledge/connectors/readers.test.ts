/**
 * SRC-6.3 (#909), SRC-12 (#915): who may read an original, asked of the made-up Microsoft, Google and Confluence (`test/fakes/`) over
 * HTTP, through a real session. What is stored of the answers, and when it is asked again, is in
 * ../__tests__/knowledge-source-readers.integration.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { KNOWLEDGE_CONNECTION_RIGHTS } from '@nexgile/platform-client'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../test/fakes/fake-confluence.ts'
import type { FakeServiceAccount, FakeSharedDrive } from '../../../test/fakes/fake-google-drive.ts'
import type { FakeList } from '../../../test/fakes/fake-graph-lists.ts'
import type { FakeGraph, FakeLibrary, FakePerson, FakeSite } from '../../../test/fakes/fake-graph.ts'
import type { SourceServer } from '../../../test/fakes/source-server.ts'
import { askFor as one, CONFLUENCE_READER_SCOPES, openReadersWorld, READERS_APP as APP, READERS_CERTIFICATE as certificate, soon as signal, whoReads, type ReadersWorld } from '../../../test/helpers/readers-world.ts'
import type { ConnectionCredential } from '../connections/kinds.ts'
import type { ConfluenceReaders } from './confluence-readers.ts'
import { NOTHING_KNOWN, type ReadersKnown, type SourcePrincipal } from './readers.ts'
import { listPlaces } from './sharepoint-lists.ts'
import { pagePlaces } from './sharepoint-pages.ts'
import type { PermissionCalls, PermissionPlaces } from './sharepoint-readers.ts'

let world: ReadersWorld
let server: SourceServer
let noted: ReadersWorld['noted']
let graph: FakeGraph
let wiki: FakeConfluence

beforeAll(async () => {
  world = await openReadersWorld()
  ;({ server, noted } = world)
})
afterAll(() => world.stop())
beforeEach(() => world.clean())

describe('SharePoint', () => {
  let site: FakeSite
  let library: FakeLibrary
  let id = ''

  beforeEach(() => {
    ;({ site, library, id } = world.sharePoint())
    graph = world.graph
  })
  const readers = (credential?: ConnectionCredential, places?: (calls: PermissionCalls) => PermissionPlaces) => world.sharePointReaders({ site, library }, credential, places)
  const read = async (known: ReadersKnown = NOTHING_KNOWN, credential?: ConnectionCredential) => (await readers(credential)).of([one(id)], known, signal())

  test('people, a group of Entra ID with the groups in it, and a group of the site, each once', async () => {
    const [ada, mia, taro, eva] = ['ada', 'mia', 'taro', 'eva'].map((name) => graph.person(name, `${name}@fabrikam.test`)) as [never, never, never, never]
    const inner = graph.group('Payroll', [taro])
    const outer = graph.group('HR', [mia, inner])
    site.siteGroup('HR Members', [eva, outer])
    library.permissions('HR/Pay.docx', [{ person: ada, role: 'write' }, { group: outer }, { siteGroup: 'HR Members' }])
    const found = await read()
    expect(whoReads(found, id)).toEqual([['ada@fabrikam.test', 'eva@fabrikam.test', 'mia@fabrikam.test', 'taro@fabrikam.test']])
    expect(found.stopped).toBeNull()
    expect([...found.groups.values()].every((g) => g.readAt.getTime() === world.clock)).toBe(true)
    // the group that is in a permission and in the site's group was asked for once
    expect(server.seen.filter((s) => s.path.includes(`/groups/${outer.id}/`))).toHaveLength(1)
    // what is inherited from the library is told as the file's own
    library.permissions('HR/Pay.docx', null)
    site.siteGroup('Handbook Visitors', [mia])
    expect(whoReads(await read(), id)).toEqual([['mia@fabrikam.test']])
  })

  test('an app that is not shown every permission believes none of them', async () => {
    library.permissions('HR/Pay.docx', [{ person: graph.person('Ada', 'ada@fabrikam.test') }])
    site.grant(APP, 'read')
    expect(whoReads(await read(), id)).toBe('no_right')
    // no question about the file itself: the answer would be too short, and say nothing of it
    expect(server.seen.filter((s) => s.path.includes('/items/'))).toHaveLength(0)
    site.grant(APP, 'fullcontrol')
    expect(whoReads(await read(), id)).toEqual([['ada@fabrikam.test']])
  })

  test('a link lets in who it names; one for the organisation or for anybody, everyone at once and an unknown kind nobody', async () => {
    const [ada, mia] = [graph.person('Ada', 'ada@fabrikam.test'), graph.person('Mia', 'mia@fabrikam.test')]
    library.permissions('HR/Pay.docx', [{ link: 'users', people: [ada] }, { link: 'organization', people: [mia] }, { link: 'anonymous' }, { everyoneExceptExternal: true }, { unknown: { grantedToV2: { application: { id: 'x', displayName: 'Bot' } } } }])
    expect(whoReads(await read(), id)).toEqual([['ada@fabrikam.test']])
    const until = (at: string) => ({ unknown: { grantedToV2: { user: { id: mia.id, email: mia.email } }, expirationDateTime: at } })
    library.permissions('HR/Pay.docx', [until('2026-12-23T07:59:59Z')])
    expect(whoReads(await read(), id)).toEqual([[]])
    library.permissions('HR/Pay.docx', [until('2026-12-23T08:00:01Z')])
    expect(whoReads(await read(), id)).toEqual([['mia@fabrikam.test']])
    library.permissions('HR/Pay.docx', [until('0001-01-01T00:00:00Z')])
    expect(whoReads(await read(), id)).toEqual([['mia@fabrikam.test']])
    // a role that nobody described to us, and the owners of a group, who are not its members
    library.permissions('HR/Pay.docx', [{ unknown: { grantedToV2: { user: { id: mia.id, email: mia.email } } }, role: 'sp.limited access' }, { unknown: { grantedToV2: { group: { id: mia.id }, siteUser: { loginName: `c:0o.c|federateddirectoryclaimprovider|${mia.id}_o` } } } }])
    expect(whoReads(await read(), id)).toEqual([[]])
    // nobody at all is a list without anybody, not one that is missing
    library.permissions('HR/Pay.docx', [])
    expect(whoReads(await read(), id)).toEqual([[]])
  })

  test('with a secret, or without the right to a group, nobody comes in by it, and the connection is not at fault', async () => {
    const [ada, mia, eva] = [graph.person('Ada', 'ada@fabrikam.test'), graph.person('Mia', 'mia@fabrikam.test'), graph.person('Eva', 'eva@fabrikam.test')]
    site.siteGroup('HR Members', [mia])
    library.permissions('HR/Pay.docx', [{ person: ada }, { siteGroup: 'HR Members' }, { group: graph.group('HR', [eva]) }])
    expect(whoReads(await read(NOTHING_KNOWN, { secret: 'made-up-secret' }), id)).toEqual([['ada@fabrikam.test', 'eva@fabrikam.test']])
    graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected'], sharePointPermissions: [] })
    expect(whoReads(await read(), id)).toEqual([['ada@fabrikam.test']])
    // an app that may read a group and no people gets their ids, which match nobody
    graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })
    expect(whoReads(await read(), id)).toEqual([['ada@fabrikam.test', 'mia@fabrikam.test']])
    expect(noted).toEqual([])
  })

  test('an address that a permission leaves out is looked up; who is known is not, and a known group is not read', async () => {
    const mia = graph.person('Mia', 'mia@fabrikam.test')
    const hr = graph.group('HR', [mia])
    const login = `i:0#.f|membership|${mia.signInName}`
    library.permissions('HR/Pay.docx', [{ unknown: { grantedToV2: { user: { id: mia.id, displayName: 'Mia' }, siteUser: { loginName: login } } } }, { group: hr }])
    const found = await read()
    const [person] = (found.files.get(id) as { layers: SourcePrincipal[][] }).layers[0]!
    expect(person).toEqual({ kind: 'person', externalId: `user:${mia.id}`, address: 'mia@fabrikam.test', signIn: mia.signInName })
    server.forget()
    const again = await read({ groups: async () => new Set([`group:${hr.id}`]), people: async () => new Set([`user:${mia.id}`]) })
    expect(server.seen.filter((s) => /\/(?:users|groups)\//.test(s.path))).toHaveLength(0)
    expect(again.groups.size).toBe(0)
    expect((again.files.get(id) as { layers: SourcePrincipal[][] }).layers[0]).toEqual([{ kind: 'person', externalId: `user:${mia.id}`, address: undefined, signIn: mia.signInName }, { kind: 'group', externalId: `group:${hr.id}`, name: 'HR' }])
    // a person of whom only the sign-in name is told
    library.permissions('HR/Pay.docx', [{ unknown: { grantedToV2: { siteUser: { loginName: 'i:0#.f|membership|Eva@fabrikam.test' } } } }])
    expect(whoReads(await read(), id)).toEqual([['Eva@fabrikam.test']])
  })

  test('many files and more permissions than one answer has; one that is gone or closed is told, and a wait stops the rest', async () => {
    const people = Array.from({ length: 450 }, (_, i) => graph.person(`P${i}`, `p${i}@fabrikam.test`))
    library.permissions('HR/Pay.docx', people.map((person) => ({ person })))
    const ids = Array.from({ length: 30 }, (_, i) => library.addFile(`Rules/${i}.md`, 'x'))
    library.close('Rules/7.md')
    const r = await readers()
    const found = await r.of([one(id), one('gone'), ...ids.map((x) => one(x))], NOTHING_KNOWN, signal())
    expect((whoReads(found, id) as string[][])[0]).toHaveLength(450)
    expect(whoReads(found, 'gone')).toBe('not_found')
    expect(whoReads(found, ids[7]!)).toBe('no_right')
    expect(found.files.size).toBe(32)
    // the top folder is asked once by one reader
    expect(server.seen.filter((s) => s.path.endsWith('/root/permissions'))).toHaveLength(1)
    server.fail({ path: /\/permissions/, times: 100, skip: 5 }, { kind: 'status', status: 429, retryAfter: 7 })
    const some = await r.of(ids.map((x) => one(x)), NOTHING_KNOWN, signal())
    expect(some.stopped).toMatchObject({ code: 'throttled', retryAfter: '7' })
    expect(some.files.size).toBeLessThanOrEqual(5)
    server.clearFaults()
    server.fail({ path: /\/permissions/, times: 100 }, { kind: 'slow', ms: 3000 })
    const at = performance.now()
    expect(whoReads(await r.of([one(ids[0]!)], NOTHING_KNOWN, AbortSignal.timeout(200)), ids[0]!)).toBe('not read: unavailable')
    expect(performance.now() - at).toBeLessThan(1500)
    // what failed is asked again
    server.clearFaults()
    expect((await r.of([one(ids[0]!)], NOTHING_KNOWN, signal())).stopped).toBeNull()
  })

  // KBS-8 (#2001)
  test('files that are broken there: the others are asked about all the same, until too many in a row were broken', async () => {
    const ids = Array.from({ length: 30 }, (_, i) => library.addFile(`Rules/${i}.md`, 'x'))
    const broken = [3, 4, 17]
    for (const at of broken) server.fail({ path: `items/${ids[at]}/permissions`, times: Infinity }, { kind: 'status', status: 500 })
    const found = await (await readers()).of(ids.map((x) => one(x)), NOTHING_KNOWN, signal())
    expect([found.stopped?.code, found.files.size, [...found.broken!].toSorted()]).toEqual(['unavailable', 27, broken.map((at) => ids[at]!).toSorted()])

    server.fail({ path: /\/items\/.*\/permissions/, times: Infinity }, { kind: 'status', status: 500 })
    const none = await (await readers()).of(ids.map((x) => one(x)), NOTHING_KNOWN, signal())
    expect([none.stopped?.code, none.files.size]).toEqual(['unavailable', 0])
    // eight are under way when the fifth has failed
    expect(none.broken!.size).toBeGreaterThanOrEqual(5)
    expect(none.broken!.size).toBeLessThanOrEqual(12)
  })

  describe('a list', () => {
    const people = () => ['ada', 'mia'].map((name) => graph.person(name, `${name}@fabrikam.test`)) as [FakePerson, FakePerson]
    /** Of each file of the list, 2,000 rows in each. */
    async function ofList(list: FakeList, ids: string[], credential?: ConnectionCredential) {
      const r = await readers(credential, (calls) => listPlaces(calls, { siteId: site.id, listId: list.id }))
      const found = await r.of(ids.map((x) => one(x)), NOTHING_KNOWN, signal())
      return ids.map((x) => whoReads(found, x))
    }

    test('who may open the list, and every row in the file with permissions of its own', async () => {
      const [ada, mia] = people()
      const list = site.list('Duties')
      list.fill(3, (i) => ({ Title: `Duty ${i}` }))
      site.siteGroup('Handbook Owners', [ada])
      site.siteGroup('Handbook Visitors', [mia])
      expect(await ofList(list, [list.id])).toEqual([[['ada@fabrikam.test', 'mia@fabrikam.test']]])
      list.permissions([{ siteGroup: 'Handbook Owners', role: 'owner' }, { person: mia }])
      list.permissions([{ person: ada }], 2)
      expect(await ofList(list, [list.id])).toEqual([[['ada@fabrikam.test', 'mia@fabrikam.test'], ['ada@fabrikam.test']]])
      // a row that is gone closes nothing any more
      list.removeRow(2)
      expect(await ofList(list, [list.id])).toEqual([[['ada@fabrikam.test', 'mia@fabrikam.test']]])
    })

    test('a folder with permissions of its own closes the file, since rows below it have them too', async () => {
      const [ada, mia] = people()
      const list = site.list('Duties')
      const folder = list.addFolder('Board')
      list.addRow({ Title: 'Secret' }, undefined, folder)
      list.permissions([{ person: ada, role: 'owner' }, { person: mia }])
      list.permissions([{ person: ada }], folder)
      expect(await ofList(list, [list.id])).toEqual([[['ada@fabrikam.test', 'mia@fabrikam.test'], ['ada@fabrikam.test']]])
    })

    test('of a long list, a row closes the file it is in; more than 100 of them close it to everybody', async () => {
      const [ada, mia] = people()
      const list = site.list('Assets')
      list.fill(6_001, (i) => ({ Title: `Asset ${i}` }))
      list.permissions([{ person: ada, role: 'owner' }, { person: mia }])
      list.permissions([{ person: ada }], 2_001)
      const ids = [1, 2, 3, 4].map((part) => `${list.id}/${part}`)
      const both = ['ada@fabrikam.test', 'mia@fabrikam.test']
      expect(await ofList(list, ids)).toEqual([[both], [both, ['ada@fabrikam.test']], [both], [both]])
      // read with two answers of 5,000 rows each, once for all the files
      expect(server.seen.filter((s) => /\/_api\/web\/lists/.test(s.path))).toHaveLength(2)
      for (let row = 4_001; row <= 4_101; row++) list.permissions([{ person: mia }], row)
      expect((await ofList(list, ids)).map((x) => (typeof x === 'string' ? x : x.length))).toEqual([1, 2, 'own_permissions', 1])
      list.permissions(null, 4_101)
      expect((await ofList(list, ids))[2]).toHaveLength(101)
    })

    test('without a certificate or full control, and when SharePoint does not say which rows, nobody', async () => {
      const [ada] = people()
      const list = site.list('Duties')
      list.fill(3, (i) => ({ Title: `Duty ${i}` }))
      list.permissions([{ person: ada, role: 'owner' }])
      expect(await ofList(list, [list.id], { secret: 'made-up-secret' })).toEqual(['no_right'])
      list.close()
      expect(await ofList(list, [list.id])).toEqual(['no_right'])
      list.close(false)
      server.fail({ path: /\/_api\/web\/lists/, times: 100 }, { kind: 'status', status: 503, retryAfter: 3 })
      expect(await ofList(list, [list.id])).toEqual(['not read: throttled'])
      server.clearFaults()
      expect(await ofList(list, [list.id])).toEqual([[['ada@fabrikam.test']]])
      site.grant(APP, 'read')
      expect(await ofList(list, [list.id])).toEqual(['no_right'])
      expect(noted).toEqual([])
    })
  })

  test('a page of the site: its own permissions, or those of the site; without the library of pages nobody', async () => {
    const [ada, mia] = [graph.person('Ada', 'ada@fabrikam.test'), graph.person('Mia', 'mia@fabrikam.test')]
    site.siteGroup('Handbook Owners', [ada])
    site.siteGroup('Handbook Visitors', [mia])
    const [open, closed, gone] = [site.page('Rules'), site.page('Pay'), site.page('Old')]
    closed.permissions([{ person: ada }])
    gone.remove()
    const ofPages = async () => {
      const r = await readers(undefined, (calls) => pagePlaces(calls, { siteId: site.id, pages: true }))
      const found = await r.of([open, closed, gone].map((p) => one(p.id)), NOTHING_KNOWN, signal())
      return [open, closed, gone].map((p) => whoReads(found, p.id))
    }
    expect(await ofPages()).toEqual([[['ada@fabrikam.test', 'mia@fabrikam.test']], [['ada@fabrikam.test']], 'not_found'])
    site.grant(APP, 'write')
    expect(await ofPages()).toEqual(['no_right', 'no_right', 'no_right'])
    expect(noted).toEqual([])
  })
})

describe('Google Drive', () => {
  let drive: FakeSharedDrive
  let account: FakeServiceAccount
  let id = ''
  const PAY = 'HR/Pay.docx'
  const DIRECTORY = 'admin.googleapis.com'
  const askedDirectory = () => server.seen.filter((s) => s.host === DIRECTORY).map((s) => decodeURIComponent(s.path.split('?')[0]!.replace('/admin/directory/v1/', '')))

  beforeEach(() => {
    ;({ drive, account, id } = world.googleDrive())
  })
  const read = async (known: ReadersKnown = NOTHING_KNOWN, ids: readonly string[] = [id]) => (await world.googleReaders(account)).of(ids.map((x) => one(x)), known, signal())

  test('two readers are these two, and nobody else; our own account is none', async () => {
    drive.share(PAY, 'ada@fabrikam.test')
    drive.share(PAY, 'Mia@fabrikam.test', 'writer')
    const found = await read()
    expect(whoReads(found, id)).toEqual([['Mia@fabrikam.test', 'ada@fabrikam.test']])
    expect((found.files.get(id) as { layers: SourcePrincipal[][] }).layers[0]).toContainEqual({ kind: 'person', externalId: 'address:mia@fabrikam.test', address: 'Mia@fabrikam.test', signIn: null })
    expect(found.stopped).toBeNull()
    drive.share(PAY, 'ada@fabrikam.test', null)
    expect(whoReads(await read(), id)).toEqual([['Mia@fabrikam.test']])
    drive.share(PAY, 'Mia@fabrikam.test', null)
    expect(whoReads(await read(), id)).toEqual([[]])
    expect(noted).toEqual([])
  })

  test('who comes in from the drive, a folder above and the file itself, each once; a group is asked for once', async () => {
    const { google } = world
    const inner = google.group('Payroll', ['taro@fabrikam.test'])
    const hr = google.group('HR', ['mia@fabrikam.test', inner])
    drive.member(hr, 'reader')
    drive.member('boss@fabrikam.test', 'organizer')
    drive.share('HR', 'eva@fabrikam.test')
    drive.share(PAY, 'mia@fabrikam.test')
    const other = drive.addFile('Rules.docx', 'v1')
    const found = await read(NOTHING_KNOWN, [id, other])
    expect(whoReads(found, id)).toEqual([['boss@fabrikam.test', 'eva@fabrikam.test', 'mia@fabrikam.test', 'taro@fabrikam.test']])
    expect(whoReads(found, other)).toEqual([['boss@fabrikam.test', 'mia@fabrikam.test', 'taro@fabrikam.test']])
    expect(askedDirectory().sort()).toEqual([`groups/${hr.email}/members`, `groups/${inner.email}/members`])
    expect([...found.groups.values()].map((g) => [g.name, g.readAt.getTime()])).toEqual([['HR', world.clock], [inner.email, world.clock]])
  })

  test('a folder with limited access: who is named on it and who manages the drive, not the drive’s other members', async () => {
    for (const who of ['ada@fabrikam.test', 'mia@fabrikam.test']) drive.member(who, 'reader')
    drive.member('boss@fabrikam.test', 'organizer')
    expect(whoReads(await read(), id)).toEqual([['ada@fabrikam.test', 'boss@fabrikam.test', 'mia@fabrikam.test']])
    drive.limit('HR')
    // the account sees nothing in it any more
    expect(whoReads(await read(), id)).toBe('not_found')
    drive.share('HR', account, 'writer')
    drive.share('HR', 'mia@fabrikam.test')
    expect(whoReads(await read(), id)).toEqual([['boss@fabrikam.test', 'mia@fabrikam.test']])
    // of the folder itself the others see the name, which opens nothing
    expect(whoReads(await read(NOTHING_KNOWN, [drive.idOf('HR')]), drive.idOf('HR'))).toEqual([['boss@fabrikam.test', 'mia@fabrikam.test']])
  })

  test('a target audience is a domain by its look only: it stands for nobody, and nothing is asked about it', async () => {
    drive.share(PAY, { domain: '03ab12.audience.googledomains.com' })
    drive.share(PAY, 'mia@fabrikam.test')
    const found = await read()
    expect(whoReads(found, id)).toEqual([['mia@fabrikam.test']])
    expect([found.groups.size, askedDirectory()]).toEqual([0, []])
  })

  test('a Viewer is not told; a Contributor of one folder is told of the files in it', async () => {
    drive.member(account, 'reader')
    drive.share(PAY, 'ada@fabrikam.test')
    const other = drive.addFile('Rules.docx', 'v1')
    let found = await read(NOTHING_KNOWN, [id, other])
    expect([whoReads(found, id), whoReads(found, other)]).toEqual(['no_right', 'no_right'])
    drive.share('HR', account, 'writer')
    found = await read(NOTHING_KNOWN, [id, other])
    expect([whoReads(found, id), whoReads(found, other)]).toEqual([[['ada@fabrikam.test']], 'no_right'])
    expect(noted).toEqual([])
  })

  test('a group that is known is not read; one that we may not read has nobody, and the connection is not at fault', async () => {
    const { google } = world
    const hr = google.group('HR', ['mia@fabrikam.test'])
    drive.share(PAY, 'ada@fabrikam.test')
    drive.share(PAY, hr)
    const groups = async () => new Set([`group:${hr.email}`])
    expect((await read({ groups, people: async () => new Set() })).groups.size).toBe(0)
    expect(askedDirectory()).toEqual([])
    const unread = async () => {
      const found = await read()
      expect(whoReads(found, id)).toEqual([['ada@fabrikam.test']])
      return [...found.groups.values()].map((g) => [g.name, g.problem])
    }
    google.admin(account, {})
    expect(await unread()).toEqual([['HR', 'unread']])
    google.admin(account, { groups: true })
    google.api(false, 'admin')
    expect(await unread()).toEqual([['HR', 'unread']])
    google.api(true, 'admin')
    // the sign-in for this alone is refused
    server.fail({ host: 'oauth2.googleapis.com', times: 1, skip: 1 }, { kind: 'status', status: 401 })
    expect(await unread()).toEqual([['HR', 'unread']])
    server.clearFaults()
    // Google tells nobody who is in a group of another company
    drive.share(PAY, hr, null)
    drive.share(PAY, google.group('Partners', ['pat@partners.test'], { outside: true }))
    expect(await unread()).toEqual([['Partners', 'unread']])
    expect(noted).toEqual([])
    // nobody is in a group that is empty
    drive.share(PAY, google.group('Empty', []))
    const both = (await read()).groups
    expect([...both.values()].map((g) => [g.name, g.problem ?? null, g.members.length]).sort()).toEqual([['Empty', null, 0], ['Partners', 'unread', 0]])
  })

  test('each token opens one thing: the drive, the groups or the users', async () => {
    const { google } = world
    google.admin(account, { groups: true, users: true })
    google.user('Mia')
    drive.share(PAY, google.group('HR', ['mia@fabrikam.test']))
    drive.share(PAY, { domain: google.company.domain })
    expect(whoReads(await read(), id)).toEqual([['mia@fabrikam.test']])
    expect(google.signIns().map((scope) => scope.replace('https://www.googleapis.com/auth/', '')).sort()).toEqual(['admin.directory.group.member.readonly', 'admin.directory.user.readonly', 'drive.readonly'])
  })

  test('more permissions, members and users than one answer has', async () => {
    const { google } = world
    google.admin(account, { groups: true, users: true })
    for (let i = 0; i < 250; i++) drive.share(PAY, `p${i}@fabrikam.test`)
    drive.share(PAY, google.group('HR', Array.from({ length: 450 }, (_, i) => `m${i}@fabrikam.test`)))
    drive.share(PAY, { domain: google.company.domain })
    for (let i = 0; i < 1_100; i++) google.user(`u${i}`)
    // a user of another domain of the same company is not one of this domain
    google.user('Sub', { domain: 'sub.fabrikam.test' })
    expect((whoReads(await read(), id) as string[][])[0]).toHaveLength(250 + 450 + 1_100)
    expect(server.seen.filter((s) => s.path.includes('/permissions?'))).toHaveLength(3)
    expect([askedDirectory().filter((p) => p.startsWith('groups/')).length, askedDirectory().filter((p) => p === 'users').length]).toEqual([3, 3])
  })

  test('one that is gone or closed is told, and a wait or a failure stops the rest', async () => {
    const ids = Array.from({ length: 20 }, (_, i) => drive.addFile(`Rules/${i}.md`, 'x'))
    drive.share('Rules/3.md', world.google.group('HR', ['mia@fabrikam.test']))
    const found = await read(NOTHING_KNOWN, ['gone', ...ids])
    expect(whoReads(found, 'gone')).toBe('not_found')
    expect(found.files.size).toBe(21)
    // Google says with a 403, too, that we ask too often: at the drive and at the directory
    for (const [host, of] of [['www.googleapis.com', ids], [DIRECTORY, [ids[3]!]]] as const) {
      for (const status of [403, 429]) {
        server.fail({ host, times: 100 }, { kind: 'status', status, retryAfter: 7 })
        const some = await read(NOTHING_KNOWN, of)
        expect([host, status, some.stopped?.code, some.stopped?.retryAfter, some.files.size]).toEqual([host, status, 'throttled', '7', 0])
        server.clearFaults()
      }
      server.fail({ host, times: 100 }, { kind: 'status', status: 503 })
      expect((await read(NOTHING_KNOWN, of)).stopped).toMatchObject({ code: 'throttled' })
      server.clearFaults()
      server.fail({ host, times: 100 }, { kind: 'status', status: 500 })
      expect((await read(NOTHING_KNOWN, of)).stopped).toMatchObject({ code: 'unavailable' })
      server.clearFaults()
    }
    expect(noted).toEqual([])
  })
})

for (const product of ['cloud', 'datacenter'] as const) {
  describe(`Confluence, ${product}`, () => {
    const cloud = product === 'cloud'
    let space: ConfluenceSpace
    const who = (name: string, o: { emailShown?: boolean } = {}) => wiki.person(name, `${name.toLowerCase()}@fabrikam.test`, o)

    beforeEach(() => {
      wiki = world.wiki = createFakeConfluence({ product, now: () => world.clock })
      const reader = wiki.person('Reader', 'reader@fabrikam.test', { admin: true })
      wiki.token('t', { account: reader, ...(cloud ? { scopes: CONFLUENCE_READER_SCOPES } : {}) })
      space = wiki.space('HR', 'People', { readers: [{ person: reader }, { person: who('Ada') }, { person: who('Mia') }, { group: wiki.group('staff', [who('Taro'), who('Eva')]) }] })
    })
    const reader = () => ({ person: who('Reader') })
    const readers = (organisationKey?: string): Promise<ConfluenceReaders> => world.confluenceReaders(space, { token: 't', ...(organisationKey ? { organisationKey } : {}) })
    const read = async (id: string, known: ReadersKnown = NOTHING_KNOWN, key?: string) => whoReads(await (await readers(key)).of([one(id)], known, signal()), id)
    const SPACE = ['ada@fabrikam.test', 'eva@fabrikam.test', 'mia@fabrikam.test', 'reader@fabrikam.test', 'taro@fabrikam.test']

    test('who sees the space, and each restriction from the page to the top; an attached file as its page', async () => {
      const top = space.addPage({ title: 'Pay' })
      const middle = space.addPage({ title: 'Bands', parent: top })
      const low = space.addPage({ title: 'Band 3', parent: middle })
      expect(await read(low)).toEqual([SPACE])
      wiki.restrict(top, [reader(), { person: who('Ada') }, { group: wiki.group('payroll', [who('Taro')]) }])
      expect(await read(low)).toEqual([SPACE, ['ada@fabrikam.test', 'reader@fabrikam.test', 'taro@fabrikam.test']])
      wiki.restrict(low, [reader(), { person: who('Mia') }, { person: who('Ada') }])
      const found = await read(low)
      expect(found).toHaveLength(3)
      expect(found).toContainEqual(['ada@fabrikam.test', 'mia@fabrikam.test', 'reader@fabrikam.test'])
      expect(await read(middle)).toHaveLength(2)
      const file = wiki.attach(low, 'rates.csv', 'a,b')
      const attached = await (await readers()).of([one(file, low)], NOTHING_KNOWN, signal())
      expect(whoReads(attached, file)).toEqual(found)
      // the page of a file that was never listed is asked first
      expect(await read(file)).toEqual(found)
      wiki.detach(low, 'rates.csv')
      expect(await read(file)).toBe('not_found')
      // a page in the archive is still open to the same people, one in the trash to nobody
      wiki.status(low, 'archived')
      expect(await read(low)).toEqual(found)
      wiki.status(low, 'trashed')
      expect(await read(low)).toBe('not_found')
      // moved from under the restriction since the last listing
      const other = space.addPage({ title: 'Open' })
      wiki.move(middle, other)
      expect(await read(middle)).toEqual([SPACE])
      expect(await read('999999')).toBe('not_found')
      expect(noted).toEqual([])
    })

    test('a space that its people may not be asked of lets nobody in', async () => {
      const page = space.addPage({ title: 'Pay' })
      if (cloud) {
        // the right to read spaces is one of the connection's own; without the ones for people nobody has an address
        wiki.token('t', { account: who('Reader'), scopes: [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud] })
        expect(await read(page)).toEqual([['-']])
      } else {
        wiki.token('t', { account: wiki.person('Plain', 'plain@fabrikam.test') })
        wiki.spaceReaders('HR', [{ person: wiki.person('Plain', 'plain@fabrikam.test') }])
        expect(await read(page)).toBe('no_right')
      }
      expect(noted).toEqual([])
    })

    test('access for people without an account lets nobody in; a group that is known is not read', async () => {
      const page = space.addPage({ title: 'Pay' })
      const staff = wiki.group('staff', [who('Taro')])
      wiki.spaceReaders('HR', [{ anonymous: true }, { group: staff }])
      expect(await read(page)).toEqual([['taro@fabrikam.test']])
      server.forget()
      const found = await (await readers()).of([one(page)], { groups: async () => new Set([`group:${cloud ? staff.id : staff.name}`]), people: async () => new Set() }, signal())
      expect(server.seen.filter((s) => s.path.includes('/group/'))).toHaveLength(0)
      expect(found.groups.size).toBe(0)
      expect(found.stopped).toBeNull()
    })

    test('an answer that is late or refused leaves the page unread', async () => {
      const page = space.addPage({ title: 'Pay' })
      server.fail({ path: cloud ? /\/permissions/ : /\/restriction\//, times: 100 }, { kind: 'status', status: 503, retryAfter: 3 })
      expect(await read(page)).toBe('not read: throttled')
      server.clearFaults()
      server.fail({ path: /space/, times: 100 }, { kind: 'slow', ms: 3000 })
      expect(whoReads(await (await readers()).of([one(page)], NOTHING_KNOWN, AbortSignal.timeout(200)), page)).toBe('not read: unavailable')
    })

    if (cloud) {
      test('folders restrict too; below a whiteboard nothing is certain', async () => {
        const folder = space.addFolder('Secret')
        const inside = space.addPage({ title: 'Plan', parent: folder })
        wiki.restrict(folder, [reader(), { person: who('Mia') }])
        expect(await read(inside)).toEqual([SPACE, ['mia@fabrikam.test', 'reader@fabrikam.test']])
        const board = space.addFolder('Board', { kind: 'whiteboard' })
        expect(await read(space.addPage({ title: 'Below', parent: board }))).toBe('above_unknown')
      })

      test('an address that a person hides is told to a key of the organisation, and to no other', async () => {
        const page = space.addPage({ title: 'Pay' })
        wiki.spaceReaders('HR', [reader(), { person: who('Hidden', { emailShown: false }) }])
        wiki.organisationKey('org-key', { scopes: ['read:directories:admin'] })
        wiki.organisationKey('weak-key', { scopes: [] })
        expect(await read(page)).toEqual([['-', 'reader@fabrikam.test']])
        expect(await read(page, NOTHING_KNOWN, 'org-key')).toEqual([['hidden@fabrikam.test', 'reader@fabrikam.test']])
        expect(await read(page, NOTHING_KNOWN, 'weak-key')).toEqual([['-', 'reader@fabrikam.test']])
        expect(await read(page, NOTHING_KNOWN, 'gone-key')).toEqual([['-', 'reader@fabrikam.test']])
        expect(noted).toEqual([])
        // the key goes to the organisation's address only
        expect(server.seen.filter((s) => s.path.startsWith('/admin/')).length).toBeGreaterThan(0)
      })
    }
  })
}
