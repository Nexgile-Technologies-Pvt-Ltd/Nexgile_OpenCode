/** EAS-1: the calm list of features: what each row says, the filters over the tree, the order, the sentence at the top, the address, and the tools that stay near. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { FeatureNumbers, FeatureTreeNode } from '@nexgile/platform-client'
import { ALLOWED, en, ORG_ID, project, render } from '../../__tests__/fixtures'
import { MAX_NEAR, nearOf, openedIn } from '../../menu/menu-choices'
import { FeatureDetails } from '../in-depth/FeatureDetails'
import { countsOf, DEPTH_VIEWS, depthQuerySearch, factsOf, FEATURE_FILTERS, hitsOf, openFirst, passes, readDepthQuery, sentenceOf, toggled, type DepthQuery } from '../in-depth/model'
import { columnsIn } from '../in-depth/show'
import { FeatureTree, type RowsInDepth } from '../FeatureTree'
import { visibleRows } from '../tree-model'

const T0 = '2026-12-01T10:00:00.000Z'
const NOW = Date.parse('2026-12-02T10:00:00.000Z')
const ID = (n: number) => `0190000${n}-0000-7000-8000-000000000000`

const node = (n: number, title: string, parent: number | null, level: number, o: Partial<FeatureTreeNode> = {}): FeatureTreeNode => ({
  id: ID(n), name: title.toLowerCase().replaceAll(' ', '-'), title, parentId: parent === null ? null : ID(parent), position: `a${n}`, level, updatedAt: T0, unreadThreads: 0, suggestions: 0, specs: [], specCount: 0, ...o,
})
const numbers = (n: number, parent: number | null, depth: Partial<FeatureNumbers['depth']>, o: Partial<FeatureNumbers> = {}): FeatureNumbers => ({
  id: ID(n), name: `f${n}`, title: `F${n}`, parentId: parent === null ? null : ID(parent), letters: null, sentence: null,
  depth: { requirements: 2, criteria: 8, open: 0, unchecked: 0, state: 'complete', ...depth }, flags: 0, work: 'built', isBuilt: true, hasTests: true, isMine: false, code: { paths: [], count: 0 }, ...o,
})

/** Shop (complete itself) > Basket (3 open, 2 flags) > Voucher (complete, mine); Login (nothing written, not built, no tests); Search (complete). */
const NODES = [node(1, 'Shop', null, 1), node(2, 'Basket', 1, 2), node(3, 'Voucher', 2, 3), node(4, 'Login', null, 1), node(5, 'Search', null, 1)]
const ITEMS = [
  numbers(1, null, {}, { letters: 'SHO' }),
  numbers(2, 1, { open: 3, state: 'open' }, { letters: 'BAS', flags: 2, sentence: 'Keeps what a customer wants to buy.' }),
  numbers(3, 2, {}, { isMine: true, flags: 1 }),
  numbers(4, null, { requirements: 0, criteria: 0, state: 'empty' }, { isBuilt: false, work: 'not_built', hasTests: false }),
  numbers(5, null, {}),
]
const FACTS = factsOf({ items: ITEMS })
const of = (n: number) => FACTS.get(ID(n))!
const titles = (nodes: readonly { title: string }[]) => nodes.map((n) => n.title)
const found = (filter: string, only: DepthQuery['only'] = []) => titles(hitsOf(NODES, FACTS, { filter, only, locale: 'en' }))

describe('what a row stands for', () => {
  test('is the feature with everything below it: numbers, open cases and flags', () => {
    expect([of(1).depth.state, of(1).depth.open, of(1).depth.requirements, of(1).depth.criteria, of(1).flags]).toEqual(['open', 3, 6, 24, 3])
    expect([of(2).depth.open, of(2).flags]).toEqual([3, 3])
    expect([of(3).depth.state, of(3).flags]).toEqual(['complete', 1])
    // its own page alone
    expect([of(1).own.depth.state, of(1).own.flags, of(2).own.flags]).toEqual(['complete', 0, 2])
  })

  test('work: being built as soon as one is, built when all are; a page that only holds others together has none of its own', () => {
    const works = (...items: FeatureNumbers[]) => [...factsOf({ items }).values()].map((f) => f.work)
    const folder = numbers(1, null, { requirements: 0, criteria: 0, state: 'empty' }, { work: 'not_built', isBuilt: false, hasTests: false })
    const not = { work: 'not_built', isBuilt: false } as const
    expect(works(folder, numbers(2, 1, {}), numbers(3, 1, {}))[0]).toBe('built')
    expect(works(folder, numbers(2, 1, {}), numbers(3, 1, {}, not))[0]).toBe('partly')
    expect(works(folder, numbers(2, 1, {}, { work: 'planned', isBuilt: false }), numbers(3, 1, {}, not))[0]).toBe('planned')
    expect(works(folder, numbers(2, 1, {}), numbers(3, 2, {}, { work: 'doing', isBuilt: false }))).toEqual(['doing', 'doing', 'doing'])
    expect(works(folder, numbers(2, 1, {}, not))[0]).toBe('not_built')
    // built once, and a change of it is planned: that is what its own row says, and with others it counts as built
    expect(works(folder, numbers(2, 1, {}, { work: 'planned' }))[0]).toBe('planned')
    expect(works(folder, numbers(2, 1, {}, { work: 'planned' }), numbers(3, 1, {}))[0]).toBe('built')
    // a page alone without a requirement is a feature that is not built
    expect(works(folder)).toEqual(['not_built'])
    const facts = factsOf({ items: [folder, numbers(2, 1, {})] }).get(ID(1))!
    expect([passes(facts, ['notBuilt']), passes(facts, ['noTests']), passes(factsOf({ items: [folder] }).get(ID(1))!, ['notBuilt', 'noTests'])]).toEqual([false, false, true])
  })

  test('a parent that is not among the numbers, and two that name each other, do no harm', () => {
    expect(factsOf({ items: [numbers(1, 9, {}, { flags: 2 })] }).get(ID(1))!.flags).toBe(2)
    const round = factsOf({ items: [numbers(1, 2, {}, { flags: 1 }), numbers(2, 1, {}, { flags: 1 })] })
    expect([...round.values()].map((f) => f.flags)).toEqual([2, 2])
    expect(factsOf({ items: [] }).size).toBe(0)
  })
})

describe('the filters', () => {
  test('ask the page itself what is open and flagged, and the row how complete it is', () => {
    expect(found('', ['open'])).toEqual(['Basket'])
    expect(found('', ['flags'])).toEqual(['Basket', 'Voucher'])
    expect(found('', ['complete'])).toEqual(['Voucher', 'Search'])
    expect(found('', ['incomplete'])).toEqual(['Shop', 'Basket', 'Login'])
    expect(found('', ['notBuilt'])).toEqual(['Login'])
    expect(found('', ['noTests'])).toEqual(['Login'])
    expect(found('', ['mine'])).toEqual(['Voucher'])
    expect(countsOf(FACTS.values())).toEqual({ open: 1, flags: 2, complete: 2, incomplete: 3, notBuilt: 1, noTests: 1, mine: 1 })
  })

  test('hold together, and with the words', () => {
    expect(found('', ['flags', 'mine'])).toEqual(['Voucher'])
    expect(found('bask', ['flags'])).toEqual(['Basket'])
    expect(found('login', ['flags'])).toEqual([])
    // the letters of its numbers find it too, also as they stand in a number
    expect([found('sho'), found('REQ-BAS'), found('req-')]).toEqual([['Shop'], ['Basket'], ['Shop', 'Basket']])
  })

  test('without the numbers only the words narrow the list', () => {
    expect(titles(hitsOf(NODES, null, { filter: '', only: ['flags'], locale: 'en' }))).toEqual(titles(NODES))
    expect(titles(hitsOf(NODES, null, { filter: 'sea', only: ['flags'], locale: 'en' }))).toEqual(['Search'])
  })

  test('a feature that somebody added since the numbers were read is no hit of a filter, but is there without one', () => {
    const more = [...NODES, node(6, 'New one', null, 1)]
    expect(titles(hitsOf(more, FACTS, { filter: '', only: ['incomplete'], locale: 'en' }))).not.toContain('New one')
    expect(titles(hitsOf(more, FACTS, { filter: '', only: [], locale: 'en' }))).toContain('New one')
  })

  test('nobody may say what is tested: it is neither with nor without', () => {
    expect(passes(factsOf({ items: [numbers(1, null, {}, { hasTests: null })] }).get(ID(1))!, ['noTests'])).toBe(false)
  })

  test('what stands above a hit stays in the tree, down to the fifth level; the other branches go', () => {
    const deep = [node(1, 'One', null, 1), node(2, 'Two', 1, 2), node(3, 'Three', 2, 3), node(4, 'Four', 3, 4), node(5, 'Five', 4, 5), node(6, 'Beside', null, 1)]
    const rows = visibleRows(deep, { view: 'tree', filter: '', hits: new Set([ID(5)]), collapsed: new Set(), locale: 'en' })
    expect(rows.map((r) => (r.kind === 'feature' ? r.feature.title : r.kind))).toEqual(['One', 'Two', 'Three', 'Four', 'Five'])
    // closed by the person, a branch stays closed
    const closed = visibleRows(deep, { view: 'tree', filter: '', hits: new Set([ID(5)]), collapsed: new Set([rows[1]!.key]), locale: 'en' })
    expect(closed.map((r) => (r.kind === 'feature' ? r.feature.title : r.kind))).toEqual(['One', 'Two'])
  })

  test('one more or less; what says the opposite goes', () => {
    expect(toggled([], 'open')).toEqual(['open'])
    expect(toggled(['open'], 'open')).toEqual([])
    expect(toggled(['complete', 'mine'], 'open')).toEqual(['mine', 'open'])
    expect(toggled(['complete'], 'incomplete')).toEqual(['incomplete'])
    expect(toggled(['incomplete', 'open', 'flags'], 'complete')).toEqual(['flags', 'complete'])
  })
})

describe('what is open first', () => {
  test('puts the features with the most open cases and flags first, then those that are not complete; equals stay as in the tree', () => {
    expect(titles([...NODES].sort(openFirst(FACTS)))).toEqual(['Shop', 'Basket', 'Voucher', 'Login', 'Search'])
    const tops = [node(5, 'Search', null, 1), node(4, 'Login', null, 1), node(1, 'Shop', null, 1)]
    expect(titles([...tops].sort(openFirst(FACTS)))).toEqual(['Shop', 'Login', 'Search'])
    // in the tree the branches keep together
    const rows = visibleRows([node(5, 'Search', null, 1), node(4, 'Login', null, 1), node(1, 'Shop', null, 1), node(3, 'Voucher', 1, 2), node(2, 'Basket', 1, 2)], { view: 'open', filter: '', order: openFirst(FACTS), collapsed: new Set(), locale: 'en' })
    expect(rows.map((r) => (r.kind === 'feature' ? r.feature.title : r.kind))).toEqual(['Shop', 'Basket', 'Voucher', 'Login', 'Search'])
  })
})

describe('the sentence at the top', () => {
  test('says how many there are, how many are complete and what waits for a decision; each part that finds something is a filter', () => {
    expect(sentenceOf(26, { complete: 23, flags: 7 })).toEqual([
      { id: 'all', count: 26, filter: null, isFilter: true },
      { id: 'complete', count: 23, filter: 'complete', isFilter: true },
      { id: 'flags', count: 7, filter: 'flags', isFilter: true },
    ])
    expect(sentenceOf(1, { complete: 0, flags: 0 }).map((part) => part.isFilter)).toEqual([true, false, false])
    // before the numbers are there, and when they cannot be read
    expect(sentenceOf(3, null).map((part) => part.id)).toEqual(['all'])
  })
})

describe('the address', () => {
  test('keeps the view, the words and the filters, and nothing that is as always', () => {
    for (const view of DEPTH_VIEWS) {
      const query: DepthQuery = { view, filter: 'Größe & <b> 💳', only: ['flags', 'mine'] }
      expect(readDepthQuery(depthQuerySearch(query, ''))).toEqual(query)
    }
    expect(depthQuerySearch({ view: 'tree', filter: '', only: [] }, '?view=az&q=x&only=flags')).toBe('')
    expect(depthQuerySearch({ view: 'open', filter: '', only: ['mine', 'open'] }, '?sheet=about:1')).toBe('?sheet=about:1&view=open&only=open,mine')
  })

  test('that somebody typed or cut is read as far as it makes sense', () => {
    expect(readDepthQuery('?view=sideways&only=flags,,nonsense,flags')).toEqual({ view: 'tree', filter: '', only: ['flags'] })
    expect(readDepthQuery(`?q=${'x'.repeat(500)}`).filter).toHaveLength(200)
    expect(readDepthQuery(`?only=${FEATURE_FILTERS.join(',')}`).only).toEqual([...FEATURE_FILTERS])
  })
})

describe('what a person keeps in their browser', () => {
  test('columns: when each changed last, until they say otherwise', () => {
    expect(columnsIn(null)).toEqual(['changed'])
    expect(columnsIn('')).toEqual([])
    expect(columnsIn('file code nonsense')).toEqual(['code', 'file'])
  })

  test('tools: the ones of the last month, the last one first, three at most, and only what the person has', () => {
    const DAY = 86_400_000
    const opened = openedIn(JSON.stringify({ cutover: NOW - DAY, merge: NOW - 40 * DAY, places: NOW - 2 * DAY, forks: NOW - 3 * DAY, parity: NOW, items: NOW, lostPrograms: 'x' }))
    expect(nearOf(opened, () => true, NOW)).toEqual(['parity', 'cutover', 'places'])
    expect(MAX_NEAR).toBe(3)
    expect(nearOf(opened, (id) => id !== 'cutover', NOW)).toEqual(['parity', 'places', 'forks'])
    for (const broken of [null, '', 'null', '[]', '{', '7', '"x"']) expect(nearOf(openedIn(broken), () => true, NOW)).toEqual([])
  })
})

// ── what is drawn ─────────────────────────────────────────────────────────────

const inDepth: RowsInDepth = {
  hits: new Set([ID(2)]), filters: 'flags', order: null, isDense: false, openId: ID(2),
  detailsName: (f) => `about:${f.id}`, onDetails: () => undefined, onSaid: () => undefined,
  row: (f) => ({ letters: null, sentence: null, cells: createElement('i', null, 'cells'), said: [`said of ${f.title}`] }),
}
const tree = (o: Partial<RowsInDepth> = {}) => render(createElement(FeatureTree, { nodes: NODES, view: 'tree', filter: '', orgSlug: 'acme-dev', projectKey: 'NEX', mayMove: true, label: 'Features', now: NOW, onMove: async () => ({ ok: true as const }), inDepth: { ...inDepth, ...o } }))

describe('the rows', () => {
  test('a feature above a hit is marked as such, the hit is not; each says its columns in words and has a button for its details', () => {
    const html = tree()
    const row = (name: string) => new RegExp(`<li[^>]*data-feature-row="${name}"[^>]*>.*?</li>`, 's').exec(html)?.[0] ?? ''
    expect(row('shop')).toContain('data-feature-above=""')
    expect(row('basket')).not.toContain('data-feature-above')
    expect(row('voucher')).toBe('')
    expect(row('login')).toBe('')
    expect(row('basket')).toContain('said of Basket')
    expect(row('basket')).toContain(en('specs.features.depth.detailsOf', { title: 'Basket' }))
    expect(row('basket')).toContain('aria-expanded="true"')
    // the file and the time of before are gone from the row
    expect(html).not.toContain('.md')
    expect(html).not.toContain('<time')
  })
})

describe('the details of a feature', () => {
  const details = (n: number, o: Partial<Parameters<typeof FeatureDetails>[0]> = {}) => render(createElement(FeatureDetails, {
    sheet: { kind: 'about', id: ID(n) }, feature: NODES[n - 1]!, facts: of(n), below: n === 1 ? 2 : 0, isReading: false, numbers: 'ready', before: null, after: null,
    org: { orgId: ORG_ID, slug: 'acme-dev', name: 'Acme', role: 'owner' } as never, project: project({ allowed: [...ALLOWED.owner] }), said: null, onRename: () => undefined, onDelete: () => undefined, onMove: () => undefined, ...o,
  }))

  test('say everything that left the list, and what can be done with it', () => {
    const html = details(2)
    expect(html).toContain('Keeps what a customer wants to buy.')
    for (const id of ['depth', 'flags', 'work', 'changed', 'code', 'file', 'changes']) expect(html).toContain(`data-about="${id}"`)
    expect(html).toContain('basket.md')
    expect(html).toContain('walk=1')
    for (const arrow of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) expect(html).toContain(`data-feature-move="${arrow}"`)
    expect(html).toContain('data-feature-rename=""')
    expect(html).toContain('data-feature-delete=""')
  })

  test('a feature with others below it says its own page beside all of them', () => {
    expect(details(1)).toContain('data-about="own"')
    expect(details(2)).not.toContain('data-about="own"')
  })

  test('somebody who only reads has nothing to change; without the numbers the rest is there', () => {
    const html = details(2, { onRename: null, onDelete: null, onMove: null, facts: null, numbers: 'error' })
    expect(html).not.toContain('data-about-actions')
    expect(html).toContain(en('specs.features.depth.about.noNumbers'))
    expect(html).toContain('data-about="file"')
    expect(html).not.toContain('data-about="depth"')
  })

  test('of a feature that is not there, or not for this person, say that alone', () => {
    const html = details(2, { feature: null, facts: null })
    expect(html).not.toContain('data-feature-about')
    expect(html).not.toContain('Basket')
  })
})
