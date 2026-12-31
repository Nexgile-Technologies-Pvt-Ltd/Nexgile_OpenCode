/** Files in SharePoint, Google Drive and Box over the ready connections of the catalogue, against the made-up services: with everything that the settings of the connection say. */
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { LinkedBy, LinkedFound, LinkedRefused } from '../../../contracts/linked-files.ts'
import { boxWorld } from '../../app/__tests__/made-up/box-world.ts'
import { googleWorld } from '../../app/__tests__/made-up/google-world.ts'
import { microsoftWorld } from '../../app/__tests__/made-up/microsoft-world.ts'
import type { AppConnector } from '../../app/index.ts'
import { createLinkedSystems } from '../index.ts'

setDefaultTimeout(60_000)
const BY: LinkedBy = { areaId: 'office', connection: 'desk', forPerson: null }
/** Lines whose number is their place: whatever part came can be told from any other. */
const lines = (many: number, word = 'row'): string => Array.from({ length: many }, (_, at) => `${word} ${String(at).padStart(8, '0')}\n`).join('')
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
const linkedOf = (world: { readonly connector: AppConnector; now(): Date }, system: string, isOfPersons = false) =>
  createLinkedSystems({ about: async () => ({ kind: 'app', system, isOfPersons, sites: null }), ofApp: { reads: (...asked) => world.connector.reads(...asked) }, connectionOf: async () => null, now: () => world.now() })

describe('Microsoft 365', () => {
  const w = microsoftWorld()
  const FINANCE = 'https://fabrikam.sharepoint.com/sites/finance'
  const BELOW = `${FINANCE}/Shared%20Documents/Halls`
  const CSV = lines(20_000)
  const put = (path: string, more: object = {}) => w.tell('file', { in: 'Finance', path, text: CSV, ...more })
  const linked = () => linkedOf(w, 'microsoft-365')

  test('reads parts of a file in a library, and asks for its address once in a while', async () => {
    await w.tell('site', { site: 'Finance', app: 'read' })
    await put('Halls/Hall 2/measurements.csv')
    const all = linked()
    const file = await all.find(BY, { below: BELOW, at: 'Hall 2/measurements.csv' })
    expect(file).toMatchObject({ name: 'measurements.csv', path: 'Hall 2/measurements.csv', size: CSV.length })
    expect(await all.find(BY, { below: BELOW, at: `${BELOW}/Hall%202/measurements.csv` })).toEqual(file)
    w.asked.length = 0
    for (const from of [0, 130_000, CSV.length - 26]) expect(text(await all.read(BY, file, from, from + 26))).toBe(CSV.slice(from, from + 26))
    expect(w.asked.filter((one) => one.includes('/graph.microsoft.com/'))).toEqual([])
    w.later(60_000)
    expect(text(await all.read(BY, file, 13, 26))).toBe(CSV.slice(13, 26))
    expect(w.asked.filter((one) => one.includes('/graph.microsoft.com/'))).toHaveLength(1)
    await all.look(BY, file)
    await put('Halls/Hall 2/measurements.csv', { text: lines(20_000, 'new') })
    expect((await refused(all.look(BY, file))).why).toBe('changed')
  })

  test('does not read one in which SharePoint has found a virus, nor what the connection may not', async () => {
    await w.tell('site', { site: 'Finance', app: 'read' })
    await put('Halls/bad.csv', { virus: true })
    await put('Halls/good.csv')
    const at = { below: BELOW, at: 'good.csv' }
    expect((await refused(linked().find(BY, { below: BELOW, at: 'bad.csv' }))).why).toBe('virus')
    const file = await linked().find(BY, at)

    // the settings do not have the action with which an agent would read it
    w.settings.actions = ['find-files']
    expect(await refused(linked().find(BY, at))).toMatchObject({ why: 'not_allowed', message: expect.stringContaining('read-file') })
    expect((await refused(linked().read(BY, file, 0, 10))).why).toBe('not_allowed')
    // they have it for another library alone
    w.settings.actions = ['read-file']
    w.settings.only = { 'read-file': { library: ['b!another'] } }
    expect((await refused(linked().find(BY, at))).why).toBe('not_allowed')
    expect((await refused(linked().look(BY, file))).why).toBe('not_allowed')
    w.settings.only = { 'read-file': { library: [file.key.drive!] } }
    expect(await linked().find(BY, at)).toEqual(file)
    delete w.settings.only
    // somebody signed in with fewer rights, and nobody has
    await w.signIn('mia', [], 'Mail.Read')
    expect(['not_allowed', 'no_sign_in']).toContain((await refused(linked().find(BY, at))).why)
  })

  test('each person signs in: whoever has handed in the link, and nobody for a program', async () => {
    await w.tell('site', { site: 'Finance', app: 'read' })
    await put('Halls/good.csv')
    const asked: Array<string | null> = []
    const all = createLinkedSystems({
      about: async () => ({ kind: 'app', system: 'microsoft-365', isOfPersons: true, sites: null }), connectionOf: async () => null, now: () => w.now(),
      ofApp: { reads: (by, ...more) => (asked.push(by.forPerson), w.connector.reads({ ...by, forPerson: null }, ...more)) },
    })
    expect((await refused(all.find(BY, { below: BELOW, at: 'good.csv' }))).why).toBe('no_sign_in')
    expect(asked).toEqual([])
    await all.find({ ...BY, forPerson: 'mia' }, { below: BELOW, at: 'good.csv' })
    expect(asked).toEqual(['mia'])
  })
})

describe('Google Workspace', () => {
  const w = googleWorld()
  const CSV = lines(20_000)
  const linked = () => linkedOf(w, 'google-workspace')

  test('reads parts of a file in a shared drive and in one of a person', async () => {
    await w.signIn('mia', 'drive.readonly')
    await w.tell('shared_drive', { name: 'Plans', by: 'eddie', members: { mia: 'reader' } })
    for (const place of ['Plans', 'mia']) {
      const { id: folder } = await w.tell('file', { in: place, name: 'Halls', type: 'folder' })
      await w.tell('file', { in: `${place}/Halls`, name: 'Hall 2', type: 'folder' })
      const { id } = await w.tell('file', { in: `${place}/Halls/Hall 2`, name: "Anna's list.csv", text: CSV })
      const below = `https://drive.google.com/drive/folders/${folder}`
      const file: LinkedFound = await linked().find(BY, { below, at: "Hall 2/Anna's list.csv" })
      expect(file).toMatchObject({ key: { file: id, base: folder }, size: CSV.length, path: "Hall 2/Anna's list.csv" })
      expect(await linked().find(BY, { below, at: `https://drive.google.com/file/d/${id}/view` })).toEqual(file)
      for (const from of [0, 130_000, CSV.length - 26]) expect(text(await linked().read(BY, file, from, from + 26))).toBe(CSV.slice(from, from + 26))
      await linked().look(BY, file)
      await w.tell('change_file', { file: id, text: lines(20_000, 'new') })
      expect((await refused(linked().look(BY, file))).why).toBe('changed')
      await w.tell('change_file', { file: id, trash: true })
      expect((await refused(linked().look(BY, file))).why).toBe('not_there')
    }
  })

  test('looks through the one drive in which the place lies: a search through all of them can leave something out', async () => {
    await w.signIn('mia', 'drive.readonly')
    const { id: folder } = await w.tell('file', { in: 'mia', name: 'Halls', type: 'folder' })
    await w.tell('file', { in: 'mia/Halls', name: 'a.csv', text: CSV })
    await w.tell('drive_policy', { incomplete: true })
    expect(await linked().find(BY, { below: folder, at: 'a.csv' })).toMatchObject({ size: CSV.length })
    expect((await refused(linked().find(BY, { below: folder, at: 'b.csv' }))).why).toBe('not_there')
  })
})

describe('Box', () => {
  const w = boxWorld()
  const CSV = lines(20_000)
  const linked = () => linkedOf(w, 'box')
  const put = (folder: string, name: string, words = CSV) => w.tell('put', { person: 'olivia', folder, name, text: words })
  const setUp = async () => {
    w.as('owner@acme.test')
    await w.tell('folder', { person: 'olivia', name: 'Halls' })
    await w.tell('folder', { person: 'olivia', name: 'Hall 2', folder: 'Halls' })
    await put('Halls/Hall 2', 'measurements.csv')
    return { below: `https://app.box.com/folder/${w.idOf('Halls')}`, at: 'Hall 2/measurements.csv' }
  }

  test('reads parts of a file by its way and by its address', async () => {
    const place = await setUp()
    const file = await linked().find(BY, place)
    expect(file).toMatchObject({ name: 'measurements.csv', path: 'Hall 2/measurements.csv', size: CSV.length })
    expect(await linked().find(BY, { ...place, at: `https://app.box.com/file/${file.key.file}` })).toEqual(file)
    for (const from of [0, 130_000, CSV.length - 26]) expect(text(await linked().read(BY, file, from, from + 26))).toBe(CSV.slice(from, from + 26))
    await linked().look(BY, file)
    await put('Halls/Hall 2', 'measurements.csv', lines(20_000, 'new'))
    expect((await refused(linked().look(BY, file))).why).toBe('changed')
    // the old version has the same length, and nobody reads the new one as if it were that
    expect(text(await linked().read(BY, await linked().find(BY, place), 0, 3))).toBe('new')
  })

  test('refuses what lies beside the place, and waits while Box works on a new file', async () => {
    const place = await setUp()
    await w.tell('folder', { person: 'olivia', name: 'Salaries' })
    await put('Salaries', 'list.csv')
    const why = async (at: string) => (await refused(linked().find(BY, { ...place, at }))).why
    expect(await why(`https://app.box.com/file/${w.idOf('Salaries/list.csv')}`)).toBe('not_below')
    expect(await why('../Salaries/list.csv')).toBe('not_below')
    expect(await why('Hall 2')).toBe('not_a_file')
    expect(await why('Hall 3/measurements.csv')).toBe('not_there')
    expect(await why('Hall 2/none.csv')).toBe('not_there')
    expect(await why('https://box.com.evil.test/file/1')).toBe('not_there')
    expect((await refused(linked().find(BY, { below: 'Halls', at: 'a.csv' }))).why).toBe('wrong_place')
    const file = await linked().find(BY, place)
    // it lies in another folder than the one that was looked at when it was handed in
    expect((await refused(linked().look(BY, { ...file, key: { ...file.key, base: w.idOf('Salaries') } }))).why).toBe('not_below')
    await w.tell('not_ready', { item: 'Halls/Hall 2/measurements.csv', times: 1 })
    expect((await refused(linked().read(BY, file, 0, 10))).why).toBe('away')
    expect(text(await linked().read(BY, file, 0, 3))).toBe('row')
    await w.tell('bin', { item: 'Halls/Hall 2/measurements.csv' })
    expect((await refused(linked().look(BY, file))).why).toBe('not_there')
  })
})
