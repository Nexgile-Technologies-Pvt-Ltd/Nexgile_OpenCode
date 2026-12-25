/** The page with the result of the comparison (ONT-8), with a small map made by hand. */
import { expect, test } from 'bun:test'
import { endOf, type RightMap } from '../company.ts'
import type { DraftedMap, Run } from '../count-map.ts'
import { sayWays, type WayFile } from '../say-ways.ts'

const link = (from: string, to: string) => ({ from: endOf(from), to: endOf(to) })
const right: RightMap = {
  objects: [{ at: 'public.orders', is: 'Order', keys: [['id']] }, { at: 'public.lines', is: 'Line', keys: [['id']] }],
  links: [{ ...link('public.lines (order)', 'public.orders (id)'), or: null, key: true, found: null }],
  rules: [],
  operations: [],
  also: { objects: ['public.v_orders'], links: [], operations: [], sentences: [] },
}
const map = (more: Partial<DraftedMap>): DraftedMap => ({ objects: [], links: [], rules: [], operations: [], ...more })
const both = [{ at: 'public.orders', key: ['id'] }, { at: 'public.lines', key: ['id'] }]
const file = (name: string, runs: Partial<Run>[]): WayFile => ({ name, day: '2026-12-25T10:00:00.000Z', versions: { program: '1.2.3', system: 'linux' }, runs: runs.map((run) => ({ seconds: 2.04, money: null, map: null, ...run })) })
const careful = file('careful', [{ map: map({ objects: both }), says: ['One draft was refused.'] }])

test('names each run with its minutes, its time, its money and the four numbers of each part', () => {
  const page = sayWays(right, [file('paid', [{ map: map({ objects: both, links: [link('lines (order)', 'orders (id)')] }), money: { amount: '0.12', currency: 'EUR' }, seconds: 61.26 }, { map: map({ objects: [both[0]!, { at: 'public.lines', key: ['order'] }, { at: 'public.v_orders', key: ['id'] }] }) }])])
  // two objects and a link to read: 2 × 0.5 + 0.25. From nothing: 2 × 4 + 3
  expect(page).toContain('| paid | 1 | 1.3 | 61.3 s | 0.12 EUR | 2, 0, 0, 0 (1) | 1, 0, 0, 0 (0.3) | 0, 0, 0, 0 (0) | 0, 0, 0, 0 (0) |')
  expect(page).toContain('|  | 2 | 5.5 | 2 s | none | 1, 1, 0, 0 (2.5) | 0, 0, 1, 0 (3) | 0, 0, 0, 0 (0) | 0, 0, 0, 0 (0) |')
  expect(page).toStartWith('The right map has 2 objects, 1 links, 0 rules, 0 reads and actions. Written by hand from nothing it takes 11 minutes by the same guess.\n')
  expect(page).toContain('| Way | Run | Minutes of a person | Time | Money | Objects: found, incomplete, missing, wrong (minutes) | Links: found, incomplete, missing, wrong (minutes) | Rules: found')
  expect(page).toEndWith('guessed before the first run: objects 0.5, 1, 0.5, 4; links 0.25, 0.5, 1, 3; rules 1, 3, 2, 6; reads and actions 0.5, 2, 1, 6.')
  expect(page).not.toContain('In order')
})

test('says what is wrong, missing and incomplete in the middle run, with the versions and the day', () => {
  const page = sayWays(right, [careful, file('eager', [{ map: map({ objects: [...both, ...Array.from({ length: 13 }, (_, at) => ({ at: `public.made_up_${at}`, key: [] })), { at: 'public.v_orders', key: [] }] }) }])])
  expect(page).toContain('### careful\n\n2026-12-25. program: 1.2.3. system: linux.\nOne draft was refused.\n')
  expect(page).toContain('- **Links, missing (1):** public.lines (order) → public.orders (id)')
  expect(page).toContain('- **Objects, wrong (13):** public.made_up_0; ')
  expect(page).toMatch(/public\.made_up_11; and 1 more\n/)
  expect(page).toContain('- **Right, and not needed:** objects: 1\n')
  const twelve = sayWays(right, [file('twelve', [{ map: map({ objects: [...both, ...Array.from({ length: 12 }, (_, at) => ({ at: `public.made_up_${at}`, key: [] }))] }) }])])
  expect(twelve).toContain('public.made_up_11\n')
  // what is empty is not named
  expect(page).not.toContain('(0):**')
  expect(page.split('### ')[1]).not.toContain('not needed')
})

test('names the finds of the middle run, not of the best or the first', () => {
  const missing = (...names: string[]) => ({ map: map({ objects: both.filter(({ at }) => !names.includes(at)), links: [link('lines (order)', 'orders (id)')] }) })
  const page = sayWays(right, [file('uneven', [missing('public.orders', 'public.lines'), missing(), missing('public.lines')])])
  expect(page).toContain('- **Objects, missing (1):** public.lines\n')
})

test('puts the ways in order, and names the guess that alone decides it', () => {
  const eager = file('eager', [{ map: map({ objects: [...both, { at: 'public.made_up', key: [] }], links: [link('lines (order)', 'orders (id)')] }) }])
  // eager: 1 + 0.25 + 1 = 2.25, careful: 1 + 3 = 4. A missing link of 1.5 minutes still leaves careful behind: 2.5
  expect(sayWays(right, [careful, eager])).toContain('**In order:** eager (2.3 minutes), careful (4 minutes). No single guess decides that')
  const worse = file('worse', [{ map: map({ objects: [...both, ...['a', 'b', 'c'].map((name) => ({ at: `public.${name}`, key: [] }))], links: [link('lines (order)', 'orders (id)')] }) }])
  // worse: 1 + 0.25 + 3 = 4.25
  expect(sayWays(right, [worse, careful])).toMatch(/\*\*In order:\*\* careful \(4 minutes\), worse \(4\.3 minutes\)\. These guesses decide it, each alone: .*links, write: 6 minutes/)
})

test('a run that did not finish stands there with its reason, and its way comes last', () => {
  const page = sayWays(right, [file('stuck', [{ map: map({ objects: both, links: [link('lines (order)', 'orders (id)')] }) }, { why: 'it was not ready after 5 seconds.' }]), careful])
  expect(page).toContain('|  | 2, not finished | 11 |')
  expect(page).toContain('Run 2 did not finish: it was not ready after 5 seconds.')
  expect(page).toMatch(/careful \(4 minutes\), stuck \([\d.]+ minutes, 1 of 2 runs did not finish\)/)
})
