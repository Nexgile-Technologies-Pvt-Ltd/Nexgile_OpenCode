/**
 * What a line of a project's history is about, and where it leads (#1865): by the name that comes with the entry, which is what the reader may open.
 * (Which names the platform gives, and to whom: `platform-api/src/specs/__tests__/activity-names.integration.ts`.)
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SpecActivityEntry } from '@nexgile/platform-client'
import { activityRows } from '../components/ActivityList'
import { changesOfEntry } from '../components/activity-changes'
import { type ActivityPlaceAt, PAGES, placeKey, thingOfEntry } from '../components/activity-place'
import { SETTINGS_TABS } from '../paths'
import { en } from './fixtures'

const ID = '00000000-0000-4000-8000-0000000000a1'
const at: ActivityPlaceAt = { orgSlug: 'acme', projectKey: 'SHOP', t: (key, values) => en(key, values), settings: SETTINGS_TABS }
const entry = (over: Partial<SpecActivityEntry>): SpecActivityEntry => ({ id: '1', verb: 'specs.release.updated', objectType: 'release', objectId: ID, source: 'person', sourceRef: null, chainDepth: 0, actorUserId: null, data: {}, at: '2026-12-01T10:00:00.000Z', ...over })
const thing = (over: Partial<SpecActivityEntry>, where = at) => thingOfEntry(entry(over), where)
const BASE = '/o/acme/specs/SHOP'

test('each kind of thing that the platform names is decided here: its page, or none', () => {
  const source = readFileSync(join(import.meta.dir, '../../../../platform-api/src/specs/activity-about.ts'), 'utf8')
  const named = [...source.slice(source.indexOf('const NAMED:'), source.indexOf('export const UNNAMED')).matchAll(/^ {2}([a-z_]+): \(tx/gm)].map((found) => found[1]!)
  expect(named.length).toBeGreaterThan(40)
  expect(named.filter((type) => !Object.hasOwn(PAGES, type)), 'add its page to PAGES in activity-place.ts').toEqual([])
  expect(Object.keys(PAGES).filter((type) => !named.includes(type)), 'the platform gives no name for it').toEqual([])
})

describe('what a line is about', () => {
  test('its name, with the number by which people know it, and its page', () => {
    expect(thing({ about: { name: 'Release 2.4' } })).toEqual({ label: 'Release 2.4', href: `${BASE}/releases#release-${ID}` })
    expect(thing({ verb: 'specs.release.frozen', about: { name: 'Release 2.4' } })?.href).toBe(`${BASE}/releases/${ID}`)
    expect(thing({ objectType: 'work_item', data: { item: 'SHOP-12' }, about: { name: 'Pay by card' } })).toEqual({ label: 'SHOP-12 Pay by card', href: `${BASE}/items/SHOP-12` })
    expect(thing({ objectType: 'test_case', data: { case: 'TC-7' }, about: { name: 'Refund', number: '7' } })).toEqual({ label: 'TC-7 Refund', href: `${BASE}/tests/cases/7` })
    expect(thing({ objectType: 'feedback_theme', about: { name: 'Too slow', number: '3' } })?.label).toBe('THM-3 Too slow')
    expect(thing({ objectType: 'demand', data: { list_id: ID }, about: { name: 'Two people sign', number: '4.2' } })).toEqual({ label: '4.2 Two people sign', href: expect.stringContaining(`?list=${ID}`) })
    expect(thing({ objectType: 'spec_project', about: { name: 'Shop of tomorrow', number: 'TMRW' } })).toEqual({ label: 'Shop of tomorrow', href: '/o/acme/specs/TMRW' })
  })

  test('what was deleted has its name and no page; deleted files lead to where they can be brought back', () => {
    expect(thing({ verb: 'specs.release.deleted', about: { name: 'Release 2.4', isGone: true } })).toEqual({ label: 'Release 2.4', href: null })
    expect(thing({ objectType: 'work_item', data: { item: 'SHOP-12' }, about: { name: 'Pay by card', isGone: true } })).toEqual({ label: 'SHOP-12 Pay by card', href: null })
    expect(thing({ objectType: 'knowledge_deletion', about: { name: 'Old notes', isGone: true } })).toMatchObject({ label: 'Old notes', href: `${BASE}/knowledge?show=deleted` })
  })

  test('a name that is long is cut and stands whole in the title; one written from right to left is set apart from its number', () => {
    const long = `Release ${'n'.repeat(120)}`
    expect(thing({ about: { name: long } })).toMatchObject({ label: `${long.slice(0, 79)}…`, whole: long })
    expect(thing({ objectType: 'feedback_item', about: { name: 'بطيء', number: '3' } })?.label).toBe('FB-3 \u2068بطيء\u2069')
  })

  test('nothing without a name; a number that is none, or a kind of thing that this page does not know, gives no address', () => {
    expect(thing({})).toBeNull()
    expect(thing({ objectType: 'feedback_theme', about: { name: 'Too slow', number: '3/../../x' } })?.href).toBeNull()
    expect(thing({ objectType: 'toString', about: { name: 'Something new' } })).toEqual({ label: 'Something new', href: null })
    expect(thing({ objectType: 'work_item', about: { name: 'Pay by card' } })).toEqual({ label: 'Pay by card', href: null })
  })

  test('a difference between the text and the code by its number', () => {
    expect(thing({ verb: 'specs.difference.found', objectType: 'drift_difference', data: { number: 4 } })).toEqual({ label: 'Difference 4', href: expect.stringContaining('/4') })
  })

  test('a line about a setting leads to its tab, for whoever may open that', () => {
    const settings = { verb: 'specs.drift.settings_changed', objectType: 'spec_project' }
    expect(thing(settings)).toEqual({ label: 'Settings: Drift checks', href: `${BASE}/settings/drift-checks` })
    // Templates has a tab for each kind of page: the one where that setting is
    const templates = Object.fromEntries(['template.updated', 'requirement_cases.updated', 'writing_standard.updated'].map((verb) => [verb, thing({ verb: `specs.${verb}`, objectType: 'spec_project' })?.href]))
    expect(templates).toEqual({
      'template.updated': `${BASE}/settings/templates`,
      'requirement_cases.updated': `${BASE}/settings/templates?tab=feature`,
      'writing_standard.updated': `${BASE}/settings/templates?tab=change`,
    })
    expect(thing({ verb: 'specs.standards.exception_ended', objectType: 'spec_project' })?.href).toBe(`${BASE}/settings/standards`)
    expect(thing(settings, { ...at, settings: ['members'] })).toBeNull()
    expect(thing(settings, { ...at, settings: undefined })).toBeNull()
    expect(thing({ objectType: 'spec_term', about: { name: 'Basket' } })).toEqual({ label: 'Basket', href: `${BASE}/settings/terms` })
    expect(thing({ objectType: 'spec_term', about: { name: 'Basket' } }, { ...at, settings: [] })).toEqual({ label: 'Basket', href: null })
    expect(thing({ verb: 'specs.member.added', objectType: 'user' })).toMatchObject({ href: `${BASE}/settings/members` })
  })
})

describe('what a change changed, under its sentence', () => {
  const changes = (over: Partial<SpecActivityEntry>) => changesOfEntry(entry(over), (key, values) => en(key, values))
  const item = { objectType: 'work_item', verb: 'specs.work_item.updated' }

  test('the status before and after, and what else', () => {
    expect(changes({ ...item, data: { item: 'SHOP-1', fields: ['status'], statusFrom: 'ready', statusTo: 'in_progress' } })).toBe('Status: Ready → In progress')
    expect(changes({ ...item, data: { fields: ['status', 'assignee', 'dueDate'], statusFrom: 'ready', statusTo: 'blocked' } })).toBe('Status: Ready → Blocked · Changed: the assignee, the due date')
    expect(changes({ ...item, verb: 'specs.work_item.canceled', data: { fields: ['status'], statusFrom: 'ready', statusTo: 'canceled' } })).toBe('Status: Ready → Canceled')
    expect(changes({ objectType: 'test_case', verb: 'specs.test_case.updated', data: { fields: ['status', 'steps'], statusFrom: 'draft', statusTo: 'active' } })).toBe('Status: Draft → Active · Changed: the steps')
    expect(changes({ objectType: 'test_bug', verb: 'specs.test_bug.resolved', data: { fields: ['status'], statusFrom: 'unresolved', statusTo: 'resolved' } })).toBe('Status: Unresolved → Resolved')
    // of many items at once, each with the status it had
    expect(changes({ objectType: 'spec_project', verb: 'specs.work_items.bulk_updated', data: { fields: ['status', 'labelsAdd', 'labelsRemove'] } })).toBe('Changed: the status, the labels')
  })

  test('the role somebody had', () => {
    expect(changes({ objectType: 'user', verb: 'specs.member.role_changed', data: { from: 'viewer', to: 'editor' } })).toBe('Role: Viewer → Editor')
    expect(changes({ objectType: 'guest', verb: 'specs.guest.access_changed', data: { from: 'editor', to: 'editor' } })).toBeNull()
  })

  test('the fields by their words, each once; one word means two things in two places', () => {
    expect(changes({ verb: 'specs.release.updated', data: { fields: ['name', 'date'] } })).toBe('Changed: the name, the date')
    expect(changes({ objectType: 'spec_project', verb: 'specs.pr_sync.settings_changed', data: { changed: ['commentOnPr'] } })).toBe('Changed: comments on pull requests')
    expect(changes({ objectType: 'spec_term', verb: 'specs.term.updated', data: { fields: ['allowed'] } })).toBe('Changed: what is allowed')
    expect(changes({ objectType: 'spec_project', verb: 'specs.project_request.settings_changed', data: { fields: ['allowed'] } })).toBe('Changed: whether other projects may send requests')
  })

  test('nothing for what was made or deleted, for a code that this page does not know, or for data that is something else', () => {
    expect(changes({ ...item, verb: 'specs.work_item.created', data: { fields: ['title', 'status'] } })).toBeNull()
    expect(changes({ ...item, verb: 'specs.work_item.deleted', data: { fields: [] } })).toBeNull()
    for (const data of [{}, { fields: ['toString', 7, null, '__proto__'] }, { fields: 'status' }, { changed: true }, { statusFrom: 'ready', statusTo: 'elsewhere' }, { statusFrom: 'ready', statusTo: 'ready' }]) expect([data, changes({ ...item, data })]).toEqual([data, null])
  })

  test('two changes of something else are two lines, and the same again is one with its number', () => {
    const lookup = { person: () => 'Mia', spec: () => null }
    const at = (id: string, fields: string[]) => entry({ id, ...item, data: { item: 'SHOP-1', fields } })
    const rows = activityRows([at('4', ['title']), at('3', ['title']), at('2', ['assignee']), at('1', ['title'])], lookup, (key, values) => en(key, values))
    expect(rows.map(({ entry: { id }, changes, count }) => [id, changes, count])).toEqual([['4', 'Changed: the title', 3], ['2', 'Changed: the assignee', 1]])
  })
})

test('two things are two places, also when they are deleted and have the same address: none', () => {
  const keys = [thing({ about: { name: 'A', isGone: true } }), thing({ about: { name: 'B', isGone: true } }), thing({ about: { name: 'A' } }), null].map(placeKey)
  expect(new Set(keys).size).toBe(4)
})
