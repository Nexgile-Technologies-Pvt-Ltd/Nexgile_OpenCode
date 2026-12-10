/**
 * SPC-11's pure parts: the week of `due=this_week`, the text array of label names, the columns `fields` returns, the
 * filter keys of the slow-query log, a saved view's answer (outdated, who may edit it), the large-data plan and the
 * seed script's arguments and refusal outside development and test.
 */
import { describe, expect, test } from 'bun:test'
import { WORK_ITEM_ALWAYS_FIELDS, WORK_ITEM_PRIORITIES, WORK_ITEM_TYPES, type WorkItem } from '@nexgile/platform-client'
import { parseSeedWorkItemsArgs, runSeedWorkItemsScript, SEED_POOL_MAX, seedDatabaseConfig, SeedWorkItemsUsageError } from '../../../../scripts/seed-work-items.ts'
import { filterKeys, projectItem, quotedTextArray, weekOf } from '../query.ts'
import { phasesFor, planItems, SEED_BASE_DATE, SEED_LABELS, seededRandom } from '../seed-large.ts'
import { viewJson, viewQueryOutdated, type SavedViewRow } from '../views.ts'
import type { PlatformConfig } from '../../../config.ts'

const OWNER = '01a23b43-c2c3-7000-9fb1-d25d0b51e6aa'
const OTHER = '01a23b43-c2c3-7000-9fb1-d25d0b51e6ab'

describe('query helpers', () => {
  test('weekOf: Monday to Sunday (UTC) around any day', () => {
    expect(weekOf('2026-12-03')).toEqual({ from: '2026-11-30', to: '2026-12-06' }) // a Thursday
    expect(weekOf('2026-11-30')).toEqual({ from: '2026-11-30', to: '2026-12-06' }) // the Monday
    expect(weekOf('2026-12-06')).toEqual({ from: '2026-11-30', to: '2026-12-06' }) // the Sunday
    expect(weekOf('2027-01-01')).toEqual({ from: '2026-12-28', to: '2027-01-03' }) // across the year
  })

  test('quotedTextArray quotes every name, so commas, quotes and backslashes stay inside one element', () => {
    expect(quotedTextArray(['ui', 'needs, review', 'say "hi"', 'a\\b'])).toBe('{"ui","needs, review","say \\"hi\\"","a\\\\b"}')
    expect(quotedTextArray([])).toBe('{}')
  })

  test('filterKeys names the filters given, never their values, the page or the cursor', () => {
    expect(filterKeys({ status: ['ready'], q: 'secret words', sort: ['priority'], limit: 25, cursor: 'x', label: undefined } as never)).toEqual(['q', 'sort', 'status'])
  })

  test('projectItem keeps the identity columns and those asked for', () => {
    const item = {
      id: 'i',
      key: 'NEX-1',
      number: 1,
      projectId: 'p',
      version: 3,
      updatedAt: '2027-01-01T00:00:00.000Z',
      title: 'Add search',
      status: 'ready',
      description: 'long text',
      pullRequests: [],
      waitsFor: [{ key: 'NEX-0', status: 'done', dueDate: null }],
    } as unknown as WorkItem & { waitsFor: [] }
    const some = projectItem(item, ['title', 'waitsFor'])
    expect(Object.keys(some).sort()).toEqual([...WORK_ITEM_ALWAYS_FIELDS, 'title', 'waitsFor'].sort())
    // without fields: every column of the item, and not the two extra ones
    const all = projectItem(item, undefined)
    expect('description' in all && !('waitsFor' in all) && !('pullRequests' in all)).toBe(true)
  })
})

describe('saved views', () => {
  const row = (over: Partial<SavedViewRow> = {}): SavedViewRow => ({
    id: 'v',
    projectId: 'p',
    ownerId: OWNER,
    ownerName: 'Ada',
    ownerFormer: false,
    name: 'Urgent',
    kind: 'table',
    query: { priority: ['urgent'] },
    layout: {},
    shared: false,
    position: 0,
    createdAt: new Date('2027-01-01T00:00:00Z'),
    updatedAt: new Date('2027-01-02T00:00:00Z'),
    ...over,
  })

  test('a stored query that no longer parses is outdated, never refused', () => {
    expect(viewQueryOutdated({ priority: ['urgent'] })).toBe(false)
    expect(viewQueryOutdated({ priority: ['critical'] })).toBe(true)
    expect(viewQueryOutdated({ colour: 'red' })).toBe(true)
    expect(viewJson(row({ query: { sort: ['size'] } }), { userId: OWNER, isAdmin: false }).outdated).toBe(true)
  })

  test('the owner may edit; an admin only a shared view; a former member is named so', () => {
    expect(viewJson(row(), { userId: OWNER, isAdmin: false }).canEdit).toBe(true)
    expect(viewJson(row(), { userId: OTHER, isAdmin: true }).canEdit).toBe(false)
    expect(viewJson(row({ shared: true }), { userId: OTHER, isAdmin: true }).canEdit).toBe(true)
    expect(viewJson(row({ shared: true }), { userId: OTHER, isAdmin: false }).canEdit).toBe(false)
    const former = viewJson(row({ shared: true, ownerFormer: true }), { userId: OTHER, isAdmin: true })
    expect(former).toMatchObject({ ownerFormer: true, canEdit: true, createdAt: '2027-01-01T00:00:00.000Z' })
  })
})

describe('the large-data plan', () => {
  test('the same seed gives the same plan; another seed another', () => {
    expect(planItems(300, 7, 4)).toEqual(planItems(300, 7, 4))
    expect(planItems(300, 8, 4)).not.toEqual(planItems(300, 7, 4))
    const a = seededRandom(1)
    const b = seededRandom(1)
    for (let i = 0; i < 10; i++) expect(a()).toBe(b())
  })

  test('every planned item is one the service accepts', () => {
    const plan = planItems(2_000, 42, phasesFor(2_000))
    expect(plan).toHaveLength(2_000)
    for (const [i, p] of plan.entries()) {
      expect(p.title.length).toBeLessThanOrEqual(200)
      expect(p.status).not.toBe('canceled')
      expect(WORK_ITEM_PRIORITIES).toContain(p.priority)
      expect(WORK_ITEM_TYPES).toContain(p.type)
      expect(p.phase === null || (p.phase >= 0 && p.phase < 4)).toBe(true)
      expect((p.startDate === null) === (p.dueDate === null)).toBe(true)
      if (p.startDate && p.dueDate) expect(p.dueDate > p.startDate).toBe(true)
      for (const l of p.labels) expect(SEED_LABELS).toContain(l as never)
      expect(new Set(p.labels).size).toBe(p.labels.length)
      for (const w of p.waitsFor) expect(w >= 1 && w < i + 1).toBe(true)
    }
    // a spread of values for the views to sort, group and filter
    expect(new Set(plan.map((p) => p.status)).size).toBe(6)
    expect(plan.filter((p) => p.waitsFor.length > 0).length).toBeGreaterThan(150)
    expect(plan.some((p) => p.startDate !== null && p.startDate < SEED_BASE_DATE)).toBe(true)
  })

  test('phases: one per 500 items, from 2 to 12', () => {
    expect([1, 500, 1_001, 5_000, 20_000].map(phasesFor)).toEqual([2, 2, 3, 10, 12])
  })
})

describe('scripts/seed-work-items.ts', () => {
  test('arguments', () => {
    expect(parseSeedWorkItemsArgs(['--org', 'acme', '--project', 'LOAD', '--items', '20000', '--seed=7'])).toEqual({ org: 'acme', projectKey: 'LOAD', items: 20_000, seed: 7 })
    expect(parseSeedWorkItemsArgs(['--org', 'acme', '--project', 'LD', '--items', '1'])).toMatchObject({ seed: 1 })
    for (const argv of [
      ['--org', 'acme', '--project', 'load', '--items', '10'],
      ['--org', 'acme', '--project', 'TOOLONGKEY', '--items', '10'],
      ['--org', 'acme', '--project', 'LOAD', '--items', '20001'],
      ['--org', 'acme', '--project', 'LOAD', '--items', '0'],
      ['--org', 'acme', '--project', 'LOAD', '--items', '10', '--seed', '-1'],
      ['--org', 'acme', '--project', 'LOAD', '--items', '10', '--colour', 'red'],
      ['--org', 'acme;', '--project', 'LOAD', '--items', '10'],
      ['--org', 'acme', '--org', 'other', '--project', 'LOAD', '--items', '10'],
    ]) {
      expect(() => parseSeedWorkItemsArgs(argv)).toThrow(SeedWorkItemsUsageError)
    }
  })

  test('refused outside development and test, before the database is opened', async () => {
    for (const env of ['staging', 'production', 'prod']) {
      const err: string[] = []
      const code = await runSeedWorkItemsScript(['--org', 'acme', '--project', 'LOAD', '--items', '10'], { env: { NEXGILE_ENV: env, DATABASE_URL: 'postgres://nowhere.invalid/x' }, io: { out: () => {}, err: (l) => err.push(l) } })
      expect(code).toBe(1)
      expect(err.join('\n')).toContain('refused')
    }
    const err: string[] = []
    expect(await runSeedWorkItemsScript(['--org', 'acme'], { env: { NEXGILE_ENV: 'test' }, io: { out: () => {}, err: (l) => err.push(l) } })).toBe(2)
    expect(err.join('\n')).toContain('Usage')
  })

  test('opens small pools: two runs at once next to the API stay under PostgreSQL\'s 100 connections', () => {
    // the API's default pool size (DATABASE_POOL_MAX)
    const config = { env: 'test', database: { url: 'postgres://nowhere.invalid/x', poolMax: 20, statementTimeoutMs: 5_000 } } as unknown as PlatformConfig
    expect(seedDatabaseConfig(config).database).toEqual({ ...config.database, poolMax: SEED_POOL_MAX })
    expect(seedDatabaseConfig({ ...config, database: { ...config.database, poolMax: 2 } }).database.poolMax).toBe(2)
  })
})
