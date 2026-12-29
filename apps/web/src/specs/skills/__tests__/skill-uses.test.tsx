/**
 * LRN-2: which skills are used, on the new Skills page and on a skill's page: the areas, the search, the filters, the order, what the address
 * keeps, the three used most, the suggestion, and the twelve months. The requests, the keyboard and the look run against the local stack in
 * `e2e/specs/specs-skill-uses.e2e.ts`; what is counted in `apps/platform-api/src/specs/skill-uses/__tests__/skill-uses.integration.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { SKILL_USE_FACTS, type SkillSummary, type SkillUseList, type SkillUseMonth, type SkillUseRow } from '@nexgile/platform-client'
import { BUILTIN_SKILLS } from '@nexgile/spec-model/skills/builtin'
import { en, render, textOf } from '../../__tests__/fixtures'
import { specsProblem } from '../../specs-errors'
import { areaOf, isBegun, isLeft, monthUses, ratingOf, shownSkills, SKILL_AREA_KEYS, SKILL_AREAS, skillsQuery, skillsShownOf, usedInYear, usedMost, usedNow, usesBySkill, usesByWay, type SkillsShown } from '../skill-list'
import { AREA_ICONS } from '../area-icons'
import { SkillsHome, type SkillsBodyProps } from '../SkillsHome'
import { SkillUse } from '../SkillUsePanel'
import { SKILL_ISSUE_KEYS } from '../skills-model'
import type { SkillUsesState } from '../use-skill-uses'

const id = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
function skill(n: number, name: string, over: Partial<SkillSummary> = {}): SkillSummary {
  return {
    id: id(n),
    projectId: id(900),
    name,
    title: name.split('-').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' '),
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
  }
}
const MONTHS = ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']
const row = (n: number, uses: Record<string, number>, over: Partial<SkillUseRow> = {}): SkillUseRow => ({
  skill: { id: id(n), name: `skill-${n}`, title: `Skill ${n}`, deleted: false },
  uses: MONTHS.map((month) => uses[month] ?? 0),
  people: 0,
  up: 0,
  down: 0,
  ...over,
})
const list = (items: SkillUseRow[], suggestion: SkillUseList['suggestion'] = null): SkillUseList => ({ months: MONTHS, items, suggestion })
const shown = (over: Partial<SkillsShown> = {}): SkillsShown => ({ words: '', order: 'area', only: [], ...over })
const names = (groups: ReturnType<typeof shownSkills>) => groups.map((group) => [group.area, group.skills.map((s) => s.name)])

describe('the area of a skill', () => {
  test('every skill of Nexgile that is about an old system, or for a coding agent, stands in its own area', () => {
    const own = Object.fromEntries(
      BUILTIN_SKILLS.map((s) => [s.name, areaOf({ source: s.source, category: s.category })] as const).filter(([, area]) => area === 'old_systems' || area === 'coding_agents'),
    )
    expect(own).toEqual({
      'agent-operating-guide': 'coding_agents',
      'compare-old-specs': 'old_systems',
      'data-migration-mapping': 'old_systems',
      'find-oddities': 'old_systems',
      'import-from-jira': 'old_systems',
      parity: 'old_systems',
      'reverse-engineering': 'old_systems',
    })
  })

  test('the team gave its copy another category, or wrote the skill itself: that category', () => {
    expect(areaOf({ source: 'builtin/parity', category: 'tests' })).toBe('tests')
    expect(areaOf({ source: null, category: 'design' })).toBe('design')
    expect(areaOf({ source: 'library/parity', category: 'requirements' })).toBe('requirements')
  })

  test('every area has its words and its symbol', () => {
    for (const area of SKILL_AREAS) {
      expect(en(SKILL_AREA_KEYS[area])).not.toBe(SKILL_AREA_KEYS[area])
      expect(AREA_ICONS[area]).toBeDefined()
    }
  })
})

describe('what the address keeps', () => {
  test('what is shown is read again from what was written', () => {
    const all = shown({ words: 'draft & test, 100%', order: 'rated', only: ['unused', 'update'] })
    expect(skillsShownOf(`?${skillsQuery(all)}`)).toEqual(all)
    expect(skillsQuery(shown())).toBe('')
    expect(skillsQuery(shown({ words: '   ' }))).toBe('')
  })

  test('what nobody knows is as if it was not there, and long words are cut', () => {
    expect(skillsShownOf('?sort=price&only=red,changed,changed&other=1')).toEqual(shown({ only: ['changed'] }))
    expect(skillsShownOf(`?q=${'x'.repeat(500)}`).words).toHaveLength(200)
  })
})

describe('a project where nobody began with skills', () => {
  const came = skill(1, 'write-requirements', { source: 'builtin/write-requirements' })
  const guide = skill(2, 'agent-operating-guide', { source: 'builtin/agent-operating-guide', protected: true })

  test('it has only what came with it', () => {
    expect(isBegun([came, guide])).toBe(false)
    expect(isBegun([])).toBe(false)
  })

  test('one that somebody wrote, took from the library or changed is a beginning', () => {
    for (const own of [skill(3, 'house-style'), skill(3, 'house-style', { source: 'library/house-style' }), { ...came, changedHere: true }]) {
      expect(isBegun([came, guide, own])).toBe(true)
    }
    expect(isBegun([came, guide, skill(4, 'its-own', { protected: true })])).toBe(false)
  })
})

describe('the order', () => {
  const skills = [
    skill(1, 'write-requirements', { category: 'requirements', createdAt: '2026-01-01T00:00:00.000Z' }),
    skill(2, 'glossary', { category: 'requirements', createdAt: '2026-03-01T00:00:00.000Z' }),
    skill(3, 'draft-tests', { category: 'tests', createdAt: '2026-02-01T00:00:00.000Z' }),
    skill(4, 'api', { category: 'requirements', createdAt: '2026-04-01T00:00:00.000Z' }),
  ]
  const uses = usesBySkill(list([row(1, { '2026-12': 2, '2026-05': 9 }), row(2, { '2026-12': 2, '2026-11': 90 }, { up: 1 }), row(3, { '2026-12': 64 }, { up: 9, down: 1 }), row(4, {}, { up: 1, down: 1 })]))

  test('by area: the areas in their order, and in each the most used first; an area without a skill is not there', () => {
    expect(names(shownSkills(skills, shown(), uses))).toEqual([
      ['requirements', ['glossary', 'write-requirements', 'api']],
      ['tests', ['draft-tests']],
    ])
  })

  test('most used: this month, then the year, then the name', () => {
    expect(names(shownSkills(skills, shown({ order: 'used' }), uses))).toEqual([[null, ['draft-tests', 'glossary', 'write-requirements', 'api']]])
  })

  test('newest', () => {
    expect(names(shownSkills(skills, shown({ order: 'newest' }), uses))).toEqual([[null, ['api', 'glossary', 'draft-tests', 'write-requirements']]])
  })

  test('best rated: nine of ten stand before one of one; nobody rated is the middle; one of two is no better than that', () => {
    expect(names(shownSkills(skills, shown({ order: 'rated' }), uses))).toEqual([[null, ['draft-tests', 'glossary', 'write-requirements', 'api']]])
    expect(ratingOf(row(1, {}, { up: 9, down: 1 }))).toBeGreaterThan(ratingOf(row(1, {}, { up: 1 })))
    expect(ratingOf(undefined)).toBe(0.5)
    expect(ratingOf(row(1, {}, { down: 3 }))).toBeLessThan(0.5)
  })

  test('without the numbers: by name', () => {
    expect(names(shownSkills(skills, shown(), null))).toEqual([
      ['requirements', ['api', 'glossary', 'write-requirements']],
      ['tests', ['draft-tests']],
    ])
  })
})

describe('the search and the filters', () => {
  const skills = [skill(1, 'write-requirements', { changedHere: true }), skill(2, 'glossary', { newerVersion: 3, changedHere: true, description: null }), skill(3, 'draft-tests', { changedHere: false, description: 'Cases for a spec.' }), skill(4, 'my-own')]
  const uses = usesBySkill(list([row(1, { '2026-01': 1 }), row(2, {}), row(3, { '2026-12': 1 })]))
  const found = (over: Partial<SkillsShown>, numbers = uses) => shownSkills(skills, shown({ order: 'newest', ...over }), numbers).flatMap((g) => g.skills.map((s) => s.name))

  test('the words may stand in the title, the name and the sentence, in any order', () => {
    expect(found({ words: 'TESTS draft' })).toEqual(['draft-tests'])
    expect(found({ words: 'cases spec' })).toEqual(['draft-tests'])
    expect(found({ words: 'nothing like it' })).toEqual([])
  })

  test('not used in a year: also a skill that the numbers do not know yet, and none while there are no numbers', () => {
    expect(found({ only: ['unused'] })).toEqual(['glossary', 'my-own'])
    expect(found({ only: ['unused'] }, null)).toEqual([])
  })

  test('changed here is a changed copy, and not a skill that the team wrote; two filters hold together', () => {
    expect(found({ only: ['changed'] })).toEqual(['glossary', 'write-requirements'])
    expect(found({ only: ['changed', 'update'] })).toEqual(['glossary'])
    expect(found({ only: ['changed', 'update'], words: 'write' })).toEqual([])
    expect(isLeft(skills[3]!, 'changed', uses)).toBe(false)
  })
})

describe('used most', () => {
  test('the first three of this month; those with the same number by their names; a deleted one is not there', () => {
    const uses = list([row(1, { '2026-12': 5 }), row(2, { '2026-12': 7 }), row(3, { '2026-12': 5 }), row(4, { '2026-12': 5 }), row(5, { '2026-12': 90 }, { skill: { id: id(5), name: 'x', title: 'X', deleted: true } })])
    expect(usedMost(uses)).toMatchObject({ month: '2026-12', isNow: true, items: [{ row: { skill: { name: 'skill-2' } }, uses: 7 }, { row: { skill: { name: 'skill-1' } } }, { row: { skill: { name: 'skill-3' } } }] })
    expect(usedMost(uses)!.items).toHaveLength(3)
  })

  test('on the first day of a month: the month before; longer ago is nothing', () => {
    expect(usedMost(list([row(1, { '2026-11': 4 })]))).toMatchObject({ month: '2026-11', isNow: false, items: [{ uses: 4 }] })
    expect(usedMost(list([row(1, { '2026-10': 4 })]))).toBeNull()
    expect(usedMost(list([]))).toBeNull()
  })

  test('the numbers of a skill that nobody counted yet are 0', () => {
    expect([usedNow(undefined), usedInYear(undefined)]).toEqual([0, 0])
    expect([usedNow(row(1, { '2026-12': 2, '2026-03': 5 })), usedInYear(row(1, { '2026-12': 2, '2026-03': 5 }))]).toEqual([2, 7])
  })
})

describe('the page', () => {
  const numbersOf = (uses: SkillUseList): SkillUsesState => ({ status: 'ready', uses })
  const page = (over: Partial<SkillsBodyProps>) =>
    render(
      createElement(SkillsHome, {
        org: { slug: 'acme-dev' },
        project: { id: id(900), key: 'NEX' },
        items: [],
        numbers: numbersOf(list([])),
        onReadNumbers: () => {},
        shown: shown(),
        onShow: () => {},
        deeds: {},
        keepProblemOf: specsProblem,
        ...over,
      }),
    )
  const items = [
    skill(1, 'write-requirements', { category: 'requirements', source: 'builtin/write-requirements', changedHere: true }),
    skill(2, 'draft-tests', { category: 'tests', newerVersion: 4, changedHere: true, issues: ['description_required'], description: null }),
    skill(3, 'find-contradictions', { category: 'knowledge' }),
  ]
  const uses = list([row(1, { '2026-12': 12_000 }, { up: 1_250, down: 3 }), row(2, { '2026-12': 1 }), row(3, {}, { skill: { id: id(3), name: 'find-contradictions', title: 'Find contradictions', deleted: false } })], { skillId: id(3), fact: 'linked_pages', count: 14 })

  test('a row says its name with the number, the sentence, what is particular, and the thumbs', () => {
    const markup = page({ items, numbers: numbersOf(uses) })
    expect(markup).toContain('aria-label="Write Requirements, 12,000 uses this month"')
    expect(markup).toContain('aria-label="Draft Tests, 1 use this month"')
    // on a phone
    expect(markup.match(/data-row-brief="">[^<]*/g)).toContain('data-row-brief="">12,000 uses')
    expect(markup).toContain('aria-label="Find Contradictions, Not used yet"')
    expect(markup).toContain('aria-label="Useful: 1,250. Not useful: 3."')
    const text = textOf(markup)
    expect(text).toContain('Use when write-requirements.')
    expect(text).toContain(en(SKILL_ISSUE_KEYS.description_required))
    expect([...markup.matchAll(/data-skill-area="(\w+)"/g)].map((m) => m[1])).toEqual(['requirements', 'tests', 'knowledge'])
  })

  test('"in a year" is said only of a skill that was there before the months that are counted', () => {
    const told = (createdAt: string) => textOf(page({ items: [skill(3, 'find-contradictions', { category: 'knowledge', createdAt })], numbers: numbersOf(uses) }))
    expect(uses.months[0]).toBe('2026-01')
    expect(told('2025-12-31T23:59:59.000Z')).toContain('Not used in a year')
    expect(told('2026-01-01T00:00:00.000Z')).toContain('Not used yet')
    expect(told('2026-12-28T00:00:00.000Z')).not.toContain('Not used in a year')
  })

  test('at most two marks, the one that needs somebody first', () => {
    const markup = page({ items: [items[1]!], numbers: numbersOf(uses) })
    expect(markup).toContain('data-skill-issues="description_required"')
    expect(markup).toContain('data-skill-newer="4"')
    expect(markup).not.toContain('data-skill-changed')
  })

  test('the suggestion is a fact with its number, in the singular too, for every fact there is', () => {
    expect(textOf(page({ items, numbers: numbersOf(uses) }))).toContain('Nobody used Find contradictions in the last 12 months. 14 pages of this project are linked with each other.')
    for (const fact of SKILL_USE_FACTS) {
      for (const count of [1, 2_400]) {
        const text = textOf(page({ items, numbers: numbersOf({ ...uses, suggestion: { skillId: id(3), fact, count } }) }))
        expect(text).toContain(count === 1 ? ' 1 ' : ' 2,400 ')
        expect(text).not.toContain('specs.skills.')
      }
    }
  })

  test('the numbers could not be read: the list by name, no number, no filter and no order that needs one, and a way to try again', () => {
    const markup = page({ items, numbers: { status: 'error', uses: null }, shown: shown({ order: 'used', only: ['unused', 'changed'] }) })
    expect(markup).toContain('data-skills-no-numbers')
    expect(markup).toContain('data-skills-found="2"')
    expect(markup).not.toContain('data-skills-only="unused"')
    expect(markup).not.toContain('data-skills-most')
    expect(markup).not.toContain('data-skills-suggestion')
    expect(textOf(markup)).not.toContain('this month')
    expect(markup).toMatch(/<option value="area" selected="">/)
    expect(markup).toMatch(/<option value="used" disabled="">/)
  })

  test('while they are read the list is there without them', () => {
    const markup = page({ items, numbers: { status: 'loading', uses: null } })
    expect(markup).toContain('data-skill="write-requirements"')
    expect(markup).not.toContain('data-skills-no-numbers')
    expect(textOf(markup)).not.toContain('Not used in a year0')
  })

  test('nothing fits: it says what was looked for and through what, with the way back', () => {
    const markup = page({ items, numbers: numbersOf(uses), shown: shown({ words: 'zzz', only: ['changed'] }) })
    expect(markup).toContain('data-nothing-found')
    expect(textOf(markup)).toContain('zzz')
    expect(textOf(markup)).toContain(en('specs.help.nothing.clearAll'))
    expect(markup).not.toContain('data-place-empty')
  })

  test('no skill at all: what they are for, with the ways that this person can go; as soon as there is one, the list alone', () => {
    const ways = (over: Partial<SkillsBodyProps>) => {
      const markup = page(over)
      return ['add', 'write'].filter((way) => textOf(markup).includes(en(`specs.help.empty.skills.${way}`))).concat(markup.includes('data-empty-note') ? 'who' : [], markup.includes('data-skill-area') ? 'list' : [])
    }
    const deeds = { onNew: () => {}, onAddBuiltin: () => {} }
    expect(ways({ items: [], deeds })).toEqual(['add', 'write'])
    expect(ways({ items: [] })).toEqual(['who'])
    const came = [skill(1, 'write-requirements', { source: 'builtin/write-requirements' })]
    expect(ways({ items: came, deeds })).toEqual(['list'])
    expect(page({ items: came, deeds })).not.toContain('data-place-empty')
  })

  test('a filter is there when it leaves some of the skills and not all, or while it is on', () => {
    const filtersOf = (over: Partial<SkillsBodyProps>) => [...page({ items, numbers: numbersOf(uses), ...over }).matchAll(/data-skills-only="(\w+)"/g)].map((m) => m[1])
    expect(filtersOf({})).toEqual(['unused', 'changed', 'update'])
    // nobody used one, none is changed, none is newer
    const came = [skill(1, 'write-requirements'), skill(2, 'draft-tests')]
    expect(filtersOf({ items: came, numbers: numbersOf(list([row(1, {}), row(2, {})])) })).toEqual([])
    expect(page({ items: came })).not.toContain(`aria-label="${en('specs.skills.home.only')}"`)
    expect(filtersOf({ items: came, numbers: numbersOf(list([row(1, { '2026-12': 1 }), row(2, {})])) })).toEqual(['unused'])
    // an address from before: it can be switched off
    expect(filtersOf({ items: came, shown: shown({ only: ['changed'] }) })).toEqual(['changed'])
    // not known yet
    expect(filtersOf({ items: came, numbers: { status: 'loading', uses: null } })).toEqual([])
  })

  test('the numbers that the address needs are still being read: neither "nothing fits" nor another order', () => {
    const loading: SkillUsesState = { status: 'loading', uses: null }
    for (const asked of [shown({ only: ['unused'] }), shown({ order: 'used' }), shown({ order: 'rated' })]) {
      const markup = page({ items, numbers: loading, shown: asked })
      expect(markup).toContain('data-skills-tools')
      expect(textOf(markup)).toContain(en('specs.skills.page.loading'))
      expect(markup).not.toContain('data-nothing-found')
      expect(markup).not.toContain('data-skill-area')
    }
    expect(page({ items, numbers: loading, shown: shown({ order: 'newest' }) })).toContain('data-skill-area')
  })

  test('sorted by newest a row says when the skill was added, in place of the thumbs', () => {
    const markup = page({ items, numbers: numbersOf(uses), shown: shown({ order: 'newest' }) })
    expect(textOf(markup)).toContain('Added Dec 1, 2026')
    expect(markup).not.toContain('data-skill-thumbs')
  })
})

describe('the Use tab of a skill', () => {
  const month = (name: string, over: Partial<SkillUseMonth> = {}): SkillUseMonth => ({ month: name, chat: 0, automation: 0, job: 0, test: 0, people: 0, ...over })
  const none = { months: MONTHS.map((m) => month(m)), automations: [], ratings: { up: 0, down: 0, reasons: [] } }
  const place = { orgSlug: 'acme-dev', projectKey: 'NEX' }
  const tab = (uses: typeof none | Record<string, unknown>) => render(createElement(SkillUse, { state: { status: 'ready', uses: { ...none, ...uses } as never }, skill: null, place, onRetry: () => {} }))

  test('never used and never rated: two sentences, no bars and no empty lists', () => {
    const markup = tab({})
    expect(textOf(markup)).toContain(en('specs.skills.use.none'))
    expect(textOf(markup)).toContain(en('specs.skills.use.notRated'))
    expect(markup).not.toContain('data-skill-bars')
    expect(markup).not.toContain('data-skill-use-way')
  })

  test('twelve bars, the highest one full, one that is nothing is no bar, and all twelve in the table with the newest first', () => {
    const months = MONTHS.map((m, i) => month(m, i === 11 ? { chat: 50, automation: 10, job: 3, test: 1, people: 7 } : i === 4 ? { job: 32 } : {}))
    const markup = tab({ months, automations: [{ id: id(700), name: 'Weekly review', uses: 10 }] })
    expect([...markup.matchAll(/data-skill-bar="(\d+)"/g)].map((m) => Number(m[1]))).toEqual([0, 0, 0, 0, 32, 0, 0, 0, 0, 0, 0, 64])
    expect([...markup.matchAll(/height:max\(3px, ([\d.]+)%\)/g)].map((m) => Number(m[1]))).toEqual([50, 100])
    expect([...markup.matchAll(/data-skill-use-month="([\d-]+)"/g)].map((m) => m[1])).toEqual([...MONTHS].reverse())
    const text = textOf(markup)
    expect(text).toContain('December 2026 64 uses by 7 people')
    expect(text).toContain('50 in chats · 10 by automations · 3 in jobs · 1 in a test run')
    expect(usesByWay(months)).toEqual([{ way: 'chat', uses: 50 }, { way: 'automation', uses: 10 }, { way: 'job', uses: 35 }, { way: 'test', uses: 1 }])
    expect(monthUses(months[11]!)).toBe(64)
    expect(markup).toContain(`href="/o/acme-dev/specs/NEX/automations/${id(700)}"`)
  })

  test('a reason is text with the way to its comment, and never a tag', () => {
    const reason = { threadId: id(801), document: { documentId: id(802), kind: 'requirements', name: null, title: 'Export <b>', specSlug: 'export' }, rating: 'down', text: '<script>alert(1)</script> too long', at: '2026-12-03T10:00:00.000Z' }
    const markup = tab({ ratings: { up: 1, down: 2, reasons: [reason] } })
    expect(markup).not.toContain('<script>')
    expect(textOf(markup)).toContain('Useful: 1')
    expect(markup).toContain(`thread=${id(801)}`)
    expect(markup).toContain('data-skill-reason="down"')
  })
})
