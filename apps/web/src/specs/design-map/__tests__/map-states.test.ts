/** What a box says of its state, its work, its tests and what changed, and the legend that explains it (MAP-3). */
import { beforeAll, describe, expect, test } from 'bun:test'
import i18n, { type TFunction } from 'i18next'
import type { DesignMap, DesignMapBox, DesignMapShow, DesignMapWork } from '@nexgile/platform-client'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { firstOf, lineId, linesOf } from '../map-first'
import { inOrder, shownMap } from '../map-model'
import { sceneOfMap } from '../map-scene'
import { legendOf, workBeside } from '../map-states'
import { boxWords, spokenWords } from '../map-words'
import { box, CHECKOUT, many, SHOP, system } from './a-system'

let t: TFunction
beforeAll(async () => {
  t = await i18n.createInstance().init({ lng: 'en', keySeparator: false, nsSeparator: false, interpolation: { escapeValue: false }, resources: { en: { translation: en } } })
})
const LOOKED = '2026-12-20T10:00:00.000Z'
const code = [{ repository: null, path: 'src/a.ts' }]
const work = (n: number, more: Partial<DesignMapWork> = {}): DesignMapWork => ({ id: `0193c0de-0000-7000-8000-00000000000${n}`, key: `SHOP-${n}`, title: `Item ${n}`, status: 'in_progress', run: null, ...more })
const says = (one: Partial<DesignMapBox>, show: DesignMapShow = 'state', failed: DesignMap['failed'] = []) => {
  const { state } = boxWords(t, { is: 'box', id: 'name:a', box: box('A', one), place: box('A').place, inside: null, marks: 0 }, { show, failed })
  return state && [state.is, state.words]
}

describe('a box says of its state', () => {
  test('one of six things, and nothing where there is no code to look at', () => {
    expect(says({ state: 'matches', checkedAt: LOOKED })).toEqual(['matches', 'Matches the code'])
    expect(says({ state: 'differs', differences: 1 })).toEqual(['differs', '1 difference'])
    expect(says({ state: 'differs', differences: 3 })).toEqual(['differs', '3 differences'])
    expect(says({ state: 'decided', decided: 2 })).toEqual(['decided', 'Being put right'])
    expect(says({ state: 'unknown' })).toEqual(['unknown', 'Not known'])
    expect(says({ state: 'not_written' })).toEqual(['not_written', 'Not written yet'])
    expect(says({})).toEqual(['not_checked', 'Not checked'])
    expect(says({ checkedAt: LOOKED, code })).toEqual(['not_checked', 'Not checked lately'])
  })
  test('that an agent concluded it, until somebody confirms it: also of a system of others; a difference comes first (DGN-1)', () => {
    const concludedFrom = [{ repository: null, path: 'src/a.ts', line: 12, url: null }]
    for (const kind of ['service', 'job', 'store', 'outside'] as const) expect(says({ kind, concludedFrom })).toEqual(['concluded', 'Concluded'])
    expect(says({ state: 'matches', concludedFrom })).toEqual(['concluded', 'Concluded'])
    expect(says({ state: 'differs', differences: 1, concludedFrom })).toEqual(['differs', '1 difference'])
    expect(says({ concludedFrom }, 'work')).toBeNull()
    const shown = shownMap(system([box('Mail', { kind: 'outside', concludedFrom }), box('Shop', { state: 'matches', at: [1, 'middle'] })]), null, { part: null, groups: [] })
    expect(legendOf(t, shown, null)).toEqual([
      { is: 'concluded', words: 'Concluded', means: 'an agent concluded it from the code, and nobody confirmed it yet' },
      { is: 'matches', words: 'Matches the code', means: 'compared, and nothing differs' },
    ])
  })
  test('nothing of a person, a store, a system of others and a piece that names no code; but a difference there is said', () => {
    for (const kind of ['person', 'store', 'outside'] as const) {
      expect(says({ kind })).toBeNull()
      expect(says({ kind, state: 'not_written' })).toBeNull()
      expect(says({ kind, state: 'differs', differences: 1 })).toEqual(['differs', '1 difference'])
      expect(says({ kind, state: 'matches' })).toEqual(['matches', 'Matches the code'])
    }
    const piece = { kind: 'piece', level: 'piece' } as const
    expect(says(piece)).toBeNull()
    expect(says({ ...piece, code })).toEqual(['not_checked', 'Not checked'])
    expect(says({ ...piece, state: 'not_written' })).toEqual(['not_written', 'Not written yet'])
  })
  test('of what is joined, how many differ', () => {
    const map = many(40, (i) => ({ state: i < 20 ? 'differs' : 'matches', differences: i < 20 ? 1 : 0 }))
    const group = inOrder(shownMap(map, null, { part: null, groups: [] })).find((i) => i.is === 'group')!
    // eleven of the twenty stand alone
    expect(boxWords(t, group).state).toEqual({ is: 'differs', words: '9 of them differ' })
    const open = inOrder(shownMap(map, null, { part: null, groups: [group.id] })).find((i) => i.is === 'group')!
    expect(boxWords(t, open).state).toBeNull()
  })
})

describe('a box says of', () => {
  test('the work: what one item is at, else how many', () => {
    expect(says({ work: [work(1)], workCount: 1 }, 'work')).toEqual(['work', 'In progress'])
    expect(says({ work: [work(1, { status: 'in_review' })], workCount: 1 }, 'work')).toEqual(['work', 'In review'])
    expect(says({ work: [work(1, { status: 'ready', run: 'running' })], workCount: 1 }, 'work')).toEqual(['work', 'An agent works'])
    expect(says({ work: [work(1, { run: 'needs_you' })], workCount: 1 }, 'work')).toEqual(['waits', 'An agent waits'])
    expect(says({ work: [work(1), work(2)], workCount: 7 }, 'work')).toEqual(['work', '7 items in work'])
    expect(says({ state: 'differs' }, 'work')).toBeNull()
  })
  test('the tests: how many criteria are proved, and that one fails', () => {
    expect(says({ tests: { criteria: 5, proved: 3, failed: 0 } }, 'tests')).toEqual(['unproved', '3 of 5 proved'])
    expect(says({ tests: { criteria: 5, proved: 5, failed: 0 } }, 'tests')).toEqual(['proved', '5 of 5 proved'])
    expect(says({ tests: { criteria: 5, proved: 3, failed: 1 } }, 'tests')).toEqual(['failed', '3 of 5 proved, 1 fails'])
    expect(says({ tests: { criteria: 5, proved: 0, failed: 2 } }, 'tests')).toEqual(['failed', '0 of 5 proved, 2 fail'])
    expect(says({}, 'tests')).toBeNull()
  })
  test('what changed since the release', () => {
    expect(says({ since: { text: 'new', done: 0 } }, 'changes')).toEqual(['changed', 'New'])
    expect(says({ since: { text: 'changed', done: 2 } }, 'changes')).toEqual(['changed', 'Changed, 2 items done'])
    expect(says({ since: { text: null, done: 1 } }, 'changes')).toEqual(['changed', '1 item done'])
    expect(says({ since: { text: null, done: 0 } }, 'changes')).toBeNull()
    expect(says({}, 'changes')).toBeNull()
  })
  test('what could not be read: that it is not known', () => {
    for (const show of ['work', 'tests', 'changes'] as const) {
      expect(says({}, show, [show])).toEqual(['unknown', 'Not known'])
      expect(says({ kind: 'person' }, show, [show])).toBeNull()
      expect(says({}, show, ['differences'])).toBeNull()
    }
    // the state has it from the platform, box by box
    expect(says({ state: 'matches' }, 'state', ['work'])).toEqual(['matches', 'Matches the code'])
  })
})

test('who hears a box hears its state with its date, and the work on it', () => {
  const shop = system([box('Shop', { state: 'matches', checkedAt: LOOKED, code, work: [work(7, { status: 'in_review' })], workCount: 1 })])
  const say = (show: DesignMapShow) => {
    const map = shownMap(shop, null, { part: null, groups: [] }, show)
    return spokenWords(t, map, map.items[0]!, 'en')
  }
  // without a line the kind stands in its place, and is said there, once
  expect(say('state')).toMatch(/^Shop\. Service\. Matches the code\. Looked up on [^.]*2026\. 1 item in work: SHOP-7, In review$/)
  expect(say('work')).toBe('Shop. Service. In review')
  expect(say('tests')).toBe('Shop. Service. 1 item in work: SHOP-7, In review')
})

test('the words of a box are in its size, whatever it shows', () => {
  const shop = system([box('A', { tests: { criteria: 120, proved: 10, failed: 3 }, since: null })])
  const widthOf = (show: DesignMapShow) => {
    const map = shownMap(shop, null, { part: null, groups: [] }, show)
    const [one] = sceneOfMap(map, (item) => boxWords(t, item, map.about), (text, font) => text.length * font.size * 0.55).boxes
    return { width: one!.width, height: one!.height, words: one!.state?.width ?? 0 }
  }
  const [state, tests, changes] = [widthOf('state'), widthOf('tests'), widthOf('changes')]
  expect(tests.width).toBeGreaterThan(tests.words)
  expect(tests.width).toBeGreaterThan(state.width)
  expect(changes.height).toBeLessThan(state.height)
})

describe('the legend', () => {
  const legend = (map: DesignMap, show: DesignMapShow = 'state', part: DesignMap | null = null) => legendOf(t, shownMap(map, part, { part: part?.level ?? null, groups: [] }, show), map.release).map((e) => [e.is, e.words])
  test('explains each word that stands on the map, and no other', () => {
    expect(legend(SHOP)).toEqual([['differs', 'Difference'], ['matches', 'Matches the code'], ['none', 'No code']])
    expect(legend(system([box('A', { state: 'matches' })]))).toEqual([['matches', 'Matches the code']])
    const all = system([box('A', { state: 'matches' }), box('B', { state: 'differs' }), box('C', { state: 'decided' }), box('D'), box('E', { checkedAt: LOOKED }), box('F', { state: 'not_written' }), box('G', { state: 'unknown' }), box('H', { kind: 'store' })])
    expect(legend(all).map(([, words]) => words)).toEqual(['Difference', 'Not known', 'Being put right', 'Not checked lately', 'Not checked', 'Not written yet', 'Matches the code', 'No code'])
    expect(legendOf(t, shownMap(all, null, { part: null, groups: [] }), null).find((e) => e.words === 'Not checked lately')!.means).toBe('not compared for more than 30 days')
  })
  test('the words of each show are explained by it', () => {
    const map = system([
      box('A', { work: [work(1)], workCount: 1, tests: { criteria: 2, proved: 1, failed: 1 }, since: { text: 'new', done: 0 } }),
      box('B', { work: [work(2, { run: 'needs_you' })], workCount: 1, tests: { criteria: 2, proved: 2, failed: 0 }, since: { text: 'changed', done: 1 } }),
      box('C', { since: { text: null, done: 0 } }),
    ], [], { release: { id: work(9).id, name: '1.4', at: LOOKED } })
    expect(legend(map, 'work')).toEqual([['waits', 'An agent waits'], ['work', 'Work'], ['none', 'No work']])
    expect(legend(map, 'tests')).toEqual([['failed', 'Fails'], ['proved', 'Proved'], ['none', 'No criteria']])
    expect(legend(map, 'changes')).toEqual([['changed', 'New'], ['changed', 'Changed'], ['changed', 'Items done'], ['none', 'The same']])
    expect(legend({ ...map, release: null }, 'changes')).toEqual([])
    expect(legend({ ...map, release: null, failed: ['changes'] }, 'changes')).toEqual([['unknown', 'Not known']])
    expect(legend({ ...map, failed: ['tests'] }, 'tests')).toEqual([['unknown', 'Not known']])
  })
  test('explains a difference that only a closed group tells of', () => {
    // the group says that some of what it joins differ, and no other box does
    const hidden = shownMap(system([box('A', { state: 'matches' })]), null, { part: null, groups: [] })
    const joined = { ...hidden, items: [...hidden.items, { is: 'group', id: 'group:service', key: 'service', count: 2, hides: [box('B', { state: 'differs' }), box('C')], isOpen: false, place: box('B').place }] } as typeof hidden
    expect(legendOf(t, joined, null).map((e) => e.is)).toEqual(['differs', 'matches'])
  })
  test('every word of the map has its explanation', () => {
    for (const show of ['state', 'work', 'tests', 'changes'] as const) {
      const map = shownMap(SHOP, CHECKOUT, { part: 'name:checkoutservice', groups: [] }, show)
      const known = new Set(legendOf(t, map, SHOP.release).map((e) => e.is))
      for (const item of inOrder(map)) {
        const { state } = boxWords(t, item, map.about)
        if (state) expect(known.has(state.is)).toBe(true)
      }
    }
  })
})

test('the open part names only the work that none of its pieces names', () => {
  const [a, b] = [work(1), work(2)]
  const shop = system([box('Shop', { pieces: 1, work: [a, b], workCount: 2 }), box('Basket', { kind: 'piece', level: 'piece', parent: 'name:shop', work: [b], workCount: 1 })])
  const beside = (part: string | null) => shownMap(shop, part ? { ...shop, level: part } : null, { part, groups: [] }).items.map((i) => { const { work: w, count } = workBeside(i); return [w.map((one) => one.key), count] })
  expect(beside(null)).toEqual([[['SHOP-1', 'SHOP-2'], 2]])
  expect(beside('name:shop')).toEqual([[['SHOP-1'], 1]])
})

describe('the line at the lower end', () => {
  const difference = (number: number, boxes: string[], more: Partial<DesignMap['differences'][number]> = {}): DesignMap['differences'][number] => ({ number, state: 'waits', isMine: false, boxes, ...more })
  const mark = (number: number, boxes: string[], more: Partial<DesignMap['marks'][number]> = {}): DesignMap['marks'][number] => ({ pointId: work(number).id, number, title: `Odd ${number}`, why: null, verdict: null, by: null, at: LOOKED, until: null, question: null, difference: null, boxes, ...more })
  const boxes = [box('Shop', { pieces: 1, missing: 1 }), box('Job', { kind: 'job', level: 'piece', parent: 'name:shop', missing: 1 }), box('Mail', { missing: 3 })]
  test('a difference that waits comes first, at its piece, with the mark of the same box', () => {
    const level = system(boxes, [], { differences: [difference(4, ['name:shop', 'name:job']), difference(5, ['name:mail'])], marks: [mark(1, ['name:mail']), mark(2, ['name:job'])] })
    expect(firstOf(level)).toMatchObject({ is: 'difference', number: 4, box: { name: 'Job' }, mark: { number: 2 }, more: 1 })
    expect(firstOf(system(boxes, [], { differences: [difference(4, [])], marks: [mark(1, ['name:mail'])] }))).toMatchObject({ is: 'difference', box: null, mark: null, more: 0 })
  })
  test('one that is decided needs nobody: then a missing place, then what must not be touched', () => {
    const decided = [difference(4, ['name:job'], { state: 'decided' })]
    expect(firstOf(system(boxes, [], { differences: decided, marks: [mark(1, ['name:mail'])] }))).toMatchObject({ is: 'missing', box: { name: 'Job' } })
    const whole = boxes.map((b) => ({ ...b, missing: 0 }))
    expect(firstOf(system(whole, [], { differences: decided, marks: [mark(1, ['name:mail']), mark(2, [])] }))).toMatchObject({ is: 'mark', mark: { number: 1 } })
    expect(firstOf(system(whole, [], { differences: decided }))).toBeNull()
  })
  test('of two marks at the box of a difference, it is the one at its lines', () => {
    const level = system(boxes, [], { differences: [difference(4, ['name:job'])], marks: [mark(1, ['name:job']), mark(2, ['name:job'], { difference: 4 })] })
    expect(firstOf(level)).toMatchObject({ is: 'difference', mark: { number: 2 } })
  })
  test('after it comes the rest of what must not be touched, each once; those that wait for a word before the others', () => {
    const marks = [mark(1, ['name:mail']), mark(2, ['name:job']), mark(3, [], { question: 'date_over' })]
    const numbers = (level: DesignMap) => linesOf(level).map((l) => (l.is === 'difference' ? `D${l.number}` : l.is === 'missing' ? l.box.name : l.mark.number))
    expect(numbers(system(boxes, [], { differences: [difference(4, ['name:job'])], marks }))).toEqual(['D4', 3, 1])
    expect(numbers(system(boxes, [], { marks }))).toEqual(['Job', 3, 1, 2])
    const whole = boxes.map((b) => ({ ...b, missing: 0 }))
    expect(numbers(system(whole, [], { marks }))).toEqual([3, 1, 2])
    expect(numbers(system(whole))).toEqual([])
    const lines = linesOf(system(boxes, [], { differences: [difference(4, []), difference(5, [])], marks }))
    expect(new Set(lines.map(lineId)).size).toBe(4)
  })
})
