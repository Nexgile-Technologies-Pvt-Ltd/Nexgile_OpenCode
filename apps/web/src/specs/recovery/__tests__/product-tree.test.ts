/** WHL-2: what the page of the product's tree works out for itself: its rows, keys and moves, the branches that somebody ticks, and the numbers. */
import { describe, expect, test } from 'bun:test'
import { RECOVERY_UNREAD_KINDS, type RecoveryFeature, type RecoveryTreeFeatureChange, type RecoveryTreeRead } from '@nexgile/platform-client'
import { en } from '../../__tests__/fixtures'
import { again, newOf, answerWords, arrowMove, askedBy, asksForTree, budgetEnough, budgetFirst, changed, costRange, countKnown, differencesOf, doneWords, dropOn, ideasOf, isUnsent, leftName, leftOutOf, localProblem, markOf, newDifferences, planOf, questionShown, readInOrder, readWords, refusedBefore, releasesOf, roughly, tickable, ticked, ticks, timeRoughly, todoOf, toWrite, treeKey, treeProblem, treeRows, treeSize, wantedWords, withChanges, type Chosen } from '../product-tree'
import { bigTree, newTree, refusedWith, tree, treeRun } from './tree-fixtures'

const shop = tree()
const { features } = shop
const NONE: ReadonlySet<string> = new Set()
const t = (key: string, values?: Record<string, unknown>) => en(key, values as never)
const by = (code: string, list: readonly RecoveryFeature[] = features): RecoveryFeature => list.find((f) => f.code === code)!
const ids = (...codes: string[]): Chosen => new Set(codes.map((code) => by(code).id))
const codes = (list: Iterable<string>) => [...list].map((id) => features.find((f) => f.id === id)!.code).sort()
const under = (list: readonly RecoveryFeature[], code: string | null) => {
  const parent = code === null ? null : by(code, list).id
  return list.filter((f) => f.parentId === parent).sort((a, b) => a.position - b.position).map((f) => f.name)
}
const make = (list: readonly RecoveryFeature[], change: RecoveryTreeFeatureChange): RecoveryFeature[] => {
  const made = changed(list, { key: 'k', changes: [change] })
  if (!made.ok) throw new Error(made.reason)
  return made.features
}
const move = (list: readonly RecoveryFeature[], code: string, arrow: Parameters<typeof arrowMove>[2]) => {
  const plan = arrowMove(list, by(code, list), arrow)
  if (!plan.ok) return plan.reason
  return make(list, plan.change)
}
const press = (key: string, over: Partial<Parameters<typeof treeKey>[2]> = {}) => ({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...over })

describe('the rows', () => {
  test('are the features that are in, each part under its feature, with how many parts it has', () => {
    const rows = treeRows(features, NONE)
    expect(rows).toHaveLength(23)
    expect(rows.slice(0, 6).map((r) => [r.feature.code, r.level, r.posinset, r.setsize, r.parts])).toEqual([['CAT', 1, 1, 9, 4], ['CAT-B', 2, 1, 4, 0], ['CAT-S', 2, 2, 4, 0], ['CAT-L', 2, 3, 4, 0], ['CAT-C', 2, 4, 4, 0], ['BSK', 1, 2, 9, 2]])
    expect(treeSize(features)).toEqual({ features: 9, parts: 14 })
  })
  test('leave out what is under a closed one, which still says how much that is', () => {
    const rows = treeRows(features, ids('CAT', 'ORD'))
    expect(rows).toHaveLength(16)
    expect(rows[0]).toMatchObject({ isOpen: false, parts: 4 })
  })
  test('leave out what somebody left out, and count without it', () => {
    const now = make(features, { do: 'leave_out', id: by('ORD').id, version: 1, reason: 'Comes from another system' })
    expect(treeRows(now, NONE).map((r) => r.feature.code)).not.toContain('ORD-P')
    expect(treeRows(now, NONE)[0]!.setsize).toBe(8)
    expect(treeSize(now)).toEqual({ features: 8, parts: 11 })
    // its parts went with it and come back with it: one line, not four
    expect(leftOutOf(now).map((f) => f.code)).toEqual(['ORD'])
    expect(differencesOf(now)).toHaveLength(3)
  })
  test('say what differs without what an earlier run told, which is counted beside it, and nothing of a feature that is out', () => {
    const now = features.map((f) => (f.code === 'BSK' ? { ...f, differences: f.differences.map((d, i) => (i === 0 ? { ...d, known: true as const } : d)) } : f.code === 'FUL-S' ? { ...f, differences: f.differences.map((d) => ({ ...d, known: true as const })) } : f))
    expect([differencesOf(features).length, countKnown(features)]).toEqual([5, 0])
    expect(differencesOf(now).map((d) => d.feature.code)).toEqual(['BSK', 'ORD', 'ORD-C'])
    expect(countKnown(now)).toBe(2)
    expect(newDifferences(by('BSK', now)).map((d) => d.short)).toEqual(['99 or 50'])
    expect(newDifferences(by('FUL-S', now))).toEqual([])
    expect(countKnown(now.map((f) => (f.code === 'BSK' ? { ...f, state: 'left_out' as const } : f)))).toBe(1)
  })
  test('count what is under a part too', () => {
    const now = make(features, { do: 'move', id: by('ORD').id, version: 1, parentId: by('CAT').id })
    expect(treeRows(now, NONE)[0]).toMatchObject({ parts: 8 })
  })
})

describe('moving', () => {
  test('by arrows: up, down, under the one above, and out again', () => {
    expect(under(move(features, 'CAT-S', 'ArrowUp') as RecoveryFeature[], 'CAT')).toEqual(['Search by meaning', 'Browse and filter', 'Look at one product', 'Change the catalogue'])
    expect(under(move(features, 'CAT-S', 'ArrowDown') as RecoveryFeature[], 'CAT')).toEqual(['Browse and filter', 'Look at one product', 'Search by meaning', 'Change the catalogue'])
    const inside = move(features, 'WEB', 'ArrowRight') as RecoveryFeature[]
    expect(under(inside, 'ACC').at(-1)).toBe('Partner webhooks')
    expect(under(inside, null)).toHaveLength(8)
    const out = move(features, 'CAT-S', 'ArrowLeft') as RecoveryFeature[]
    expect(under(out, null).slice(0, 2)).toEqual(['Catalogue and search', 'Search by meaning'])
  })
  test('that cannot be made says why', () => {
    expect(move(features, 'CAT', 'ArrowUp')).toBe('first')
    expect(move(features, 'CAT', 'ArrowRight')).toBe('noPrevious')
    expect(move(features, 'CAT', 'ArrowLeft')).toBe('top')
    expect(move(features, 'COM', 'ArrowDown')).toBe('last')
  })
  test('passes over one that is left out, which keeps its place', () => {
    const now = make(features, { do: 'leave_out', id: by('CAT-S').id, version: 1 })
    const moved = move(now, 'CAT-L', 'ArrowUp') as RecoveryFeature[]
    expect(treeRows(moved, NONE).slice(1, 4).map((r) => r.feature.name)).toEqual(['Look at one product', 'Browse and filter', 'Change the catalogue'])
    // and to the first place when only left out ones stand before it
    const both = make(now, { do: 'leave_out', id: by('CAT-B').id, version: 1 })
    expect(move(both, 'CAT-L', 'ArrowUp')).toBe('first')
  })
  test('by dropping: before, after and under another one', () => {
    const drop = (own: string, on: string, zone: 'before' | 'inside' | 'after') => make(features, dropOn(features, by(own), by(on), zone)!)
    expect(under(drop('BSK-T', 'CAT-B', 'before'), 'CAT')[0]).toBe('Take a basket along')
    expect(under(drop('BSK-T', 'CAT-B', 'after'), 'CAT')[1]).toBe('Take a basket along')
    expect(under(drop('BSK-T', 'CAT', 'inside'), 'CAT').at(-1)).toBe('Take a basket along')
    expect(under(drop('COM', 'CAT', 'before'), null)[0]).toBe('Orders of a company')
    // among those beside it, where taking it away moves the others up
    expect(under(drop('CAT-B', 'CAT-C', 'before'), 'CAT')).toEqual(['Search by meaning', 'Look at one product', 'Browse and filter', 'Change the catalogue'])
    expect(under(drop('CAT-C', 'CAT-S', 'before'), 'CAT')).toEqual(['Browse and filter', 'Change the catalogue', 'Search by meaning', 'Look at one product'])
    expect(dropOn(features, by('CAT'), by('CAT'), 'inside')).toBeNull()
    expect(refusedBefore(features, dropOn(features, by('CAT'), by('CAT-B'), 'inside')!)?.key).toBe('specs.features.tree.refused.cycle')
    expect(refusedBefore(features, dropOn(features, by('CAT'), by('BSK'), 'inside')!)).toBeNull()
  })
})

describe('the keys', () => {
  const rows = treeRows(features, ids('BSK'))
  const key = (code: string, name: string, over: Partial<Parameters<typeof treeKey>[2]> = {}, may: Partial<Parameters<typeof treeKey>[3]> = {}) => treeKey(rows, by(code).id, press(name, over), { mayChange: true, isChoosing: false, ...may })
  test('go through the rows, and open and close them', () => {
    expect(key('CAT', 'ArrowDown')).toEqual({ is: 'focus', id: by('CAT-B').id })
    expect(key('CAT', 'ArrowUp')).toBeNull()
    expect(key('COM', 'ArrowDown')).toBeNull()
    expect(key('ORD', 'Home')).toEqual({ is: 'focus', id: by('CAT').id })
    expect(key('CAT', 'End')).toEqual({ is: 'focus', id: by('COM').id })
    expect(key('BSK', 'ArrowRight')).toEqual({ is: 'open', id: by('BSK').id })
    expect(key('CAT', 'ArrowRight')).toEqual({ is: 'focus', id: by('CAT-B').id })
    expect(key('CAT', 'ArrowLeft')).toEqual({ is: 'close', id: by('CAT').id })
    expect(key('CAT-S', 'ArrowLeft')).toEqual({ is: 'focus', id: by('CAT').id })
    expect(key('AST', 'ArrowRight')).toBeNull()
    expect(key('AST', 'ArrowLeft')).toBeNull()
  })
  test('go to the next name that begins with a letter, and round', () => {
    expect(key('CAT', 'p')).toEqual({ is: 'focus', id: by('ORD-P').id })
    expect(key('WEB', 'c')).toEqual({ is: 'focus', id: by('CAT').id })
    expect(key('CAT', 'x')).toBeNull()
  })
  test('change it for who may', () => {
    expect(key('CAT', 'ArrowDown', { altKey: true })).toEqual({ is: 'move', arrow: 'ArrowDown' })
    expect(key('CAT', 'F2')).toEqual({ is: 'rename' })
    expect(key('CAT', 'Delete')).toEqual({ is: 'leave_out' })
    for (const [name, over] of [['ArrowDown', { altKey: true }], ['F2', {}], ['Delete', {}]] as const) expect(key('CAT', name, over, { mayChange: false })).toBeNull()
  })
  test('show what it is made of, and tick it while branches are chosen', () => {
    expect(key('CAT', 'Enter')).toEqual({ is: 'show' })
    expect(key('CAT', ' ')).toEqual({ is: 'show' })
    expect(key('CAT', ' ', {}, { isChoosing: true })).toEqual({ is: 'tick' })
  })
  test('leave the shortcuts of the browser alone', () => {
    for (const over of [{ ctrlKey: true }, { metaKey: true }]) for (const name of ['c', 'ArrowDown', 'Home', 'Enter']) expect(key('CAT', name, over)).toBeNull()
    expect(key('CAT', 'Tab')).toBeNull()
    expect(key('CAT', 'Escape')).toBeNull()
  })
})

describe('a part first', () => {
  test('a tick stands for everything under it, and its own page comes for the one above', () => {
    const marks = ticks(features, ids('ORD-C'))
    expect([marks.get(by('ORD-C').id), marks.get(by('ORD').id), marks.get(by('ORD-P').id), marks.get(by('CAT').id)]).toEqual(['yes', 'some', 'no', 'no'])
    expect(toWrite(features, ids('ORD-C')).map((f) => f.code)).toEqual(['ORD', 'ORD-C'])
    expect(toWrite(features, ids('ORD')).map((f) => f.code)).toEqual(['ORD', 'ORD-P', 'ORD-C', 'ORD-S'])
    expect([...ticks(features, ids('ORD')).values()].filter((x) => x === 'yes')).toHaveLength(4)
  })
  test('one part taken away leaves the others, and all of them together are the feature', () => {
    const without = ticked(features, ids('ORD'), by('ORD-C').id)
    expect(codes(without)).toEqual(['ORD-P', 'ORD-S'])
    expect(codes(ticked(features, without, by('ORD-C').id))).toEqual(['ORD'])
    expect(codes(ticked(features, ids('ORD'), by('ORD').id))).toEqual([])
    // ticking the feature takes its parts in
    expect(codes(ticked(features, ids('ORD-P'), by('ORD').id))).toEqual(['ORD'])
  })
  test('three levels deep', () => {
    const deep = make(features, { do: 'move', id: by('ORD').id, version: 1, parentId: by('BSK').id })
    const got = ticked(deep, new Set([by('BSK').id]), by('ORD-C').id)
    expect(codes(got)).toEqual(['BSK-P', 'BSK-T', 'ORD-P', 'ORD-S'])
    expect(codes(ticked(deep, got, by('ORD-C').id))).toEqual(['BSK'])
  })
  test('what is written or left out already is not written again', () => {
    const half = features.map((f) => (f.code.startsWith('ORD') ? { ...f, approvedAt: '2026-12-30T09:00:00.000Z' } : f))
    expect(toWrite(half, null)).toHaveLength(19)
    expect(toWrite(half, ids('ORD'))).toEqual([])
    expect(['ORD', 'ORD-C', 'CAT'].map((code) => tickable(half).has(by(code).id))).toEqual([false, false, true])
  })
  describe('of a family whose own page was written with its first part', () => {
    const written = (...some: string[]) => (list: readonly RecoveryFeature[]) => list.map((f) => (ids(...some).has(f.id) ? { ...f, approvedAt: '2026-12-30T09:00:00.000Z' } : f))
    const rest = written('ORD', 'ORD-P')(features)
    test('the family is ticked for the parts that wait, and what is written gets no tick', () => {
      expect(['ORD', 'ORD-P', 'ORD-C'].map((code) => tickable(rest).has(by(code).id))).toEqual([true, false, true])
      expect(toWrite(rest, ids('ORD')).map((f) => f.code)).toEqual(['ORD-C', 'ORD-S'])
      expect(['ORD', 'ORD-P', 'ORD-C', 'ORD-S'].map((code) => ticks(rest, ids('ORD')).get(by(code).id))).toEqual(['yes', 'no', 'yes', 'yes'])
      expect(['ORD', 'ORD-P', 'ORD-C'].map((code) => ticks(rest, ids('ORD-C')).get(by(code).id))).toEqual(['some', 'no', 'yes'])
    })
    test('one of these taken away leaves the other, and both together are the family again', () => {
      const without = ticked(rest, ids('ORD'), by('ORD-C').id)
      expect(codes(without)).toEqual(['ORD-S'])
      expect(codes(ticked(rest, without, by('ORD-C').id))).toEqual(['ORD'])
      expect(codes(ticked(rest, ids('ORD'), by('ORD').id))).toEqual([])
    })
    test('also when it stands two levels down', () => {
      const deep = written('BSK', 'ORD', 'ORD-P')(make(features, { do: 'move', id: by('ORD').id, version: 1, parentId: by('BSK').id }))
      expect(codes(ticked(deep, ids('BSK'), by('BSK-T').id))).toEqual(['BSK-P', 'ORD'])
      expect(toWrite(deep, ids('ORD')).map((f) => features.find((one) => one.id === f.id)!.code)).toEqual(['ORD-C', 'ORD-S'])
    })
    test('the families that a budget is enough for can be chosen', () => {
      const { within } = planOf(shop, rest, null, 'strong', 18)
      expect(within!.length).toBeGreaterThan(0)
      const all = planOf(shop, written('CAT', 'BSK', 'WEB')(features), null, 'strong', 18).within!
      expect(all.map((f) => f.code)).toContain('CAT')
      for (const f of all) expect([f.code, tickable(written('CAT', 'BSK', 'WEB')(features)).has(f.id)]).toEqual([f.code, true])
    })
  })
})

describe('what it will be', () => {
  test('the numbers follow the tree, the word for the model and the part that is chosen', () => {
    const all = planOf(shop, features, null, 'strong', 50)
    expect(all.estimate).toMatchObject({ pages: 23, requirements: 153, criteria: 1224, designs: 23 + 2 })
    expect(all.within).toBeNull()
    expect(planOf(shop, features, null, 'quick', 25).estimate.highUsd).toBeLessThan(all.estimate.lowUsd)
    const part = planOf(shop, features, ids('ORD'), 'strong', 25)
    expect(part.estimate).toMatchObject({ pages: 4, requirements: 29, designs: 4 })
    // DGN-2: a run that knows what it will write of the design of the system says that number, and only with the whole
    expect([null, ids('ORD')].map((chosen) => planOf({ ...shop, designPages: 1 }, features, chosen, 'strong', 50).estimate.designs)).toEqual([23 + 1, 4])
    const without = make(features, { do: 'leave_out', id: by('ORD').id, version: 1 })
    expect(planOf(shop, without, null, 'strong', 25).estimate.requirements).toBe(153 - 29)
  })
  test('a budget that is too small names the features that it is enough for', () => {
    const { within } = planOf(shop, features, null, 'strong', 18)
    expect(within?.map((f) => f.code)).toEqual(['CAT', 'BSK', 'WEB'])
    expect(planOf(shop, features, null, 'strong', 0.2).within).toEqual([])
    // what is spent already is gone from it
    expect(planOf({ ...shop, spentUsd: 20 }, features, null, 'strong', 38).within?.map((f) => f.code)).toEqual(['CAT', 'BSK', 'WEB'])
    expect(planOf(shop, features, null, 'strong', null).within).toBeNull()
  })
  test('the field for the most it may cost begins with what somebody said, else with enough for all of it', () => {
    const { estimate } = planOf(shop, features, null, 'strong', null)
    expect(estimate.highUsd).toBe(41.01)
    expect(budgetFirst({ budgetUsd: 25, spentUsd: 0 }, estimate)).toBe(25)
    expect(budgetFirst({ budgetUsd: 5, spentUsd: 0 }, estimate)).toBe(5)
    expect(budgetFirst({ budgetUsd: null, spentUsd: 0 }, estimate)).toBe(42)
    expect(budgetFirst({ budgetUsd: 5, spentUsd: 5 }, estimate)).toBe(47)
    expect(budgetEnough(3, estimate)).toBe(45)
  })
  test('in words that do not say more than anybody knows', () => {
    expect([3, 17, 23, 153, 1224, 15871].map(roughly)).toEqual([3, 17, 20, 150, 1200, 16000])
    expect(costRange({ lowUsd: 5.35, highUsd: 10.71 })).toEqual({ low: '$5', high: '$11' })
    expect(costRange({ lowUsd: 0.4, highUsd: 0.81 })).toEqual({ low: '$0.40', high: '$0.81' })
    const time = (minutes: number) => { const { key, values } = timeRoughly(minutes); return t(key, values) }
    expect([1, 7, 52, 91, 160, 230, 400].map(time)).toEqual(['about 1 minute', 'about 7 minutes', 'about 50 minutes', 'about 1.5 hours', 'about 2.5 hours', 'about 4 hours', 'about 7 hours'])
  })
})

describe('a product without code', () => {
  const list = newTree().features
  const of = (code: string) => list.find((f) => f.code === code)!
  test('ideas are left out by their top, and never with something that somebody asked for', () => {
    expect(ideasOf(list).map((f) => f.code)).toEqual(['LOG'])
    // a person put an asked for feature under the idea
    const moved = make(list, { do: 'move', id: of('SUP').id, version: 1, parentId: of('LOG').id })
    expect(ideasOf(moved).map((f) => f.code)).toEqual(['LOG-E'])
    expect(ideasOf(make(list, { do: 'leave_out', id: of('LOG').id, version: 1 }))).toEqual([])
    expect(ideasOf(tree().features)).toEqual([])
    expect(releasesOf(list)).toEqual({ first: 8, later: 1, ideas: 2 })
  })
  test('who asks for a feature: a document by its name, and a decision about the tree in short, with its question for whoever points at it (#2421)', () => {
    const list = (words: string[]) => words.join(' + ')
    const said = (...sources: Array<Partial<RecoveryFeature['sources'][number]>>) => askedBy({ sources: sources.map((s) => ({ kind: 'document' as const, fileId: null, title: 'Brief.md', at: null, ...s })) }, en, list)
    const yes = { kind: 'decision' as const, title: 'Can people undo?', at: 'Yes' }
    expect(said()).toBeNull()
    expect(said({}, {})).toEqual({ name: 'Brief.md', more: 0, said: 'Asked for in Brief.md', isDecision: false })
    expect(said(yes)).toEqual({ name: 'Decided here', more: 0, said: 'Asked for in the answer “Yes” to “Can people undo?”', isDecision: true })
    // the first is the one that the row names
    expect(said(yes, {})).toMatchObject({ name: 'Decided here', more: 1, said: 'Asked for in the answer “Yes” to “Can people undo?” + Brief.md' })
    expect(said({}, yes)).toMatchObject({ name: 'Brief.md', more: 1, isDecision: false })
    // what somebody told the agent has no question
    expect(said({ ...yes, title: 'People want to go back a step', at: null })?.said).toBe('Asked for in what the agent was told: “People want to go back a step”')
  })
  test('the question that shows is the chosen one, else the first that is open and was not passed over', () => {
    const questions = newTree().questions!
    expect(questionShown(questions, null, new Set())!.id).toBe('q1')
    expect(questionShown(questions, null, new Set(['q1']))!.id).toBe('q2')
    expect(questionShown(questions, 'q3', new Set())!.id).toBe('q3')
    expect(questionShown(questions, null, new Set(['q1', 'q2']))).toBeNull()
    expect(questions.map(answerWords)).toEqual([null, null, 'Whoever ordered'])
  })
  test('the day of a document is said as exactly as the document says it', () => {
    const much = (date: string, kind: 'knowledge' | 'page' = 'knowledge') => readWords({ kind, id: null, name: 'x', files: 1, read: 1, why: null, date }, t, true).much
    expect([much('2026-11-24'), much('2025-03-01'), much('2025-03'), much('2019-01-01'), much('2019'), much('2026-12-01', 'page')]).toEqual(['Nov 24, 2026', 'March 2025', 'March 2025', '2019', '2019', 'Dec 1, 2026'])
  })
  test('every change is said, and what one press changes is made whole or not at all', () => {
    const later: RecoveryTreeFeatureChange = { do: 'release', id: of('SUP').id, version: 1, later: true }
    expect([doneWords(later, list, list, t), wantedWords(later, list, t), doneWords({ ...later, later: false }, list, list, t)]).toEqual(['“Keeping the suppliers” comes later now.', 'Put “Keeping the suppliers” off to later', '“Keeping the suppliers” is in the first release now.'])
    const both = changed(list, { key: 'k', changes: [later, { do: 'leave_out', id: of('LOG').id, version: 7 }] })
    expect(both).toMatchObject({ ok: false, reason: 'version' })
  })
})

describe('changes on their way', () => {
  const add: RecoveryTreeFeatureChange = { do: 'add', parentId: null, name: 'Gift cards', sentence: 'Buy and redeem' }
  test('show at once, and one that does not fit any more shows no more', () => {
    const rename: RecoveryTreeFeatureChange = { do: 'rename', id: by('CAT').id, version: 1, name: 'Find a product' }
    const now = withChanges(features, [{ key: 'a', changes: [rename] }, { key: 'b', changes: [add] }])
    expect([now.find((f) => f.code === 'CAT')!.name, now.at(-1)!.name, isUnsent(now.at(-1)!.id)]).toEqual(['Find a product', 'Gift cards', true])
    // somebody else changed the same feature
    const theirs = make(features, { do: 'rename', id: by('CAT').id, version: 1, name: 'Theirs' })
    expect(withChanges(theirs, [{ key: 'a', changes: [rename] }]).find((f) => f.code === 'CAT')!.name).toBe('Theirs')
    expect(make(theirs, again(rename, theirs)).find((f) => f.code === 'CAT')!.name).toBe('Find a product')
    const join: RecoveryTreeFeatureChange = { do: 'join', id: by('AST').id, version: 1, into: by('CAT').id, intoVersion: 1 }
    expect(again(join, theirs)).toEqual({ ...join, intoVersion: 2 })
    expect(again(add, theirs)).toEqual(add)
  })
  test('are said in one sentence each', () => {
    const said = (change: RecoveryTreeFeatureChange) => doneWords(change, features, make(features, change), t)
    const own = { id: by('ORD-C').id, version: 1 }
    expect(said(add)).toBe('“Gift cards” is in the tree.')
    expect(said({ do: 'rename', ...own, name: 'Take an order back' })).toBe('“Cancel an order” is called “Take an order back” now.')
    expect(said({ do: 'rename', ...own, sentence: 'By the customer' })).toBe('“Cancel an order” is changed.')
    expect(said({ do: 'move', ...own, parentId: by('CAT').id })).toBe('Cancel an order moved under Catalogue and search: level 2, 5 of 5.')
    expect(said({ do: 'move', ...own, parentId: null })).toBe('Cancel an order moved to the top level: 10 of 10.')
    expect(said({ do: 'join', ...own, into: by('ORD-P').id, intoVersion: 1 })).toBe('“Cancel an order” is a part of “Place an order” now.')
    expect(said({ do: 'divide', ...own, where: 'beside', parts: [{ name: 'A' }, { name: 'B' }] })).toBe('“Cancel an order” is divided. 2 features are new.')
    expect(said({ do: 'leave_out', ...own })).toBe('“Cancel an order” is left out. You find it below the tree.')
    // #2231: two features of one name are two pages that are easily taken for each other; a name with other capitals is the same name
    expect(said({ do: 'rename', ...own, name: 'place an order ' })).toBe('“Cancel an order” is called “place an order ” now. ORD-P has this name too.')
    expect(said({ ...add, name: 'Place an order' } as RecoveryTreeFeatureChange)).toBe('“Place an order” is in the tree. ORD-P has this name too.')
    expect(said({ do: 'rename', id: by('ORD-P').id, version: 1, name: 'Place an Order' })).toBe('“Place an order” is called “Place an Order” now.')
    const out = make(features, { do: 'leave_out', ...own })
    expect(doneWords({ do: 'take_back', id: own.id, version: 2 }, out, make(out, { do: 'take_back', id: own.id, version: 2 }), t)).toBe('“Cancel an order” is back in the tree.')
  })
  test('that were not made are named by what the person wanted', () => {
    const own = { id: by('ORD-C').id, version: 1 }
    const wanted = (change: RecoveryTreeFeatureChange) => wantedWords(change, features, t)
    expect(wanted({ do: 'rename', ...own, name: 'Take an order back' })).toBe('Rename “Cancel an order” to “Take an order back”')
    expect(wanted({ do: 'rename', ...own, code: 'X' })).toBe('Change the words of “Cancel an order”')
    expect(wanted({ do: 'leave_out', ...own })).toBe('Leave out “Cancel an order”')
    expect(wanted(add)).toBe('Add “Gift cards”')
  })
})

describe('what is refused', () => {
  test('has a sentence for each reason, and says whether the tree is another one by now', () => {
    const problem = (reason: string) => treeProblem(refusedWith('conflict', reason))
    expect(problem('tree_code_taken')).toMatchObject({ key: 'specs.recovery.tree.refused.codeTaken' })
    expect(problem('tree_code_taken').stale).toBeUndefined()
    expect(problem('tree_feature_gone').stale).toBe(true)
    expect(problem('tree_too_deep').values).toEqual({ max: 5 })
    expect(problem('recovery_no_budget').key).toBe('specs.recovery.errors.noBudget')
    expect(treeProblem(refusedWith('version_conflict'))).toEqual({ key: 'specs.recovery.tree.refused.changed', stale: true })
    for (const reason of ['gone', 'version', 'approved', 'cycle', 'too_deep', 'too_many', 'code_taken', 'parent_left_out', 'two_pages', 'place_gone', 'no_change'] as const) {
      const { key, values } = localProblem(reason)
      expect(t(key, values)).not.toMatch(/\{\{|specs\./)
    }
  })
})

describe('words', () => {
  test('of a source: how much of it was read, and why not the rest', () => {
    const words = shop.read.map((r) => readWords(r, t))
    expect(words.map((w) => w.much)).toEqual(['All read', '2023, 24 pages', '18 min', 'All read', '7 of 9 read'])
    expect(words.at(-1)!.why).toBe('The rest has no text that can be read.')
    expect(readWords({ kind: 'repository', id: null, name: 'acme/old', files: 40, read: 0, why: 'no_access' }, t)).toEqual({ much: 'Not read', why: 'The connection may not read the rest.' })
    // what nobody could open has no number of files, and is not "all read"
    expect(readWords({ kind: 'repository', id: null, name: 'acme/closed', files: 0, read: 0, why: 'no_access' }, t)).toEqual({ much: 'Not read', why: 'It could not be opened with the rights of the person who started the run.' })
    expect(readWords({ kind: 'knowledge', id: null, name: 'Knowledge', files: 3, read: 0, why: 'no_access' }, t)).toEqual({ much: 'Not read', why: 'Only some people may open them, and everybody of the project sees this tree.' })
    expect(readWords({ kind: 'repository', id: null, name: 'acme/empty', files: 0, read: 0, why: null }, t)).toEqual({ much: 'All read', why: null })
  })
  test('of a source that nobody read yet: why, and before a run what somebody can still do about it', () => {
    const file = (why: RecoveryTreeRead['why'], name = 'Welcome.md'): RecoveryTreeRead => ({ kind: 'knowledge', id: null, name, files: 1, read: 0, why })
    const said = (r: RecoveryTreeRead) => [false, true].map((isBefore) => Object.values(readWords(r, t, false, isBefore)).join(': '))
    expect(said(file('held'))).toEqual(['Not read: It waited for somebody to decide about personal data in it.', 'Not read: Somebody has to decide about personal data in it first, in Knowledge.'])
    expect(said(file('in_work'))).toEqual(['Not read: The text was not ready yet.', 'Not read: The text is still being read.'])
    expect(said(file('failed'))).toEqual(Array.from({ length: 2 }, () => 'Not read: The text could not be read.'))
    expect(said({ kind: 'tickets', id: null, name: 'Jira', files: 40, read: 0, why: 'later' })[0]).toBe('Not read yet: They are read while the pages are written.')
    // the end of a long list is folded away: what is missing stands before what is read, and what a person left out they know
    const list = [file(null, 'a'), file('left_out', 'b'), file('held', 'c'), { ...file('too_many', 'shop'), kind: 'repository' as const }, file('later', 'd'), file(null, 'e')]
    expect(readInOrder(list).map((r) => r.name)).toEqual(['shop', 'c', 'd', 'a', 'b', 'e'])
    expect(list[0]!.name).toBe('a')
  })
  test('of what is left out: the words of the agent, else what the files are', () => {
    expect(leftName({ text: 'Gift cards' }, t)).toBe('Gift cards')
    expect(leftName({ text: 'Gift cards are planned, but no code does them yet.' }, t)).toBe('Gift cards are planned, but no code does them yet')
    expect(leftName({ text: 'ギフトカード。' }, t)).toBe('ギフトカード')
    expect(new Set(RECOVERY_UNREAD_KINDS.map((kind) => leftName({ text: '', kind }, t))).size).toBe(RECOVERY_UNREAD_KINDS.length)
    for (const kind of [...RECOVERY_UNREAD_KINDS, undefined]) expect(leftName({ text: '', kind }, t)).not.toMatch(/^$|specs\./)
  })
  test('of what somebody changed: one word on the chip, all of it for who asks', () => {
    const list = (words: string[]) => words.join(' and ')
    expect(markOf({ changed: [], changedBy: null }, t, list)).toBeNull()
    expect(markOf({ changed: ['moved'], changedBy: 'agent' }, t, list)).toEqual({ word: 'Moved', said: 'Changed by the agent: Moved' })
    expect(markOf({ changed: ['name', 'moved'], changedBy: 'person' }, t, list)).toEqual({ word: 'Changed', said: 'Changed by a person: Renamed and Moved' })
  })
  test('of the list of what is done and comes', () => {
    expect(todoOf().map((x) => x.state)).toEqual(['done', 'done', 'now', 'open', 'open', 'open', 'open'])
    // WHL-7: of what nobody built a design is a proposal and comes after its feature (DGN-3), and the pages of the product come only while nobody wrote them
    expect(todoOf(newOf({ isNew: true, productPages: 4 })).map((x) => x.step)).toEqual(['read', 'find', 'agree', 'overview', 'features', 'design', 'check', 'report'])
    expect(todoOf(newOf({ isNew: true, productPages: 0 })).map((x) => x.step)).toEqual(['read', 'find', 'agree', 'features', 'design', 'check', 'report'])
  })
})

test('a person is asked before anything is written, and when a part of it is', () => {
  expect(asksForTree(treeRun())).toBe(true)
  expect(asksForTree(treeRun({ state: 'paused', pause: 'part' }))).toBe(true)
  expect(asksForTree(treeRun({ state: 'paused', pause: 'budget' }))).toBe(false)
  expect(asksForTree(treeRun({ state: 'running' }))).toBe(false)
  const { treeVersion: _, ...without } = treeRun()
  expect(asksForTree(without)).toBe(false)
})

test('a tree of a thousand features is worked out in a moment', () => {
  const big = bigTree(1_000)
  const start = performance.now()
  for (let i = 0; i < 10; i++) {
    treeRows(big.features, NONE)
    planOf(big, big.features, null, 'strong', 100)
  }
  expect((performance.now() - start) / 10).toBeLessThan(50)
})
