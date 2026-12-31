/** What the page of the app store shows, and to whom (#1775). */
import { describe, expect, test } from 'bun:test'
import { INDUSTRIES, INDUSTRY_READY_IDS, READY, searchWords, summariesOfReady } from '@nexgile/agent-spec/app-store'
import type { NewPartsGroup } from '@nexgile/agent-spec/new-parts'
import type { StudioGivenProject, StudioStoreEntry, StudioStoreVersion } from '@nexgile/platform-client'
import { matchStudioRoute, studioGivingPath } from '../../paths'
import { findBest, findIn, givenOnShelf, isWanted, NOTHING_WANTED, ownShelves, pathOf, readyOnShelf, versionOnShelf, wantedOf, wantedPath, type OnShelf, type Wanted } from '../shelf'
import { refusalOf, storeProblem } from '../store-words'

const ID = '0190a000-0000-7000-8000-000000000001'
const version = (number: number, state: StudioStoreVersion['state'], more: Partial<StudioStoreVersion> = {}): StudioStoreVersion => ({
  number, state, title: `Offers ${number}`, description: 'Writes offers', area: 'sales', note: '', projectVersion: 1, files: 1, sizeBytes: 1, putInBy: null, putInAt: `2027-01-0${number}T10:00:00.000Z`, decided: null,
  summary: { needs: { connections: [], models: [], roles: [] }, holds: { agents: 1, workflows: 1, rules: 0, actions: 0, documents: 0, tests: 0 }, flow: null }, ...more,
})
const entry = (more: Partial<StudioStoreEntry>): StudioStoreEntry => ({ id: ID, projectId: null, newest: null, open: null, withdrawn: null, uses: 0, createdAt: '2027-01-01T10:00:00.000Z', ...more })
const area = (name: string) => ({ legal: 'Law' })[name] ?? name

describe('the shelves', () => {
  test('an entry with a newer version that waits is in the store, and waits', () => {
    const { there, open, withdrawn } = ownShelves([entry({ newest: version(1, 'approved'), open: version(2, 'waiting') })])
    expect([there, open, withdrawn].map((shelf) => shelf.map(({ title }) => title))).toEqual([['Offers 1'], ['Offers 2'], []])
  })
  test('what was taken out is only there, also when something of it waits', () => {
    const out = { at: '2027-01-05T10:00:00.000Z', by: null }
    const { there, open, withdrawn } = ownShelves([entry({ newest: version(1, 'approved'), open: version(2, 'waiting'), withdrawn: out }), entry({ open: version(3, 'refused'), withdrawn: out })])
    expect([there, open]).toEqual([[], []])
    expect(withdrawn.map(({ title }) => title)).toEqual(['Offers 1', 'Offers 3'])
  })
  test('what waits stands before what was refused, and what came first before the others', () => {
    const { open } = ownShelves([entry({ open: version(1, 'refused') }), entry({ open: version(3, 'waiting') }), entry({ open: version(2, 'waiting') })])
    expect(open.map(({ title }) => title)).toEqual(['Offers 2', 'Offers 3', 'Offers 1'])
  })
  test('each has an address that the area knows, and a version that is not the newest one is named in it', () => {
    const one = entry({ newest: version(1, 'approved'), open: version(2, 'waiting') })
    expect(pathOf('acme', versionOnShelf(one, one.newest!))).toBe(`/o/acme/studio/store/${ID}`)
    expect(pathOf('acme', versionOnShelf(one, one.open!))).toBe(`/o/acme/studio/store/${ID}?version=2`)
    for (const ready of readyOnShelf(null, 'all')) {
      const path = pathOf('acme', ready)
      expect(matchStudioRoute(path.slice('/o/acme/studio/'.length))).toEqual({ page: 'ready', readyId: ready.key })
    }
  })
})

describe('the search', () => {
  test('finds by title, description, area and system, and with the filters', async () => {
    const shelf = readyOnShelf(await summariesOfReady(), new Set())
    const found = (wanted: object) => findIn(shelf, { search: '', area: null, alone: false, ...wanted }, area).map(({ key }) => key)
    expect(found({})).toHaveLength(14)
    expect(found({ search: 'law' })).toEqual(['contract-check', 'data-request'])
    expect(found({ search: 'service DESK' })).toContain('it-tickets')
    expect(found({ area: 'finance' })).toEqual(['fixed-flow', 'side-by-side', 'maker-reviewer', 'expenses'])
    expect(found({ area: 'finance', alone: true })).toEqual(['expenses'])
    expect(found({ search: 'nothing like it' })).toEqual([])
  })
  test('nothing works alone while nobody knows what it needs', () => {
    expect(findIn(readyOnShelf(null, 'all'), { search: '', area: null, alone: true }, area)).toEqual([])
  })
  test('stands in the address and comes back from it; what is none is left out', () => {
    const wanted: Wanted = { search: 'größe & more', area: 'it', industry: 'public-office', alone: true, whose: 'own' }
    const path = wantedPath('acme', wanted)
    expect(wantedOf(path.slice(path.indexOf('?')))).toEqual(wanted)
    expect(wantedPath('acme', { ...NOTHING_WANTED, search: '  ' })).toBe('/o/acme/studio/store')
    expect(wantedOf(`?area=cooking&needs=money&industry=toString&from=somebody&search=${'x'.repeat(999)}`)).toEqual({ ...NOTHING_WANTED, search: 'x'.repeat(200) })
  })
  test('each filter counts as one, and spaces do not', () => {
    expect(isWanted({ ...NOTHING_WANTED, search: '  ' })).toBe(false)
    for (const one of [{ search: 'a' }, { area: 'it' }, { industry: 'bank' }, { alone: true }, { whose: 'nexgile' }, { whose: 'others' }] as const) expect(isWanted({ ...NOTHING_WANTED, ...one })).toBe(true)
  })
})

describe('every project in one list', () => {
  const ours = versionOnShelf(entry({ newest: version(1, 'approved') }), version(1, 'approved', { title: 'Claims of our drivers', description: 'Reads what a driver says after an accident.' }))
  const find = async (wanted: Partial<Wanted>, more: OnShelf[] = [ours]) => {
    const [summaries, words] = await Promise.all([summariesOfReady(), searchWords()])
    const { list, isNear } = findBest([...more, ...readyOnShelf(summaries, 'all')], { ...NOTHING_WANTED, ...wanted }, ({ key }) => (words as Record<string, string>)[key] ?? '')
    return { keys: list.map(({ key }) => key), isNear }
  }
  test('without a word everything is there, the projects of the organisation first', async () => {
    const { keys } = await find({})
    expect(keys).toEqual([ID, ...READY.map(({ id }) => id)])
  })
  test('without the switch nothing for one industry is there', () => {
    const without = readyOnShelf(null, new Set()).map(({ key }) => key)
    expect(without).toEqual(READY.filter(({ id }) => !(INDUSTRY_READY_IDS as readonly string[]).includes(id) && !['answer-comments', 'help-desk', 'plan-sprint', 'prepare-visit', 'repair-mistake', 'set-up-project'].includes(id)).map(({ id }) => id))
  })
  test('one that begins with new parts is there where all of them are switched on', () => {
    const has = (id: string, ...on: NewPartsGroup[]) => readyOnShelf(null, new Set(on)).some(({ key }) => key === id)
    expect([has('help-desk'), has('help-desk', 'cht'), has('help-desk', 'kbs', 'lib'), has('help-desk', 'cht', 'kbs')]).toEqual([false, false, false, true])
    expect([has('prepare-visit'), has('prepare-visit', 'cnx', 'fil', 'flw'), has('prepare-visit', 'cnx', 'fil', 'flw', 'qua')]).toEqual([false, false, true])
    expect([has('plan-sprint', 'cnx', 'fil', 'flw'), has('plan-sprint', 'cnx', 'fil', 'flw', 'qua')]).toEqual([false, true])
    expect([has('set-up-project', 'cnx', 'fil', 'flw', 'qua'), has('set-up-project', 'cnx', 'fil', 'flw', 'lib', 'qua')]).toEqual([false, true])
    expect([has('answer-comments', 'cnx', 'fil', 'flw', 'qua'), has('answer-comments', 'cnx', 'fil', 'flw', 'lib', 'qua')]).toEqual([false, true])
    expect([has('repair-mistake'), has('repair-mistake', 'sbx'), has('repair-mistake', 'cnx'), has('repair-mistake', 'cnx', 'sbx')]).toEqual([false, false, false, true])
  })
  test('each industry has its four, and none of another', async () => {
    const seen = new Set<string>()
    for (const industry of INDUSTRIES) {
      const { keys } = await find({ industry })
      expect(keys).toHaveLength(4)
      for (const key of keys) seen.add(key)
    }
    expect(seen.size).toBe(24)
  })
  test('the filters go together with the words', async () => {
    expect((await find({ search: 'claims', industry: 'insurance' })).keys).toContain('incoming-claims')
    expect((await find({ search: 'claims', industry: 'insurance' })).keys).not.toContain(ID)
    expect((await find({ search: 'claims', whose: 'own' })).keys).toEqual([ID])
    expect((await find({ whose: 'nexgile' })).keys).toEqual(READY.map(({ id }) => id))
    expect((await find({ whose: 'own' }, [])).keys).toEqual([])
    const alone = (await find({ alone: true, whose: 'nexgile' })).keys
    const summaries = await summariesOfReady()
    expect(alone).toEqual(READY.filter(({ id }) => summaries[id].needs.connections.length === 0).map(({ id }) => id))
  })
  test('those of other organisations are found by the service, and never among the own ones', async () => {
    expect((await find({ whose: 'others' })).keys).toEqual([])
  })
  test('a system is found by its name', async () => {
    const summaries = await summariesOfReady()
    const { keys } = await find({ search: 'service desk' })
    expect(keys.some((key) => (summaries as Record<string, { needs: { connections: Array<{ title: string }> } }>)[key]?.needs.connections.some(({ title }) => /service desk/i.test(title)))).toBe(true)
  })
})

test('one that another organisation gave has an address of its own, and nothing of the state of an own one', () => {
  const { title, description, area, summary } = version(3, 'approved')
  const given: StudioGivenProject = { id: ID, number: 3, title, description, area, industry: 'bank', licence: 'MIT', note: '', summary, files: 1, sizeBytes: 1, maker: 'Globex', isOurs: false, checkedAt: '2027-01-03T10:00:00.000Z' }
  const one = givenOnShelf(given)
  expect(one).toMatchObject({ key: ID, industry: 'bank', from: { given } })
  expect(pathOf('acme', one)).toBe(`/o/acme/studio/store/given/${ID}`)
  expect(matchStudioRoute(`store/given/${ID.toUpperCase()}`)).toEqual({ page: 'given', givenId: ID })
  expect(matchStudioRoute('store/giving')).toEqual({ page: 'giving' })
  expect(studioGivingPath('acme')).toBe('/o/acme/studio/store/giving')
  expect(studioGivingPath('acme', { part: 'reported' })).toBe('/o/acme/studio/store/giving?part=reported')
  for (const none of ['store/given', 'store/given/x', `store/given/${ID}/x`, 'store/giving/x']) expect(matchStudioRoute(none), none).toEqual({ page: 'notFound' })
})

test('the addresses of the store, and those that are none', () => {
  expect(matchStudioRoute('store')).toEqual({ page: 'store' })
  expect(matchStudioRoute('store/')).toEqual({ page: 'store' })
  expect(matchStudioRoute(`store/${ID.toUpperCase()}`)).toEqual({ page: 'storeEntry', entryId: ID })
  for (const none of ['stores', 'store/ready', 'store/ready/Offer', 'store/ready/offer/x', 'store/ready/..', 'store/x', `store/${ID}/x`]) expect(matchStudioRoute(none), none).toEqual({ page: 'notFound' })
})

describe('why something was refused', () => {
  const error = (code: string, details: object = {}, status = 409) => Object.assign(new Error('English words of the service'), { code, status, details })
  test('is said by the reason', () => {
    expect(storeProblem(null, error('conflict', { reason: 'nothing_new', number: 4 }))).toEqual({ key: 'studio.store.refused.nothingNew', values: { number: 4 }, isRefusal: true })
    expect(storeProblem(null, error('limit_reached', { limit: 'studio_store_entries', max: 200 }))).toMatchObject({ key: 'studio.store.refused.entries', values: { max: '200' } })
    expect(storeProblem(null, error('not_found', {}, 404))).toMatchObject({ key: 'studio.store.refused.gone' })
    // the limit of the projects is not the store's
    expect(storeProblem(null, error('limit_reached', { limit: 'studio_projects_per_org', max: 500 }))).toEqual({ key: 'studio.errors.projectLimit', values: { max: 500 } })
  })
  test('names the places, and is no list for any other mistake in the form', () => {
    const details = { reason: 'private', places: [{ file: 'a.md', line: 2, what: 'secret', text: null }], total: 101 }
    expect(refusalOf(error('validation_failed', details, 400))).toEqual(details as never)
    expect(storeProblem(null, error('validation_failed', details, 400))).toMatchObject({ key: 'studio.store.refused.private', values: { count: 101, number: '101' } })
    expect(refusalOf(error('validation_failed', { issues: [] }, 400))).toBeNull()
    expect(refusalOf(new Error('x'))).toBeNull()
  })
})
