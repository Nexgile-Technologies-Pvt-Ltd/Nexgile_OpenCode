/** Files in SharePoint and in Google Drive over the account with which knowledge bases read, against the made-up services. */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { selfSignedClient } from '../../../../../../infra/dev/certificates.ts'
import { type FakeDocuments, startFakeDocuments } from '../../../../../../infra/dev/fake-documents.ts'
import { manyRows } from '../../../../../../infra/dev/fake-large-files.ts'
import type { LinkedBy, LinkedRefused, LinkedSystems } from '../../../contracts/linked-files.ts'
import { DocumentSystems, type DocumentSystemSettings } from '../../document-systems/index.ts'
import { createLinkedSystems } from '../index.ts'

const GB = 1024 ** 3
const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
const { certificate, key } = selfSignedClient()
const BY: LinkedBy = { areaId: 'halls', connection: 'plans', forPerson: null }
const large = (seed?: string) => ({ ...manyRows(3 * GB, seed), bytes: () => new TextEncoder().encode(`${seed ?? 'hall 2'}: nobody has all of it in one piece`) })
const addressOf = ({ site, name }: { site: { address: string }; name: string }): string => `${site.address}/${encodeURIComponent(name)}`
const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes)
const refused = async (work: Promise<unknown>): Promise<Pick<LinkedRefused, 'why' | 'message'>> => {
  try {
    await work
  } catch (error) {
    const { why, message } = error as LinkedRefused
    if (why === undefined) throw error
    return { why, message }
  }
  throw new Error('This should be refused.')
}

setDefaultTimeout(60_000)
let docs: FakeDocuments
let now: number
let calls: Array<{ host: string; path: string; range: string | null; signed: boolean }>
beforeEach(async () => {
  now = Date.now()
  calls = []
  docs = await startFakeDocuments({ port: 0, now: () => now })
})
afterEach(() => docs.server.stop())

function linkedWith(settings: object, secret: string): LinkedSystems {
  const given = { settings: settings as DocumentSystemSettings, secret }
  const systems = new DocumentSystems({
    connectionOf: async (_, name) => (name === 'plans' ? given : null), now: () => new Date(now),
    fetch(url, init) {
      const headers = new Headers(init?.headers)
      const { host, pathname } = new URL(String(url))
      calls.push({ host, path: decodeURIComponent(pathname), range: headers.get('range'), signed: headers.has('authorization') })
      return docs.server.ask(String(url), init)
    },
  })
  return createLinkedSystems({
    about: async () => ({ kind: 'document_system', system: given.settings.system, isOfPersons: false, sites: given.settings.sites ?? null }), ofApp: { reads: () => Promise.reject(new Error('Nobody asks an app.')) },
    connectionOf: async () => null, session: (area, connection, signal) => systems.session(area, connection, signal), now: () => new Date(now),
  })
}

describe('SharePoint', () => {
  const open = (path = '/sites/plans', role: 'read' | null = 'read') => {
    docs.graph.app({ clientId: APP, certificate, permissions: ['Sites.Selected'], sharePointPermissions: ['Sites.Selected'] })
    const site = docs.graph.site(path, 'Plans')
    if (role) site.grant(APP, role)
    return site
  }
  const settings = (...sites: string[]) => ({ system: 'sharepoint', tenant: docs.graph.tenantId, client_id: APP, sites, sign_in: 'certificate' })
  const PAIR = `${certificate}\n${key}`

  test('finds a file of three gigabytes in a library by its way and by its address, and reads parts of it without the sign-in', async () => {
    const site = open()
    site.library('Documents').addFile('other.md', '# Other')
    const library = site.library('Hall plans')
    library.addFile('Halls/Hall 2/measurements #1.csv', large())
    const linked = linkedWith(settings(site.address), PAIR)
    const address = `${site.address}/Hall%20plans`
    const file = await linked.find(BY, { below: `${address}/Halls`, at: 'Hall 2 / measurements #1.csv' })
    expect(file).toMatchObject({ name: 'measurements #1.csv', path: 'Hall 2/measurements #1.csv', size: 3 * GB })
    expect(await linked.find(BY, { below: `${address}/Halls`, at: `${address}/Halls/Hall%202/measurements%20%231.csv?web=1` })).toEqual(file)
    // the library itself can be the place, too
    expect(await linked.find(BY, { below: address, at: 'Halls/Hall 2/measurements #1.csv' })).toMatchObject({ path: 'Halls/Hall 2/measurements #1.csv' })

    calls.length = 0
    expect(text(await linked.read(BY, file, 0, 14))).toBe('row;place;valu')
    expect(text(await linked.read(BY, file, 3 * GB - 32, 3 * GB))).toStartWith('0100663295;hall 2')
    expect(calls.map(({ range, signed }) => [range, signed])).toEqual([['bytes=0-13', false], [`bytes=${3 * GB - 32}-${3 * GB - 1}`, false]])
    // the address that SharePoint has given ends after a while, and another one is asked for
    now += 2 * 3_600_000
    calls.length = 0
    expect((await linked.read(BY, file, 100, 200)).length).toBe(100)
    expect(calls.some(({ path }) => path.includes('/root:/Halls/Hall 2/measurements #1.csv'))).toBe(true)
    await linked.look(BY, file)
  })

  test('sees a change between two parts and after them, and one of a column alone is none', async () => {
    const site = open()
    const library = site.library('Documents')
    library.addFile('a.csv', large())
    const linked = linkedWith(settings(site.address), PAIR)
    const file = await linked.find(BY, { below: addressOf(site.library('Documents')), at: 'a.csv' })
    await linked.read(BY, file, 0, 100)
    library.change('a.csv', large('hall 3'))
    expect((await refused(linked.look(BY, file))).why).toBe('changed')
    now += 60_000
    expect((await refused(linked.read(BY, file, 100, 200))).why).toBe('changed')
    const again = await linked.find(BY, { below: addressOf(library), at: 'a.csv' })
    expect(again.version).not.toBe(file.version)
    library.rename('a.csv', 'b.csv')
    expect((await refused(linked.look(BY, again))).why).toBe('not_there')
  })

  test('refuses a folder, what is not there, another library, another site, and a file that comes only as a whole', async () => {
    const [site, other] = [open(), open('/sites/salaries')]
    const library = site.library('Documents')
    library.addFile('Halls/a.csv', 'a;b')
    library.addFile('Halls/whole.xlsx', large(), { onlyWhole: true })
    library.addFile('b.csv', 'b;c')
    other.library('Documents').addFile('list.csv', 'secret')
    const linked = linkedWith(settings(site.address), PAIR)
    const below = `${addressOf(library)}/Halls`
    const why = async (at: string, place = below) => (await refused(linked.find(BY, { below: place, at }))).why
    expect(await why('../b.csv')).toBe('not_below')
    expect(await why(`${addressOf(library)}/b.csv`)).toBe('not_below')
    expect(await why(`${addressOf(other.library('Documents'))}/list.csv`)).toBe('not_below')
    expect(await why('c.csv')).toBe('not_there')
    expect(await why('Halls', addressOf(library))).toBe('not_a_file')
    expect(await why('a.csv', `${site.address}/Nothing here`)).toBe('wrong_place')
    expect(await why('a.csv', 'Halls')).toBe('wrong_place')
    expect(await why('a.csv', 'https://sharepoint.com.evil.test/sites/plans/Documents')).toBe('wrong_place')
    // the app could read the other site, and the connection does not name it
    expect(await refused(linked.find(BY, { below: addressOf(other.library('Documents')), at: 'list.csv' }))).toEqual({ why: 'wrong_place', message: `The settings of the connection do not name the site ${other.address}, so nothing is read there.` })
    const whole = await linked.find(BY, { below, at: 'whole.xlsx' })
    expect((await refused(linked.read(BY, whole, 0, 1000))).why).toBe('only_whole')
    // somebody has taken the site out of the settings after the file was handed in
    const file = await linked.find(BY, { below, at: 'a.csv' })
    expect((await refused(linkedWith(settings(other.address), PAIR).look(BY, file))).why).toBe('wrong_place')
    expect((await refused(linkedWith(settings(other.address), PAIR).read(BY, file, 0, 3))).why).toBe('wrong_place')
  })

  test('says that it is away, or that the sign-in has ended', async () => {
    const site = open()
    site.library('Documents').addFile('a.csv', large())
    const linked = linkedWith(settings(site.address), PAIR)
    const place = { below: addressOf(site.library('Documents')), at: 'a.csv' }
    const file = await linked.find(BY, place)
    docs.server.fail({ host: new URL(site.address).host, times: Infinity }, { kind: 'status', status: 503, retryAfter: 40 })
    expect(await linked.read(BY, file, 0, 100).then(() => null, ({ why, waitMs }) => [why, waitMs])).toEqual(['away', 40_000])
    docs.server.fail({ host: 'login.microsoftonline.com', times: Infinity }, { kind: 'cut' })
    expect((await refused(linkedWith(settings(site.address), PAIR).find(BY, place))).why).toBe('away')
    const { certificate: another, key: itsKey } = selfSignedClient()
    docs.server.fail({ host: 'login.microsoftonline.com', times: 0 }, { kind: 'cut' })
    expect(['no_sign_in', 'away']).toContain((await refused(linkedWith(settings(site.address), `${another}\n${itsKey}`).find(BY, place))).why)
    expect((await refused(linked.find({ ...BY, connection: 'none' }, place))).why).toBe('wrong_place')
  })
})

describe('Google Drive', () => {
  const open = () => {
    const account = docs.google.account('reader')
    const drive = docs.google.drive('Plans')
    drive.member(account, 'reader')
    return { account, drive, linked: linkedWith({ system: 'google_drive', sign_in: 'key' }, account.keyFile), folder: (id: string) => `https://drive.google.com/drive/folders/${id}` }
  }

  test('finds a file of three gigabytes by its way and by its address, and reads parts of it', async () => {
    const { drive, linked, folder } = open()
    const halls = drive.addFolder('Halls')
    const id = drive.addFile("Halls/Hall 2/Anna's measurements.csv", large(), { type: 'text/csv' })
    const file = await linked.find(BY, { below: folder(halls), at: "Hall 2 / Anna's measurements.csv" })
    expect(file).toMatchObject({ name: "Anna's measurements.csv", path: "Hall 2/Anna's measurements.csv", size: 3 * GB, key: { file: id, base: halls } })
    for (const at of [`https://drive.google.com/file/d/${id}/view?usp=sharing`, `https://drive.google.com/open?id=${id}`]) expect(await linked.find(BY, { below: halls, at })).toEqual(file)
    expect(await linked.find(BY, { below: folder(drive.id), at: "Halls/Hall 2/Anna's measurements.csv" })).toMatchObject({ size: 3 * GB })
    expect(text(await linked.read(BY, file, 0, 14))).toBe('row;place;valu')
    expect(text(await linked.read(BY, file, 3 * GB - 32, 3 * GB))).toStartWith('0100663295;hall 2')
    await linked.look(BY, file)
    drive.change("Halls/Hall 2/Anna's measurements.csv", large('hall 3'))
    expect((await refused(linked.look(BY, file))).why).toBe('changed')
  })

  test('refuses what does not lie below, two of one name, and what has no bytes', async () => {
    const { drive, linked, folder } = open()
    const halls = drive.addFolder('Halls')
    const other = docs.google.drive('Salaries')
    const secret = other.addFile('list.csv', 'secret')
    const beside = drive.addFile('beside.csv', 'a;b')
    drive.addFile('Halls/one.csv', 'a;b')
    drive.addFile('Halls/Deep/one.csv', 'a;b')
    drive.rename('Halls/Deep/one.csv', 'two.csv')
    drive.addFile('Halls/two.csv', 'a;b')
    drive.move('Halls/Deep/two.csv', 'Halls')
    drive.addGoogle('Halls/Minutes', 'document')
    const why = async (at: string, below = folder(halls)) => (await refused(linked.find(BY, { below, at }))).why
    for (const id of [secret, beside]) expect(await why(`https://drive.google.com/file/d/${id}/view`)).toBe('not_below')
    expect(await why('https://drive.google.com.evil.test/file/d/12345/view')).toBe('not_there')
    expect(await why('two.csv')).toBe('not_one')
    expect(await why('three.csv')).toBe('not_there')
    expect(await why('Minutes')).toBe('not_a_file')
    expect(await why('list.csv', folder(other.id))).toBe('wrong_place')
    expect(await why('one.csv', 'https://example.com/folders/12345')).toBe('wrong_place')
    // it is taken out of the folder after it was handed in
    const file = await linked.find(BY, { below: folder(halls), at: 'one.csv' })
    drive.move('Halls/one.csv', '')
    expect((await refused(linked.look(BY, file))).why).toBe('not_below')
  })
})
