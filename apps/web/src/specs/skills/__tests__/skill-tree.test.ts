/** PGE-5: the skills of the project beside the one that is open, as rows. The keyboard, the search field and the menu need a browser: `apps/web/e2e/specs/specs-one-page.e2e.ts`. */
import { describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import type { SkillArea } from '../skill-list'
import { skillRows } from '../SkillTree'

const skill = (name: string, over: Partial<SkillSummary> = {}): SkillSummary => ({
  id: name,
  projectId: 'p1',
  name,
  title: name,
  description: `Use when ${name}.`,
  category: 'general',
  issues: [],
  source: null,
  protected: false,
  sourceVersion: null,
  newerVersion: null,
  library: null,
  rules: [],
  revision: 1,
  sizeBytes: 400,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  ...over,
})
const SKILLS = [skill('zebra'), skill('apple'), skill('browser-tests', { category: 'tests', description: 'How we click through the shop' }), skill('load-tests', { category: 'tests', newerVersion: 2 })]
const all = { text: '', only: 'all' } as const
const rows = (items: readonly SkillSummary[], how: Parameters<typeof skillRows>[2] = all, closed: SkillArea[] = []) =>
  skillRows(items, { orgSlug: 'shop', projectKey: 'SHOP' }, how, (area) => !closed.includes(area), (area) => `[${area}]`)
const seen = (of: ReturnType<typeof rows>) => of.map(({ level, node, count }) => `${'  '.repeat(level - 1)}${node.title}${level === 1 ? ` ${count}` : ''}`)

describe('the rows of the skills', () => {
  test('are the areas, and below each its skills by name', () => {
    const now = seen(rows(SKILLS))
    expect(now.filter((row) => row.startsWith('  '))).toHaveLength(4)
    expect(now.indexOf('  apple')).toBe(now.indexOf('  zebra') - 1)
    expect(now.indexOf('  browser-tests')).toBe(now.indexOf('  load-tests') - 1)
    expect(now.filter((row) => !row.startsWith('  ')).every((row) => row.endsWith(' 2'))).toBe(true)
  })

  test('say their place to a screen reader: the level, the place among their own and how many those are', () => {
    const [area, ...skills] = rows([skill('b'), skill('a')])
    expect([area!.level, area!.posinset, area!.setsize, area!.hasChildren, area!.expanded]).toEqual([1, 1, 1, true, true])
    expect(skills.map(({ level, posinset, setsize, parentKey }) => [level, posinset, setsize, parentKey])).toEqual([[2, 1, 2, area!.key], [2, 2, 2, area!.key]])
    expect(skills[0]!.node.href).toBe('/o/shop/specs/SHOP/skills/a')
  })

  test('a closed area keeps its number and hides its skills', () => {
    const [first] = rows(SKILLS)
    const now = rows(SKILLS, all, [first!.area])
    expect(now[0]).toMatchObject({ area: first!.area, expanded: false, count: 2 })
    expect(now.filter(({ skill: one, area }) => one && area === first!.area)).toEqual([])
    expect(now.filter(({ skill: one }) => one)).toHaveLength(2)
  })

  test('the search looks in the names and in what a skill is for; the filter leaves those with a newer version', () => {
    expect(seen(rows(SKILLS, { text: 'click through', only: 'all' })).slice(1)).toEqual(['  browser-tests'])
    expect(seen(rows(SKILLS, { text: 'ZEBRA', only: 'all' })).slice(1)).toEqual(['  zebra'])
    expect(rows(SKILLS, { text: 'nothing like it', only: 'all' })).toEqual([])
    expect(seen(rows(SKILLS, { text: '', only: 'update' })).slice(1)).toEqual(['  load-tests'])
  })

  test('two hundred skills are two hundred rows, each with a key of its own', () => {
    const many = rows(Array.from({ length: 200 }, (_, i) => skill(`skill-${i}`)))
    expect(new Set(many.map(({ key }) => key)).size).toBe(201)
  })
})
