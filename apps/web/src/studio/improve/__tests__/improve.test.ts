/** What goes wrong and what is proposed for it, as the page has it (QUA-5): which groups there are, what is being done, and what a person may still do. */
import { describe, expect, test } from 'bun:test'
import type { TFunction } from 'i18next'
import type { ImproveState, ProposedEdit, TriedRun, Way } from '@nexgile/agent-spec/improve'
import { JudgeSchema } from '@nexgile/agent-spec/schema'
import { PlatformApiError, type StudioImproveChange, type StudioImproveChangeLook, type StudioImproveDecision, type StudioImprovePlace, type StudioWrongGroup, type StudioWrongLook } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { placeOf, queryOf } from '../../tests/place'
import { amountOf, cameOf, changedOf, doingOf, draftsOf, firstPlace, goodOf, isDraftOf, linesOf, mayDo, newBranchName, overSince, ownOf, placeKey, proposalOf, triedOf } from '../improve'
import { judgeCalled, scoreWords, takeProblem, tookWords } from '../words'

const t = i18n.t.bind(i18n)
setupI18n()

const id = (n: number) => `01934f5e-7a1b-4c3d-8e9f-${String(n).padStart(12, '0')}`
const run = (result: TriedRun['result']): TriedRun => ({ result, usd: '0.01', ms: 100 })
const SAY: ProposedEdit = { do: 'say', agent: 'help-desk', text: 'Ask which device it is.' }
const way = (over: Partial<Way> = {}): Way => ({ edits: [SAY], missing: null, why: 'Because.', left: null, runs: [run('good'), run('good')], ...over })
const state = (over: Partial<ImproveState> = {}): ImproveState => ({ cases: [id(1), id(2)], before: [run('not_good'), run('not_good')], ways: [way()], best: 0, tests: [], testsOf: 0, spentUsd: '0.1', ...over })
const group = (n: number, over: Partial<StudioWrongGroup> = {}): StudioWrongGroup =>
  ({ id: id(n), name: `Group ${n}`, cause: 'instructions', cases: 5, from: { low_score: 5, mark: 0, repair: 0, said_no: 0, test: 0, error: 0, asked_again: 0, handed_over: 0 }, agent: 'help-desk', since: null, last: '2026-12-28', findingId: null, ...over })
const change = (of: number, over: Partial<StudioImproveChange> = {}): StudioImproveChange => ({
  id: id(100 + of), runtime: { id: id(50), name: 'Help desk' }, area: 'help-desk', testArea: 'try-out', usd: '2.5', costUsd: '1', startedBy: null, startedAt: '2026-12-28T10:00:00.000Z', endedAt: '2026-12-28T10:05:00.000Z', state: 'done', message: null,
  version: 3, group: { id: id(of), name: `Group ${of}`, cause: 'instructions', cases: 5 }, ways: 3, isOwn: false, isByItself: false, ended: 'all', verdict: 'better', decision: null, ...over,
})
const look = (groups: StudioWrongGroup[]) => ({ runtime: { id: id(50), name: 'Help desk' }, area: 'help-desk', report: { groups } }) as unknown as StudioWrongLook
const shown = (over: Partial<StudioImproveChangeLook> = {}): StudioImproveChangeLook => ({ change: change(1), tried: state() as unknown as Record<string, unknown>, models: {}, decision: null, files: [], isOutdated: false, newestVersion: 3, ...over })

describe('the address', () => {
  test('names the group that is open, and nothing else can', () => {
    expect(placeOf(`?page=improve&group=${id(7).toUpperCase()}`)).toMatchObject({ page: 'improve', group: id(7) })
    expect(placeOf('?page=improve&group=../x')).toMatchObject({ page: 'improve', group: null })
    expect(placeOf(`?page=judges&group=${id(7)}`).group).toBeNull()
    expect(queryOf({ page: 'improve', group: id(7) })).toMatchObject({ page: 'improve', group: id(7) })
  })
})

describe('what is over since the page was read before', () => {
  const one = (n: number, state: StudioWrongLook['state']) => ({ ...look([]), id: id(n), state }) as StudioWrongLook
  test('a look and a change that are done, one that failed, and nothing that was over before or was stopped', () => {
    const under = { now: one(1, 'running'), changes: [change(2, { state: 'running' }), change(3)] }
    expect(overSince(under, { now: null, look: one(1, 'done'), changes: under.changes })).toEqual({ over: 'look' })
    expect(overSince(under, { ...under, look: null, changes: [change(3), change(2, { state: 'done' })] })).toEqual({ over: 'change', group: 'Group 2' })
    // the page was slower than the person: they have taken it over before it was read again
    expect(overSince(under, { ...under, look: null, changes: [change(2, { state: 'done', decision: 'taken' })] })).toBeNull()
    expect(overSince(under, { ...under, look: null, changes: [change(2, { state: 'done', decision: 'refused' })] })).toBeNull()
    expect(overSince(under, { ...under, now: one(1, 'failed'), look: null })).toEqual({ over: 'failed' })
    expect(overSince(under, { ...under, look: one(9, 'done') })).toBeNull()
    expect(overSince(under, { now: one(1, 'stopped'), look: null, changes: [change(2, { state: 'stopped' }), change(3)] })).toBeNull()
    expect(overSince({ now: null, changes: [change(3)] }, { now: null, look: one(9, 'done'), changes: [change(3)] })).toBeNull()
  })
})

describe('the groups', () => {
  test('stand as the look has them, each with its newest change, and those of earlier looks beside them', () => {
    const { now, before } = linesOf({ look: look([group(1), group(2)]), changes: [change(2, { decision: 'taken' }), change(9)] })
    expect(now.map((one) => [one.id, one.change?.id ?? null])).toEqual([[id(1), null], [id(2), id(102)]])
    expect(before).toMatchObject([{ id: id(9), name: 'Group 9', now: null }])
    expect(linesOf({ look: null, changes: [] })).toEqual({ now: [], before: [] })
  })
  test('say what came of the change', () => {
    expect(cameOf(null)).toBeNull()
    expect(cameOf(change(1, { state: 'waiting', ended: null, verdict: null }))).toBe('working')
    expect(cameOf(change(1))).toBe('proposed')
    expect(cameOf(change(1, { verdict: 'worse' }))).toBe('worse')
    expect(cameOf(change(1, { verdict: 'same' }))).toBe('same')
    expect(cameOf(change(1, { verdict: 'worse', decision: 'refused' }))).toBe('refused')
    expect(cameOf(change(1, { decision: 'taken' }))).toBe('taken')
    for (const over of [{ ended: 'no_way' }, { ended: 'no_cases' }, { ended: 'no_model' }] as Array<Partial<StudioImproveChange>>) expect(cameOf(change(1, over))).toBe('nothing')
    for (const state of ['failed', 'stopped'] as const) expect(cameOf(change(1, { state, ended: null, verdict: null }))).toBe('unfinished')
    expect(cameOf(change(1, { verdict: 'missing' }))).toBe('missing')
    // what is not complete can still be read, and says so itself
    expect(cameOf(change(1, { ended: 'money', verdict: 'unknown' }))).toBe('proposed')
  })
})

describe('where and for how much', () => {
  const place = (area: string, over: Partial<StudioImprovePlace> = {}): StudioImprovePlace => ({ runtimeId: id(50), name: 'Help desk', area, testArea: 'try-out', isThere: true, hasPackage: true, ...over })
  test('the place of the last look comes first, then one that is there and has the package', () => {
    const places = [place('away', { isThere: false }), place('empty', { hasPackage: false }), place('finance'), place('help-desk')]
    expect(firstPlace(places, null)?.area).toBe('finance')
    expect(firstPlace(places, look([]))?.area).toBe('help-desk')
    expect(firstPlace(places.slice(0, 2), null)?.area).toBe('away')
    expect(firstPlace([], null)).toBeNull()
    expect(placeKey(places[2]!)).toBe(`${id(50)} finance`)
  })
  test('an amount is read with a comma too, and nothing else is one', () => {
    expect(['1,50', ' 2 ', '500', '１.５'].map(amountOf)).toEqual(['1.50', '2', '500', '1.5'])
    expect(['', '0', '0,00', '-1', '500.01', '1.505', '1e2', 'much'].map(amountOf)).toEqual(Array.from({ length: 8 }, () => null))
  })
})

describe('a change', () => {
  test('says what is being done', () => {
    const none = { ways: null, best: null, tests: [], testsOf: 0 }
    expect(doingOf(state({ ...none, cases: [], before: [] }))).toEqual({ at: 'cases', done: 0, of: 0 })
    expect(doingOf(state({ ...none, before: [run('not_good')] }))).toEqual({ at: 'cases', done: 1, of: 2 })
    expect(doingOf(state(none))).toEqual({ at: 'writing' })
    const ways = [way(), way({ left: 'twice', runs: [] }), way({ runs: [run('good')] }), way({ runs: [] })]
    expect(doingOf(state({ ...none, ways }))).toEqual({ at: 'ways', way: 2, ways: 3, done: 1, of: 2 })
    expect(doingOf(state({ ...none, ways: ways.slice(0, 2) }))).toEqual({ at: 'ways', way: 1, ways: 1, done: 2, of: 2 })
    expect(doingOf(state({ ...none, ways: [] }))).toEqual({ at: 'ways', way: 0, ways: 0, done: 0, of: 2 })
    expect(doingOf(state({ tests: [{ id: 'a', title: 'A', of: 'package', before: [run('good')], after: [run('good')], why: null }, { id: 'b', title: 'B', of: 'package', before: [run('good')], after: [], why: null }], testsOf: 9 }))).toEqual({ at: 'tests', done: 1, of: 9 })
  })
  test('is read with the format, and what nobody can read is nothing', () => {
    expect(triedOf(shown())).toEqual(state())
    expect(triedOf(shown({ tried: { cases: 'many' } }))).toBeNull()
    expect(triedOf(null)).toBeNull()
    expect(proposalOf(state())).toEqual(way())
    expect([proposalOf(null), proposalOf(state({ best: null }))]).toEqual([null, null])
    expect(goodOf([run('good'), run('not_good'), run('unknown'), run('not_there')])).toEqual({ good: 1, of: 2 })
  })
  test('is counted in files and lines', () => {
    const { files, lines } = changedOf([{ path: 'agents/a.yaml', before: 'one\ntwo\n', after: 'one\ntwo\nthree\nfour\n' }, { path: 'agents/b.yaml', before: 'x: 1\n', after: 'x: 2\n' }])
    expect([files.length, lines]).toEqual([2, 4])
  })
  test('can be taken over, changed or refused once, and only by who may change the project', () => {
    const [none, all] = [{ take: false, change: false, refuse: false, again: false }, { take: true, change: true, refuse: true, again: true }]
    expect(mayDo(shown(), way(), true)).toEqual(all)
    expect(mayDo(shown(), way(), false)).toEqual(none)
    expect(mayDo(shown({ change: change(1, { state: 'running' }) }), way(), true)).toEqual(none)
    expect(mayDo(shown({ isOutdated: true }), way(), true)).toEqual({ ...all, take: false })
    expect(mayDo(shown(), way({ edits: null, missing: { kind: 'document', what: 'Returns' } }), true)).toEqual({ take: false, change: false, refuse: true, again: true })
    expect(mayDo(shown(), null, true)).toEqual({ ...none, again: true })
    const said = (decision: 'taken' | 'refused', branch: StudioImproveDecision['branch'] = null) => mayDo(shown({ decision: { decision, branch } as StudioImproveDecision }), way(), true)
    expect([said('taken'), said('refused')]).toEqual([none, { ...none, again: true }])
    // in a branch it is as good as decided, until that branch goes without having come in
    expect([said('taken', { id: id(9), name: 'repair', arrivedIn: null }), said('taken', { id: null, name: 'repair', arrivedIn: 5 })]).toEqual([none, none])
    expect(said('taken', { id: null, name: 'repair', arrivedIn: null })).toEqual(all)
  })
  test('that went into a branch says where it is and whether it came in', () => {
    const words = (branch: StudioImproveDecision['branch']) => tookWords(t, { by: { id: id(1), name: 'Eddie Editor' }, at: '2026-12-28T10:05:00.000Z', version: 1234, branch })
    expect(words(null)).toMatch(/^Eddie Editor took it over as version 1,234 on .+\. It works as soon as a release of it is approved\.$/)
    expect(words({ id: id(9), name: 'repair/letters', arrivedIn: null })).toMatch(/^Eddie Editor took it over into the branch “repair\/letters” as its version 1,234 on .+\. This is repaired as soon as that branch is brought in\.$/)
    expect(words({ id: id(9), name: 'repair', arrivedIn: 7 })).toEndWith('. That branch came in: version 7 has the change. It works as soon as a release of it is approved.')
    expect(words({ id: null, name: 'repair', arrivedIn: 7 })).toContain('version 7 has the change')
    expect(words({ id: null, name: 'repair', arrivedIn: null })).toEndWith('. That branch is gone, and nothing else has the change. You can decide anew.')
  })
  test('gets a name for its new branch that nobody has and that Git can keep', () => {
    const named = (...names: string[]) => newBranchName(names.map((name) => ({ name })))
    expect([named('main'), named('main', 'Repair'), named('repair', 'repair-2', 'repair-4'), named('repair/letters')]).toEqual(['repair', 'repair-2', 'repair-3', 'repair-2'])
  })
  test('and why it was refused is said of the branch, not of the project', () => {
    const refused = (reason: string, more: object = {}) => takeProblem(t, new PlatformApiError({ code: 'conflict', status: 409, message: 'No.', details: { reason, ...more } }))
    expect(refused('name_taken', { branch: { id: id(9), name: 'Repair' } })).toEqual({ key: 'studio.branches.name.taken', values: { name: 'Repair' }, isRefusal: true })
    expect([refused('changed'), refused('outdated'), refused('refused')].map(({ key }) => key)).toEqual(['studio.improve.into.changed', 'studio.improve.into.outdated', 'studio.improve.refused.refused'])
    expect(refused('protected', { branch: 'main' })).toMatchObject({ key: 'studio.branches.errors.protected', values: { name: 'main' } })
  })
})

test('what a person writes instead is trimmed, and an empty sentence or nothing at all is no change', () => {
  const edits: ProposedEdit[] = [SAY, { do: 'example', agent: 'help-desk', asked: 'It is broken.', answer: 'Mac or Windows?' }, { do: 'know', agent: 'help-desk', what: 'object:device' }, { do: 'limit', agent: 'help-desk', limit: 'max_model_calls', to: 20 }]
  const drafts = draftsOf(edits)
  expect(ownOf(drafts)).toEqual(edits)
  expect(ownOf([{ edit: { ...SAY, text: '  Ask first. ' }, isIn: true }, { ...drafts[1]!, isIn: false }])).toEqual([{ ...SAY, text: 'Ask first.' }])
  expect(ownOf([{ edit: { ...SAY, text: ' \n' }, isIn: true }])).toBeNull()
  expect(ownOf([{ edit: { do: 'example', agent: 'help-desk', asked: 'It is broken.', answer: ' ' }, isIn: true }])).toBeNull()
  expect(ownOf(drafts.map((one) => ({ ...one, isIn: false })))).toBeNull()

  // what the tab has kept is taken only for the same proposal, with an empty sentence too
  const isMine = isDraftOf(edits)
  const typed = [{ ...drafts[0]!, edit: { ...SAY, text: '' } }, ...drafts.slice(1)]
  expect([drafts, typed].map(isMine)).toEqual([true, true])
  for (const other of [null, {}, drafts.slice(1), [{ edit: SAY }, ...drafts.slice(1)], [{ ...drafts[0]!, edit: { ...SAY, agent: 'refunds' } }, ...drafts.slice(1)], [{ ...drafts[0]!, edit: { ...SAY, text: 7 } }, ...drafts.slice(1)]]) expect(isMine(other)).toBe(false)
})

describe('what a judge said', () => {
  const t = ((_: string, { good, all }: Record<string, string>) => `${good} of ${all}`) as unknown as TFunction
  const judge = (over: Record<string, unknown>) => JudgeSchema.parse({ id: 'one', title: 'One', of: '${output.text}', ...over })
  test.each([
    ['of five steps', { ready: 'answers-question', version: 1 }, [[0, '1 of 5'], [78, '4.1 of 5'], [90, '4.6 of 5'], [100, '5 of 5']]],
    ['of points', { question: 'Is it so?', scale: { points: ['It is short.', 'It is right.'] } }, [[0, '0 of 2'], [33.3, '0.7 of 2'], [100, '2 of 2']]],
    ['in percent', { ready: 'rests-on-sources', version: 1 }, [[78, '78%']]],
    ['yes or no', { ready: 'harmful', version: 1 }, [[50, '50%']]],
    ['of a program', { check: { kind: 'contains', words: ['Hello'] } }, [[50, '50%']]],
  ] as Array<[string, Record<string, unknown>, Array<[number, string]>]>)('is told in its own steps: %s', (_, over, all) => {
    for (const [value, words] of all) expect([value, scoreWords(t, judge(over), value)]).toEqual([value, words])
  })
  test('is told in percent when the project does not have the judge any more', () => expect(scoreWords(t, undefined, 78)).toBe('78%'))
  test('belongs to the judge with this title, also when it is very long', () => {
    const long = judge({ id: 'long', title: 'y'.repeat(200), ready: 'tone', version: 1 })
    expect(judgeCalled({ one: judge({ ready: 'tone', version: 1 }), long }, 'y'.repeat(200))?.id).toBe('long')
    expect(judgeCalled({ one: judge({ ready: 'tone', version: 1 }) }, 'constructor')).toBeUndefined()
  })
})
