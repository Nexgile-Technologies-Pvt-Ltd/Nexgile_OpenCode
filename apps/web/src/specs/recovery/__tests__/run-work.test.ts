/** WHL-4: what the page of a run that works reads and says, without a browser. */
import { describe, expect, test } from 'bun:test'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { RECOVERY_DOING, RECOVERY_HELPER_KINDS, type RecoveryHelper, type RecoveryWork, type RecoveryWorkPages } from '@nexgile/platform-client'
import { SPECS_MCP_TOOL_NAMES } from '@nexgile/platform-client/mcp-tools'
import { DOING_KEYS, doingWords, HELPER_KEYS, helperKey, helperName, isBeingWritten, leftBy, minutesOf, needsOf, pressOf, readyRows, RunWorkStore, share, todoNow, waitingOf } from '../run-work'
import { line } from './report-fixtures'
import { helper, minute, newWork, pages, PAGES, work, writing, written } from './work-fixtures'

setupI18n()
const say = (key: string, values: Record<string, unknown> = {}) => i18n.t(key, values)

describe('which run the page shows as it is written', () => {
  test('one that writes, from its start until it is over', () => {
    expect(isBeingWritten(writing())).toBe(true)
    expect(isBeingWritten(writing({ state: 'paused' }))).toBe(true)
    for (const over of [{ state: 'done' }, { state: 'stopped' }, { state: 'failed' }, { state: 'planned', startedAt: null }, { kind: 'check' }, { state: 'paused', reading: { read: 1, parts: 3, step: 'read' } }] as const) expect([over, isBeingWritten(writing(over as never))]).toEqual([over, false])
    expect(isBeingWritten(null)).toBe(false)
  })
})

describe('the words for what a helper does', () => {
  test('each has words of its own, in the strings file, and no name of a tool', () => {
    const all = RECOVERY_DOING.flatMap((what) => [doingWords({ what, name: null }), doingWords({ what, name: 'Cancel an order' })].map(({ key, name }) => say(key, { name })))
    expect(all.filter((words) => words.startsWith('specs.') || words.includes('_') || words.includes('{{'))).toEqual([])
    expect(new Set(RECOVERY_DOING.map((what) => say(DOING_KEYS[what].plain))).size).toBe(RECOVERY_DOING.length)
    expect(all.filter((words) => SPECS_MCP_TOOL_NAMES.some((tool) => words.includes(tool)))).toEqual([])
    expect(RECOVERY_HELPER_KINDS.map((kind) => say(HELPER_KEYS[kind])).filter((words) => words.startsWith('specs.'))).toEqual([])
  })
  test('of a product without code nothing is compared with code (WHL-7)', () => {
    expect([doingWords({ what: 'check', name: null }, true).key, ...RECOVERY_HELPER_KINDS.map((kind) => helperKey(kind, true))].map((key) => say(key)).filter((words) => /code/i.test(words) || words.startsWith('specs.'))).toEqual([])
    expect(helperKey('check', false)).toBe(HELPER_KEYS.check)
    expect(doingWords({ what: 'write', name: 'Users' }, true)).toEqual(doingWords({ what: 'write', name: 'Users' }))
  })
  test('the card of a family, of the designs of its features, and of what has no family', () => {
    const cards = ([['Orders', 'features'], ['Orders', 'designs'], ['Orders', 'part'], [null, 'designs'], [null, 'map']] as const).map(([name, kind]) => helperName(say as never, { name, kind }, false))
    expect(cards).toEqual(['Orders', 'Designs: Orders', 'Orders', 'How features work inside', 'Map of the system'])
  })
  test('the name of the thing, where it says more', () => {
    expect(['write', 'file', 'page', 'code', 'think', 'line'].map((what) => { const w = doingWords({ what: what as never, name: 'interview.md' }); return say(w.key, { name: w.name }) })).toEqual([
      'Writing “interview.md”', 'Reading interview.md', 'Comparing with the page interview.md', 'Reading interview.md', 'Putting together what it read', 'Waits for a free machine',
    ])
  })
})

describe('the numbers', () => {
  test('minutes are counted from the clock of the server, and stop with the helper', () => {
    expect(minutesOf({ startedAt: minute(3), endedAt: null }, minute(14))).toBe(11)
    expect(minutesOf({ startedAt: minute(0), endedAt: minute(9) }, minute(60))).toBe(9)
    expect(minutesOf({ startedAt: minute(3), endedAt: null }, minute(3.9))).toBe(0)
    expect(minutesOf({ startedAt: null, endedAt: null }, minute(3))).toBe(null)
    // the clock of the machine that began it was ahead
    expect(minutesOf({ startedAt: minute(3), endedAt: null }, minute(2))).toBe(0)
  })
  test('what a helper left, only when the list has all of it', () => {
    expect(leftBy(helper(1, 'Catalogue', { pages: 3 }), pages())).toEqual({ pages: 3, requirements: 21 })
    expect(leftBy(helper(1, 'Catalogue', { pages: 4 }), pages())).toBe(null)
    expect(leftBy(helper(1, 'Catalogue', { pages: 3 }), null)).toBe(null)
    expect(leftBy(helper(9, 'New', { pages: 0 }), pages())).toBe(null)
  })
  test('a share is never above 100, and nothing of nothing is nothing', () => {
    expect([share(14, 23), share(5, 4), share(0, 0), share(1, 3)]).toEqual([61, 100, 0, 33])
  })
})

describe('the steps', () => {
  const steps = (...a: Parameters<typeof todoNow>) => todoNow(...a).map((s) => `${s.step} ${s.state}${s.of ? ` ${s.of.done}/${s.of.all}` : ''}`)
  test('tick themselves', () => {
    expect(steps(writing(), work())).toEqual(['read done', 'find done', 'agree done', 'design now 4/11', 'features now 14/23', 'check now 704/812', 'report open'])
    const last = writing({ areas: { waiting: 0, running: 0, done: 5, failed: 0, left_out: 0 }, pages: { waiting: 0, running: 0, done: 11, failed: 0, left_out: 0 } } as never)
    expect(steps(last, work({ features: { written: 23, all: 23 }, rules: { checked: 812, all: 812 } }))).toEqual(['read done', 'find done', 'agree done', 'design done 11/11', 'features done 23/23', 'check done 812/812', 'report open'])
    // the last pages came after the check began
    expect(steps(last, work({ rules: { checked: 800, all: 812 } })).at(-2)).toBe('check now 800/812')
  })
  test('a step that the run does not have is not there', () => {
    expect(steps(writing({ way: 'areas', pages: undefined, treeVersion: undefined } as never), work({ features: { written: 3, all: null }, rules: null }))).toEqual(['read done', 'features now', 'report open'])
    expect(steps(writing(), null)).toEqual(['read done', 'find done', 'agree done', 'design now 4/11', 'features now', 'report open'])
  })
  test('of a product without code: its own pages before its features (WHL-7)', () => {
    const run = writing({ isNew: true, pages: undefined } as never)
    expect(steps(run, newWork())).toEqual(['read done', 'find done', 'agree done', 'overview now 3/4', 'features open 0/6', 'check open', 'report open'])
    expect(steps(run, newWork({ product: { written: 4, all: 4 } })).slice(3, 5)).toEqual(['overview done 4/4', 'features now 0/6'])
    // somebody wrote all of them before
    expect(steps(run, newWork({ product: undefined }))[3]).toBe('features now 0/6')
    // they failed, and the features go on without them
    expect(steps(run, newWork({ features: { written: 2, all: 6 } })).slice(3, 5)).toEqual(['overview now 3/4', 'features now 2/6'])
    expect(steps({ ...run, areas: { waiting: 0, running: 0, done: 2, failed: 1, left_out: 0 } }, newWork({ features: { written: 6, all: 6 } })).slice(3)).toEqual(['overview done 3/4', 'features done 6/6', 'check now', 'report open'])
    // the other agent looked at all of them
    expect(steps({ ...run, areas: { waiting: 0, running: 0, done: 3, failed: 0, left_out: 0 } }, newWork({ helpers: [], features: { written: 6, all: 6 } })).at(-2)).toBe('check done')
  })
  test('DGN-3: of a product without code the designs come after its features', () => {
    const run = writing({ isNew: true, pages: { waiting: 2, running: 0, done: 0, failed: 0, left_out: 0 }, map: undefined } as never)
    expect(steps(run, newWork({ product: { written: 4, all: 4 } })).slice(3)).toEqual(['overview done 4/4', 'features now 0/6', 'design open 0/2', 'check open', 'report open'])
    expect(steps({ ...run, areas: { waiting: 0, running: 0, done: 3, failed: 0, left_out: 0 }, pages: { ...run.pages!, waiting: 1, running: 1 } }, newWork({ product: { written: 4, all: 4 }, features: { written: 6, all: 6 } })).slice(4, 6)).toEqual(['features done 6/6', 'design now 0/2'])
  })
  test('the pages of the design wait for the map', () => {
    const run = { pages: { waiting: 11, running: 0, done: 0, failed: 0, left_out: 0 } }
    expect(steps(writing({ ...run, map: { state: 'drawing' } } as never), work())[3]).toBe('design now 0/11')
    expect(steps(writing({ ...run, map: { state: 'drawn' } } as never), work())[3]).toBe('design open 0/11')
  })
})

describe('what can be read, and what waits', () => {
  test('the design of a feature stands in the row of the feature, with its flags; the order is that of the server', () => {
    const rows = readyRows(PAGES)
    expect(rows.map((r) => [r.page.title, r.designs.map((d) => d.title), needsOf(r)])).toEqual([
      ['Basket', ['How the basket is kept'], { differs: 2, questions: 1 }],
      ['Search by meaning', [], { differs: 1, questions: 0 }],
      ['Place an order', [], { differs: 0, questions: 1 }],
      ['Browse and filter', [], { differs: 0, questions: 0 }],
      ['Product page', [], { differs: 0, questions: 0 }],
    ])
    // the feature is behind the end of the list: its design is a row of its own
    expect(readyRows([written(1, 'Alone', { kind: 'system_design', of: written(2, 'Not here').id })]).map((r) => r.page.title)).toEqual(['Alone'])
  })
  test('questions first, the differences beside them, and what somebody answered', () => {
    const lines = [line({ n: 1, kind: 'missing', title: 'a' }), line({ n: 2, kind: 'contradicts', title: 'b' }), line({ n: 3, kind: 'unclear', title: 'c', state: 'asked' }), line({ n: 4, kind: 'differs', title: 'd', state: 'decided' })]
    const { questions, differs, answered } = waitingOf({ lines })
    expect([questions, differs, answered].map((all) => all.map((l) => l.title))).toEqual([['a'], ['b'], ['c', 'd']])
    expect(waitingOf(null)).toEqual({ questions: [], differs: [], answered: [] })
  })
})

describe('the looks at the run', () => {
  const open = () => {
    const now = { at: 0, work: work() as RecoveryWork | Error, pages: pages() as RecoveryWorkPages, changed: 0, looks: 0, lists: 0, hold: null as Promise<void> | null }
    const store = new RunWorkStore(
      {
        work: async () => {
          now.looks += 1
          await now.hold
          if (now.work instanceof Error) throw now.work
          return now.work
        },
        pages: async () => {
          now.lists += 1
          return now.pages
        },
      },
      () => now.at,
      () => void (now.changed += 1),
    )
    return { now, store }
  }
  test('the pages and the report are read only when something of them is new', async () => {
    const { now, store } = open()
    await store.read()
    expect([now.looks, now.lists, now.changed]).toEqual([1, 1, 1])
    now.work = work({ spentUsd: 4.2 })
    await store.read()
    expect([now.lists, now.changed, store.get().work!.spentUsd]).toEqual([1, 1, 4.2])
    now.work = work({ mark: 'm2' })
    now.pages = pages({ mark: 'm3', more: 7 })
    await store.read()
    expect([now.lists, now.changed, store.get().pages!.more]).toEqual([2, 2, 7])
    // the pages were newer than the look: the next look brings what came between
    now.work = work({ mark: 'm3' })
    await store.read()
    expect([now.lists, now.changed]).toEqual([3, 3])
  })
  test('one look at a time: a slow answer is waited for', async () => {
    const { now, store } = open()
    let letGo = () => {}
    now.hold = new Promise((resolve) => { letGo = resolve })
    const first = store.read()
    const second = store.read()
    letGo()
    await Promise.all([first, second])
    expect(now.looks).toBe(1)
    now.hold = null
    await store.read()
    expect(now.looks).toBe(2)
  })
  test('after a press it looks anew: one that is on its way can be from before', async () => {
    const { now, store } = open()
    const first = store.read()
    now.work = work({ features: { written: 21, all: 23 } })
    await store.readAnew()
    await first
    expect([store.get().work!.features.written, now.looks]).toEqual([21, 2])
  })
  test('once the line is gone it says since when, and catches up with the first answer', async () => {
    const { now, store } = open()
    now.at = 1000
    await store.read()
    now.work = new Error('no line')
    now.at = 3000
    await store.read()
    // one look that fails is nobody's concern
    expect(store.get().goneSince).toBe(null)
    now.at = 5000
    await store.read()
    now.at = 90_000
    await store.read()
    expect([store.get().goneSince, store.get().work!.mark]).toEqual([1000, 'm1'])
    now.work = work({ features: { written: 20, all: 23 } })
    await store.read()
    expect([store.get().goneSince, store.get().work!.features.written, now.changed]).toEqual([null, 20, 2])
  })
  test('the first look can fail, and the next one is the first', async () => {
    const { now, store } = open()
    now.work = new Error('no line')
    await store.read()
    expect([store.get().work, store.get().goneSince, String(store.get().error)]).toEqual([null, null, 'Error: no line'])
    now.work = work()
    await store.read()
    expect([store.get().error, store.get().work!.mark]).toEqual([null, 'm1'])
  })
})

describe('what a press on a card does', () => {
  const of = (over: Partial<RecoveryHelper>, mayPlan = true) => pressOf(helper(1, 'Basket', over), mayPlan)
  test('stops a family of features that is being written, and lets one that ended go on', () => {
    expect([of({}), of({ state: 'failed', error: 'canceled' }), of({ state: 'failed', error: 'turn_failed' }), of({ state: 'failed', error: 'turn_failed', kind: 'part' })]).toEqual(['stop', 'goOn', 'goOn', 'goOn'])
  })
  test('nothing for whoever may not, for one that waits or is done, for a page of the design, a part without a tree, work without an area, and one that spent its own limit', () => {
    expect([of({}, false), of({ state: 'failed', error: 'canceled' }, false), of({ state: 'waiting' }), of({ state: 'done' }), of({ kind: 'part', wanted: 1 }), of({ wanted: null }), of({ areaId: null, version: null }), of({ state: 'failed', error: 'branch_budget' })]).toEqual(Array(8).fill(null))
  })
})
