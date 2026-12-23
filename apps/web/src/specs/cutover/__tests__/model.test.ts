/** RPL-5: the page's address, what does not fit in a plan as sentences, which button fits where, and the refusals. */
import { describe, expect, test } from 'bun:test'
import { CUTOVER_ENTRIES, CUTOVER_KINDS, CUTOVER_LIMITS, CUTOVER_OUTCOMES, CUTOVER_REFUSALS, type CutoverRun } from '@nexgile/platform-client'
import * as rules from '@nexgile/spec-model/cutover'
import en from '../../../../../../packages/shared/src/i18n/locales/en.json'
import { uid } from '../../parity/__tests__/fixtures'
import { bothChanged, cutoverProblem, cutoverSearch, ENTRY_KEYS, findingLines, KIND_HINT_KEYS, KIND_KEYS, minutesOf, OUTCOME_KEYS, placeOf, readCutoverQuery, runNow, samePerson, STATE_KEYS, stateOf, stepNow, undoList } from '../model'
import { BEFORE, EDDIE, LEA, OLIVIA, run, S, STEPS } from './fixtures'

const failed = (status: number, code: string, details?: unknown) => Object.assign(new Error(code), { status, code, details })
const inEnglish = (key: string) => key in en || `${key}_other` in en

describe('the address', () => {
  test('names the plan, its run and the parity plan it is made for, and nothing that is no id', () => {
    const [a, b] = [uid(1), uid(2)]
    expect(readCutoverQuery(`?plan=${a.toUpperCase()}&run=${b}`)).toEqual({ plan: a, run: b, parity: null })
    expect(readCutoverQuery(`?run=${b}`)).toEqual({ plan: null, run: null, parity: null })
    expect(readCutoverQuery(`?plan=../x&run=1&parity=${b}`)).toEqual({ plan: null, run: null, parity: b })
    expect(cutoverSearch({ plan: a, run: b }, '?chat=7&parity=x')).toBe(`?chat=7&plan=${a}&run=${b}`)
    expect(cutoverSearch({ plan: a }, `?plan=${b}&run=${b}`)).toBe(`?plan=${a}`)
    expect(cutoverSearch({}, `?plan=${b}`)).toBe('')
  })
})

describe('what does not fit', () => {
  test('is one line for each kind, with all its steps; one with minutes stands alone', () => {
    const lines = findingLines([
      { kind: 'window', minutes: 45 },
      { kind: 'skipped', step: null, at: 'start' },
      { kind: 'twice', step: null, at: 'end' },
      { kind: 'no_owner', step: S.close },
      { kind: 'no_undo', step: S.close },
      { kind: 'start_missed', step: S.copy, minutes: 5 },
      { kind: 'start_missed', step: S.tell, minutes: 9 },
      { kind: 'no_owner', step: S.copy },
      { kind: 'skipped', step: S.copy, at: 'start' },
      { kind: 'no_conditions', step: S.decide },
      { kind: 'no_decision', step: S.open },
    ])
    expect(lines.map((l) => [l.key.split('.').at(-1), l.steps, l.minutes])).toEqual([
      ['window', [], 45],
      ['startSkipped', [], null],
      ['endTwice', [], null],
      ['noOwner', [S.close, S.copy], null],
      ['noUndo', [S.close], null],
      ['startMissed', [S.copy], 5],
      ['startMissed', [S.tell], 9],
      ['skipped', [S.copy], null],
      ['noConditions', [S.decide], null],
      ['noDecision', [S.open], null],
    ])
    for (const l of lines) expect([l.key, inEnglish(l.key)]).toEqual([l.key, true])
  })
})

describe('a length', () => {
  test('is typed as minutes, or as hours and minutes', () => {
    expect(['90', ' 1:30 ', '0', '0:05', '168:00', '10080'].map(minutesOf)).toEqual([90, 90, 0, 5, 10_080, 10_080])
    expect(['', 'x', '1:3', '1:60', '-5', '1.5', '10081', '168:01', '1:30:00', '999999'].map(minutesOf)).toEqual(Array(10).fill(null))
  })
})

describe('the buttons of a step', () => {
  const editor = { enabled: true, mayRun: true, mine: [] as string[] }
  const decider = { ...editor, mine: [S.decide] }
  const now = (r: CutoverRun, id: string, viewer: Pick<CutoverRun, 'enabled' | 'mayRun' | 'mine'> = editor) => stepNow(r.plan.steps, stateOf(r), r.plan.steps.find((s) => s.id === id)!, viewer)
  const buttons = (r: CutoverRun, id: string, viewer?: Pick<CutoverRun, 'enabled' | 'mayRun' | 'mine'>) => now(r, id, viewer).buttons

  test('follow where it stands', () => {
    expect(now(run(), S.close)).toEqual({ place: 'now', buttons: ['start'], closed: null, ticks: false })
    const begun = run([['started', 0, S.close]])
    expect(now(begun, S.close)).toMatchObject({ place: 'now', buttons: ['done', 'problem', 'reopen'] })
    expect(buttons(run([['started', 0, S.close], ['problem', 1, S.close]]), S.close)).toEqual(['solved', 'done', 'problem'])
    expect(now(run([['started', 0, S.close], ['done', 1, S.close]]), S.close)).toMatchObject({ place: 'over', buttons: ['reopen'] })
    // what waits for it has begun: it cannot be opened again
    expect(buttons(run([['started', 0, S.close], ['done', 1, S.close], ['started', 1, S.copy]]), S.close)).toEqual([])
    expect(buttons(run([['started', 0, S.close], ['started', 1, S.copy]]), S.close)).toEqual(['done', 'problem'])
  })

  test('a step that waits for others begins only with an exception, and one behind a decision not at all', () => {
    expect(now(run(), S.copy)).toEqual({ place: 'later', buttons: ['start_anyway'], closed: { why: 'steps', steps: [S.close] }, ticks: false })
    expect(now(run(), S.open)).toEqual({ place: 'later', buttons: [], closed: { why: 'decision', steps: [S.decide] }, ticks: false })
    expect(now(run([...BEFORE, ['no_go', 101, S.decide]]), S.open).closed).toEqual({ why: 'decision', steps: [S.decide] })
    expect(now(run([...BEFORE, ['go', 101, S.decide]]), S.open)).toMatchObject({ place: 'now', buttons: ['start'] })
  })

  test('a decision is for the one it names, once everything before it is over; editors tick its conditions', () => {
    expect(now(run(), S.decide, decider)).toEqual({ place: 'later', buttons: [], closed: { why: 'steps', steps: [S.copy, S.tell] }, ticks: true })
    expect(now(run(BEFORE), S.decide)).toEqual({ place: 'now', buttons: [], closed: { why: 'conditions', missing: 2 }, ticks: true })
    expect(now(run(BEFORE), S.decide, decider)).toMatchObject({ place: 'now', buttons: ['go', 'no_go'], closed: { why: 'conditions', missing: 2 } })
    const ticked = [...BEFORE, ['ticked', 101, S.decide, { condition: 0 }], ['ticked', 101, S.decide, { condition: 1 }]] as Parameters<typeof run>[0]
    expect(now(run(ticked), S.decide, decider)).toMatchObject({ buttons: ['go', 'no_go'], closed: null })
    expect(buttons(run([...ticked!, ['no_go', 102, S.decide]]), S.decide, decider)).toEqual(['go'])
    expect(buttons(run([...ticked!, ['go', 102, S.decide]]), S.decide, decider)).toEqual(['reopen'])
    expect(buttons(run([...ticked!, ['go', 102, S.decide]]), S.decide)).toEqual([])
    expect(buttons(run([...ticked!, ['go', 102, S.decide], ['started', 103, S.open]]), S.decide, decider)).toEqual([])
  })

  test('the point of no return is not taken back', () => {
    const passed = run([...BEFORE, ['go', 101, S.decide], ['started', 102, S.open]])
    expect(buttons(passed, S.open)).toEqual(['done', 'problem'])
    expect(buttons(run([...BEFORE, ['go', 101, S.decide], ['started', 102, S.open], ['done', 103, S.open]]), S.open)).toEqual([])
  })

  test('somebody who only reads has those of the steps that name them; with the kill switch off nobody has any', () => {
    const reader = { enabled: true, mayRun: false, mine: [S.copy] }
    const r = run([['started', 0, S.close], ['done', 1, S.close]])
    expect([buttons(r, S.copy, reader), buttons(r, S.tell, reader), now(run(BEFORE), S.decide, reader).ticks]).toEqual([['start'], [], false])
    for (const id of Object.values(S)) expect([buttons(r, id, { ...decider, enabled: false }), now(r, id, { ...decider, enabled: false }).ticks]).toEqual([[], false])
  })

  test('on the way back only what was begun is undone, the last first; after the end nothing is pressed', () => {
    const back = run([...BEFORE, ['going_back', 101], ['undone', 105, S.copy]])
    expect(undoList(STEPS, stateOf(back)).map((s) => s.id)).toEqual([S.copy, S.close])
    expect([now(back, S.copy), now(back, S.close), now(back, S.tell), now(back, S.open)].map((n) => [n.place, n.buttons])).toEqual([['over', []], ['now', ['undone']], ['later', []], ['later', []]])
    const over = run([...BEFORE, ['stopped', 101]], { endedAt: run().now, outcome: 'stopped' })
    for (const id of Object.values(S)) expect(buttons(over, id, decider)).toEqual([])
  })
})

describe('the buttons of the run', () => {
  const of = (r: CutoverRun) => runNow(r, stateOf(r))
  test('going back is for editors and for whoever a decision names, until the point of no return', () => {
    expect(of(run())).toMatchObject({ mayGoBack: true, mayFinish: false, left: 5, mayStop: true, mayNote: true, passed: null })
    expect(of(run([], { mayRun: false, mine: [S.decide] }))).toMatchObject({ mayGoBack: true, mayStop: false, mayNote: false })
    expect(of(run([], { mayRun: false, mine: [S.copy] })).mayGoBack).toBe(false)
    expect(of(run([], { enabled: false }))).toMatchObject({ mayGoBack: false, mayStop: false, mayNote: false, mayFinish: false })
    const passed = of(run([...BEFORE, ['go', 101, S.decide], ['started', 102, S.open]]))
    expect([passed.mayGoBack, passed.passed?.id, passed.left]).toEqual([false, S.open, 1])
  })

  test('it is finished when every step is over, or everything is undone', () => {
    const all = run([...BEFORE, ['go', 101, S.decide], ['started', 102, S.open], ['done', 103, S.open]])
    expect(of(all)).toMatchObject({ mayFinish: true, left: 0 })
    expect(of({ ...all, mayRun: false }).mayFinish).toBe(false)
    expect(of(run([...BEFORE, ['going_back', 101], ['undone', 105, S.copy]]))).toMatchObject({ mayFinish: false, left: 1, mayGoBack: false })
    expect(of(run([...BEFORE, ['going_back', 101], ['undone', 105, S.copy], ['undone', 106, S.close]]))).toMatchObject({ mayFinish: true, left: 0 })
  })
})

describe('words', () => {
  test('the API, the shared rules and the page know the same words, and each has a sentence', () => {
    expect([rules.CUTOVER_KINDS, rules.CUTOVER_ENTRIES]).toEqual([CUTOVER_KINDS, CUTOVER_ENTRIES])
    expect([Object.keys(KIND_KEYS), Object.keys(KIND_HINT_KEYS), Object.keys(ENTRY_KEYS), Object.keys(OUTCOME_KEYS)]).toEqual([[...CUTOVER_KINDS], [...CUTOVER_KINDS], [...CUTOVER_ENTRIES], [...CUTOVER_OUTCOMES]])
    for (const key of [KIND_KEYS, KIND_HINT_KEYS, ENTRY_KEYS, OUTCOME_KEYS, STATE_KEYS].flatMap((k) => Object.values(k))) expect([key, inEnglish(key)]).toEqual([key, true])
  })

  test('two people are the same by their account, or by the name somebody typed', () => {
    expect([samePerson(EDDIE, { userId: EDDIE.userId, name: 'Renamed' }), samePerson(EDDIE, OLIVIA), samePerson(LEA, { userId: null, name: 'Lea Typed' }), samePerson(LEA, { userId: null, name: 'Other' }), samePerson(null, null), samePerson(LEA, null)]).toEqual([true, false, true, false, true, false])
    expect([placeOf(STEPS, S.close), placeOf(STEPS, S.tell)]).toEqual(['', S.copy])
  })

  test('both changed the same field: only what this person sends, and only when the other made something else of it', () => {
    const was = { version: 1, name: 'Copy', minutes: 10, waitsFor: ['a'] }
    expect(bothChanged(was, was, { name: 'Copy all' })).toBe(false)
    expect(bothChanged(was, { ...was, version: 2, minutes: 20 }, { name: 'Copy all' })).toBe(false)
    expect(bothChanged(was, { ...was, version: 2, name: 'Copy it' }, { name: 'Copy all' })).toBe(true)
    expect(bothChanged(was, { ...was, version: 2, name: 'Copy all' }, { name: 'Copy all' })).toBe(false)
    expect(bothChanged(was, { ...was, version: 2, waitsFor: [] }, { waitsFor: ['a', 'b'], after: null })).toBe(true)
  })

  test('each refusal has its own sentence; one that says somebody was faster reads the page again', () => {
    for (const reason of CUTOVER_REFUSALS) {
      const { key, stale } = cutoverProblem(failed(409, 'conflict', { reason }))
      expect([reason, key.startsWith('specs.cutover.errors.'), inEnglish(key), stale === true]).toEqual([reason, true, true, !['cutover_circle', 'cutover_has_record', 'cutover_no_steps', 'cutover_no_decider'].includes(reason)])
    }
    for (const limit of ['cutover_plans', 'cutover_steps', 'cutover_runs', 'cutover_entries']) expect([limit, inEnglish(cutoverProblem(failed(422, 'limit_reached', { limit })).key)]).toEqual([limit, true])
    expect(cutoverProblem(failed(403, 'feature_disabled', { flag: 'specs.cutover' }))).toEqual({ key: 'specs.cutover.off', stale: true })
    expect(cutoverProblem(failed(403, 'feature_disabled', { flag: 'specs.enabled' })).key).toBe('specs.project.errors.disabled')
    expect(cutoverProblem(failed(422, 'limit_reached', { limit: 'cutover_steps' })).values).toEqual({ max: CUTOVER_LIMITS.steps })
    expect(cutoverProblem(failed(409, 'version_conflict', { version: 4 }))).toEqual({ key: 'specs.cutover.errors.changed', stale: true })
    expect(cutoverProblem(failed(404, 'not_found'))).toEqual({ key: 'specs.cutover.errors.gone', stale: true })
    expect(cutoverProblem(failed(400, 'validation_failed', [{ path: 'body.owner', message: 'x' }]))).toEqual({ key: 'specs.cutover.errors.notMember' })
    expect(cutoverProblem(failed(400, 'validation_failed', [{ path: 'body.waitsFor', message: 'x' }]))).toEqual({ key: 'specs.cutover.errors.stepGone', stale: true })
    expect(cutoverProblem(failed(403, 'forbidden')).key).not.toContain('cutover')
  })
})
