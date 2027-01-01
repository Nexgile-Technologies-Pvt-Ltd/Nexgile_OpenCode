/** RPO-7.3: what the page of a long recovery run shows: where it is, its numbers with their basis, its areas with the buttons of each person, and what is in no area. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import type { RecoveryArea, RecoveryRun } from '@nexgile/platform-client'
import { formatDateTime } from '../../../format'
import { en, render, textOf } from '../../__tests__/fixtures'
import { EDDIE, OLIVIA, uid } from '../../parity/__tests__/fixtures'
import { NO_OWNER, ownersOfRun } from '../../code-owners/model'
import { AreaList, AREAS_SHOWN } from '../AreaList'
import { Runs } from '../RecoveryPage'
import { StartedByOther } from '../StartForm'
import { PlaceName } from '../parts'
import { GonePages, LeftOut, Merges, NoRoom, PagesProgress, readAreas, refreshEvery, RESTING_REFRESH_MS, RunFacts, useStateText, WORKING_REFRESH_MS } from '../RunView'
import { area, BANK, done, repository, run, SHOP } from './fixtures'

const nothing = () => {}
const EVIL = '<img src=x onerror=alert(1)>'
const list = (r: RecoveryRun, areas: RecoveryArea[], over: Partial<Parameters<typeof AreaList>[0]> = {}) =>
  render(createElement(AreaList, { run: r, areas, owners: ownersOfRun(areas), peopleOf: new Map(), query: { show: 'all', repository: null, owner: null }, userId: EDDIE.id, mayCreate: true, chatHref: (id) => `/ask?chat=${id}`, designHref: (name) => `/design/${name}`, onQuery: nothing, onAsk: nothing, ...over }))
const pressed = (html: string) => [...html.matchAll(/data-recovery-area-press="(\w+)"/g)].map((m) => m[1])

function State({ of, to = OLIVIA.id, hasReport }: { of: RecoveryRun; to?: string; hasReport?: boolean }) {
  return createElement('p', null, useStateText(to, hasReport)(of))
}
const said = (over: Partial<RecoveryRun>, hasReport?: boolean) => textOf(render(createElement(State, { of: run(over), hasReport })))

test('a run that was paused or stopped is read again soon while an area still ends', () => {
  const areas = { waiting: 1, running: 1, done: 1, failed: 0, left_out: 0 }
  expect(refreshEvery(null)).toBe(RESTING_REFRESH_MS)
  expect(refreshEvery(run({ state: 'running', areas: { ...areas, running: 0 } }))).toBe(WORKING_REFRESH_MS)
  for (const state of ['paused', 'stopped'] as const) {
    expect(refreshEvery(run({ state, areas }))).toBe(WORKING_REFRESH_MS)
    expect(refreshEvery(run({ state, areas: { ...areas, waiting: 2, running: 0 } }))).toBe(RESTING_REFRESH_MS)
  }
})

test('#2231: the form gave way to the run of somebody else: who started it, and the limit that does not count for it', () => {
  const says = (by: typeof OLIVIA | null, budgetUsd: number | null, other: { isAny: boolean; budgetUsd: number | null }, maySetBudget = true) =>
    textOf(render(createElement(StartedByOther, { run: { createdBy: by, budgetUsd }, other: { runId: uid(1), ...other }, userId: OLIVIA.id, maySetBudget })))
  const [person, chosen] = [`${EDDIE.name} started this run while you were here. Only one goes on at a time.`, 'What you chose here does not count for it. It is kept for the next one.']
  const limit = 'You wanted to spend $3.00 at most, and this run has no budget yet. “Set the budget” gives it one.'
  expect(says(EDDIE, null, { isAny: false, budgetUsd: null })).toBe(person)
  expect(says(EDDIE, null, { isAny: true, budgetUsd: null })).toBe(`${person} ${chosen}`)
  expect(says(EDDIE, null, { isAny: true, budgetUsd: 3 })).toBe(`${person} ${chosen} ${limit}`)
  // the run has a budget, or the person may not set one
  expect(says(EDDIE, 50, { isAny: true, budgetUsd: 3 })).toBe(`${person} ${chosen}`)
  expect(says(EDDIE, null, { isAny: true, budgetUsd: 3 }, false)).toBe(`${person} ${chosen}`)
  // one's own run, of another tab: only a limit that is missing is worth a word
  expect(says(OLIVIA, null, { isAny: true, budgetUsd: 3 })).toBe(`You started this run in another tab. Only one goes on at a time. ${chosen} ${limit}`)
  for (const other of [{ isAny: true, budgetUsd: null }, { isAny: false, budgetUsd: null }]) expect(says(OLIVIA, null, other)).toBe('')
  expect(says(OLIVIA, 3, { isAny: true, budgetUsd: 3 })).toBe('')
  expect(says(null, null, { isAny: false, budgetUsd: null })).toStartWith('A former member started this run')
  // a name is a name
  expect(render(createElement(StartedByOther, { run: { createdBy: { ...EDDIE, name: EVIL }, budgetUsd: null }, other: { runId: uid(1), isAny: false, budgetUsd: null }, userId: OLIVIA.id, maySetBudget: true }))).not.toContain('<img')
})

test('in a run that is over nothing waits any more', () => {
  const badge = (state: RecoveryRun['state']) => textOf(list(run({ state }), [area(1)]))
  expect(badge('running')).toContain('Waiting (1)')
  expect(badge('running')).not.toContain('Not finished')
  expect(badge('stopped')).toContain('Not finished (1)')
  expect(badge('stopped')).not.toContain('Waiting')
})

describe('where a run is', () => {
  test('in one sentence, with what the reader can do about it', () => {
    const waiting = { waiting: 6, running: 0, done: 0, failed: 0, left_out: 0 }
    expect(said({ state: 'planning' })).toBe(en('specs.recovery.now.planning'))
    // WHL-7: with nothing but what people wrote, nobody lists or reads code
    expect(said({ state: 'planning', way: 'tree' })).toBe(en('specs.recovery.now.planningTree'))
    expect(said({ state: 'planning', way: 'tree', repositories: [], isNew: true })).toBe(en('specs.recovery.now.planningNew'))
    // of a product with code the repositories are not known yet either
    expect(said({ state: 'planning', way: 'tree', repositories: [] })).toBe(en('specs.recovery.now.planningTree'))
    expect(said({ state: 'reading', way: 'tree', isNew: true })).toContain(en('specs.recovery.now.readingNew'))
    expect(said({ state: 'failed', error: 'no_source' })).toBe(en('specs.recovery.repository.noSource'))
    expect(said({ state: 'planned', allowed: ['plan', 'start', 'stop'] })).toContain('then start the run')
    // WHL-5: with a tree the report leads on, and nobody makes the documents area by area
    expect(said({ state: 'done' })).toContain('area by area')
    expect(said({ state: 'done', way: 'tree' })).toBe(en('specs.recovery.now.doneTree'))
    // nobody is sent to a report that is switched off by now
    expect(said({ state: 'done', way: 'tree' }, false)).toContain('area by area')
    expect(said({ state: 'planned', allowed: [] })).toContain('nobody started the run yet')
    expect(said({ state: 'stopped' })).toContain('Somebody stopped the run')
    expect(said({ state: 'stopped', startedAt: null })).toContain('discarded before the run wrote anything')
    expect(said({ state: 'planned', budgetUsd: null, allowed: ['plan', 'start', 'budget'] })).toContain('Say what the run may cost')
    expect(said({ state: 'planned', budgetUsd: null, allowed: ['plan', 'start'] })).toContain('An owner or admin of the project says first')
    expect(said({})).toBe('The agent works on 1 area.')
    // only the person it works for is told when an area is ready
    expect(textOf(render(createElement(State, { of: run(), to: EDDIE.id })))).toMatch(/^The agent works on 1 area\. You can close this page: .*notification/)
    expect(said({ areas: waiting })).toBe('The next area starts soon.')
    expect(said({ areas: { ...waiting, waiting: 0, done: 6 } })).toContain('describe the same thing under two names')
    expect(said({ state: 'paused', pause: 'budget' })).toMatch(/budget has no room.*1 area that was being worked on is still being finished\.$/)
    expect(said({ state: 'paused', pause: 'daily_limit', areas: waiting })).toMatch(/goes on tomorrow by itself\.$/)
    expect(said({ state: 'failed', error: 'reading_files' })).toContain('for the first time')
    expect(said({ state: 'failed', error: null })).toContain('Something went wrong')
  })

  const facts = (over: Partial<RecoveryRun>, areas: RecoveryArea[] = []) => textOf(render(createElement(RunFacts, { run: run(over), areas, onReview: nothing })))

  test('one that rests after failed tries says until when, and only who can have a part tried again is told how to end it', () => {
    const areas = { waiting: 6, running: 0, done: 0, failed: 1, left_out: 0 }
    const restsUntil = '2026-12-31T08:01:42.000Z'
    const rests = en('specs.recovery.now.rests', { time: formatDateTime(restsUntil) })
    expect(said({ areas, restsUntil, allowed: ['plan', 'pause'] })).toBe(`${rests} ${en('specs.recovery.now.restsAgain')}`)
    expect(said({ areas, restsUntil, allowed: [] })).toBe(rests)
    // nothing failed for good yet, so there is no such button
    expect(said({ areas: { ...areas, failed: 0 }, restsUntil, allowed: ['plan'] })).toBe(rests)
  })

  test('before there is a tree it says what the reading waits for, and what is being done otherwise', () => {
    const [areas, restsUntil] = [{ waiting: 0, running: 0, done: 0, failed: 0, left_out: 0 }, '2026-12-31T08:01:42.000Z']
    const reading = { state: 'reading' as const, way: 'tree' as const, areas, reading: { step: 'parts' as const, parts: 2, read: 0 } }
    expect(said({ ...reading, restsUntil })).toBe(en('specs.recovery.now.rests', { time: formatDateTime(restsUntil) }))
    expect(said({ ...reading, noMachine: true })).toBe(en('specs.recovery.now.noMachine'))
    expect(said(reading)).toContain(en('specs.recovery.now.reading'))
    // WLK-1: with a large tree the comparison takes minutes, and "one agent makes one tree" was said all the time
    const compared = { step: 'tree' as const, parts: 2, read: 2, compared: { done: 3, of: 9 } }
    expect(said({ ...reading, reading: compared })).toContain(en('specs.recovery.now.comparingTree'))
    expect(said({ ...reading, isNew: true, reading: compared })).toContain(en('specs.recovery.now.comparingTreeNew'))
    expect(said({ ...reading, reading: { step: 'tree', parts: 2, read: 2 } })).toContain(en('specs.recovery.now.makingTree'))
  })

  test('a paused run with a tree speaks of helpers, and one without of areas', () => {
    const areas = { waiting: 2, running: 1, done: 3, failed: 0, left_out: 0 }
    expect(said({ state: 'paused', pause: 'person', way: 'tree', areas })).toMatch(/1 helper still finishes what it began\.$/)
    expect(said({ state: 'paused', pause: 'person', way: 'areas', areas })).toMatch(/1 area that was being worked on is still being finished\.$/)
  })

  test('one without a free machine says what it waits for, and not that the next area starts soon', () => {
    const areas = { waiting: 6, running: 0, done: 0, failed: 0, left_out: 0 }
    expect(said({ areas, noMachine: true })).toBe(en('specs.recovery.now.noMachine'))
    // also when only the comparison of the features is left
    expect(said({ areas: { ...areas, waiting: 0, done: 6 }, noMachine: true })).toBe(en('specs.recovery.now.noMachine'))
    const row = textOf(list(run(), [area(1, { state: 'waiting', tries: 0, lastError: 'running_limit' })]))
    expect(row).toContain('This is no failed try.')
    expect(row).not.toContain('Tried 0')
  })
  test('its cost, and what the whole run and the time are worked out from', () => {
    const text = facts({})
    for (const words of ['Cost so far', '$4.50 of $40.00', '$7.00 to $12.50', 'Worked out from 3 finished areas.', '20 to 45 minutes', 'Works for', 'Eddie Editor', '6 proposed, 2 created.', 'Show the 2 areas to look at', '3 questions']) expect(text).toContain(words)
    expect(text).not.toContain('$0.00')
    expect(facts({ estimate: { lowUsd: 5, highUsd: 60, basis: 'assumed', areas: 1 }, timeLeft: null })).toContain('A guess from the number of files.')
    // WLK-1: a run without a file, before there is a tree: what it cost so far is no guess of what all of it will
    const early = { spentUsd: 0.0072, budgetUsd: null, estimate: { lowUsd: 0.01, highUsd: 0.01, basis: 'assumed' as const, areas: 0 }, timeLeft: null }
    for (const state of ['running', 'paused'] as const) expect(facts({ ...early, state })).not.toMatch(/A guess|The whole run|to \$0\.01/)
    expect(facts({ ...early, estimate: { ...early.estimate, highUsd: 0.02 } })).toContain('A guess from the number of files.')
    expect(facts({ timeLeft: null })).not.toContain('Time left')
  })

  test('a budget that the areas finished so far say will not reach is said while the run goes on (WHL-3)', () => {
    const measured = (lowUsd: number, over: Partial<RecoveryRun> = {}) => facts({ budgetUsd: 3, estimate: { lowUsd, highUsd: 9, basis: 'measured', areas: 2 }, ...over })
    const short = 'This is more than the budget of $3.00.'
    expect(measured(3.32)).toContain(short)
    expect(measured(3.32, { state: 'paused', pause: 'budget' })).toContain(short)
    // it may reach, nobody has set one, nothing is measured yet, or the run is over
    for (const text of [measured(3), measured(3.32, { budgetUsd: null }), measured(3.32, { state: 'stopped' }), measured(3.32, { state: 'done' }), facts({ budgetUsd: 3, estimate: { lowUsd: 5, highUsd: 60, basis: 'assumed', areas: 1 } })]) expect(text).not.toContain('This is more than the budget')
  })

  test('the map of the system: found with the plan, looked for, drawn, or not, and what may be missing (DGN-1)', () => {
    const map = (over: Partial<NonNullable<RecoveryRun['map']>> = {}): NonNullable<RecoveryRun['map']> => ({ state: 'drawn', parts: 10, concluded: 0, suggested: 0, document: null, isDocumentNew: true, drawnAt: '2026-12-22T09:05:00.000Z', notRead: [], hidden: 0, broken: [], left: 0, gone: [], ...over })
    const shown = (over: Partial<RecoveryRun>) => render(createElement(RunFacts, { run: run(over), areas: [], mapHref: '/design', onReview: nothing }))
    const planned = { state: 'planned' as const, startedAt: null, startedBy: null }
    expect(facts({})).not.toContain('Map of the system')
    expect(facts({ ...planned, map: map({ state: 'found', hidden: 1 }) })).toMatch(/Map of the system 10 parts are found\. They are drawn when the run starts\..*may not open 1 repository/)
    expect(facts({ ...planned, map: map({ state: 'found', parts: 0 }) })).toContain('No file says how a part starts.')
    expect(facts({ map: map({ state: 'found' }) })).toContain('The agent looks for parts that no file starts.')
    expect(facts({ map: map({ state: 'drawing' }) })).toContain('being drawn on the map')
    const drawn = shown({ map: map({ concluded: 2, suggested: 1, broken: [{ repository: 'acme/shop', path: 'pom.xml' }] }) })
    expect(textOf(drawn)).toContain('10 parts of the system are found. The agent concluded 2 of them from the code. Confirm them on the map. 1 suggestion for the map waits for an answer. This file does not read, so what it starts may be missing: pom.xml Open the map')
    expect(drawn).toContain('href="/design"')
    expect(textOf(shown({ map: map({ parts: 0 }) }))).toContain('Nothing in the code says how a part starts, so there is no map yet.')
    expect(shown({ map: map({ parts: 0 }) })).not.toContain('data-recovery-map-open')
    expect(textOf(shown({ map: map({ state: 'failed' }) }))).toContain('It could not be drawn, and the run went on without it. Open the map and press “Update from the code”. Open the map')
    // it was stopped before: nobody draws it any more
    expect(textOf(shown({ state: 'stopped', allowed: [], map: map({ state: 'found' }) }))).toContain('It was not drawn before the run ended.')
  })
  test('while nothing but the map is worked on, the run says so; then the areas count again', () => {
    const map = { state: 'found' as const, parts: 3, concluded: 0, suggested: 0, document: null, isDocumentNew: false, drawnAt: null, notRead: [], hidden: 0, broken: [], left: 0, gone: [] }
    const areas = { waiting: 6, running: 0, done: 0, failed: 0, left_out: 0 }
    expect(said({ areas, map })).toStartWith('The agent looks for parts that no file starts.')
    expect(said({ areas, map: { ...map, state: 'drawing' } })).toStartWith('The parts that start are being drawn on the map.')
    expect(said({ areas, map, noMachine: true })).toBe(en('specs.recovery.now.noMachine'))
    for (const now of [{ areas, map: { ...map, state: 'drawn' as const } }, { areas: { ...areas, running: 1 }, map }, { areas }]) expect(said(now)).not.toContain('the map')
    expect(said({ areas, state: 'paused', pause: 'person', map })).not.toContain('looks for parts')
  })

  test('a paused run counts from when it goes on, and one that waits for another day says why', () => {
    const text = facts({ state: 'paused', pause: 'person', timeLeft: { lowMinutes: 60 * 24, highMinutes: 60 * 60, areas: 4, dailyLimitUsd: 25 } })
    for (const words of ['1 to 3 days', 'Worked out from 4 finished areas.', 'Counted from when the run goes on.', 'may cost $25.00 a day']) expect(text).toContain(words)
    expect(facts({})).not.toContain('Counted from')
  })

  test('BIG-2: the way to the pages that it wrote, once there are some and the switch is on', () => {
    const linked = (documents: number, pagesHref: string | null) => render(createElement(RunFacts, { run: run({ documents }), areas: [], onReview: nothing, pagesHref }))
    expect(linked(3, '/o/acme/specs/SHOP/take-over?run=1')).toContain('href="/o/acme/specs/SHOP/take-over?run=1"')
    expect(linked(0, '/o/acme/specs/SHOP/take-over?run=1')).not.toContain('take-over')
    expect(linked(3, null)).not.toContain('take-over')
  })

  test('a model without a known price does not look like work that costs nothing', () => {
    const said = facts({ spentUsd: 0 })
    expect(said).toContain('Cost so far Not known')
    expect(said).toContain("No budget stops the run: nobody entered a price for the agent's model")
    expect(said).not.toContain('The whole run')
    expect(said).not.toContain('$')
    const before = { spentUsd: 0, areas: { waiting: 3, running: 1, done: 0, failed: 0, left_out: 0 } }
    expect(facts(before)).not.toContain('nobody entered a price')
    // known from the connection before anything is read: no estimate, and that no budget stops it
    const known = textOf(render(createElement(RunFacts, { run: run(before), isUnpriced: true, areas: [], onReview: nothing })))
    expect(known).toContain('No budget stops the run')
    expect(known).not.toContain('The whole run')
  })

  test('the report of one that ended', () => {
    const over = { state: 'done' as const, estimate: null, timeLeft: null, endedAt: '2026-12-22T14:10:00.000Z', allowed: [] }
    const text = facts(over, [done(1, { changedFiles: 3 }), done(2, { changedFiles: null }), done(3, { changedFiles: 1 })])
    for (const words of ['It took', 'About 5 hours', 'Worked for', '4 files changed in the code since']) expect(text).toContain(words)
    expect(text).not.toContain('Cost so far')
    expect(facts({ ...over, startedBy: null })).toContain('Former member')
    // WHL-5: with a tree there is a report, and nobody looks through the chats
    expect(facts({ questions: 2 })).toContain('2 questions that the code does not answer. They are in the chats')
    expect(facts({ questions: 2, way: 'tree' })).toContain('2 questions that the code does not answer. They are in the report.')
    // WLK-5: with the switch off there is no report to look in, and the chats can be opened
    expect(textOf(render(createElement(RunFacts, { run: run({ questions: 2, way: 'tree' }), areas: [], hasReport: false, onReview: nothing })))).toContain('2 questions that the code does not answer. They are in the chats of their areas.')
    expect(facts({ state: 'planned', startedAt: null, startedBy: null, questions: 0 })).not.toMatch(/Works for|Documents|Questions/)
  })
})

describe('the areas', () => {
  test('say what they came to, why one failed, and why one is left out', () => {
    const text = textOf(list(run(), [done(1), area(2, { state: 'failed', tries: 3, lastError: 'cost_limit' }), area(3, { state: 'left_out', reason: 'Old code' }), area(4, { state: 'waiting', tries: 1, lastError: 'timeout' }), done(5, { changedFiles: 2, chatOf: OLIVIA })]))
    for (const words of ['1. src/area1', '20 files · 2 documents proposed, 0 created · 1 question · $1.50', 'reached the cost limit of an area', 'Tried 3 times.', 'Why it is left out: Old code', 'took too long. Tried 1 time.', '2 files changed since', 'in a chat of Olivia Owner, who creates them']) expect(text).toContain(words)
    // nothing waits for them any more, or nothing was proposed
    for (const over of [done(1, { documents: 2, created: 2, chatOf: OLIVIA }), area(1, { state: 'failed', documents: 0, tries: 3, lastError: 'error', chatId: uid(301), chatOf: OLIVIA })]) {
      expect(textOf(list(run(), [over]))).toContain('Its chat belongs to Olivia Owner.')
      expect(textOf(list(run(), [over]))).not.toContain('creates them')
    }
  })

  test('a page of the design that the run left out by itself says so, and no try failed (WLK-3)', () => {
    const page = { kind: 'part' as const, name: 'orders-part', documentId: uid(400), suggested: 0 }
    const html = list(run(), [done(1), area(2, { name: 'Orders', files: 0, state: 'left_out', lastError: 'unchanged', page })])
    expect(textOf(html)).toContain('Its code did not change since the last run, so its page says already what it does. Take it back in to have it read again.')
    expect(html).toContain('data-recovery-area-error="unchanged"')
    expect(html).not.toMatch(/text-destructive"[^>]*data-recovery-area-error/)
    expect(textOf(html)).not.toMatch(/Tried|Why it is left out/)
    // nobody can take it back into a run that ended: the words name the way that is left
    const ended = textOf(list(run({ state: 'done', allowed: [] }), [done(1), area(2, { name: 'Orders', files: 0, state: 'left_out', lastError: 'unchanged', page })]))
    expect(ended).toContain('A new run reads it again with “Read files again that a document describes already”.')
    expect(ended).not.toContain('Take it back in')
  })

  test('only the person whose chat it is creates its documents, once nothing works on it any more', () => {
    const areas = [done(1), done(2, { chatOf: OLIVIA }), done(3, { created: 2 }), area(4, { state: 'running', documents: 1, chatId: uid(304), chatOf: EDDIE })]
    expect(pressed(list(run(), areas))).toEqual(['create'])
    expect(pressed(list(run(), areas, { userId: OLIVIA.id }))).toEqual(['create'])
    expect(pressed(list(run({ state: 'stopped' }), areas))).toEqual(['create', 'create'])
    // a Viewer, also one who was an Editor when they started the run
    expect(pressed(list(run({ allowed: [] }), areas, { mayCreate: false }))).toEqual([])
    const html = list(run(), areas)
    expect([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1])).toEqual([1, 3, 4].map((n) => `/ask?chat=${uid(300 + n)}`))
  })

  test('names from the code are text', () => {
    const html = list(run(), [area(1, { name: EVIL, reason: EVIL, state: 'left_out', repository: { id: SHOP.id, fullName: EVIL } }), area(2)])
    expect(html).not.toContain('<img')
    expect(textOf(html)).toContain(EVIL)
  })

  test('their places are said in words where the plan has a sign', () => {
    const said = (path: string) => textOf(render(createElement(PlaceName, { path })))
    expect(['src/', 'src/a.ts', 'src/*', '*', '/'].map(said)).toEqual(['src/', 'src/a.ts', 'src/ (only the files in the folder itself)', 'Files at the root', 'The whole repository'])
  })

  test('400 of them: a hundred at a time, and the filter counts all', () => {
    const areas = Array.from({ length: 400 }, (_, i) => (i % 4 === 0 ? done(i + 1) : area(i + 1, i % 2 ? { repository: BANK } : {})))
    const html = list(run({ repositories: [repository(), repository(BANK)] }), areas)
    expect(html.match(/data-recovery-area="/g)).toHaveLength(AREAS_SHOWN)
    expect(textOf(html)).toContain('All areas (400)')
    expect(textOf(html)).toContain('To look at (100)')
    expect(textOf(html)).toContain('Show 100 more of 300')
    expect(html).toContain('data-recovery-repository-filter')
    expect(textOf(list(run(), areas, { query: { show: 'failed', repository: null, owner: null } }))).toContain('No area is like this.')
    expect(textOf(list(run(), []))).toContain('This run has no areas')
  })

  test('name their code owners and who that is here, and are filtered by one or by nobody', () => {
    const owned = (n: number, ...names: string[]) => area(n, { paths: [{ path: `src/area${n}/`, files: 20, ...(names.length ? { owners: names.map((name, i) => ({ name, files: 20 - i })) } : {}) }] })
    const areas = [owned(1, '@acme/billing', '@octo-dana', '@a', '@b', '@c'), owned(2, '@Acme/Billing'), owned(3), owned(4, EVIL)]
    const peopleOf = new Map([['@acme/billing', [{ id: EDDIE.id, name: 'Eddie' }, { id: OLIVIA.id, name: null }]]])
    const html = list(run(), areas, { peopleOf })
    for (const words of ['Code owners: @acme/billing (Eddie, Unnamed member), @octo-dana , @a and 2 more', 'No code owner is named', EVIL, 'Every owner', '@acme/billing (2)', 'Nobody named (1)']) expect(textOf(html)).toContain(words)
    expect(html).not.toContain('<img')
    const shown = (owner: string) => [...list(run(), areas, { query: { show: 'all', repository: null, owner } }).matchAll(/data-recovery-area="([^"]+)"/g)].map((m) => Number(m[1]))
    expect([shown('@ACME/billing'), shown(NO_OWNER), shown('@gone')].map((s) => s.length)).toEqual([2, 1, 0])
    // an address with an owner that the plan does not have any more still says what is filtered
    expect(textOf(list(run(), areas, { query: { show: 'all', repository: null, owner: '@gone' } }))).toContain('@gone')
    // a run whose code names nobody says nothing of owners
    expect(list(run(), [area(1)])).not.toContain('owner')
  })

  test('a repository is named only when there are several', () => {
    expect(list(run(), [area(1)])).not.toContain('acme/shop')
    expect(textOf(list(run(), [area(1), area(2, { repository: BANK })]))).toContain('acme/bank')
  })

  test('are read page by page, in their order, and a page that does not go on ends it', async () => {
    const asked: unknown[] = []
    const client = (pages: { items: RecoveryArea[]; next: number | null }[]) => ({ call: async (_: string, input: { query: unknown }) => (asked.push(input.query), pages[asked.length - 1]!) }) as unknown as Parameters<typeof readAreas>[0]
    const params = { orgId: uid(1), projectId: uid(2), runId: uid(3) }
    expect((await readAreas(client([{ items: [area(1), area(2)], next: 2 }, { items: [area(3)], next: null }]), params)).map((a) => a.position)).toEqual([1, 2, 3])
    expect(asked).toEqual([{}, { after: 2 }])
    asked.length = 0
    expect(await readAreas(client([{ items: [area(1)], next: 1 }, { items: [area(1)], next: 1 }]), params)).toHaveLength(2)
  })
})

describe('DGN-2: the pages of the design', () => {
  const page = (kind: 'overview' | 'part' | 'piece' | 'features', over: Partial<NonNullable<RecoveryArea['page']>> = {}): Pick<RecoveryArea, 'page' | 'files' | 'paths'> => ({ page: { kind, name: `${kind}-page`, documentId: null, suggested: 0, ...over }, files: 0, paths: [{ path: 'services/ordering/', files: 0 }] })
  const counts = { waiting: 0, running: 0, done: 0, failed: 0, left_out: 0 }

  test('stand below the areas with what each is about, and without files, a number or a place in the order', () => {
    const areas = [done(1, { name: 'Billing' }), done(2, { name: 'Ordering', documents: 1, ...page('part') }), area(3, { name: 'Money', ...page('piece') }), area(4, { name: 'System overview', ...page('overview') })]
    const html = list(run({ state: 'running', allowed: ['plan'] }), areas, { userId: EDDIE.id })
    expect(textOf(html)).toMatch(/Areas and pages of the design.*1\. Billing.*Pages of the design.*Ordering.*A part that runs · 1 document proposed.*Money.*A shared piece.*System overview.*Overview of the system/)
    expect(textOf(html)).not.toContain('2. Ordering')
    expect(textOf(html)).not.toMatch(/(?<!\d)0 files/)
    expect(html).toContain('data-recovery-pages-list="3"')
    expect(textOf(html)).toContain('Create this page')
    // a run without them is as it was
    const before = list(run({ state: 'running' }), [done(1)])
    expect([textOf(before).includes('Pages of the design'), textOf(before).startsWith('Areas ')]).toEqual([false, true])
  })

  test('one that is there leads to its document, also to the suggestions in it', () => {
    const areas = [done(1, { name: 'Ordering', documents: 0, ...page('part', { name: 'ordering-part', documentId: uid(90) }) }), done(2, { name: 'Money', documents: 0, ...page('piece', { documentId: uid(91), suggested: 3 }) })]
    const html = list(run({ state: 'done' }), areas)
    expect(html).toContain('href="/design/ordering-part"')
    expect(textOf(html)).toMatch(/Ordering.*Open the page.*Money.*3 suggestions in the page.*Answer the suggestions/)
  })

  test('DGN-3: the designs of the features of an area are one of them, and are created together', () => {
    const areas = [done(1, { name: 'Ordering' }), done(2, { name: 'Ordering', documents: 3, ...page('features') }), area(3, { name: 'System overview', ...page('overview') })]
    const html = list(run({ state: 'running' }), areas, { userId: EDDIE.id })
    expect(textOf(html)).toMatch(/Pages of the design.*Ordering.*How the features of this area work inside · 3 documents proposed.*Create these designs.*System overview/)
    expect(textOf(html)).not.toContain('Create this page')
    expect(textOf(html)).toContain('what of it nobody has decided yet')
    expect(textOf(list(run({ state: 'done' }), [done(1, { documents: 0, ...page('features', { suggested: 2 }) })]))).toContain('2 suggestions in these designs')
  })

  test('one that failed says why in words that fit a page', () => {
    const failed = (lastError: string) => textOf(list(run({ state: 'running' }), [area(1, { state: 'failed', tries: 3, lastError, ...page('part') })]))
    expect(failed('page_not_whole')).toContain('Some sections of the page are not written yet.')
    for (const code of ['cost_limit', 'context_full']) expect(failed(code)).not.toContain('split')
  })

  test('the run says when they are written, how many, and what the time is worked out from', () => {
    const areas = { ...counts, done: 4 }
    const pages = { ...counts, waiting: 6, running: 2, done: 1 }
    expect(said({ state: 'running', areas, pages })).toContain('Every area is finished. The agent writes 2 pages of the design, the overview last.')
    expect(said({ state: 'running', areas, pages: { ...pages, running: 0 } })).toContain('The next page of the design starts soon.')
    // before the first of them it still looks for features that are the same
    expect(said({ state: 'running', areas, pages: { ...counts, waiting: 9 } })).toContain('looks for features that describe the same thing')
    expect(said({ state: 'paused', pause: 'person', areas, pages })).toContain('2 pages of the design are still being finished.')
    const progress = (p: typeof counts, isStarted = true) => textOf(render(createElement(PagesProgress, { pages: p, isStarted })))
    expect(progress({ ...pages, failed: 1 })).toContain('2 of 10 steps of the design done. 1 page could not be written.')
    expect(progress({ ...counts, waiting: 9 }, false)).toContain('After the areas the agent writes 9 pages of the design')
    const timeLeft = { lowMinutes: 10, highMinutes: 20, areas: 3, dailyLimitUsd: null }
    const facts = (over: Partial<RecoveryRun>) => textOf(render(createElement(RunFacts, { run: run({ state: 'running', startedAt: '2026-12-22T09:00:00.000Z', timeLeft, ...over }), areas: [], onReview: nothing })))
    expect(facts({ areas, pages })).toContain('Worked out from 3 finished pages.')
    expect(facts({ areas: { ...areas, waiting: 1 }, pages })).toContain('Worked out from 3 finished areas.')
    expect(refreshEvery(run({ state: 'stopped', areas, pages }))).toBe(WORKING_REFRESH_MS)
  })

  test('a page about a part whose code is gone is named with what a person can do', () => {
    const html = render(createElement(GonePages, { pages: [{ id: uid(1), name: 'stock-part', title: EVIL }, { id: uid(2), name: null, title: 'Old mail' }], href: (name) => `/design/${name}` }))
    expect(html).not.toContain('<img')
    expect(html).toContain('href="/design/stock-part"')
    expect(textOf(html)).toMatch(/The code of these 2 parts is gone.*Old mail.*Delete a page that nobody needs any more/)
  })
})

describe('the rest of the page', () => {
  test('what is in no area, with the reason and the folders of each', () => {
    const html = render(createElement(LeftOut, { repositories: [repository({ leftOut: [{ reason: 'tests', files: 15, folders: ['tests', 'src/__tests__'] }, { reason: 'binary', files: 5, folders: [] }, { reason: 'ignored', files: 3, folders: ['/', 'app/csd/'] }], truncated: true }), repository({ ...BANK, files: null, planned: null, error: 'access_refused' })] }))
    const text = textOf(html)
    for (const words of ['80 of 100 files of code are in an area.', '15 files of tests and what belongs to them: tests, src/__tests__', '5 binary', 'Files at the root, app/csd/', 'was cut', 'acme/bank', 'does not work any more']) expect(text).toContain(words)
    expect(render(createElement(LeftOut, { repositories: [] }))).toBe('')
    // a run with a tree has no areas (WHL-1)
    expect(textOf(html)).toContain('What is in no area')
    expect(textOf(render(createElement(LeftOut, { repositories: [repository()], tree: true })))).toContain('Files that are not read, and why')
  })

  test('files that are probably never used are named, with the page on which a person puts them back (DBR-8)', () => {
    const left = (files: number, named: string[]) => [repository({ leftOut: [{ reason: 'unused', files, folders: ['cobol/old'], named }] })]
    const at = (id: string) => `/o/acme-dev/specs/SHO/unused-code?repository=${id}`
    const html = render(createElement(LeftOut, { repositories: left(3, ['cobol/old/YEAREND.cbl', EVIL]), unusedHref: at }))
    expect(textOf(html)).toContain(`3 in which everything is probably never used: cobol/old/YEAREND.cbl, ${EVIL} and 1 more See why, and put code back`)
    expect(html).toContain(`href="${at(repository().id)}"`)
    expect(html).not.toContain('<img')
    const off = render(createElement(LeftOut, { repositories: left(1, ['cobol/old/YEAREND.cbl']) }))
    expect(off).not.toContain('href=')
    expect(textOf(off)).not.toContain('more')
  })

  test('features that are the same under two names, with what to do now', () => {
    const merge = (keep: boolean, drop: boolean) => ({ keep: { name: 'invoices', title: EVIL, created: keep }, drop: { name: 'bills', title: 'Bills', created: drop }, reason: 'Both write the invoice table.' })
    const text = (keep: boolean, drop: boolean) => textOf(render(createElement(Merges, { merges: [merge(keep, drop)], featuresHref: '/features' })))
    expect(text(true, true)).toContain('Both are created.')
    expect(text(false, true)).toContain('Only the second one is created')
    expect(text(true, false)).toContain('it is not ticked')
    expect(render(createElement(Merges, { merges: [merge(true, true)], featuresHref: '/features' }))).not.toContain('<img')
    expect(render(createElement(Merges, { merges: [], featuresHref: '/features' }))).toBe('')
  })

  test('other runs, each with its page', () => {
    const { estimate: _e, ...summary } = run({ state: 'stopped' })
    const html = render(createElement(Runs, { runs: [summary as never], hrefOf: (id: string) => `?run=${id}` }))
    expect(textOf(html)).toContain('Stopped')
    expect(textOf(html)).toContain('3 of 6 areas done, $4.50')
    expect(html).toContain(`href="?run=${uid(1)}"`)
    expect(render(createElement(Runs, { runs: [], hrefOf: () => '' }))).toBe('')
    // two of one day are told apart, and a plan that nobody started was not stopped
    expect(textOf(html)).toMatch(/Run of \w+ \d+, 2026, \d+:\d\d/)
    expect(textOf(render(createElement(Runs, { runs: [{ ...summary, startedAt: null } as never], hrefOf: () => '' })))).toContain('Discarded')
  })
})

test('BIG-1: a run that proposes more than fits says it, with how much room is left and where to make some', () => {
  const words = (room: Partial<Parameters<typeof NoRoom>[0]['room']>) => render(createElement(NoRoom, { room: { features: 0, designs: 0, waitingFeatures: 0, waitingDesigns: 0, areas: 0, ...room }, featuresHref: '/features' }))
  const many = words({ features: 50, designs: 400, areas: 70, waitingFeatures: 10, waitingDesigns: 10 })
  expect(textOf(many)).toContain('The project has room for 50 more features, and this run proposes 80 or more.')
  expect(textOf(many)).not.toContain('more design')
  expect(many).toContain('href="/features"')
  const both = textOf(words({ features: 1, designs: 0, areas: 2, waitingDesigns: 1_200 }))
  expect(both).toContain('room for 1 more feature, and this run proposes 2 or more.')
  expect(both).toContain('room for 0 more designs, and 1,200 are proposed.')
  expect(both).toContain('What does not fit stays proposed until there is room')
})
