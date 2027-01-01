/**
 * SRC-17 (#920) against the made-up document systems (`test/fakes/`), without a database: what a check of a place finds, above
 * all that a credential that could write anywhere else is refused, and the calls that make and change pages and files.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { PUBLISH_TARGET_RIGHTS, PUBLISHING_LIMITS, type PublishTargetKind } from '@nexgile/platform-client'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../../../../test/fakes/fake-confluence.ts'
import { createFakeGraph, type FakeGraph, type FakeLibrary } from '../../../../test/fakes/fake-graph.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../../test/fakes/source-server.ts'
import { bannerStorage } from '../../../doc-files/storage.ts'
import { FAKE_DOCUMENT_HOSTS } from '../../../knowledge/connections/development.ts'
import { ConnectionProblem } from '../../../knowledge/connections/kinds.ts'
import { checkTarget, folderPathOf, TargetProblem, type FolderPlace, type SpacePlace } from '../check.ts'
import { ConfluencePages, isTitleOf, markOf, titleOf } from '../confluence.ts'
import { PublishProblem } from '../problem.ts'
import { fileNameOf, SharePointFiles } from '../sharepoint.ts'
import { targetSession } from '../targets.ts'

const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
const CLOUD = 'https://fabrikam.atlassian.net/wiki'
const OWN = 'https://confluence.fabrikam.test'

let graph: FakeGraph
const wikis = {} as Record<'confluence_cloud' | 'confluence_datacenter', FakeConfluence>
let server: SourceServer
let net: FakeNetwork

beforeAll(async () => {
  const fakes = () => [graph, ...Object.values(wikis)]
  fresh()
  server = await serveSources(fakes().map((_, i) => ({ answersFor: (h, p) => fakes()[i]!.answersFor(h, p), handle: (r) => fakes()[i]!.handle(r), failure: (s, r) => fakes()[i]!.failure(s, r) })))
  net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
})
afterAll(() => server.stop())
beforeEach(() => {
  fresh()
  server.clearFaults()
  server.forget()
})

function fresh() {
  graph = createFakeGraph()
  wikis.confluence_cloud = createFakeConfluence({ product: 'cloud' })
  wikis.confluence_datacenter = createFakeConfluence({ product: 'datacenter' })
}

const session = (kind: PublishTargetKind, sites: readonly string[] = []) =>
  targetSession(
    { version: 'test', now: Date.now, fetchRules: { resolve: net.resolve, fetch: net.fetch } },
    '018f0000-0000-7000-8000-000000000001',
    kind,
    kind === 'sharepoint' ? { tenant: graph.tenantName, clientId: APP, credential: 'secret' } : { address: kind === 'confluence_cloud' ? CLOUD : OWN, credential: 'token' },
    kind === 'sharepoint' ? { secret: 'made-up' } : { token: 'made-up' },
    sites,
    AbortSignal.timeout(20_000),
  )

/** What a check answers: the place, or the problem with its names. */
async function check(kind: PublishTargetKind, place: string, others: readonly string[] = []) {
  try {
    return await checkTarget(session(kind, [place, ...others].filter((p) => URL.canParse(p))), place, others)
  } catch (err) {
    if (err instanceof TargetProblem) return { problem: err.code, names: err.names }
    if (err instanceof ConnectionProblem) return { problem: err.code }
    throw err
  }
}
async function problem(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
  } catch (err) {
    if (err instanceof PublishProblem) return err.code
    throw err
  }
  return 'none'
}

for (const kind of ['confluence_cloud', 'confluence_datacenter'] as const) {
  describe(kind, () => {
    const scopes = PUBLISH_TARGET_RIGHTS.confluence_cloud
    const cloud = kind === 'confluence_cloud'
    let wiki: FakeConfluence
    let specs: ConfluenceSpace
    let home = ''
    const token = (o: { writes?: string[]; comments?: string[]; editor?: boolean }, given: readonly string[] = scopes) =>
      wiki.token('made-up', { account: wiki.person('Publisher', 'publisher@fabrikam.test', o), ...(cloud ? { scopes: [...given] } : {}) })
    const writer = async () => new ConfluencePages(session(kind), (await check(kind, 'SPECS')) as SpacePlace)

    beforeEach(() => {
      wiki = wikis[kind]
      specs = wiki.space('SPECS', 'Approved specs')
      home = specs.addPage({ title: 'Home' })
      wiki.space('SALES', 'Sales')
      token({ writes: ['SPECS'] })
    })

    test('a credential that writes in the one space only is taken, by the key or an address of the space', async () => {
      const place: SpacePlace = { kind: 'space', id: specs.id, key: 'SPECS', name: 'Approved specs', url: `${wiki.address}${cloud ? '/spaces/SPECS' : '/display/SPECS'}`, homepage: home }
      expect(await check(kind, 'SPECS')).toEqual(place)
      expect(await check(kind, 'specs')).toEqual(place)
      expect(await check(kind, `${wiki.address}/spaces/SPECS/overview`)).toEqual(place)
      // the check made and changed nothing
      expect(wiki.pageCount()).toBe(1)
    })

    test('one that could write in another space is refused, and the spaces are named', async () => {
      token({ writes: ['SPECS', 'SALES'] })
      expect(await check(kind, 'SPECS')).toEqual({ problem: 'writes_elsewhere', names: ['Sales'] })
      token({ editor: true })
      for (let i = 0; i < 25; i++) wiki.space(`T${i}`, `Team ${i}`)
      const many = (await check(kind, 'SPECS')) as { problem: string; names: string[] }
      expect(many.problem).toBe('writes_elsewhere')
      expect(many.names).toHaveLength(20)
    })

    if (cloud) {
      test('commenting elsewhere is writing too; a space the account does not see is not looked at', async () => {
        token({ writes: ['SPECS'], comments: ['SALES'] })
        expect(await check(kind, 'SPECS')).toEqual({ problem: 'writes_elsewhere', names: ['Sales'] })
        wiki.spaceReaders('SALES', [])
        expect(await check(kind, 'SPECS')).toMatchObject({ kind: 'space' })
      })

      test('each right that the token lacks is named', async () => {
        for (const missing of scopes) {
          token({ writes: ['SPECS'] }, scopes.filter((s) => s !== missing))
          const names = missing.includes('attachment') || missing.includes('content-details') ? ['read:content-details:confluence', 'write:attachment:confluence'] : [missing]
          expect(await check(kind, 'SPECS')).toEqual({ problem: 'rights_missing', names })
        }
      })
    }

    test('one that only reads, a space it does not see, and what is no space', async () => {
      token({})
      expect(await check(kind, 'SPECS')).toEqual({ problem: 'place_read_only', names: [] })
      expect(await check(kind, 'NOWHERE')).toEqual({ problem: 'places_closed', names: [] })
      expect(await check(kind, 'two words')).toEqual({ problem: 'place_invalid', names: [] })
      wiki.revoke('made-up')
      expect(await check(kind, 'SPECS')).toMatchObject({ problem: 'credential_refused' })
    })

    test('a credential that sees more spaces than are looked at is refused', async () => {
      for (let i = 0; i < PUBLISHING_LIMITS.spacesLookedAt; i++) wiki.space(`T${i}`, `Team ${i}`)
      expect(await check(kind, 'SPECS')).toMatchObject({ problem: 'too_many_places' })
    }, 60_000)

    test('a page is made under the first page of the space, changed with a new version, and gone when it is deleted', async () => {
      const pages = await writer()
      const made = await pages.create('Pay: Requirements', '<p>one</p>')
      if (made === 'taken') throw new Error('taken')
      expect(made).toMatchObject({ title: 'Pay: Requirements', version: 1, url: expect.stringContaining(made.id) })
      expect(wiki.pathOf(made.id)).toEqual(['Home', 'Pay: Requirements'])
      const after = await pages.update(made, 'Pay: Rules', '<p>two</p>', 'Version 2 from Specs', true)
      expect(after).toMatchObject({ id: made.id, title: 'Pay: Rules', version: 2 })
      expect(await pages.read(made.id)).toEqual(after as never)
      wiki.status(made.id, 'archived')
      expect(await pages.read(made.id)).toBeNull()
      wiki.remove(made.id)
      expect(await pages.read(made.id)).toBeNull()
      expect(await pages.update(made, 'Pay: Rules', '<p>three</p>', '', true)).toBe('gone')
    })

    test('a title that is taken is told, for a new page and for a change, and that page stays as it is', async () => {
      const pages = await writer()
      const other = specs.addPage({ title: 'Pay', body: '<p>Ours</p>' })
      expect(await pages.create('Pay', '<p>x</p>')).toBe('taken')
      const made = await pages.create('Pay (SHOP)', '<p>x</p>')
      if (made === 'taken') throw new Error('taken')
      expect(await pages.update(made, 'Pay', '<p>y</p>', '', true)).toBe('taken')
      expect(await pages.read(other)).toMatchObject({ title: 'Pay', version: 1 })
    })

    test('a page that somebody changed meanwhile is written over their version', async () => {
      const pages = await writer()
      const made = await pages.create('Pay', '<p>one</p>')
      if (made === 'taken') throw new Error('taken')
      wiki.change(made.id, { body: '<p>by hand</p>' })
      // SRC-18: not before what they wrote is looked at
      expect(await pages.update(made, 'Pay', '<p>two</p>', '', false)).toBe('edited')
      expect(await pages.read(made.id)).toMatchObject({ version: 2 })
      expect(await pages.update(made, 'Pay', '<p>two</p>', '', true)).toMatchObject({ version: 3 })
    })

    test('SRC-18: the text of the newest version and of an older one, the message of a version, and none of a page or version that is gone', async () => {
      const pages = await writer()
      const made = await pages.create('Pay', '<p>one</p>')
      if (made === 'taken') throw new Error('taken')
      wiki.change(made.id, { body: '<p>by hand</p>', message: 'Fixed a typo' })
      expect(await pages.text(made.id, null)).toMatchObject({ storage: '<p>by hand</p>', version: 2, message: 'Fixed a typo' })
      expect(await pages.text(made.id, 1)).toMatchObject({ storage: '<p>one</p>', version: 1 })
      expect(await pages.text(made.id, 7)).toBeNull()
      wiki.remove(made.id)
      expect(await pages.text(made.id, null)).toBeNull()
      expect(await pages.text(made.id, 1)).toBeNull()
    })

    test('a picture is attached, and the same one again is no error', async () => {
      const pages = await writer()
      const made = await pages.create('Pay', '')
      if (made === 'taken') throw new Error('taken')
      const file = { name: 'diagram-0123456789abcdef.png', type: 'image/png', bytes: new Uint8Array([0, 13, 10, 13, 10, 255, 45, 45]) }
      await pages.attach(made.id, file)
      await pages.attach(made.id, file)
      const reader = `reads-${kind}`
      wiki.token(reader, { account: wiki.person('Reader', 'reader@fabrikam.test'), ...(cloud ? { scopes: ['read:attachment:confluence', 'readonly:content.attachment:confluence'] } : {}) })
      const root = cloud ? `https://api.atlassian.com/ex/confluence/${wiki.cloudId}/wiki` : OWN
      const got = await server.ask(`${root}/download/attachments/${made.id}/${file.name}`, { headers: { authorization: `Bearer ${reader}` } })
      expect(new Uint8Array(await got.arrayBuffer())).toEqual(file.bytes)
      expect(got.headers.get('content-type')).toBe('image/png')
    })

    test('a right that was taken away, a page that is refused', async () => {
      const pages = await writer()
      const made = await pages.create('Pay', '')
      if (made === 'taken') throw new Error('taken')
      token({})
      expect(await problem(() => pages.update(made, 'Pay', '<p>x</p>', '', true))).toBe('place_closed')
      expect(await problem(() => pages.create('Other', ''))).toBe('place_closed')
      expect(await problem(() => pages.attach(made.id, { name: 'a.png', type: 'image/png', bytes: new Uint8Array([1]) }))).toBe('place_closed')
      server.fail({ method: 'PUT', path: made.id } as never, { kind: 'status', status: 400 })
      expect(await problem(() => pages.update(made, 'Pay', '<p>x</p>', '', true))).toBe('refused')
      server.clearFaults()
      server.fail({ path: made.id }, { kind: 'status', status: 413 })
      expect(await problem(() => pages.update(made, 'Pay', '<p>x</p>', '', true))).toBe('too_large')
    })
  })
}

describe('sharepoint', () => {
  const site = 'https://fabrikam.sharepoint.com/sites/handbook'
  let library: FakeLibrary
  const app = (permissions: string[] = ['Sites.Selected']) => graph.app({ clientId: APP, secret: 'made-up', permissions })
  beforeEach(() => {
    app()
    graph.site('/sites/handbook', 'Handbook').grant(APP, 'write')
    library = graph.site('/sites/handbook', 'Handbook').library('Documents')
    library.addFile('Specs/Approved/Readme.txt', 'here')
    graph.site('/sites/sales', 'Sales')
  })

  test('a folder by its address, by the address of the list that shows it, and the library itself', async () => {
    const folder: FolderPlace = { kind: 'folder', siteUrl: site, driveId: library.id, folderId: library.idOf('Specs/Approved'), name: 'Approved', url: expect.stringContaining('Approved') as never }
    expect(await check('sharepoint', `${site}/Documents/Specs/Approved`)).toEqual(folder)
    expect(await check('sharepoint', `${site}/Documents/Forms/AllItems.aspx?id=${encodeURIComponent('/sites/handbook/Documents/Specs/Approved')}&viewid=1`)).toEqual(folder)
    expect(await check('sharepoint', `${site}/Documents`)).toMatchObject({ kind: 'folder', driveId: library.id, name: 'Documents' })
    // an upload was asked for and nothing was put there
    expect(server.seen.some((s) => s.path.includes('createUploadSession'))).toBe(true)
  })

  test('an app that may write in every site, or in a site that a connection knows, is refused', async () => {
    app(['Sites.ReadWrite.All'])
    expect(await check('sharepoint', `${site}/Documents`)).toEqual({ problem: 'writes_elsewhere', names: ['Sites.ReadWrite.All'] })
    app(['Sites.Selected', 'Files.ReadWrite.All', 'User.Read.All'])
    expect(await check('sharepoint', `${site}/Documents`)).toEqual({ problem: 'writes_elsewhere', names: ['Files.ReadWrite.All'] })
    app(['Sites.Read.All'])
    expect(await check('sharepoint', `${site}/Documents`)).toEqual({ problem: 'rights_missing', names: ['Sites.Selected'] })
    app()
    const sales = 'https://fabrikam.sharepoint.com/sites/sales'
    expect(await check('sharepoint', `${site}/Documents`, [sales, site])).toMatchObject({ kind: 'folder' })
    graph.site('/sites/sales', 'Sales').library('Documents')
    graph.site('/sites/sales', 'Sales').grant(APP, 'write')
    expect(await check('sharepoint', `${site}/Documents`, [sales, site])).toEqual({ problem: 'writes_elsewhere', names: [sales] })
  })

  test('one that only reads, a site, a library and a folder that it does not see, and what is no folder', async () => {
    graph.site('/sites/handbook', 'Handbook').grant(APP, 'read')
    expect(await check('sharepoint', `${site}/Documents`)).toEqual({ problem: 'place_read_only', names: [] })
    expect(await check('sharepoint', 'https://fabrikam.sharepoint.com/sites/sales/Documents')).toEqual({ problem: 'places_closed', names: [] })
    expect(await check('sharepoint', `${site}/Nothing/Here`)).toEqual({ problem: 'places_closed', names: [] })
    expect(await check('sharepoint', `${site}/Documents/Nothing`)).toEqual({ problem: 'places_closed', names: [] })
    for (const given of [`${site}/Documents/Specs/Approved/Readme.txt`]) expect(await check('sharepoint', given)).toEqual({ problem: 'places_closed', names: [] })
    for (const given of ['Specs', 'https://evil.example/sites/a/Documents', 'https://fabrikam.sharepoint.com/:f:/s/handbook/EabC?e=1', site]) expect(await check('sharepoint', given)).toMatchObject({ problem: 'place_invalid' })
  })

  test('the path of a folder from an address', () => {
    const at = 'https://fabrikam.sharepoint.com'
    expect(folderPathOf(`${at}/sites/a/Shared%20Documents/Specs/`)).toBe('/sites/a/Shared Documents/Specs')
    expect(folderPathOf(`${at}/sites/a/Shared%20Documents/Forms/AllItems.aspx`)).toBe('/sites/a/Shared Documents')
    expect(folderPathOf(`${at}/sites/a/Docs/Forms/AllItems.aspx?RootFolder=%2Fsites%2Fa%2FDocs%2FX`)).toBe('/sites/a/Docs/X')
    expect(folderPathOf(`${at}/sites/a/Docs/Forms/AllItems.aspx?id=%2Fsites%2Fa%2F..%2Fb`)).toBeNull()
    expect(folderPathOf(`${at}/:f:/r/sites/a`)).toBeNull()
    expect(folderPathOf('nothing')).toBeNull()
  })

  test('a file is made, replaced and gone; another of its name is left alone; one that is open is told', async () => {
    const place = (await check('sharepoint', `${site}/Documents/Specs/Approved`)) as FolderPlace
    const files = new SharePointFiles(session('sharepoint', [site]), place)
    const made = await files.create('Pay - Requirements.pdf', new Uint8Array([1]))
    if (made === 'taken') throw new Error('taken')
    expect(made).toMatchObject({ name: 'Pay - Requirements.pdf', url: expect.stringMatching(/^https:/) })
    expect(library.idOf('Specs/Approved/Pay - Requirements.pdf')).toBe(made.id)
    expect(await files.create('Readme.txt', new Uint8Array([1]))).toBe('taken')
    const after = await files.update(made.id, new Uint8Array([1, 2]))
    if (after === 'gone') throw new Error('gone')
    expect(after.id).toBe(made.id)
    expect(after.version).not.toBe(made.version)
    expect(await files.read(made.id)).toEqual(after)
    library.checkOut('Specs/Approved/Pay - Requirements.pdf', graph.person('Mia', 'mia@contoso.test'))
    expect(await problem(() => files.update(made.id, new Uint8Array([3])))).toBe('locked')
    library.remove('Specs/Approved/Pay - Requirements.pdf')
    expect(await files.read(made.id)).toBeNull()
    expect(await files.update(made.id, new Uint8Array([3]))).toBe('gone')
    graph.site('/sites/handbook', 'Handbook').grant(APP, 'read')
    expect(await problem(() => files.create('Other.pdf', new Uint8Array([1])))).toBe('place_closed')
  })
})

test('what a page says is the same in the way that Confluence writes it, and another one with another word or link', () => {
  const link = 'https://studio.test/o/acme/specs/SHOP/s/pay?phase=design&x=1'
  const ours = bannerStorage({ text: 'Zoë’s “rules”, version 3.', notice: 'A newer version is being worked on.', link: { href: link, text: 'Open in Nexgile' } })
  const theirs = ours
    .replaceAll('<ac:structured-macro ', '<ac:structured-macro ac:schema-version="1" ac:macro-id="0b5c2f0e-0000-4000-a000-000000000001" ')
    .replace('Zoë’s “rules”, ', 'Zo&euml;&rsquo;s &ldquo;rules&rdquo;,&nbsp;')
    .replace('<a href=', '<a data-layout="default" href=')
  expect(theirs).not.toBe(ours)
  expect(markOf(theirs)).toBe(markOf(ours))
  for (const other of [ours.replace('version 3', 'version 4'), ours.replace('/s/pay', '/s/fees'), `${ours}<p>And this.</p>`, '']) expect(markOf(other)).not.toBe(markOf(ours))
})

test('the titles and names that are tried, one after the other', () => {
  expect([0, 1, 2, 3].map((i) => titleOf('Pay\n now ', 'SHOP', i))).toEqual(['Pay now', 'Pay now (SHOP)', 'Pay now (SHOP 2)', 'Pay now (SHOP 3)'])
  const long = titleOf(`${'x'.repeat(253)}\u{1F680}yy`, 'SHOP', 0)
  expect(long.length).toBeLessThanOrEqual(255)
  expect(long.isWellFormed()).toBe(true)
  expect(titleOf('x'.repeat(400), 'SHOP', 12)).toMatch(/^x+… \(SHOP 12\)$/)
  expect(titleOf('x'.repeat(400), 'SHOP', 12)).toHaveLength(255)
  expect(isTitleOf('Pay (SHOP 2)', 'Pay', 'SHOP')).toBe(true)
  expect(isTitleOf('Pay 2', 'Pay', 'SHOP')).toBe(false)
  expect([0, 1].map((i) => fileNameOf('Pay / refund: "now"? <1>: Design', 'SHOP', i))).toEqual(['Pay - refund - -now-- -1- - Design.pdf', 'Pay - refund - -now-- -1- - Design (SHOP).pdf'])
  expect(fileNameOf('~$ ..', 'SHOP', 0)).toBe('SHOP.pdf')
  expect(fileNameOf('x'.repeat(500), 'SHOP', 1).length).toBeLessThanOrEqual(184)
})
