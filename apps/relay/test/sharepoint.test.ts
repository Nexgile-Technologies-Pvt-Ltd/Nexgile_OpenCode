/** SRC-10 (#913): a library of a made-up SharePoint Server, with people and groups of a made-up directory. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { RelayReaders, type RelayItem } from '@nexgile/platform-client/schemas/relay'
import type { SourceGroup, SourcePrincipal } from '@nexgile/document-systems/readers'
import { createFakeSharePointServer, LIMITED, READ, VIEW_ONLY, type FakeSharePointServer, type SharePointLibrary } from '../../platform-api/test/fakes/fake-sharepoint-server.ts'
import { serveSources, type SourceServer } from '../../platform-api/test/fakes/source-server.ts'
import type { SourceOf } from '../src/config.ts'
import { hostEntryOf } from '../src/hosts.ts'
import { networkOf } from '../src/network.ts'
import { loginOf, sharePointSource } from '../src/sharepoint/source.ts'
import type { Source } from '../src/sources.ts'
import { groupNumbered, madeUpDirectory, personNumbered, sidNumbered, type MadeUpDirectory } from './lists.ts'

const [ada, ben, cem] = [personNumbered(1101, 'ada'), personNumbered(1102, 'ben'), personNumbered(1103, 'cem')]
const engineers = groupNumbered(1201, 'Engineers')
const never = new AbortController().signal
let port: number
let server: SourceServer
let farm: FakeSharePointServer
let plans: SharePointLibrary
let directory: MadeUpDirectory
let handler: { current: FakeSharePointServer | null }

beforeAll(async () => {
  handler = { current: null }
  const passing = { answersFor: () => true, handle: (r: Parameters<FakeSharePointServer['handle']>[0]) => handler.current!.handle(r), failure: (s: number, r: Parameters<FakeSharePointServer['handle']>[0]) => handler.current!.failure(s, r) }
  server = await serveSources([passing])
  port = server.port
})
afterAll(() => server.stop())
beforeEach(() => {
  server.forget()
  server.clearFaults()
  farm = handler.current = createFakeSharePointServer({ address: `http://127.0.0.1:${port}/sites/plant` })
  farm.account('CORP\\svc-relay', 'Made-up:Pass-1')
  directory = madeUpDirectory([ada, ben, cem], new Map<SourceGroup, SourcePrincipal[]>([[engineers, [ada, ben]]]))
  plans = farm.library("Plans of O'Neill", { folder: 'Plans' })
})
const source = (over: Partial<SourceOf<'sharepoint'>> = {}, opts: { directory?: MadeUpDirectory | null; links?: boolean; hosts?: string[] } = {}): Source =>
  sharePointSource({ kind: 'sharepoint', ref: 'plans', name: 'Plans', address: farm.address, library: "Plans of O'Neill", account: 'CORP\\svc-relay', password: 'Made-up:Pass-1', directory: 'ad', ...over }, networkOf((opts.hosts ?? [`127.0.0.1:${port}`]).map((h) => hostEntryOf(h)!)), opts.directory === undefined ? directory : opts.directory, { links: opts.links ?? false, now: Date.now })

async function all(from: Source): Promise<RelayItem[]> {
  const items: RelayItem[] = []
  let marker: string | null = null
  do {
    const page = await from.list(marker, 'run', never)
    items.push(...page.items)
    marker = page.more ? page.marker : null
  } while (marker !== null)
  return items
}
const readersOf = async (from: Source, items: RelayItem[], wide = true, groups: Array<{ externalId: string; name: string | null }> = []) => RelayReaders.parse(await from.readers({ items: items.map((i) => ({ externalId: i.externalId, attachedTo: null })), groups, wide }, never))

describe('the library', () => {
  test('is listed with its folders and versions, over more than one answer', async () => {
    const at = Date.parse('2026-03-04T05:06:07Z')
    farm.add(plans, 'Halle 3/Süd/Aufmaß.docx', 'text', { at, by: 'Ada Example' })
    for (let i = 0; i < 520; i++) farm.add(plans, `n${i}.txt`, `${i}`)
    const items = await all(source())
    expect(items).toHaveLength(521)
    expect(items[0]).toMatchObject({ name: 'Aufmaß.docx', folderPath: ['Halle 3', 'Süd'], version: '1.0-2026-03-04T05:06:07Z', modifiedAt: new Date(at).toISOString(), sizeBytes: 4, modifiedBy: 'Ada Example', url: null })
    expect(new Set(items.map((i) => i.externalId)).size).toBe(521)
  })

  test('with more items than the list view threshold', async () => {
    for (let i = 0; i < 5200; i++) farm.add(plans, `n${i}.txt`, 'x')
    expect(await all(source())).toHaveLength(5200)
  })

  test('gives addresses only when the file of the relay allows it', async () => {
    farm.add(plans, 'Halle #3/a b.txt', 'x')
    expect((await all(source({}, { links: true })))[0]!.url).toBe(`http://127.0.0.1:${port}/sites/plant/Plans/Halle%20%233/a%20b.txt`)
  })

  test('leaves out what is not published, what somebody works on, and what is empty', async () => {
    farm.add(plans, 'draft.txt', 'x', { level: 2, major: 0 })
    farm.add(plans, 'edited.txt', 'x', { level: 2, major: 3 })
    farm.add(plans, 'empty.txt', '')
    farm.add(plans, 'plan.txt', 'x')
    expect((await all(source())).map((i) => [i.name, i.leftOut])).toEqual([['draft.txt', 'not_published'], ['edited.txt', 'being_edited'], ['empty.txt', 'empty_file'], ['plan.txt', undefined]])
  })

  test('knows a file by the same id after it was renamed, moved and changed', async () => {
    const file = farm.add(plans, 'a.txt', 'x')
    const [before] = await all(source())
    farm.move(file, 'Other/b.txt')
    farm.change(file, 'xy', Date.now() + 60_000)
    const after = await all(source())
    expect(after).toMatchObject([{ externalId: before!.externalId, name: 'b.txt', folderPath: ['Other'] }])
    expect(after[0]!.version).not.toBe(before!.version)
  })
})

describe('an original', () => {
  test('is read by its id', async () => {
    farm.add(plans, 'Süd/a.txt', 'the text')
    const [item] = await all(source())
    const { body, version } = await source().read({ externalId: item!.externalId, version: null }, never)
    expect([await new Response(body).text(), version]).toEqual(['the text', item!.version])
  })
  test('of another library of the same site is not there, although the account may read it', async () => {
    const [other, near] = [farm.library('Salaries'), farm.library('Plans 2', { folder: 'Plans2' })]
    const secrets = [farm.add(other, 'secret.txt', 'secret'), farm.add(near, 'secret.txt', 'secret')]
    for (const { id } of secrets) {
      await expect(source().read({ externalId: id, version: null }, never)).rejects.toMatchObject({ code: 'not_found' })
      expect((await readersOf(source(), [{ externalId: id } as RelayItem])).files).toEqual([{ externalId: id, reason: 'not_found' }])
    }
    for (const id of ["x')/$value", '../lists', '']) await expect(source().read({ externalId: id, version: null }, never)).rejects.toMatchObject({ code: 'not_found' })
    expect(server.seen.some((s) => s.path.includes('$value'))).toBe(false)
  })
})

describe('who may open a file', () => {
  const group = (name: string, sid: string) => farm.member(`c:0+.w|${sid.toLowerCase()}`, name, 4)
  test('the people and groups of its assignments whose role opens files, each by the directory', async () => {
    const site = farm.group('Plant Members', [farm.member('i:0#.w|corp\\cem', 'Cem'), group('Engineers', sidNumbered(1201))])
    plans.assignments.push({ member: site, roles: [READ] }, { member: farm.member('i:0#.w|corp\\ben', 'Ben'), roles: [LIMITED] }, { member: farm.member('i:0#.w|corp\\nobody', 'Gone'), roles: [READ] })
    farm.add(plans, 'inherits.txt', 'x')
    farm.add(plans, 'own.txt', 'x', { own: [{ member: farm.member('i:0#.w|corp\\ada', 'Ada'), roles: [LIMITED, READ] }, { member: group('Engineers', sidNumbered(1201)), roles: [READ] }, { member: farm.member('i:0#.w|corp\\cem', 'Cem'), roles: [VIEW_ONLY] }] })
    farm.add(plans, 'closed.txt', 'x', { own: [] })
    const from = source()
    const read = await readersOf(from, await all(from))
    const siteGroup = { kind: 'group', externalId: `site:${site.id}`, name: 'Plant Members' }
    expect(read.files.map((f) => ('layers' in f ? f.layers : f.reason))).toEqual([[[siteGroup]], [[ada, engineers]], [[]]] as never)
    const { groups } = await readersOf(from, [], true, [{ externalId: `site:${site.id}`, name: 'Plant Members' }, { externalId: engineers.externalId, name: null }])
    expect(groups).toMatchObject([{ members: [{ address: 'cem@example.test' }, { kind: 'group', name: 'Engineers' }] }, { members: [{ address: 'ada@example.test' }, { address: 'ben@example.test' }] }])
  })

  test('everybody, by each of its names; nobody by the groups of the server and of the farm', async () => {
    const everyone = ['c:0(.s|true', 'c:0!.s|windows', 'NT AUTHORITY\\authenticated users', 'c:0+.w|s-1-1-0', `c:0+.w|${sidNumbered(513).toLowerCase()}`]
    const nobody = ['SHAREPOINT\\system', 'i:0i.t|ms.sp.ext|app@realm', 'NT AUTHORITY\\local service', 'c:0+.w|s-1-5-32-544']
    for (const login of [...everyone, ...nobody]) farm.add(plans, `${login.length}-${login.replace(/[^a-z0-9]/gi, '_')}.txt`, 'x', { own: [{ member: farm.member(login, login), roles: [READ] }] })
    const from = source()
    const items = await all(from)
    const { files, unknownKinds } = await readersOf(from, items)
    expect(files.map((f) => ('layers' in f ? f.layers[0]!.map((p) => (p.kind === 'group' ? p.externalId : p.kind)) : f.reason))).toEqual([...everyone.map(() => ['company']), ...nobody.map(() => [])])
    expect(unknownKinds).toEqual([])
    // the connection can leave those out who are everybody
    expect((await readersOf(from, items, false)).files.every((f) => 'layers' in f && f.layers[0]!.length === 0)).toBe(true)
  })

  test('a person of a sign-in provider by their address; a kind we do not know closes the file', async () => {
    farm.add(plans, 'a.txt', 'x', { own: [{ member: farm.member('i:05.t|adfs|ada@example.test', 'Ada'), roles: [READ] }] })
    farm.add(plans, 'b.txt', 'x', { own: [{ member: farm.member('c:0-.t|adfs|Some role', 'Role'), roles: [READ] }, { member: farm.member('i:0#.w|corp\\ada', 'Ada'), roles: [READ] }] })
    const from = source()
    const { files, unknownKinds } = await readersOf(from, await all(from))
    expect(files).toMatchObject([{ layers: [[ada]] }, { reason: 'unknown_kind' }] as never)
    expect(unknownKinds).toHaveLength(1)
  })

  test('is not known without a directory, or when the account may not see it; a group that hides its people is unread', async () => {
    farm.add(plans, 'a.txt', 'x')
    farm.account('CORP\\reader', 'x', { managesPermissions: false })
    const items = await all(source())
    expect((await readersOf(source({}, { directory: null }), items)).files).toEqual([{ externalId: items[0]!.externalId, reason: 'no_right' }])
    expect((await readersOf(source({ account: 'CORP\\reader', password: 'x' }), items)).files).toEqual([{ externalId: items[0]!.externalId, reason: 'no_right' }])
    const hidden = farm.group('Hidden', [], { hidden: true })
    expect((await readersOf(source(), [], true, [{ externalId: `site:${hidden.id}`, name: 'Hidden' }, { externalId: 'site:1)/users', name: null }])).groups).toMatchObject([{ problem: 'unread' }, { problem: 'unread' }])
  })

  test('is said of no file when the directory does not answer', async () => {
    plans.assignments.push({ member: farm.member('i:0#.w|corp\\ada', 'Ada'), roles: [READ] })
    farm.add(plans, 'a.txt', 'x')
    const items = await all(source())
    directory.away = true
    expect(await readersOf(source(), items)).toMatchObject({ files: [], stopped: 'unavailable' })
  })
})

describe('how it is', () => {
  test.each<[string, () => Promise<unknown>, object]>([
    ['well', () => source().check(never), { problem: null, readers: 'all' }],
    ['well, without who may open files', () => source({}, { directory: null }).check(never), { problem: null, readers: 'none' }],
    ['a wrong password', () => source({ password: 'wrong' }).check(never), { problem: 'credential_refused', readers: 'none' }],
    ['a password that is not where the file says', () => source({ password: { env: 'NO_SUCH_NAME_913' } }).check(never), { problem: 'credential_refused', readers: 'none' }],
    ['a library that is not there', () => source({ library: 'Other' }).check(never), { problem: 'places_closed', readers: 'none' }],
  ])('%s', async (_, look, expected) => expect(await look()).toEqual(expected as never))

  test('a list is no library', async () => {
    farm.library('Tasks', { baseType: 0 })
    expect(await source({ library: 'Tasks' }).check(never)).toEqual({ problem: 'places_closed', readers: 'none' })
  })
  test('a host that is not listed is not called', async () => {
    await expect(source({}, { hosts: ['sharepoint.example.test'] }).list(null, 'run', never)).rejects.toThrow('not in the list')
    expect(server.requests).toBe(0)
  })
  test('that asks to wait says for how long', async () => {
    server.fail({ path: '/_api/' }, { kind: 'status', status: 429, retryAfter: 90 })
    await expect(source().list(null, 'run', never)).rejects.toMatchObject({ code: 'throttled', retryAfter: '90' })
  })
})

describe('a sign-in name', () => {
  test.each([
    ['i:0#.w|corp\\ada', { is: 'account', name: 'corp\\ada' }], ['CORP\\ada', { is: 'account', name: 'CORP\\ada' }], ['c:0+.w|s-1-5-21-1-2-3-4', { is: 'sid', sid: 'S-1-5-21-1-2-3-4' }],
    ['i:05.t|adfs|ada@example.test', { is: 'account', name: 'ada@example.test' }], ['c:0(.s|true', { is: 'everyone' }], ['i:0#.w|nt authority\\system', { is: 'app' }],
    ['', { is: 'unknown', word: 'claim ' }], ['c:0o.c|federateddirectoryclaimprovider|x', { is: 'unknown', word: 'claim c:0o.c' }],
  ])('%s', (login, expected) => expect(loginOf(login)).toEqual(expected as never))
})
