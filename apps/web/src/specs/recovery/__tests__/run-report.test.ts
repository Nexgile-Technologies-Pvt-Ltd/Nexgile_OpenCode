/** WHL-5: the report on the page without React: its lines and answers, its first sentences, and the store that decides, asks and has pages changed one after the other. */
import { describe, expect, test } from 'bun:test'
import { setupI18n, i18n } from '@nexgile/shared/i18n'
import { decidedWords } from '@nexgile/spec-model/run-report-words'
import { RECOVERY_REPORT_KINDS, type RecoveryReport, type RecoveryReportLine } from '@nexgile/platform-client'
import { aboutOf, answersOf, askable, askedOf, elsewhereHref, headline, isMoving, linesOf, moved, nextOpen, othersOf, pageHref, pageOfLine, reportProblem, RunReportStore, sideHref, withReport } from '../run-report'
import { BASKET, KIM, line, LINES, ME, ORDERS, pageAt, report, ReportService, RETURNS, runSummary, RUN } from './report-fixtures'
import { refusedWith, treeId } from './tree-fixtures'

setupI18n([])
const t = (key: string, values?: Record<string, string | number>): string => i18n.t(key, values)
const by = (title: RegExp, lines = LINES) => lines.find((l) => title.test(l.title))!
const PLACE = { orgSlug: 'acme', projectKey: 'SHOP' }

function open(service = new ReportService()) {
  const call = (name: string, body?: unknown, idempotencyKey?: string) => (service.client.call as never as (n: string, i: unknown, o?: unknown) => Promise<RecoveryReport>)(`specs.recovery.report.${name}`, body ? { body } : {}, idempotencyKey ? { idempotencyKey } : undefined)
  const store = new RunReportStore({ read: () => call('get'), decide: (b, k) => call('decide', b, k), ask: (b, k) => call('ask', b, k), order: (b) => call('order', b), change: (b, k) => call('change', b, k), weigh: (k) => call('weigh', undefined, k) })
  const names = () => service.calls.map((c) => c.name.split('.').at(-1))
  const now = (title: RegExp) => by(title, store.get().report!.lines)
  return { service, store, names, now }
}
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms))

describe('the lines', () => {
  test('a decision without words of its own: not worth one, or closed where the line stands', () => {
    const words = (choice: string | null, text: string | null) => decidedWords({ choice, text }, { t })
    expect([words('paper', '14 days'), words('nothing', null), words(null, null)]).toEqual(['Decided: 14 days', 'Not worth a decision', 'Closed where it stands'])
  })

  test('what is decided somewhere else leads there: a flag to its sentence, a rule to the rules, two features to the features', () => {
    const at = pageAt('Cancel', 'cancel', treeId(1))
    const of = (over: Partial<RecoveryReportLine>) => elsewhereHref(line({ n: 1, kind: 'contradicts', title: 'x', ...over }), PLACE, RUN)
    expect(of({ does: 'flag', page: at, threadId: treeId(9) })).toBe(`/o/acme/specs/SHOP/features/cancel?thread=${treeId(9)}`)
    expect(of({ does: 'flag', page: { ...at, kind: 'system_design' }, threadId: treeId(9) })).toBe(`/o/acme/specs/SHOP/design/cancel?thread=${treeId(9)}`)
    expect(of({ does: 'flag', page: pageAt('Cancel', 'cancel') })).toBe(`/o/acme/specs/SHOP/take-over?run=${RUN}&page=${treeId(0x710)}.p2`)
    expect(of({ does: 'rules' })).toBe(`/o/acme/specs/SHOP/recovery?run=${RUN}`)
    expect(of({ does: 'features' })).toBe('/o/acme/specs/SHOP/features')
  })

  test('stand in two groups, those that wait first', () => {
    const lines = LINES.map((l, i) => (i === 1 ? { ...l, state: 'decided' as const } : i === 3 ? { ...l, state: 'asked' as const } : l))
    const { open: waits, asked, decided } = linesOf(lines, 'differs')
    expect([waits.length, asked.map((l) => l.title), decided.map((l) => l.title)]).toEqual([5, [LINES[3]!.title], [LINES[1]!.title]])
    expect(linesOf(lines, 'nobody').open).toHaveLength(3)
  })
  test('that this person was asked are theirs, and nobody else\'s; one that is decided or stands with another one is none', () => {
    const asked = (person: typeof KIM) => ({ state: 'asked' as const, asked: { person, at: '2026-12-30T08:00:00.000Z' } })
    const lines = LINES.map((l, i) => (i === 0 ? { ...l, ...asked(ME) } : i === 1 ? { ...l, ...asked(KIM) } : i === 2 ? { ...l, ...asked(ME), sameAs: LINES[0]!.id } : i === 3 ? { ...l, ...asked(ME), state: 'decided' as const } : l))
    expect(askedOf(lines, ME.id).map((l) => l.title)).toEqual([LINES[0]!.title])
    expect([askedOf(lines, null), askedOf(LINES, ME.id)]).toEqual([[], []])
    const now = report({ lines })
    expect(headline(now, t, ME.id)).toBe('The shop is written down. 7 things need you.')
    expect(headline(now, t)).toBe('The shop is written down. 6 things need you.')
  })
  test('that are not shown say what most of them are about', () => {
    const about = (name: string | null, n: number) => line({ n, kind: 'contradicts', title: `${n}`, about: name })
    expect(aboutOf([about('Basket', 1), about('Search', 2), about('Search', 3), about(null, 4), about('Names', 5), about('Login', 6)])).toEqual(['Search', 'Basket', 'Names'])
    expect(aboutOf([about(null, 1)])).toEqual([])
    expect(aboutOf([line({ n: 1, kind: 'contradicts', title: 'x', about: 'Orders', page: pageAt('Cancel', 'cancel') })])).toEqual(['Cancel'])
  })
  test('go on with the next one that waits, over both groups, and begin again after the last', () => {
    const now = report()
    expect(nextOpen(now, by(/paid order/).id)?.title).toBe(LINES[1]!.title)
    // the one that is decided in the list of features is passed over
    expect(nextOpen(now, by(/search results/).id)?.title).toMatch(/Who sets/)
    expect(nextOpen(now, by(/gift card/).id)?.title).toMatch(/paid order/)
    expect(nextOpen(report({ lines: [LINES[0]!] }), LINES[0]!.id)).toBeNull()
    expect(nextOpen(now, 'promise:gone')?.title).toMatch(/paid order/)
  })
  test('that ask the same as another one stand with it, and nowhere else', () => {
    const [paid, item, sets, basket] = [by(/paid order/), by(/One item/), by(/Who sets/), by(/longest time/)]
    const lines = LINES.map((l) => (l.id === item.id ? { ...l, sameAs: paid.id } : l.id === basket.id ? { ...l, sameAs: sets.id } : l))
    const now = report({ lines })
    expect(now.counts).toMatchObject({ differs: { open: 6 }, nobody: { open: 2 } })
    expect(linesOf(lines, 'differs').open.map((l) => l.id)).not.toContain(item.id)
    expect(othersOf(lines, paid).map((l) => l.id)).toEqual([item.id])
    expect(othersOf(lines, item)).toEqual([])
    expect(askable(lines).map((l) => l.id)).not.toContain(basket.id)
    // on from the line itself, and from one that stands with it, goes to the next one of the list
    expect(nextOpen(now, paid.id)?.title).toMatch(/card charged/)
    expect(nextOpen(now, item.id)?.title).toMatch(/card charged/)
  })
  test('that nobody could answer can be asked together, without those that somebody was asked already', () => {
    expect(askable(LINES)).toHaveLength(3)
    expect(askable(LINES.map((l) => (l.mayKnow ? { ...l, state: 'asked' as const } : l)))).toHaveLength(1)
  })
  test('lead to the file at its words, to the code at its host, and to their page', () => {
    const one = LINES[0]!
    expect(sideHref(one.sides[0]!, PLACE)?.href).toBe(`/o/acme/specs/SHOP/knowledge/${treeId(0x201)}?version=1&passage=${treeId(0x301)}`)
    expect(sideHref(one.sides[1]!, PLACE)).toEqual({ href: 'https://github.com/acme/shop/blob/main/cancel-order.ts#L48', isOutside: true })
    // an address of a file that somebody wrote is no way to run something
    expect(sideHref({ ...one.sides[1]!, url: 'javascript:alert(1)' }, PLACE)).toBeNull()
    expect(pageHref(one, PLACE, RUN)).toBe('/o/acme/specs/SHOP/features/cancel-an-order')
    expect(pageHref({ ...one, page: { ...one.page!, kind: 'system_design' } }, PLACE, RUN)).toBe('/o/acme/specs/SHOP/design/cancel-an-order')
    // it waits to be taken over: there it is open
    expect(pageHref(LINES[1]!, PLACE, RUN)).toBe(`/o/acme/specs/SHOP/take-over?run=${RUN}&page=${treeId(0x710)}.p2`)
    expect(pageHref({ ...one, page: { ...one.page!, documentId: null, name: null } }, PLACE, RUN)).toBe(`/o/acme/specs/SHOP/take-over?run=${RUN}`)
    expect(pageHref({ ...one, page: { ...one.page!, isGone: true } }, PLACE, RUN)).toBeNull()
  })
})

describe('the answers to a line', () => {
  const ids = (title: RegExp) => answersOf(by(title), t).map((a) => a.id)
  test('are what the sides say, words of one\'s own, and nothing', () => {
    expect(ids(/paid order/)).toEqual(['paper', 'code', 'other', 'nothing'])
    expect(answersOf(by(/paid order/), t).map((a) => a.says)).toEqual(['Until it is shipped', 'Refused once it is paid', null, null])
    expect(ids(/99 pieces/)).toEqual(['code', 'other', 'nothing'])
  })
  test('to a promise without code are to build it or to correct the document', () => {
    expect(answersOf(by(/invoice/), t).map((a) => `${a.choice}: ${a.label}`)).toEqual(['paper: The product should do this', 'code: The document is out of date', 'other: Something else', 'nothing: There is nothing to decide'])
  })
  test('to a flag of a page that nobody accepted yet are those of the agent, each with what the page says then (WHL-4)', () => {
    const flag = line({
      n: 30, kind: 'contradicts', title: 'For how long is a basket kept?', paper: '14 days', does: 'waiting', page: pageAt(RETURNS.title, 'send-something-back'), pages: [RETURNS],
      options: [{ id: '1', label: '14 days, as the handbook says', isRecommended: true, text: { is: 'writes', line: 'The shop keeps it for 14 days.' } }, { id: '0', label: '30 days, as the code does', isRecommended: false, text: { is: 'keeps' } }],
    })
    expect(answersOf(flag, t).map((a) => [a.id, a.label, a.says, a.isInPage ?? false])).toEqual([
      ['option:1', '14 days, as the handbook says', 'The page says then: The shop keeps it for 14 days.', true],
      ['option:0', '30 days, as the code does', 'The page keeps its words.', true],
      ['other', 'Something else', null, false],
      ['nothing', 'There is nothing to decide', null, true],
    ])
    // what the handbook says is no answer of its own there: nobody knows which words of the page would change
    expect(answersOf({ ...flag, options: [] }, t).map((a) => a.label)).toEqual(['In my words', 'There is nothing to decide'])
    // it waits like the others: for whoever goes through them, and for somebody who may know
    expect(nextOpen(report({ lines: [flag] }), 'none')?.id).toBe(flag.id)
    expect(askable([{ ...flag, group: 'nobody' }])).toHaveLength(1)
  })
  test('to a question are those of the agent, the one it recommends marked', () => {
    expect(answersOf(by(/Who sets/), t).map((a) => [a.id, a.choice, a.isRecommended ?? false])).toEqual([['option:a', 'other', true], ['option:b', 'other', false], ['other', 'other', false], ['nothing', 'nothing', false]])
    expect(answersOf(by(/gift card/), t)[0]).toMatchObject({ id: 'other', label: 'In my words' })
  })
  test('each kind has one', () => {
    for (const [n, kind] of RECOVERY_REPORT_KINDS.entries()) expect(answersOf(line({ n, kind, title: 'x' }), t).length).toBeGreaterThanOrEqual(2)
  })
})

describe('a line gets another place', () => {
  const { open: all } = linesOf(LINES, 'differs')
  test('after the line that it then follows', () => {
    expect(moved(all, all[2]!, 'up')).toEqual({ line: all[2]!.id, version: 0, after: all[0]!.id })
    expect(moved(all, all[2]!, 'down')).toEqual({ line: all[2]!.id, version: 0, after: all[3]!.id })
    expect(moved(all, all[2]!, 'first')).toEqual({ line: all[2]!.id, version: 0, after: null })
    expect(moved(all, all[1]!, 'up')).toMatchObject({ after: null })
  })
  test('not over the ends', () => {
    expect(moved(all, all[0]!, 'up')).toBeNull()
    expect(moved(all, all[0]!, 'first')).toBeNull()
    expect(moved(all, all.at(-1)!, 'down')).toBeNull()
    expect(moved(all, LINES.at(-1)!, 'up')).toBeNull()
  })
})

describe('the first sentence', () => {
  test('says what is written and how much needs the person', () => {
    expect(headline(report(), t)).toBe('The shop is written down. 10 things need you.')
    expect(headline(report({ lines: [LINES[0]!] }), t)).toBe('The shop is written down. 1 thing needs you.')
    expect(headline(report({ lines: [] }), t)).toBe('The shop is written down. Nothing needs you.')
    expect(headline(report({ allowed: [] }), t)).toBe('The shop is written down. 10 things are open.')
    expect(headline(report({ lines: Array.from({ length: 1200 }, (_, n) => line({ n, kind: 'contradicts', title: 'x' })) }), t)).toContain('1,200 things')
  })
  test('of a run that ended early says why', () => {
    for (const [early, words] of [['person', 'was stopped'], ['budget', 'budget is spent'], ['daily_limit', 'limit of the day'], ['failures', 'failed several times'], ['agent_unavailable', 'could not work'], ['part', 'not approved yet'], ['areas_failed', 'some parts failed']] as const)
      expect(headline(report({ early, state: 'stopped' }), t)).toMatch(new RegExp(`^The shop is written in part: .*${words}.*\\. 10 things need you\\.$`))
    expect(headline(report({ state: 'paused', endedAt: null }), t)).toStartWith('The shop is written in part: the run is paused.')
    expect(headline(report({ early: 'budget', written: { ...report().written, features: 0, designs: 0 } }), t)).toStartWith('Nothing of The shop is written.')
  })
  test('of a run that had no page to write, because every feature has one, says that and not that nothing is written (#2420)', () => {
    const none = { ...report().written, features: 0, designs: 0, products: 0, requirements: 0, criteria: 0, edges: 0, taken: 0, waiting: 0, gone: 0 }
    expect(headline(report({ state: 'done', early: null, missing: [], written: none }), t)).toBe('The shop: every feature has a page already. 10 things need you.')
    // pages that were deleted since, pages that are missing, and a run that stopped or waits are something else
    for (const over of [{ written: { ...none, gone: 2 } }, { missing: [{ what: 'areas_failed' as const, count: 1, names: ['src'] }] }, { state: 'stopped' as const, early: 'person' as const }, { state: 'paused' as const, endedAt: null }])
      expect(headline(report({ state: 'done', early: null, missing: [], written: none, ...over }), t)).toStartWith('Nothing of The shop is written.')
  })
})

test('a run has a report once it wrote and is over, or waits', () => {
  expect(withReport([runSummary('1'), runSummary('2', { state: 'running' }), runSummary('3', { kind: 'check' }), runSummary('4', { startedAt: null, state: 'stopped' }), runSummary('5', { state: 'paused' }), runSummary('6', { state: 'reading' as never })]).map((r) => r.id)).toEqual(['1', '5'])
})

test('a refusal says what to do, and whether the report is another one by now', () => {
  expect(reportProblem(refusedWith('version_conflict'))).toMatchObject({ key: 'specs.recovery.report.refused.changed', stale: true })
  expect(reportProblem(refusedWith('conflict', 'report_line_gone'))).toEqual({ key: 'specs.recovery.report.refused.gone', stale: true })
  expect(reportProblem(refusedWith('conflict', 'report_line_closed'))).toEqual({ key: 'specs.recovery.report.refused.closed' })
  for (const reason of ['constructor', 'toString']) expect(reportProblem(refusedWith('conflict', reason)).key).not.toContain('refused.g')
})

describe('the store', () => {
  test('shows the answer of a decision, and not what was read before it', async () => {
    const { service, store, now } = open()
    await store.read()
    let letGo = () => {}
    service.before = (name) => (name.endsWith('.get') ? new Promise<void>((r) => { letGo = r }) : undefined)
    const old = structuredClone(service.now)
    const reading = store.read()
    await store.decide({ line: LINES[0]!.id, seen: LINES[0]!.seen, choice: 'code' }, 'k1')
    expect([now(/paid order/).state, store.get().report!.counts.differs]).toEqual(['decided', { open: 6, asked: 0, decided: 1 }])
    service.now = old
    letGo()
    await reading
    expect(now(/paid order/).state).toBe('decided')
  })
  test('keeps what it shows when it cannot be read again, and says so', async () => {
    const { service, store } = open()
    service.before = () => { throw refusedWith('internal', undefined, 500) }
    await store.read()
    expect([store.get().report, store.get().problem !== null]).toEqual([null, true])
    service.before = () => {}
    await store.read()
    service.before = () => { throw refusedWith('internal', undefined, 500) }
    await store.read()
    expect([store.get().report?.runId, store.get().problem !== null]).toEqual([RUN, true])
    service.before = () => {}
    await store.read()
    expect(store.get().problem).toBeNull()
  })
  test('sends the same press once, also when its answer was lost', async () => {
    const { service, store } = open()
    await store.read()
    service.before = (name) => (name.endsWith('.ask') ? 'lost' : undefined)
    const body = { asks: [{ line: by(/Who sets/).id, seen: by(/Who sets/).seen, personId: KIM.id }] }
    await expect(store.ask(body, 'k')).rejects.toThrow()
    service.before = () => {}
    await store.ask(body, 'k')
    expect(store.get().report!.counts.nobody).toEqual({ open: 2, asked: 1, decided: 0 })
  })
  test('has the agent write one decision of a page after the other, and those of another page beside them', async () => {
    const { service, store, names, now } = open()
    await store.read()
    for (const title of [/paid order/, /card charged/]) await store.decide({ line: by(title).id, seen: by(title).seen, choice: 'paper' }, `d${title}`)
    store.change(by(/paid order/).id, ORDERS)
    store.change(by(/card charged/).id, ORDERS)
    await tick()
    expect([now(/paid order/).change?.state, now(/card charged/).change, [...store.get().queued], isMoving(store.get())]).toEqual(['working', null, [by(/card charged/).id], true])
    service.written()
    await store.read()
    await tick()
    expect([now(/paid order/).change?.state, now(/card charged/).change?.state, store.get().queued.size]).toEqual(['done', 'working', 0])
    expect(names().filter((n) => n === 'change')).toHaveLength(2)
    service.written(0)
    await store.read()
    expect(isMoving(store.get())).toBe(false)
  })
  test('waits when somebody else has the agent write on that page, and leaves out what was taken back', async () => {
    const { service, store, now } = open()
    await store.read()
    await store.decide({ line: by(/card charged/).id, seen: by(/card charged/).seen, choice: 'code' }, 'd')
    service.before = (name) => { if (name.endsWith('.change')) throw refusedWith('conflict', 'report_changing') }
    store.change(by(/card charged/).id, BASKET)
    await tick()
    expect([store.get().queued.size, store.get().notChanged.size]).toEqual([1, 0])
    service.before = () => {}
    service.set(by(/card charged/).id, { state: 'open', decision: null })
    await store.read()
    await tick()
    expect([now(/card charged/).change, store.get().queued.size]).toEqual([null, 0])
  })
  test('has it write into a page that nobody took over yet, which is named by its place in the run (WHL-4)', async () => {
    const { service, store, now } = open()
    service.set(by(/card charged/).id, { pages: [RETURNS] })
    await store.read()
    const one = now(/card charged/)
    await store.decide({ line: one.id, seen: one.seen, choice: 'code' }, 'd')
    store.change(one.id, RETURNS)
    await tick()
    expect(service.calls.findLast((c) => c.name.endsWith('.change'))!.body).toEqual({ line: one.id, seen: expect.any(String), pageId: RETURNS.pageId })
    expect(now(/card charged/).change?.state).toBe('working')
  })
  test('the page that a line is meant for: its own, or the only one of its part; never one of several', () => {
    const one = by(/card charged/)
    const waits = pageAt(RETURNS.title, 'send-something-back')
    expect(pageOfLine({ ...one, page: null, pages: [ORDERS, BASKET] })).toBe(null)
    expect(pageOfLine({ ...one, page: null, pages: [RETURNS] })).toEqual(RETURNS)
    expect(pageOfLine({ ...one, page: null, pages: [] })).toBe(null)
    expect(pageOfLine({ ...one, page: waits, pages: [ORDERS, RETURNS] })).toEqual(RETURNS)
    expect(pageOfLine({ ...one, page: waits, pages: [ORDERS] })).toBe(null)
    expect(pageOfLine({ ...one, page: pageAt(BASKET.title, 'fill-the-basket', BASKET.documentId), pages: [ORDERS, BASKET] })).toEqual(BASKET)
  })
  test('says at the line why the agent does not write on the page', async () => {
    const { service, store } = open()
    await store.read()
    await store.decide({ line: by(/paid order/).id, seen: by(/paid order/).seen, choice: 'code' }, 'd')
    service.before = (name) => { if (name.endsWith('.change')) throw refusedWith('conflict', 'report_nothing_to_change') }
    store.change(by(/paid order/).id, ORDERS)
    await tick()
    expect([store.get().queued.size, store.get().notChanged.get(by(/paid order/).id)?.key]).toEqual([0, 'specs.recovery.report.refused.nothingToChange'])
    service.before = () => {}
    store.change(by(/paid order/).id, ORDERS)
    await tick()
    expect(store.get().notChanged.size).toBe(0)
  })
})
