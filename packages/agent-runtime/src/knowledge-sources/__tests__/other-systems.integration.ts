/**
 * Google Drive, Confluence and Notion as sources of a knowledge base (KBS-8, #2001), on a real PostgreSQL against the made-up systems of `infra/dev`. What is the same for every system is
 * tried with SharePoint (`sharepoint.integration.ts`): here stands what each of these does in its own way.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { typesOfWord } from '@nexgile/agent-spec/file-kinds'
import { p, table, wordFile } from '@nexgile/file-readers/testing/word-file'
import { type BaseRefusal, BaseRefused } from '../../knowledge-bases/index.ts'
import { ADA, AREA, BASE, EDDIE, HOUR, OLGA, SVEN, type ThereWorld, thereWorld } from './there-world.ts'

setDefaultTimeout(60_000)
let w: ThereWorld
beforeEach(async () => {
  w = await thereWorld()
})
afterEach(() => w?.drop())

const refused = (work: Promise<unknown>): Promise<BaseRefusal | null> => work.then(() => null, (error: unknown) => (error instanceof BaseRefused ? error.code : Promise.reject(error)))
const guide = (about: string) => `# ${about}\n\nHow somebody sets up a laptop: ${about}.\n`
const again = async (id: string) => {
  await w.sources.read(AREA, EDDIE, BASE, id)
  await w.round()
}

describe('Google Drive', () => {
  test('a shared drive: its members, a folder for some of them, and a file that is shared with somebody else', async () => {
    const { drive, users, account } = w.drive()
    const team = w.docs.google.group('Team', [users.eddie!, users.olga!])
    drive.member(team, 'reader')
    drive.addFile('Setup/VPN.md', guide('the way into the office'))
    drive.addFile('Setup/For everybody.md', guide('what everybody reads'))
    drive.share('Setup/For everybody.md', { domain: 'acme.test' })
    drive.addFile('Board/Codes.md', guide('the codes'))
    drive.limit('Board')
    drive.share('Board', users.olga!)
    const source = await w.add('google', ['Laptops'])
    expect(source).toMatchObject({ kind: 'google_drive', title: 'Laptops', repeats: '0 * * * *', system: { placeKind: 'drive', names: ['Laptops'], rights: 'there' } })
    await w.round()
    expect((await w.source(source.id)).last).toMatchObject({ state: 'done' })
    // of what is in a folder with limited access Google says nothing to an account that is not named on it
    expect(await w.finds(OLGA, 'laptop')).toEqual(['For everybody', 'VPN'])
    drive.share('Board', account, 'writer')
    await again(source.id)
    expect(await w.finds(OLGA, 'laptop')).toEqual(['Codes', 'For everybody', 'VPN'])
    expect(await w.finds(EDDIE, 'laptop')).toEqual(['For everybody', 'VPN'])
    drive.share('Setup/VPN.md', users.sven!)
    await again(source.id)
    expect(await w.finds(SVEN, 'laptop')).toContain('VPN')
    drive.share('Setup/VPN.md', users.sven!, null)
    await again(source.id)
    expect(await w.finds(SVEN, 'laptop')).not.toContain('VPN')
    // somebody leaves the group: nothing has changed in the drive
    w.docs.google.group('Team', [users.olga!])
    w.later(HOUR + 1000)
    expect(await w.finds(EDDIE, 'laptop')).toEqual(['For everybody'])
    expect(await w.finds(OLGA, 'laptop')).toEqual(['Codes', 'For everybody', 'VPN'])
  })

  test('only one folder of a drive; what is moved out of it goes, and what is trashed too', async () => {
    const { drive, users } = w.drive()
    drive.member(users.sven!, 'reader')
    for (const name of ['One', 'Two', 'Three']) drive.addFile(`Setup/${name}.md`, guide(name))
    drive.addFile('Other/Four.md', guide('Four'))
    const source = await w.add('google', ['Laptops', 'Setup'])
    await w.round()
    expect(await w.finds(SVEN, 'laptop')).toEqual(['One', 'Three', 'Two'])
    drive.move('Setup/One.md', 'Other')
    drive.trash('Setup/Two.md')
    drive.rename('Setup/Three.md', 'Drei.md')
    drive.move('Other/Four.md', 'Setup/Deep')
    await again(source.id)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Drei', 'Four'])
    // a folder that is moved takes with it what is in it, although nobody names the files
    drive.move('Setup/Deep', 'Other')
    await again(source.id)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Drei'])
  })

  test('a Doc is read as the file that Google makes of it, and what is none says why', async () => {
    const { drive, users } = w.drive()
    for (const one of [users.sven!, users.olga!]) drive.member(one, 'reader')
    drive.addGoogle('Suppliers', 'document', wordFile({ body: p('Who repairs a laptop') + table([['Part', 'Supplier'], ['Screen', 'Example Ltd']]) }))
    drive.addGoogle('Survey', 'form')
    drive.addGoogle('Elsewhere', 'shortcut')
    drive.addFile('Locked.md', guide('nobody downloads it'))
    drive.block('Locked.md')
    const source = await w.add('google', ['Laptops'])
    await w.round()
    expect(await w.sees(SVEN)).toEqual(['Suppliers.docx'])
    expect(await w.report(source.id)).toMatchInlineSnapshot(`
      {
        "new": [
          "Suppliers.docx",
        ],
        "unreadable": [
          "Elsewhere unsupported_type",
          "Locked blocked",
          "Survey unsupported_type",
        ],
      }
    `)
  })
})

describe('Confluence', () => {
  test.each(['cloud', 'datacenter'] as const)('%s: a space, a page with others below it that only some may open, and what is attached to them', async (product) => {
    const { wiki, users, reader } = w.wiki(product)
    const [sven, eddie, olga] = [users.sven!, users.eddie!, users.olga!]
    const space = wiki.space('ITHELP', 'IT Help', { readers: [{ person: sven }, { person: eddie }, { person: olga }, { person: reader }] })
    const top = space.addPage({ title: 'Laptops', body: '<p>How somebody sets up a laptop.</p>' })
    const board = space.addPage({ title: 'Board', parent: top, body: '<p>The laptop of the board.</p>' })
    const codes = space.addPage({ title: 'Codes', parent: board, body: `<h2>Codes</h2><p>The laptop opens with 4711.</p>` })
    wiki.attach(codes, 'codes.csv', 'laptop,code\nboard,4711\n')
    // each layer counts: whoever reads "Codes" has to be named on "Board" too
    wiki.restrict(board, [{ person: olga }, { person: eddie }, { person: reader }])
    wiki.restrict(codes, [{ person: olga }, { person: sven }, { person: reader }])
    const connection = product === 'cloud' ? 'wiki' : 'own-wiki'
    const source = await w.add(connection, ['IT Help'])
    expect(source).toMatchObject({ kind: product === 'cloud' ? 'confluence' : 'confluence_data_center', title: 'IT Help', repeats: '0 2 * * *', system: { placeKind: 'space', rights: 'there' } })
    await w.round()
    expect((await w.source(source.id))).toMatchObject({ closed: {}, last: { state: 'done' } })
    expect(await w.finds(OLGA, 'laptop')).toEqual(['Board', 'Codes', 'Codes - codes.csv', 'Laptops'])
    expect(await w.finds(EDDIE, 'laptop')).toEqual(['Board', 'Laptops'])
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Laptops'])
    // what somebody has written there is a web page, and what is attached to it is a file
    const kinds = async (word: 'web' | 'csv' | 'text') => (await w.bases.documents(AREA, OLGA, BASE, { types: typesOfWord(word) })).documents.map(({ title }) => title).toSorted()
    expect([await kinds('web'), await kinds('csv'), await kinds('text')]).toEqual([['Board', 'Codes', 'Laptops'], ['Codes - codes.csv'], []])
    expect((await w.bases.list(AREA, OLGA)).find(({ id }) => id === BASE)!.from).toEqual([source.kind])
    const page = (await w.ask(OLGA, '4711')).parts.find(({ document }) => document.title === 'Codes')!
    expect(page.address).toStartWith(wiki.address)
    expect(page.text).toContain('4711')

    // a new version of a page, one that is moved, and one that is gone
    wiki.change(top, { body: '<p>A laptop needs a new battery.</p>' })
    wiki.move(codes, top)
    wiki.remove(board)
    await again(source.id)
    expect(await w.finds(OLGA, 'laptop')).toEqual(['Codes', 'Codes - codes.csv', 'Laptops'])
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Codes', 'Codes - codes.csv', 'Laptops'])
    expect(await w.finds(SVEN, 'battery')).toEqual(['Laptops'])
    wiki.restrict(codes, [{ person: olga }, { person: reader }])
    w.later(HOUR + 1000)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Laptops'])
  })

  test('a page with 200 files attached, and one that the account may not open', async () => {
    const { wiki, users, reader } = w.wiki()
    const space = wiki.space('MANY', 'Many files', { readers: [{ person: users.sven! }, { person: reader }, { person: users.olga! }] })
    const page = space.addPage({ title: 'All of them', body: '<p>A laptop with everything.</p>' })
    for (let n = 0; n < 200; n++) wiki.attach(page, `file-${n}.md`, guide(`file ${n}`))
    const secret = space.addPage({ title: 'Nobody but Olga', body: '<p>A laptop.</p>' })
    wiki.restrict(secret, [{ person: users.olga! }])
    const source = await w.add('wiki', ['Many files'])
    await w.round()
    expect(await w.source(source.id)).toMatchObject({ documents: 201, last: { state: 'done', counts: { new: 201 } } })
    const counted = async (word: 'web' | 'text') => (await w.bases.documents(AREA, OLGA, BASE, { types: typesOfWord(word) })).count
    expect([await counted('web'), await counted('text')]).toEqual([1, 200])
    expect(await w.sees(OLGA)).toHaveLength(201)
    expect(await w.sees(OLGA)).not.toContain('Nobody but Olga')
  }, 60_000)

  test('one page with what is below it, and a link between two pages', async () => {
    const { wiki, users, reader } = w.wiki()
    const space = wiki.space('GUIDE', 'Guides', { readers: [{ person: users.sven! }, { person: reader }] })
    const top = space.addPage({ title: 'Setup', body: '<p>Set up the laptop. Then read <ac:link><ri:page ri:content-title="Printer" /></ac:link>.</p>' })
    space.addPage({ title: 'Printer', parent: top, body: '<p>The printer of the laptop.</p>' })
    space.addPage({ title: 'Lunch', body: '<p>No laptop at lunch.</p>' })
    await w.add('wiki', ['Guides', 'Setup'])
    await w.round()
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Printer', 'Setup'])
  })

  test('an anonymous space and one for everybody with an account', async () => {
    const { wiki, users, reader } = w.wiki()
    wiki.anonymousAccess = true
    wiki.space('OPEN', 'Open', { readers: [{ anonymous: true }, { person: reader }] }).addPage({ title: 'Open to all', body: '<p>A laptop for all.</p>' })
    wiki.space('STAFF', 'Staff', { readers: [{ group: wiki.group('confluence-users', Object.values(users)) }, { person: reader }] }).addPage({ title: 'For the staff', body: '<p>A laptop for the staff.</p>' })
    const [open, staff] = [await w.add('wiki', ['Open']), await w.add('wiki', ['Staff'])]
    await w.round()
    expect([(await w.source(open.id)).closed, (await w.source(staff.id)).closed]).toMatchInlineSnapshot(`
      [
        {},
        {},
      ]
    `)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['For the staff', 'Open to all'])
  })
})

describe('Notion', () => {
  test('a page with others below it, for everybody who searches in the base: Notion does not say who may read it', async () => {
    const { notion } = w.docs
    const connection = notion.connection('Runtime')
    w.connections.set('notion', { settings: { system: 'notion', sign_in: 'token' }, secret: connection.token })
    const top = notion.page('Handbook', { text: 'How somebody sets up a laptop.' })
    top.share(connection)
    const printer = notion.page('Printer', { in: top, text: 'The printer of the laptop.' })
    expect(await refused(w.add('notion', ['Handbook'], { rights: 'there' }))).toBe('bad_source')
    const source = await w.add('notion', ['Handbook'])
    expect(source).toMatchObject({ kind: 'notion', repeats: '0 2 * * *', system: { placeKind: 'page', rights: 'base' } })
    await w.round()
    expect((await w.source(source.id)).last).toMatchObject({ state: 'done' })
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Handbook', 'Printer'])
    expect((await w.bases.documents(AREA, OLGA, BASE, { types: typesOfWord('web') })).count).toBe(2)
    printer.trash()
    await again(source.id)
    expect(await w.finds(SVEN, 'laptop')).toEqual(['Handbook'])
  })

  test('a database with its rows', async () => {
    const { notion } = w.docs
    const connection = notion.connection('Runtime')
    w.connections.set('notion', { settings: { system: 'notion', sign_in: 'token' }, secret: connection.token })
    const devices = notion.database('Devices', { Name: 'title', Kind: 'select' })
    devices.share(connection)
    devices.row({ Name: 'Laptop 14', Kind: 'laptop' }, { text: 'It is lent for 14 days.' })
    const source = await w.add('notion', ['Devices'])
    await w.round()
    expect(await w.source(source.id)).toMatchObject({ system: { placeKind: 'database' }, last: { state: 'done' } })
    expect((await w.finds(SVEN, 'laptop')).length).toBeGreaterThan(0)
  })
})

describe('the places to choose from', () => {
  test('are for administrators, and for whoever may change the sources of the base', async () => {
    w.site().library('Documents').addFolder('Guides')
    const asked = { connection: 'microsoft' }
    expect(await refused(w.sources.places(AREA, OLGA, BASE, asked))).toBe('not_allowed')
    expect(await refused(w.sources.places(AREA, EDDIE, BASE, asked))).toBe('not_allowed')
    expect(await refused(w.sources.places(AREA, ADA, 'another', asked))).toBe('not_there')
    expect(await refused(w.sources.places(AREA, ADA, BASE, { connection: 'nobody' }))).toBe('system_wrong')
    const { places, hasRights, isSearched } = await w.sources.places(AREA, ADA, BASE, asked)
    expect([places.map(({ name, kind, access }) => [name, kind, access]), hasRights, isSearched]).toEqual([[['IT Service', 'site', 'read']], true, false])
  })

  test('a system that does not answer, and a place that is gone since somebody has seen it', async () => {
    const site = w.site()
    const library = site.library('Documents')
    library.addFolder('Guides')
    const place = await w.placeOf('microsoft', 'IT Service', 'Documents', 'Guides')
    library.remove('Guides')
    expect(await refused(w.sources.addSystem(AREA, ADA, BASE, { connection: 'microsoft', place }))).toBe('place_gone')
    expect(await refused(w.sources.addSystem(AREA, ADA, BASE, { connection: 'microsoft', place: 'folder/what/ever' }))).toBe('place_gone')
    w.docs.server.fail({ host: 'graph.microsoft.com', times: Infinity }, { kind: 'status', status: 503 })
    expect(await refused(w.sources.places(AREA, ADA, BASE, { connection: 'microsoft', within: place }))).toBe('system_away')
  })

  test('a source keeps its system, and one place is read once', async () => {
    const library = w.site().library('Documents')
    library.addFile('Guides/VPN.md', guide('the way'))
    library.addFile('Other/Lunch.md', guide('lunch'))
    w.site('/sites/hr', 'HR')
    const { drive } = w.drive()
    drive.addFolder('Any')
    const source = await w.add('microsoft', ['IT Service', 'Documents', 'Guides'])
    expect(await refused(w.add('microsoft', ['IT Service', 'Documents', 'Guides']))).toBe('source_exists')
    const set = (system: { connection?: string; place?: string }) => w.sources.set(AREA, ADA, BASE, source.id, { system })
    expect(await refused(set({ connection: 'google', place: await w.placeOf('google', 'Laptops') }))).toBe('bad_source')
    expect(await refused(w.sources.set(AREA, ADA, BASE, source.id, { start: ['https://example.com/'] }))).toBe('bad_source')
    await w.round()
    const place = await w.placeOf('microsoft', 'IT Service', 'Documents', 'Other')
    expect(await refused(w.sources.set(AREA, OLGA, BASE, source.id, { system: { place } }))).toBe('not_allowed')
    // whoever looks after the base may still give it another name and another time
    expect(await w.sources.set(AREA, OLGA, BASE, source.id, { title: 'What helps', repeats: null })).toMatchObject({ title: 'What helps', repeats: null })
    await set({ place })
    await w.round()
    w.docs.graph.person('x', 'x@acme.test')
    expect(await w.source(source.id)).toMatchObject({ system: { names: ['IT Service', 'Documents', 'Other'] }, documents: 1 })
  })

  test('without its source nobody would know who may read a document: so its documents go with it', async () => {
    const library = w.site().library('Documents')
    library.addFile('VPN.md', guide('the way'))
    const source = await w.add('microsoft', ['IT Service', 'Documents'])
    await w.round()
    expect(await refused(w.sources.remove(AREA, ADA, BASE, source.id, 'stay'))).toBe('rights_there')
    expect(await w.sources.remove(AREA, ADA, BASE, source.id, 'go')).toEqual({ change: 2 })
    await w.read()
    expect((await w.bases.get(AREA, OLGA, BASE)).documents).toBe(0)
  })
})

describe('The day on which a document was made there (KNW-9)', () => {
  /** Reads, changes something and reads again: the day of the making stays, the one of the change does not, where the system says it more exactly than to the minute. */
  const stays = async (id: string, title: string, change: () => unknown, isExact = true) => {
    await w.round()
    const before = (await w.days())[title]!
    expect(before.made).not.toBeNull()
    expect(before.made!).toBeLessThanOrEqual(before.changed!)
    await Bun.sleep(5)
    change()
    await again(id)
    const after = (await w.days())[title]!
    expect(after.made).toBe(before.made)
    if (isExact) expect(after.changed!).toBeGreaterThan(before.changed!)
  }

  test('of a file in Google Drive', async () => {
    const { drive, users } = w.drive()
    drive.member(users.olga!, 'reader')
    drive.addFile('Setup/VPN.md', guide('the way into the office'))
    await stays((await w.add('google', ['Laptops'])).id, 'VPN', () => drive.change('Setup/VPN.md', guide('another way')))
  })

  test('of a page in Confluence', async () => {
    const { wiki, users, reader } = w.wiki()
    const space = wiki.space('GUIDE', 'Guides', { readers: [{ person: users.olga! }, { person: reader }] })
    const page = space.addPage({ title: 'Setup', body: '<p>Set up the laptop.</p>' })
    await stays((await w.add('wiki', ['Guides'])).id, 'Setup', () => wiki.change(page, { body: '<p>Set up the laptop at home.</p>' }))
  })

  test('of a page in Notion', async () => {
    const { notion } = w.docs
    const connection = notion.connection('Runtime')
    w.connections.set('notion', { settings: { system: 'notion', sign_in: 'token' }, secret: connection.token })
    const top = notion.page('Handbook', { text: 'How somebody sets up a laptop.' })
    top.share(connection)
    await stays((await w.add('notion', ['Handbook'])).id, 'Handbook', () => top.write('How somebody sets up a new laptop.'), false)
  })
})
