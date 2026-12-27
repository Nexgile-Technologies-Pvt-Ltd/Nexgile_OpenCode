/** What the page of the app store shows, and to whom (#1775). */
import { describe, expect, test } from 'bun:test'
import { READY, summariesOfReady } from '@nexgile/agent-spec/app-store'
import type { StudioStoreEntry, StudioStoreVersion } from '@nexgile/platform-client'
import { matchStudioRoute } from '../../paths'
import { findIn, ownShelves, pathOf, readyOnShelf, versionOnShelf, wantedOf, wantedPath } from '../shelf'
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
    for (const ready of readyOnShelf(null)) {
      const path = pathOf('acme', ready)
      expect(matchStudioRoute(path.slice('/o/acme/studio/'.length))).toEqual({ page: 'ready', readyId: ready.key })
    }
  })
})

describe('the search', () => {
  test('finds by title, description, area and system, and with the filters', async () => {
    const shelf = readyOnShelf(await summariesOfReady())
    const found = (wanted: object) => findIn(shelf, { search: '', area: null, alone: false, ...wanted }, area).map(({ key }) => key)
    expect(found({})).toHaveLength(READY.length)
    expect(found({ search: 'law' })).toEqual(['contract-check', 'data-request'])
    expect(found({ search: 'service DESK' })).toContain('it-tickets')
    expect(found({ area: 'finance' })).toEqual(['fixed-flow', 'side-by-side', 'maker-reviewer', 'expenses'])
    expect(found({ area: 'finance', alone: true })).toEqual(['expenses'])
    expect(found({ search: 'nothing like it' })).toEqual([])
  })
  test('nothing works alone while nobody knows what it needs', () => {
    expect(findIn(readyOnShelf(null), { search: '', area: null, alone: true }, area)).toEqual([])
  })
  test('stands in the address and comes back from it; what is none is left out', () => {
    const wanted = { search: 'größe & more', area: 'it', alone: true } as const
    const path = wantedPath('acme', wanted)
    expect(wantedOf(path.slice(path.indexOf('?')))).toEqual(wanted)
    expect(wantedPath('acme', { search: '  ', area: null, alone: false })).toBe('/o/acme/studio/store')
    expect(wantedOf(`?area=cooking&needs=money&search=${'x'.repeat(999)}`)).toEqual({ search: 'x'.repeat(200), area: null, alone: false })
  })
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
