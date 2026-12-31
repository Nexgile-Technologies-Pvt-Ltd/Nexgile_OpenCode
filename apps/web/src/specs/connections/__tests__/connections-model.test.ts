/** What the map and the list of connections show, and their words (LNK-2, LNK-3). */
import { afterEach, describe, expect, test } from 'bun:test'
import { CONNECTION_KINDS, CONNECTION_MEANINGS, CONNECTION_PARTS, type ConnectionKind, type Connections, type OpenConnectionNode } from '@nexgile/platform-client'
import en from '@nexgile/shared/i18n/locales/en.json'
import { dayWords, factWords, GAP_KEYS, GAPS, gapId, gapsOf, GROUP_FROM, groupId, groupWords, hrefOfNode, isUnproved, KIND_KEYS, KINDS_KEYS, lineWords, MEANING_KEYS, pageTitle, PART_KEYS, placeNumberOf, relationsOf, shownConnections, spokenTitle, titleOf, twinsTold, wholeTitle, withMore, type WordsAt } from '../connections-model'

const words = en as Record<string, string>
/** The strings file, as i18next reads it. */
const t = (key: string, values: Record<string, unknown> = {}): string => {
  const said = words[key] ?? (values.count === undefined ? undefined : words[`${key}_${values.count === 1 ? 'one' : 'other'}`])
  if (said === undefined) throw new Error(`no words for ${key}`)
  return said.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
}
const NOW = Date.parse('2026-12-12T15:00:00Z')
const at: WordsAt = { t, locale: 'en', now: NOW }
const DOC = '01a2ba2d-7680-7539-8277-9d2d780c6fa4'
const PHASE = `https://app.nexgile.test/o/acme/specs/SHOP/items/roadmap#phase-${DOC}`

const node = (kind: ConnectionKind, more: Partial<OpenConnectionNode> = {}): OpenConnectionNode => ({ ref: `${kind}:1`, kind, key: null, title: 'A title', state: null, fact: null, place: {}, ...more })
const criterion = node('criterion', { ref: `criterion:${DOC}/1.3`, key: '1.3', title: 'If the same item is in both, the higher number is kept.', state: 'proved', place: { documentId: DOC, documentKind: 'requirements', spec: 'saved-basket', anchor: '1.3', page: 'Saved basket' } })
const tests = (count: number, state = 'proved') => Array.from({ length: count }, (_, i) => node('test', { ref: `test:${i}`, key: `TC-${i}`, state: i < 2 ? 'failed' : state }))
const answerOf = (nodes: Connections['nodes'], edges: Connections['edges'] = [], groups: Connections['groups'] = []): Connections => ({ of: nodes[0]!.ref, nodes, edges, groups, missing: [], closed: [] })
/** One that is not about what is missing: a criterion's dashed boxes (LNK-3) come only where the person may see that part. */
const withoutGaps = (answer: Connections): Connections => ({ ...answer, closed: ['sources', 'work', 'tests'] })

describe('the words of a box', () => {
  test('its kind and one fact, in the words of the drawing', () => {
    const say = (kind: ConnectionKind, more: Partial<OpenConnectionNode>) => lineWords(node(kind, more), at)
    expect(say('test', { state: 'proved', fact: { code: 'result', result: 'pass', at: '2026-12-12T08:00:00Z' } })).toBe('Test, passed today')
    expect(say('test', { state: 'failed', fact: { code: 'result', result: 'fail', at: '2026-12-11T08:00:00Z' } })).toBe('Test, failed yesterday')
    expect(say('test', { state: 'not_run' })).toBe('Test, never run')
    expect(say('test', { state: 'was_proved', fact: { code: 'result', result: 'pass', at: '2026-12-01T08:00:00Z' } })).toBe('Test, passed before the last change')
    expect(say('work_item', { state: 'in_progress' })).toBe('Work, in progress')
    expect(say('work_item', { state: 'in_review', fact: { code: 'status', name: 'Waiting for QA' } })).toBe('Work, Waiting for QA')
    expect(say('theme', { state: 'open', fact: { code: 'people', count: 2 } })).toBe('Theme, 2 people')
    expect(say('work_item', { state: 'done', fact: { code: 'from_past' } })).toBe('Work, From the past')
    expect(say('theme', { state: 'planned' })).toBe('Theme, planned')
    expect(say('feedback', { state: 'triaged' })).toBe('Feedback, triaged')
    expect(say('pull_request', { state: 'merged' })).toBe('Pull request, merged')
    expect(say('knowledge', { state: 'here', fact: { code: 'heading', text: 'Decisions' } })).toBe('Knowledge, Decisions')
    expect(say('knowledge', { state: 'here' })).toBe('Knowledge')
    expect(say('knowledge', { state: 'deleted', fact: { code: 'heading', text: 'Decisions' } })).toBe('Knowledge, deleted')
    expect(say('knowledge', { state: 'here', fact: { code: 'minute', second: 756 } })).toBe('Knowledge, at 12:36')
    // that it no longer counts is said before the minute
    expect(say('knowledge', { state: 'withdrawn', fact: { code: 'minute', second: 756 } })).toBe('Knowledge, withdrawn')
    expect(say('code', { state: 'ok', fact: { code: 'places', count: 2 } })).toBe('Code, 2 places')
    expect(say('code', { state: 'ok', fact: { code: 'lines', from: 4, to: 4 } })).toBe('Code, line 4')
    expect(say('code', { state: 'ok', fact: { code: 'lines', from: 4, to: 40 } })).toBe('Code, lines 4 to 40')
    expect(say('code', { state: 'gone', fact: { code: 'lines', from: 4, to: 40 } })).toBe('Code, no longer in the repository')
    expect(say('criterion', { state: 'proved', fact: { code: 'tests', total: 2, done: 2 } })).toBe('Criterion, 2 of 2 passed')
    expect(say('criterion', { state: 'failed', fact: { code: 'tests', total: 2, done: 1 } })).toBe('Criterion, failed')
    // drafts beside a place without a test are not passed over
    expect(say('criterion', { state: 'no_test' })).toBe('Criterion, no test')
    expect(say('criterion', { state: 'no_test', fact: { code: 'tests', total: 0, done: 0, drafts: 3 } })).toBe('Criterion, no test yet, 3 drafts')
    expect(say('criterion', { state: 'proved', fact: { code: 'tests', total: 2, done: 2, drafts: 1 } })).toBe('Criterion, 2 of 2 passed')
    expect(say('test', { state: 'draft' })).toBe('Test, still a draft')
    expect(say('criterion', { state: 'no_test' })).toBe('Criterion, no test')
    expect(say('spec', { state: 'open', fact: { code: 'items', total: 3, done: 1 } })).toBe('Spec, 1 of 3 done')
    expect(say('design', { state: 'open' })).toBe('Design')
    expect(say('design', { state: 'empty' })).toBe('Design, nothing written yet')
    expect(say('source', { source: 'comment', fact: { code: 'said', name: 'Mia', at: '2026-12-12T08:00:00Z' } })).toBe('A comment, Mia, today')
    expect(say('source', { source: 'web' })).toBe('A web page')
    // SOU-5: compared with a rule, and nobody said yet that it is the reason
    expect(say('source', { source: 'ticket', fact: { code: 'fits', fit: 94 } })).toContain('94 of 100')
    expect(say('knowledge', { state: 'here', fact: { code: 'fits', fit: 88 } })).toContain('88 of 100')
    // the address of a phase or of an open point, whose name the platform found
    expect(say('source', { source: 'web', title: 'Payments', place: { url: PHASE } })).toBe('Phase')
    expect(say('source', { source: 'web', title: 'OP-3 Which bank?', place: { url: 'https://app.nexgile.test/o/acme/specs/SHOP/open-points/OP-3' } })).toBe('An open point')
    expect(say('source', { source: 'web', title: PHASE, place: { url: PHASE } })).toBe('A web page')
    // a state the app does not know yet is not shown as a raw word
    for (const kind of CONNECTION_KINDS) if (kind !== 'work_item') expect(factWords(node(kind, { state: 'something_new' }), at)).toBeNull()
  })
  test('a day', () => {
    expect(dayWords('2026-12-12T00:10:00', at)).toBe('today')
    expect(dayWords('2026-03-03T10:00:00Z', at)).toBe('on Mar 3, 2026')
  })
  describe('the days on which the clocks change', () => {
    const zone = process.env.TZ
    afterEach(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })
    test('yesterday is the day before, also when it had 23 or 25 hours', () => {
      process.env.TZ = 'America/New_York'
      // half an hour after midnight on the Monday after the clocks went forward, and back
      const [spring, autumn] = [{ ...at, now: Date.parse('2027-03-15T00:30:00-04:00') }, { ...at, now: Date.parse('2026-11-02T00:30:00-05:00') }]
      expect(dayWords('2027-03-14T12:00:00-04:00', spring)).toBe('yesterday')
      expect(dayWords('2027-03-13T23:45:00-05:00', spring)).toStartWith('on ')
      expect(dayWords('2026-11-01T00:10:00-04:00', autumn)).toBe('yesterday')
      expect(dayWords('2026-10-31T23:45:00-04:00', autumn)).toStartWith('on ')
    })
  })
  test('every kind, meaning and part has words', () => {
    for (const kind of CONNECTION_KINDS) expect([t(KIND_KEYS[kind]), t(KINDS_KEYS[kind])].every(Boolean)).toBe(true)
    for (const meaning of CONNECTION_MEANINGS) expect([t(MEANING_KEYS[meaning].out), t(MEANING_KEYS[meaning].in)].every(Boolean)).toBe(true)
    for (const part of CONNECTION_PARTS) expect(t(PART_KEYS[part])).toBeTruthy()
  })
  test('two of one name and one kind go by the short name, a place in them too; the thing asked about is one of them, and what has a key needs nothing', () => {
    const page = (n: number, name: string, more: Partial<OpenConnectionNode> = {}) => node('feature', { ref: `feature:${n}`, title: 'Basket', place: { name }, ...more })
    const place = (n: number, name: string) => node('criterion', { ref: `criterion:${n}/1.3`, key: '1.3', title: 'It is kept', place: { name, page: 'Basket' } })
    const design = (n: number, spec: string) => node('design', { ref: `design:${n}`, title: 'Design', place: { spec, page: 'Basket' } })
    const items = [node('work_item', { ref: 'work_item:1', key: 'SHOP-1', title: 'Basket' }), node('work_item', { ref: 'work_item:2', key: 'SHOP-2', title: 'Basket' }), node('source', { ref: 'source:1', title: 'A mail' }), node('source', { ref: 'source:2', title: 'A mail' })]
    const answer = answerOf([page(1, 'basket'), page(2, 'basket-2', { title: 'basket' }), node('page', { ref: 'page:3', title: 'Basket', place: { name: 'what-a-basket-is' } }), place(4, 'basket'), place(5, 'basket-2'), design(6, 'basket'), design(7, 'basket-again'), { ref: 'code:9', kind: 'code', hidden: true }, ...items])
    const told = twinsTold(answer)
    const open = told.nodes.filter((one): one is OpenConnectionNode => !('hidden' in one))
    expect(open.map(titleOf)).toEqual(['Basket (basket)', 'basket (basket-2)', 'Basket', 'Basket (basket) 1.3', 'Basket (basket-2) 1.3', 'Basket (basket)', 'Basket (basket-again)', 'SHOP-1 Basket', 'SHOP-2 Basket', 'A mail', 'A mail'])
    expect([wholeTitle(open[4]!), pageTitle(open[4]!), pageTitle(open[1]!)]).toEqual(['Basket (basket-2) 1.3 It is kept', 'Basket (basket-2)', 'basket (basket-2)'])
    // the title itself stays as it is: a form begins with it
    expect(open[1]!.title).toBe('basket')
    expect(told.nodes).toHaveLength(answer.nodes.length)
    const alone = answerOf([page(1, 'basket')])
    expect(twinsTold(alone)).toBe(alone)
  })

  test('the title is short in the box and whole beside it', () => {
    expect([titleOf(criterion), wholeTitle(criterion), pageTitle(criterion)]).toEqual(['Saved basket 1.3', 'Saved basket 1.3 If the same item is in both, the higher number is kept.', 'Saved basket'])
    expect(titleOf(node('criterion', { key: '1.2~2', place: { page: 'Saved basket' } }))).toBe('Saved basket 1.2')
    // the number is what tells two boxes apart: it is not cut away behind the letters that all of the page have
    const stable = node('criterion', { key: 'AC-SAV-001.3', title: 'If it is in both', place: { page: 'Saved basket' } })
    expect([titleOf(stable), wholeTitle(stable)]).toEqual(['Saved basket 001.3', 'Saved basket AC-SAV-001.3 If it is in both'])
    // a box shows the short name, so its spoken name has these words in it
    expect([placeNumberOf(stable), spokenTitle(stable)]).toEqual(['001.3', 'Saved basket 001.3 If it is in both'])
    expect([placeNumberOf(criterion), spokenTitle(criterion)]).toEqual(['1.3', wholeTitle(criterion)])
    expect(titleOf(node('requirement', { key: 'REQ-AUTH-PR-012~2', place: { page: 'Sign-in' } }))).toBe('Sign-in 012')
    expect(titleOf(node('requirement', { key: '#payment', title: 'Payment', place: { page: 'Saved basket' } }))).toBe('Payment')
    expect(titleOf(node('work_item', { key: 'SHOP-2', title: 'Merge baskets' }))).toBe('SHOP-2 Merge baskets')
    expect(titleOf(node('design', { title: 'Design', place: { spec: 's', page: 'Checkout service' } }))).toBe('Checkout service')
    expect(pageTitle(node('design', { title: 'Payments' }))).toBe('Payments')
    expect(titleOf(node('pull_request', { key: '#219', title: '' }))).toBe('#219')
    expect([titleOf, wholeTitle].map((name) => name(node('code', { title: 'index.ts', place: { path: 'src/cart/index.ts' } })))).toEqual(['index.ts', 'index.ts (src/cart/index.ts)'])
    expect(wholeTitle(node('code', { title: 'index.ts', place: { path: 'index.ts' } }))).toBe('index.ts')
  })
})

describe('what is not proved', () => {
  test('is a test or a requirement without a result of today; other kinds have none', () => {
    for (const state of ['failed', 'was_proved', 'not_run', 'no_test']) expect(isUnproved({ kind: 'criterion', state })).toBe(true)
    expect(isUnproved({ kind: 'test', state: 'proved' })).toBe(false)
    // the tests could not be read, or are closed for this person
    expect(isUnproved({ kind: 'criterion', state: null })).toBe(false)
    expect(isUnproved({ kind: 'work_item', state: 'blocked' })).toBe(false)
  })
  test('so is code that is not as it was, and a file that no longer counts', () => {
    for (const state of ['earlier', 'changed', 'gone']) expect(isUnproved({ kind: 'code', state })).toBe(true)
    expect(lineWords(node('code', { state: 'earlier', fact: { code: 'lines', from: 10, to: 20 } }), at)).toBe('Code, named for an earlier wording')
    for (const state of ['withdrawn', 'deleted', 'removed', 'not_in_project']) expect(isUnproved({ kind: 'knowledge', state })).toBe(true)
    for (const [kind, state] of [['code', 'ok'], ['code', 'unchecked'], ['knowledge', 'here'], ['spec', 'withdrawn']] as const) expect(isUnproved({ kind, state })).toBe(false)
  })
  test('its lines are dashed, also those that go on from the test', () => {
    const [good, never] = [node('test', { ref: 'test:a', state: 'proved' }), node('test', { ref: 'test:b', state: 'not_run' })]
    const code = node('code')
    const { ties } = shownConnections(withoutGaps(answerOf([criterion, good, never, code], [
      { from: criterion.ref, to: good.ref, meaning: 'proved_by' }, { from: criterion.ref, to: never.ref, meaning: 'proved_by' }, { from: never.ref, to: code.ref, meaning: 'refers_to' }, { from: good.ref, to: code.ref, meaning: 'refers_to' },
    ])), [])
    expect(ties.map((x) => [x.from, x.to, x.isUnproved])).toEqual([[criterion.ref, 'test:a', false], [criterion.ref, 'test:b', true], ['test:b', 'code:1', true], ['test:a', 'code:1', false]])
  })
})

describe('what is missing in the line of a criterion (LNK-3)', () => {
  const [k, d, w, x] = [node('knowledge'), node('design'), node('work_item'), node('test')]
  const edge = (from: OpenConnectionNode, to: OpenConnectionNode, meaning: Connections['edges'][number]['meaning']) => ({ from: from.ref, to: to.ref, meaning })
  const chain = [edge(criterion, k, 'decided_in'), edge(criterion, d, 'designed_in'), edge(criterion, w, 'built_by'), edge(criterion, x, 'proved_by')]
  const gapsWith = (edges: Connections['edges'], more: Partial<Connections> = {}) => gapsOf({ ...answerOf([criterion, k, d, w, x], edges), ...more })

  test('nothing in a whole chain, all three where nothing is linked, each by itself', () => {
    expect(gapsWith(chain)).toEqual([])
    expect(gapsWith([])).toEqual([...GAPS])
    expect(gapsWith(chain.slice(1))).toEqual(['source'])
    expect(gapsWith(chain.slice(0, 2))).toEqual(['work_item', 'test'])
    // work on its design is work on it; a theme that asks for the whole page does not say who decided this line
    expect(gapsWith([chain[0]!, chain[1]!, edge(d, w, 'built_by'), chain[3]!])).toEqual([])
    expect(gapsWith([edge(criterion, node('theme'), 'asked_by'), ...chain.slice(1)])).toEqual(['source'])
    // a test of the work is no test of the criterion
    expect(gapsWith([...chain.slice(0, 3), edge(w, x, 'proved_by')])).toEqual(['test'])
  })
  test('what could not be read, or is not for this person, is not called missing', () => {
    expect(gapsWith([], { missing: ['tests'] })).toEqual(['source', 'work_item'])
    expect(gapsWith([], { closed: ['work'] })).toEqual(['source', 'test'])
    expect(gapsWith([], { missing: ['sources'] })).toEqual(['test'])
    const hidden = { ref: 'closed:1', kind: 'knowledge' as const, hidden: true as const }
    expect(gapsOf(answerOf([criterion, hidden], [{ from: criterion.ref, to: hidden.ref, meaning: 'decided_in' }]))).toEqual(['work_item', 'test'])
  })
  test('a page, a heading and another thing have none; a rule of a feature is there already, so no work is missing', () => {
    expect(gapsOf(answerOf([node('spec')]))).toEqual([])
    expect(gapsOf(answerOf([{ ...criterion, kind: 'requirement', place: { ...criterion.place, anchor: '#introduction' } }]))).toEqual([])
    expect(gapsOf(answerOf([w]))).toEqual([])
    const { spec: _, ...ofFeature } = criterion.place
    expect(gapsOf(answerOf([{ ...criterion, place: ofFeature }]))).toEqual(['source', 'test'])
  })
  test('they stand in the map with a dashed line, and are not counted as connected', () => {
    const shown = shownConnections(answerOf([criterion, k], [chain[0]!], [{ kind: 'knowledge', count: 1, shown: 1, states: {} }]), [])
    expect([shown.count, shown.gaps]).toEqual([1, ['work_item', 'test']])
    expect(shown.things.map((one) => [one.id, one.kind])).toEqual([[criterion.ref, 'criterion'], [gapId('work_item'), 'work_item'], [gapId('test'), 'test'], [k.ref, 'knowledge']])
    expect(shown.ties).toEqual([{ from: criterion.ref, to: k.ref, isUnproved: false }, { from: criterion.ref, to: gapId('work_item'), isUnproved: true }, { from: criterion.ref, to: gapId('test'), isUnproved: true }])
    expect(GAPS.map((gap) => [t(GAP_KEYS[gap].missing), t(GAP_KEYS[gap].make)])).toEqual([['No source', 'Who said it?'], ['Not built', 'Make an item'], ['No test', 'Draft one']])
  })
})

describe('the lines', () => {
  test('one that others say already is left out: a requirement, its design, the work on it', () => {
    const [d, w, pr] = [node('design'), node('work_item'), node('pull_request')]
    const edges = [
      { from: criterion.ref, to: d.ref, meaning: 'designed_in' }, { from: criterion.ref, to: w.ref, meaning: 'built_by' }, { from: d.ref, to: w.ref, meaning: 'built_by' }, { from: w.ref, to: pr.ref, meaning: 'built_by' },
    ] as Connections['edges']
    const all = withoutGaps(answerOf([criterion, d, w, pr], edges))
    expect(shownConnections(all, []).ties.map((x) => `${x.from} ${x.to}`)).toEqual([`${criterion.ref} design:1`, 'design:1 work_item:1', 'work_item:1 pull_request:1'])
    // the page of the box names it all the same
    expect(relationsOf(all, w.ref).map((r) => r.node.ref)).toEqual([criterion.ref, d.ref, pr.ref])
    // without the design it is the only line there is
    expect(shownConnections(withoutGaps(answerOf([criterion, w], [edges[1]!])), []).ties).toHaveLength(1)
  })
  test('every thing keeps a line', () => {
    const [d, w] = [node('design'), node('work_item')]
    const things = [criterion, d, w, ...tests(3), node('code')]
    const edges = things.slice(1).map((n) => ({ from: criterion.ref, to: n.ref, meaning: 'refers_to' as const })).concat([{ from: d.ref, to: 'code:1', meaning: 'refers_to' }, { from: 'test:1', to: 'code:1', meaning: 'refers_to' }])
    const { ties } = shownConnections(answerOf(things, edges), [])
    for (const n of things) expect(ties.some((x) => x.from === n.ref || x.to === n.ref)).toBe(true)
  })
})

describe('the groups', () => {
  const many = tests(14)
  const edges = many.map((n) => ({ from: criterion.ref, to: n.ref, meaning: 'proved_by' as const }))
  const answer = withoutGaps(answerOf([criterion, ...many, node('design')], [...edges, { from: criterion.ref, to: 'design:1', meaning: 'designed_in' }], [{ kind: 'test', count: 14, shown: 14, states: { failed: 2, proved: 12 } }, { kind: 'design', count: 1, shown: 1, states: {} }]))

  test('seven and more of a kind are one box with their number and the worst of them, and one line', () => {
    const shown = shownConnections(answer, [])
    expect(shown.groups.map((g) => [g.kind, g.count, g.nodes.length, g.isOpen])).toEqual([['design', 1, 1, null], ['test', 14, 0, false]])
    expect(groupWords(shown.groups[1]!, at)).toBe('Tests, 14 (2 failed)')
    expect(shown.things.map((x) => x.id)).toEqual([criterion.ref, 'design:1', groupId('test')])
    expect(shown.ties).toEqual([{ from: criterion.ref, to: groupId('test'), isUnproved: true }, { from: criterion.ref, to: 'design:1', isUnproved: false }])
    expect(shown.count).toBe(15)
  })
  test('six stay as they are', () => {
    const shown = shownConnections(answerOf([criterion, ...tests(GROUP_FROM - 1)], [], [{ kind: 'test', count: GROUP_FROM - 1, shown: GROUP_FROM - 1, states: { proved: 6 } }]), ['test'])
    expect([shown.groups[0]!.isOpen, shown.groups[0]!.nodes.length]).toEqual([null, GROUP_FROM - 1])
  })
  test('unfolded, all of them stand under the box, each with its own line', () => {
    const shown = shownConnections(answer, ['test'])
    expect(shown.things).toHaveLength(1 + 1 + 1 + 14)
    expect(shown.ties).toHaveLength(15)
    expect(shown.count).toBe(15)
  })
  test('map and list hold the same things in the same number, folded and unfolded', () => {
    const open: Connections = { ...answer, closed: [] }
    for (const [opened, of] of [[[], answer], [['test' as const], answer], [[], open]] as const) {
      const shown = shownConnections(of, opened)
      expect(shown.gaps).toEqual(of === answer ? [] : ['source', 'work_item'])
      const inList = [...shown.gaps.map(gapId), shown.start.ref, ...shown.groups.flatMap((g) => [...(g.isOpen === null ? [] : [groupId(g.kind)]), ...g.nodes.map((n) => n.ref)])]
      expect(shown.things.map((x) => x.id).sort()).toEqual(inList.sort())
      expect(shown.count).toBe(shown.groups.reduce((sum, g) => sum + g.count, 0) + shown.hidden)
    }
  })
  test('what the answer cut is counted, and what was read later is put behind it once', () => {
    const cut = answerOf([criterion, ...many.slice(0, 5)], edges.slice(0, 5), [{ kind: 'test', count: 14, shown: 5, states: { failed: 2, proved: 12 } }])
    expect(shownConnections(cut, []).count).toBe(14)
    const whole = withMore(cut, [answerOf([criterion, ...many.slice(4)], edges.slice(4))])
    expect(whole.nodes).toHaveLength(15)
    expect(whole.edges).toHaveLength(14)
    expect(shownConnections(whole, ['test']).groups[0]!.nodes).toHaveLength(14)
    expect(withMore(cut, [])).toBe(cut)
  })
  test('what the person cannot open is a number and nothing else', () => {
    const closed = [1, 2, 3].map((n) => ({ ref: `closed:${n}`, kind: 'knowledge' as const, hidden: true as const }))
    const shown = shownConnections(withoutGaps(answerOf([criterion, ...closed], closed.map((n) => ({ from: criterion.ref, to: n.ref, meaning: 'decided_in' as const })), [{ kind: 'knowledge', count: 3, shown: 3, states: {} }])), [])
    expect([shown.hidden, shown.count, shown.groups, shown.ties, shown.things.length]).toEqual([3, 3, [], [], 1])
    expect(t('specs.connections.hidden', { count: 3 })).toBe('3 things you cannot open')
  })
  test('nothing at all', () => {
    const shown = shownConnections(withoutGaps(answerOf([criterion])), [])
    expect([shown.count, shown.hidden, shown.things.length]).toEqual([0, 0, 1])
  })
})

describe('one box', () => {
  test('says how it hangs together with the others, read from its own side', () => {
    const [k, w] = [node('knowledge'), node('work_item')]
    const answer = answerOf([criterion, k, w, { ref: 'closed:1', kind: 'source', hidden: true }], [{ from: criterion.ref, to: k.ref, meaning: 'decided_in', quote: 'The higher number stays.' }, { from: criterion.ref, to: w.ref, meaning: 'built_by' }, { from: criterion.ref, to: 'closed:1', meaning: 'decided_in' }])
    expect(relationsOf(answer, k.ref).map((r) => [t(r.words), r.node.ref, r.edge.quote])).toEqual([['Decides', criterion.ref, 'The higher number stays.']])
    expect(relationsOf(answer, criterion.ref).map((r) => [t(r.words), r.node.ref])).toEqual([['Decided in', k.ref], ['Built by', w.ref]])
  })
  test('opens on its own page, a requirement at its place, a file at the line', () => {
    const go = (n: OpenConnectionNode, passage: string | null = null) => hrefOfNode(n, { orgSlug: 'acme', projectKey: 'SHOP' }, passage)
    const base = '/o/acme/specs/SHOP'
    expect(go(criterion)).toEqual({ href: `${base}/s/saved-basket/requirements?place=1.3`, isOutside: false })
    expect(go(node('knowledge', { ref: `knowledge:${DOC}`, state: 'here' }), DOC)!.href).toBe(`${base}/knowledge/${DOC}?passage=${DOC}`)
    expect(go(node('knowledge', { ref: `knowledge:${DOC}`, state: 'withdrawn' }))!.href).toBe(`${base}/knowledge/${DOC}`)
    expect(go(node('knowledge', { state: 'deleted' }))).toBeNull()
    const point = node('source', { source: 'open_point', key: 'OP-13', title: 'When is the first reminder sent?' })
    expect([titleOf(point), go(point)]).toEqual(['OP-13 When is the first reminder sent?', { href: `${base}/open-points/OP-13`, isOutside: false }])
    expect(go(node('source', { source: 'web', place: { url: 'https://example.test/a' } }))).toEqual({ href: 'https://example.test/a', isOutside: true })
    expect(go(node('theme', { key: 'THM-3' }))!.href).toBe(`${base}/feedback/themes/THM-3`)
    expect(go(node('feedback', { key: 'FB-3' }))!.href).toBe(`${base}/feedback/FB-3`)
    expect(go(node('spec', { place: { spec: 'saved-basket' } }))!.href).toBe(`${base}/s/saved-basket`)
    expect(go(node('design', { place: { spec: 'saved-basket', documentKind: 'design', documentId: DOC } }))!.href).toBe(`${base}/s/saved-basket/design`)
    expect(go(node('design', { place: { documentKind: 'system_design', name: 'payments' } }))!.href).toBe(`${base}/design/payments`)
    expect(go(node('feature', { place: { documentKind: 'feature', name: 'checkout' } }))!.href).toBe(`${base}/features/checkout`)
    expect(go(node('page', { place: { documentKind: 'product', name: 'vision' } }))!.href).toBe(`${base}/product/vision`)
    expect(go(node('work_item', { key: 'SHOP-2' }))!.href).toBe(`${base}/items/SHOP-2`)
    expect(go(node('test', { key: 'TC-12' }))!.href).toBe(`${base}/tests/cases/12`)
    expect(go(node('source', { source: 'web', title: 'The law', place: { url: 'https://law.shop.test/returns' } }))).toEqual({ href: 'https://law.shop.test/returns', isOutside: true })
    expect(go(node('source', { source: 'web', title: 'Payments', place: { url: PHASE } }))).toEqual({ href: PHASE.replace('https://app.nexgile.test', ''), isOutside: false })
    expect(go(node('source', { source: 'web', title: 'Payments', place: { url: PHASE.replace('/SHOP/', '/OTHER/') } }))).toEqual({ href: PHASE.replace('/SHOP/', '/OTHER/'), isOutside: true })
    expect(go(node('pull_request', { place: { url: 'https://github.com/acme/shop/pull/219' } }))).toEqual({ href: 'https://github.com/acme/shop/pull/219', isOutside: true })
    for (const kind of ['code', 'source', 'pull_request', 'page', 'design', 'theme', 'work_item', 'test'] as const) expect(go(node(kind))).toBeNull()
  })
})
