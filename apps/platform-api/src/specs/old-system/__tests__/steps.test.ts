/** OLD-1: the state, the reason and the numbers of each of the seven steps, and which step goes on. */
import { describe, expect, test } from 'bun:test'
import { OLD_SPEC_DIFFERENCE_KINDS, OLD_SYSTEM_LIMITS, OLD_SYSTEM_STEPS, OldSystemStep, type CodeSortPause, type CodeSortState, type OldSpecKindCounts, type OldSpecPause, type OldSpecPlanState, type RecoveryPause, type RecoveryRunState } from '@nexgile/platform-client'
import { stepsOf } from '../facts.ts'
import { checkStep, compareStep, expertsStep, nextOf, nextOfWriting, publishStep, readStep, shownLanguages, sortStep, unavailable, writeStep, type ByHand, type CheckFacts, type CompareFacts, type LanguageCount, type ReadFacts, type SortFacts, type Steps, type WriteFacts } from '../steps.ts'
import { waitingStep } from '../waiting.ts'

const ID = '01a2273d-97a2-7000-9e62-918f72541c90'
const says = (s: { state: string; reason: string | null }) => (s.reason === null ? s.state : `${s.state}: ${s.reason}`)

const language = (name: string, lines: number, more: Partial<LanguageCount> = {}): LanguageCount => ({ language: name, files: 1, lines, programs: 0, jobs: 0, ...more })
const isRead = { state: 'read', unreadable: 0, truncated: false, unknown: [] } as const
const read = (more: Partial<ReadFacts> = {}) => readStep({ isOn: true, repositories: 1, sorted: [isRead], languages: [language('COBOL', 100, { files: 3, programs: 2 })], planned: null, ...more })

/** This many differences of one kind wait for a person; others are decided, or with an expert. */
const kinds = (open: number): OldSpecKindCounts => OLD_SPEC_DIFFERENCE_KINDS.map((kind) => ({ kind, open: kind === 'period' ? open : 0, asked: 2, decided: 3 }))

describe('read', () => {
  test('programs, jobs and lines are added up over the languages; what could not be read is a file too', () => {
    const step = read({ repositories: 2, sorted: [{ ...isRead, unknown: [{ ending: '.prg', files: 4 }, { ending: '', files: 9 }] }, { state: 'read', unreadable: 2, truncated: true, unknown: [{ ending: '.scx', files: 6 }, { ending: '.prg', files: 3 }, { ending: null, files: 2 }] }], languages: [language('COBOL', 1_200, { files: 12, programs: 10 }), language('JCL', 80, { files: 4, jobs: 3 }), language('', 5, { files: 2 })] })
    expect(says(step)).toBe('done')
    expect(step.numbers).toEqual({
      files: 20,
      programs: 10,
      jobs: 3,
      lines: 1_285,
      unreadable: 2,
      truncated: true,
      unknown: [{ ending: '.prg', files: 7 }, { ending: '.scx', files: 6 }, { ending: '', files: 9 }, { ending: null, files: 2 }],
      languages: [
        { language: 'COBOL', files: 12, lines: 1_200 },
        { language: 'JCL', files: 4, lines: 80 },
        { language: null, files: 2, lines: 5 },
      ],
      repositories: { all: 2, read: 2, failed: 0 },
    })
  })

  test('its states', () => {
    const waits = { ...isRead, state: 'waiting' } as const
    const reads = { ...isRead, state: 'reading' } as const
    const failed = { ...isRead, state: 'failed' } as const
    const none = { sorted: [], languages: [] }
    expect(says(read({ sorted: [waits], languages: [] }))).toBe('going')
    expect(says(read({ repositories: 2, sorted: [isRead, reads] }))).toBe('going')
    // one that failed is said once the others are read
    expect(says(read({ repositories: 2, sorted: [failed, waits] }))).toBe('going')
    expect(says(read({ repositories: 2, sorted: [failed, isRead] }))).toBe('needs_you: repository_failed')
    expect(says(read(none))).toBe('not_begun')
    expect(says(read({ ...none, isOn: false }))).toBe('not_begun: switched_off')
    // a repository that was added later and that nobody has read yet
    expect(says(read({ repositories: 2 }))).toBe('needs_you')
    expect(says(read({ repositories: 2, isOn: false }))).toBe('done: switched_off')
    // turned off, no repository gets its turn: nothing goes on, and nobody is asked
    expect([waits, reads, failed].map((one) => says(read({ sorted: [one], languages: [], isOn: false })))).toEqual(Array(3).fill('not_begun: switched_off'))
    expect(says(read({ repositories: 2, sorted: [isRead, waits], isOn: false }))).toBe('done: switched_off')
    expect(says(read({ isOn: false }))).toBe('done')
    expect(says(read({ languages: [] }))).toBe('done: no_code')
  })

  test('without a sorting, the plan of the recovery run says how many files there are', () => {
    const step = read({ isOn: false, sorted: [], languages: [], planned: { files: 40, repositories: 1, truncated: true } })
    expect(says(step)).toBe('done')
    expect(step.numbers).toMatchObject({ files: 40, lines: 0, languages: [], truncated: true, repositories: { all: 1, read: 1, failed: 0 } })
    // with one for each of them it counts nothing twice
    expect(read({ planned: { files: 40, repositories: 1, truncated: true } }).numbers).toMatchObject({ files: 3, truncated: false, repositories: { read: 1 } })
  })

  test('the languages with the most lines have a name, the others are one', () => {
    const many = Array.from({ length: OLD_SYSTEM_LIMITS.languages + 2 }, (_, i) => language(`L${String(i).padStart(2, '0')}`, i * 10))
    const shown = shownLanguages([language('', 7), ...many])
    expect(shown).toHaveLength(OLD_SYSTEM_LIMITS.languages + 1)
    expect(shown[0]).toEqual({ language: 'L09', files: 1, lines: 90 })
    // L00 with 0 lines, L01 with 10, and what nothing says the language of
    expect(shown.at(-1)).toEqual({ language: null, files: 3, lines: 17 })
    expect(shown.reduce((n, l) => n + l.files, 0)).toBe(many.length + 1)
    // the same lines: by name, so that the answer is the same each time
    expect(shownLanguages([language('PL/I', 5), language('Assembler', 5)]).map((l) => l.language)).toEqual(['Assembler', 'PL/I'])
    expect(shownLanguages([language('COBOL', 5)])).toEqual([{ language: 'COBOL', files: 1, lines: 5 }])
    expect(shownLanguages([])).toEqual([])
  })
})

type Sort = SortFacts['sorts'][number]
const aSort = (more: Partial<Sort> = {}): Sort => ({ id: ID, state: 'done', pause: null, pieces: 10, waiting: 0, person: 0, sorted: 10, lines: { sorted: 100, business: 61 }, ...more })
const sort = (...sorts: Sort[]) => sortStep({ isOn: true, sorts })

describe('sort', () => {
  test('the share of the business is one of lines, to a tenth of a percent, over all sortings', () => {
    expect(sort(aSort()).numbers).toEqual({ pieces: 10, sorted: 10, waiting: 0, person: 0, businessShare: 61, sortIds: [ID] })
    expect(sort(aSort({ lines: { sorted: 3, business: 1 } })).numbers!.businessShare).toBe(33.3)
    expect(sort(aSort(), aSort({ lines: { sorted: 300, business: 0 } })).numbers!.businessShare).toBe(15.3)
    expect(sort(aSort({ sorted: 0, waiting: 10, lines: { sorted: 0, business: 0 } })).numbers!.businessShare).toBeNull()
    // sorted pieces without a line of their own
    expect(sort(aSort({ sorted: 1, lines: { sorted: 0, business: 0 } })).numbers!.businessShare).toBe(0)
  })

  test('its states', () => {
    const paused = (pause: CodeSortPause) => says(sort(aSort({ state: 'paused', pause, waiting: 4, sorted: 6 })))
    const waits = (state: CodeSortState) => says(sort(aSort({ state, waiting: 10, sorted: 0 })))
    expect(says(sort())).toBe('not_begun')
    expect(says(sortStep({ isOn: false, sorts: [] }))).toBe('not_begun: switched_off')
    expect(waits('draft')).toBe('not_begun')
    expect(waits('running')).toBe('going')
    expect(waits('stopped')).toBe('needs_you: stopped')
    // new code of a push that the sorting has not looked at yet
    expect(waits('done')).toBe('going')
    // it goes on by itself the next day
    expect(paused('daily_limit')).toBe('going: daily_limit')
    for (const pause of ['budget', 'failures', 'agent_unavailable'] as const) expect(paused(pause)).toBe(`needs_you: ${pause}`)
    expect(says(sort(aSort({ person: 2, sorted: 8 })))).toBe('needs_you: pieces_to_decide')
    expect(says(sort(aSort()))).toBe('done')
    // turned off, nothing of it goes on and nobody can: it is done with what is sorted
    const off = (one: Partial<SortFacts['sorts'][number]>) => says(sortStep({ isOn: false, sorts: [aSort(one)] }))
    expect([off({ state: 'running', waiting: 4, sorted: 6 }), off({ state: 'paused', pause: 'budget', waiting: 4, sorted: 6 }), off({ state: 'paused', pause: 'daily_limit', waiting: 4, sorted: 6 }), off({ person: 2, sorted: 8 })]).toEqual(Array(4).fill('done: switched_off'))
    expect(off({ state: 'stopped', waiting: 10, sorted: 0 })).toBe('not_begun: switched_off')
    expect(off({})).toBe('done')
    // no code in it
    expect(says(sort(aSort({ state: 'draft', pieces: 0, sorted: 0, lines: { sorted: 0, business: 0 } })))).toBe('not_begun')
  })

  test('of several sortings, the one with something to do speaks, and is the first', () => {
    const other = (n: number, more: Partial<Sort>) => aSort({ id: ID.slice(0, -1) + n, ...more })
    const step = sort(aSort(), other(1, { person: 1 }), other(2, { state: 'draft', waiting: 3 }), other(3, { state: 'paused', pause: 'budget', waiting: 1 }))
    expect(says(step)).toBe('needs_you: budget')
    expect(step.numbers!.sortIds.map((id) => id.at(-1))).toEqual(['3', '2', '1', '0'])
    expect(step.numbers).toMatchObject({ pieces: 40, waiting: 4, person: 1 })
    expect(says(sort(other(1, { person: 1 }), other(2, { state: 'running', waiting: 1 })))).toBe('going')
  })
})

const STARTER = { id: ID, name: 'Olivia Owner' }
const run = (state: RecoveryRunState, more: Partial<NonNullable<WriteFacts['run']>> = {}): NonNullable<WriteFacts['run']> => ({ id: ID, state, pause: null, areas: { all: 40, done: 0, failed: 0 }, toReview: 0, startedBy: STARTER, ...more })
const NONE = { toAccept: 0, firstToAccept: null, rulesWaiting: 0 }
const write = (r: WriteFacts['run'], more: Partial<Omit<WriteFacts, 'run'>> = {}) => writeStep({ isOn: true, rules: 0, features: 0, toAccept: NONE, ...more, run: r })

describe('write', () => {
  test('its states', () => {
    expect(says(write(null))).toBe('not_begun')
    expect(says(write(null, { isOn: false }))).toBe('not_begun: switched_off')
    // somebody wrote them by hand, or they were imported
    expect(says(write(null, { rules: 12, features: 2 }))).toBe('done: without_run')
    expect(says(write(run('planning')))).toBe('not_begun: planning')
    expect(says(write(run('planned')))).toBe('not_begun: planned')
    // a run for what is left
    expect(says(write(run('planned'), { rules: 12 }))).toBe('needs_you: planned')
    expect(says(write(run('planning'), { rules: 12 }))).toBe('not_begun: planning')
    expect(says(write(run('planned', { areas: { all: 0, done: 0, failed: 0 } })))).toBe('needs_you: no_areas')
    expect(says(write(run('planned', { areas: { all: 0, done: 0, failed: 0 } }), { rules: 12 }))).toBe('done')
    expect(says(write(run('running')))).toBe('going')
    expect(says(write(run('failed')))).toBe('needs_you: plan_failed')
    expect(says(write(run('stopped')))).toBe('needs_you: stopped')
    expect(says(write(run('done')))).toBe('done')
    expect(says(write(run('paused', { pause: 'daily_limit' })))).toBe('going: daily_limit')
    for (const pause of ['person', 'budget', 'failures', 'agent_unavailable'] satisfies RecoveryPause[]) expect(says(write(run('paused', { pause })))).toBe(`needs_you: ${pause}`)
  })

  test('while it is turned off, as in an organisation that uses no AI, nobody is asked for what only an agent goes on with', () => {
    const off = (r: WriteFacts['run'], more: Partial<Omit<WriteFacts, 'run'>> = {}) => says(write(r, { ...more, isOn: false }))
    const failed = run('done', { areas: { all: 3, done: 2, failed: 1 } })
    const stuck = [run('planned'), run('failed'), run('stopped'), failed, ...(['person', 'budget', 'failures', 'agent_unavailable', 'daily_limit'] as const).map((pause) => run('paused', { pause }))]
    expect(new Set(stuck.map((r) => off(r, { rules: 4 })))).toEqual(new Set(['done: switched_off']))
    expect(new Set(stuck.map((r) => off(r)))).toEqual(new Set(['not_begun: switched_off']))
    // what a person does stays theirs
    expect(off(run('stopped', { toReview: 2 }), { rules: 4 })).toBe('needs_you: documents_to_review')
    expect(off(run('done'), { rules: 4, toAccept: { ...NONE, toAccept: 1 } })).toBe('needs_you: texts_to_accept')
    expect(off(run('done'), { rules: 4 })).toBe('done')
  })

  test('40 areas of which 3 failed: the documents to look at come first, then the areas', () => {
    const areas = { all: 40, done: 37, failed: 3 }
    const step = write(run('done', { areas, toReview: 74 }), { rules: 210, features: 30 })
    expect(says(step)).toBe('needs_you: documents_to_review')
    expect(step.numbers).toEqual({ rules: 210, features: 30, runId: ID, areas, toReview: 74, toReviewBy: STARTER, ...NONE })
    // named only while there is something that they alone can create
    expect(write(run('done', { areas })).numbers?.toReviewBy).toBeNull()
    expect(says(write(run('done', { areas })))).toBe('needs_you: areas_failed')
    expect(says(write(run('stopped', { areas, toReview: 2 })))).toBe('needs_you: documents_to_review')
  })

  test('a created document whose text nobody accepted waits for somebody: before the areas that failed, after what nobody created yet', () => {
    const toAccept = { toAccept: 2, firstToAccept: { kind: 'feature' as const, name: 'reminders' }, rulesWaiting: 7 }
    const step = write(run('done'), { toAccept })
    expect(says(step)).toBe('needs_you: texts_to_accept')
    expect(step.numbers).toMatchObject({ rules: 0, ...toAccept })
    const areas = { all: 40, done: 37, failed: 3 }
    expect(says(write(run('done', { areas }), { toAccept }))).toBe('needs_you: texts_to_accept')
    expect(says(write(run('stopped'), { toAccept }))).toBe('needs_you: texts_to_accept')
    expect(says(write(run('done', { toReview: 1 }), { toAccept }))).toBe('needs_you: documents_to_review')
    // while the run goes on it says so
    expect(says(write(run('running'), { toAccept }))).toBe('going')
  })
})

type Rules = NonNullable<CheckFacts['rules']>
const NO_LOOKS: CheckFacts['looks'] = { looked: 0, running: 0, same: 0, different: 0, onlyDocument: 0, onlyCode: 0 }
const checkOf = (rules: Partial<Rules>, more: Partial<CheckFacts> = {}) =>
  checkStep({ isOn: true, rules: { withCode: 0, agree: 0, again: 0, toAccept: 0, toAcceptIn: [], person: 0, personIn: [], decided: 0, hidden: 0, left: 0, noCode: 0, reworded: 0, rewordedFirst: [], ...rules }, run: null, isWriting: false, features: 1, looks: NO_LOOKS, ...more })

describe('check, compare, experts, publish', () => {
  const none = NO_LOOKS
  const check = (features: number, more: Partial<CheckFacts['looks']> = {}, isOn = true) => checkStep({ isOn, rules: null, run: null, isWriting: false, features, looks: { ...none, ...more } })
  test('check without the rules beside their code: a second look at every feature with rules', () => {
    expect(says(check(0))).toBe('not_begun')
    expect(says(check(3))).toBe('not_begun')
    expect(says(check(3, {}, false))).toBe('not_begun: switched_off')
    expect(says(check(3, { running: 1 }))).toBe('going')
    expect(says(check(3, { looked: 3, running: 1 }))).toBe('going')
    expect(says(check(3, { looked: 2 }))).toBe('needs_you: features_left')
    expect([says(check(3, { looked: 2 }, false)), says(check(3, { looked: 3 }, false))]).toEqual(['done: switched_off', 'done'])
    const step = check(3, { looked: 3, same: 20, different: 2, onlyDocument: 1, onlyCode: 4 })
    expect(says(step)).toBe('done')
    expect(step.numbers).toEqual({ rules: null, runId: null, features: 3, looked: 3, same: 20, different: 2, onlyDocument: 1, onlyCode: 4 })
  })

  test('check: each rule beside its code (OLD-3)', () => {
    const of = (rules: Partial<Rules>, more: Partial<CheckFacts> = {}) => says(checkOf(rules, more))
    const read = { withCode: 10, agree: 9, again: 2, decided: 1 }
    expect(of({ withCode: 10, left: 10 })).toBe('not_begun')
    expect(of({ withCode: 10, agree: 6, left: 4 })).toBe('needs_you: rules_left')
    expect(of({ withCode: 10, agree: 6, person: 1, left: 3 })).toBe('needs_you: rules_to_decide')
    expect(of(read)).toBe('done')
    // code that agents may not read holds nobody up
    expect(of({ withCode: 10, agree: 8, hidden: 2 })).toBe('done')
    // new words that wait do: what the code does not do still stands in the document. After what somebody has to say, before what is left
    const waiting = { withCode: 10, agree: 7, toAccept: 3 }
    expect(of(waiting)).toBe('needs_you: words_to_accept')
    expect(of({ ...waiting, agree: 5, person: 2 })).toBe('needs_you: rules_to_decide')
    expect(of({ ...waiting, agree: 5, left: 2 })).toBe('needs_you: words_to_accept')
    expect(of(waiting, { isWriting: true })).toBe('going')
    expect(of(waiting, { run: { id: ID, state: 'running', pause: null } })).toBe('going')
    expect(of(waiting, { run: { id: ID, state: 'stopped', pause: null } })).toBe('needs_you: words_to_accept')
    // the run that writes checks, too
    expect(of({}, { isWriting: true })).toBe('going')
    expect(of(read, { isWriting: true })).toBe('going')
    const by = (state: RecoveryRunState, pause: RecoveryPause | null = null): Partial<CheckFacts> => ({ run: { id: ID, state, pause } })
    expect(of(read, by('running'))).toBe('going')
    expect(of({ withCode: 10, left: 10 }, by('planned'))).toBe('not_begun: planned')
    expect(of({ withCode: 10, agree: 6, left: 4 }, by('planned'))).toBe('needs_you: planned')
    expect(of(read, by('paused', 'daily_limit'))).toBe('going: daily_limit')
    for (const pause of ['person', 'budget', 'failures', 'agent_unavailable'] as const) expect(of({ withCode: 10, person: 1, left: 9 }, by('paused', pause))).toBe(`needs_you: ${pause}`)
    expect(of({ withCode: 10, agree: 4, person: 2, left: 4 }, by('stopped'))).toBe('needs_you: stopped')
    // nothing was left when it was stopped, or somebody checked the rest since
    expect(of({ withCode: 10, agree: 8, person: 2 }, by('stopped'))).toBe('needs_you: rules_to_decide')
    expect(of(read, by('stopped'))).toBe('done')
    expect(of(read, by('done'))).toBe('done')
    expect(checkOf(read, by('done')).numbers).toMatchObject({ runId: ID, rules: { ...read, person: 0, personIn: [] } })
  })

  test('check: rules without a line of code have the second look', () => {
    expect(says(checkOf({}))).toBe('not_begun')
    expect(says(checkOf({}, { isOn: false }))).toBe('not_begun: switched_off')
    expect(says(checkOf({}, { features: 3, looks: { ...none, looked: 2 } }))).toBe('needs_you: features_left')
    expect(says(checkOf({}, { features: 3, looks: { ...none, looked: 3 } }))).toBe('done')
    // with lines of code nobody has to look twice
    expect(says(checkOf({ withCode: 2, agree: 2 }, { features: 3, looks: { ...none, looked: 1 } }))).toBe('done')
  })

  test('compare: with the old handbook', () => {
    const plan = (state: OldSpecPlanState, pause: OldSpecPause | null = null, open = 0): CompareFacts['plan'] => ({ id: ID, name: 'Handbook', state, pause, files: 9, compared: 4, rules: { all: 30, looked: 20, left: 0 }, kinds: kinds(open), same: 7 })
    const compare = (p: CompareFacts['plan'], isOn = true) => says(compareStep({ isOn, plan: p }))
    expect(compare(null)).toBe('not_begun: no_handbook')
    expect(compare(null, false)).toBe('not_begun: switched_off')
    expect(compare(plan('draft'))).toBe('not_begun')
    expect(compare(plan('draft'), false)).toBe('not_begun: switched_off')
    expect(compare(plan('running'))).toBe('going')
    expect(compare(plan('stopped'))).toBe('needs_you: stopped')
    expect(compare(plan('done'))).toBe('done')
    expect(compare(plan('paused', 'daily_limit'))).toBe('going: daily_limit')
    for (const pause of ['points', 'budget', 'failures', 'agent_unavailable'] as const) expect(compare(plan('paused', pause))).toBe(`needs_you: ${pause}`)
    expect(compareStep({ isOn: true, plan: plan('done') }).numbers).toEqual({ planId: ID, name: 'Handbook', files: 9, compared: 4, rules: { all: 30, looked: 20, left: 0 }, kinds: kinds(0), same: 7 })
    // rules that are newer than the comparison come before what people decide; while it goes on, or was stopped, they are its own business
    const newer = (state: OldSpecPlanState, open: number, left = 3) => compare({ ...plan(state, null, open)!, rules: { all: 30, looked: 27, left } })
    expect([newer('done', 0), newer('done', 1), newer('running', 0), newer('stopped', 0), newer('draft', 0)]).toEqual(['needs_you: rules_left', 'needs_you: rules_left', 'going', 'needs_you: stopped', 'not_begun'])
    expect(newer('done', 0, 0)).toBe('done')
    // one that nobody decided is enough; those that experts are asked about, or that are decided, are nobody's work
    expect(compare(plan('done', null, 1))).toBe('needs_you: differences_to_decide')
    expect(compare(plan('running', null, 1))).toBe('going')
    // turned off: what only an agent goes on with is nobody's, and what was found is still decided
    expect([compare(plan('stopped'), false), compare(plan('paused', 'budget'), false), compare(plan('paused', 'daily_limit'), false)]).toEqual(Array(3).fill('done: switched_off'))
    expect(compare({ ...plan('stopped')!, compared: 0 }, false)).toBe('not_begun: switched_off')
    expect(compare(plan('stopped', null, 1), false)).toBe('needs_you: differences_to_decide')
    expect(compare({ ...plan('done', null, 1)!, rules: { all: 30, looked: 27, left: 3 } }, false)).toBe('needs_you: differences_to_decide')
    expect(compareStep({ isOn: true, plan: null }).numbers).toEqual({ planId: null, name: null, files: 0, compared: 0, rules: null, kinds: [], same: 0 })
  })

  test('experts: what they answered', () => {
    const experts = (asked: number, confirmed: number, waiting: number, toRead: number, isOn = true) => says(expertsStep({ isOn, asked, confirmed, waiting, toRead, sample: null }))
    expect(experts(0, 0, 0, 0)).toBe('not_begun')
    expect(experts(0, 0, 0, 0, false)).toBe('not_begun: switched_off')
    expect(experts(9, 5, 4, 0)).toBe('going')
    expect(experts(9, 5, 3, 1)).toBe('needs_you: answers_to_read')
    expect(experts(9, 9, 0, 0)).toBe('done')
  })

  test('experts: while a sample is graded it goes on, and its figure says whether that is enough (OLD-5)', () => {
    const sample = { id: ID, number: 1, createdAt: '2026-12-28T10:00:00.000Z', state: 'open' as const, goal: { share: 0.97, within: 0.03 }, size: 160, graded: 0, figure: null as { share: number; from: number; to: number } | null }
    const experts = (of: Partial<Omit<typeof sample, 'state'>> & { state: 'open' | 'enough' | 'all' | 'ended' }, asked = 0, toRead = 0) => says(expertsStep({ isOn: true, asked, confirmed: 0, waiting: 0, toRead, sample: { ...sample, ...of } }))
    expect(experts({ state: 'open' })).toBe('going')
    expect(experts({ state: 'open', graded: 30, figure: { share: 0.5, from: 0.3, to: 0.7 } }, 30, 4)).toBe('going')
    expect(experts({ state: 'enough', graded: 160, figure: { share: 0.98, from: 0.95, to: 0.99 } }, 160)).toBe('done')
    // the range still reaches the goal, or not any more
    expect(experts({ state: 'enough', graded: 160, figure: { share: 0.95, from: 0.92, to: 0.97 } }, 160)).toBe('done')
    expect(experts({ state: 'enough', graded: 160, figure: { share: 0.9, from: 0.86, to: 0.94 } }, 160, 9)).toBe('needs_you: below_goal')
    expect(experts({ state: 'enough', graded: 160, figure: { share: 0.98, from: 0.95, to: 0.99 } }, 160, 2)).toBe('needs_you: answers_to_read')
    // every answer was about words that a rule had before: no check came of one
    expect(experts({ state: 'all', graded: 3, figure: { share: 1, from: 1, to: 1 } })).toBe('done')
    // a person ended it: what was asked before counts, as without one
    expect(experts({ state: 'ended', graded: 30, figure: { share: 0.5, from: 0.3, to: 0.7 } })).toBe('not_begun')
    expect(experts({ state: 'ended', graded: 30, figure: { share: 0.5, from: 0.3, to: 0.7 } }, 30)).toBe('done')
  })

  test('publish: not yet, being made, and what was published last', () => {
    const newest = { number: 2, at: '2026-12-28T10:00:00.000Z', rules: 8_420, confirmed: 148 }
    expect(publishStep({ isOn: true, isMaking: false, newest: null })).toEqual({ step: 'publish', state: 'not_begun', reason: null, numbers: { newest: null } })
    expect(publishStep({ isOn: false, isMaking: false, newest: null })).toEqual({ step: 'publish', state: 'not_begun', reason: 'switched_off', numbers: { newest: null } })
    expect(publishStep({ isOn: true, isMaking: true, newest })).toEqual({ step: 'publish', state: 'going', reason: null, numbers: { newest } })
    // what is published stays, also while the switch is off
    expect(publishStep({ isOn: false, isMaking: false, newest })).toEqual({ step: 'publish', state: 'done', reason: null, numbers: { newest } })
  })
})

// ---- the step to go on with ----

const ON = { sort: true, write: true, check: true, compare: true }
const HANDBOOK: NonNullable<CompareFacts['plan']> = { id: ID, name: 'Handbook', state: 'draft', pause: null, files: 1, compared: 0, rules: null, kinds: kinds(0), same: 0 }
const steps = (more: Partial<Steps> = {}): Steps => ({
  read: read(),
  sort: sort(aSort()),
  write: write(run('done'), { rules: 5, features: 1 }),
  check: checkOf({ withCode: 5, agree: 5 }),
  compare: compareStep({ isOn: true, plan: null }),
  experts: expertsStep({ isOn: true, asked: 0, confirmed: 0, waiting: 0, toRead: 0, sample: null }),
  publish: publishStep({ isOn: true, isMaking: false, newest: null }),
  ...more,
})
const next = (more: Partial<Steps> = {}, on = ON, byHand?: ByHand) => {
  const n = nextOf(steps(more), on, byHand)
  return n && `${n.step} ${n.action}${n.mayStartItself ? ' by itself' : ''}`
}

describe('what is next', () => {
  const nothingRead = { read: read({ sorted: [], languages: [] }), sort: sort(), write: write(null) }
  const draft = sort(aSort({ state: 'draft', waiting: 10, sorted: 0 }))

  test('one after the other, and nothing while one works', () => {
    expect(next(nothingRead)).toBe('sort plan by itself')
    expect(next({ ...nothingRead, read: read({ sorted: [{ ...isRead, state: 'reading' }] }), sort: draft })).toBeNull()
    expect(next({ sort: draft, write: write(null) })).toBe('sort start by itself')
    expect(next({ sort: sort(aSort({ state: 'running', waiting: 3 })), write: write(run('planned')) })).toBeNull()
    // the pieces that wait for a person hold nobody up
    expect(next({ sort: sort(aSort({ person: 2 })), write: write(run('planned')) })).toBe('write start by itself')
    expect(next({ write: write(null) })).toBe('write plan by itself')
    for (const state of ['planning', 'running'] as const) expect(next({ write: write(run(state)), check: checkOf({ withCode: 5, left: 5 }) })).toBeNull()
    // the documents are created by people
    expect(next({ write: write(run('done', { toReview: 4 }), { rules: 5 }), compare: compareStep({ isOn: true, plan: HANDBOOK }) })).toBeNull()
    // and their text is accepted by people: until then its rules are not there to compare
    expect(next({ write: write(run('done'), { rules: 5, toAccept: { toAccept: 1, firstToAccept: { kind: 'feature', name: 'one' }, rulesWaiting: 1 } }), compare: compareStep({ isOn: true, plan: HANDBOOK }) })).toBeNull()
    // the same for new words of a rule that is wrong; the rules that nobody checked yet do not wait for them
    expect(next({ check: checkOf({ withCode: 5, agree: 4, toAccept: 1 }), compare: compareStep({ isOn: true, plan: HANDBOOK }) })).toBeNull()
    expect(next({ check: checkOf({ withCode: 5, agree: 2, toAccept: 1, left: 2 }), compare: compareStep({ isOn: true, plan: HANDBOOK }) })).toBe('check plan by itself')
    expect(next()).toBeNull()
    expect(next({ compare: compareStep({ isOn: true, plan: HANDBOOK }) })).toBe('compare start by itself')
    // nothing to compare without a rule
    expect(next({ write: write(run('done')), compare: compareStep({ isOn: true, plan: HANDBOOK }) })).toBeNull()
    expect(next({ compare: compareStep({ isOn: true, plan: { ...HANDBOOK, state: 'done' } }) })).toBeNull()
    // rules were written since: they are looked for too, but not after somebody stopped it
    const newer = (state: OldSpecPlanState) => next({ compare: compareStep({ isOn: true, plan: { ...HANDBOOK, state, rules: { all: 9, looked: 7, left: 2 } } }) })
    expect([newer('done'), newer('stopped'), newer('running')]).toEqual(['compare start by itself', 'compare start', null])
  })

  test('a repository that was added is read, also when a sorting is there', () => {
    expect(next({ read: read({ repositories: 2 }) })).toBe('sort plan by itself')
    // not one that could not be read: it is tried again on its own page
    expect(next({ read: read({ repositories: 2, sorted: [isRead, { ...isRead, state: 'failed' }] }) })).toBeNull()
  })

  test('what somebody stopped, or what failed, begins again only by a person; more money is enough for a pause', () => {
    const sorted = (state: CodeSortState, pause: CodeSortPause | null) => next({ sort: sort(aSort({ state, pause, waiting: 3 })) })
    expect(sorted('stopped', null)).toBe('sort start')
    expect(sorted('paused', 'failures')).toBe('sort start')
    expect(sorted('paused', 'agent_unavailable')).toBe('sort start')
    expect(sorted('paused', 'budget')).toBe('sort start by itself')
    expect(sorted('paused', 'daily_limit')).toBeNull()
    const written = (state: RecoveryRunState, pause: RecoveryPause | null = null) => next({ write: write(run(state, { pause })) })
    expect(written('paused', 'person')).toBe('write continue')
    expect(written('paused', 'failures')).toBe('write continue')
    expect(written('paused', 'budget')).toBe('write continue by itself')
    expect(written('paused', 'daily_limit')).toBeNull()
    expect(written('stopped')).toBe('write plan')
    expect(written('failed')).toBe('write plan')
    const compared = (state: OldSpecPlanState, pause: OldSpecPause | null = null) => next({ compare: compareStep({ isOn: true, plan: { ...HANDBOOK, state, pause } }) })
    expect(compared('stopped')).toBe('compare start')
    expect(compared('paused', 'budget')).toBe('compare start by itself')
    // the points of the project are decided first
    expect(compared('paused', 'points')).toBeNull()
  })

  test('QAL-1: a run that a person planned by hand starts and goes on by a person, and holds the steps after it', () => {
    const hand = (write: boolean, check: boolean, more: Partial<Steps>) => next({ compare: compareStep({ isOn: true, plan: HANDBOOK }), ...more }, ON, { write, check })
    expect(hand(true, false, { write: write(run('planned'), { rules: 5 }) })).toBe('write start')
    expect(hand(true, false, { write: write(run('paused', { pause: 'budget' }), { rules: 5 }) })).toBe('write continue')
    const planned = checkOf({ withCode: 5, left: 5 }, { run: { id: ID, state: 'planned', pause: null } })
    expect(hand(false, true, { check: planned })).toBe('check start')
    // the one says nothing about the other, and a run that is over holds nobody up
    expect(hand(false, true, { write: write(run('planned'), { rules: 5 }) })).toBe('write start by itself')
    expect(hand(true, false, { check: planned })).toBe('check start by itself')
    expect(hand(true, true, {})).toBe('compare start by itself')
  })

  test('a step that is switched off is passed over; one that cannot be read holds everything', () => {
    expect(next(nothingRead, { ...ON, sort: false })).toBe('write plan by itself')
    expect(next(nothingRead, { sort: false, write: false, check: false, compare: false })).toBeNull()
    expect(next({ write: write(run('planned')) }, { ...ON, write: false })).toBeNull()
    for (const step of ['read', 'sort', 'write', 'compare'] as const) expect(next({ write: write(run('planned')), [step]: unavailable(step) })).toBeNull()
    for (const step of ['check', 'experts'] as const) expect(next({ write: write(run('planned')), [step]: unavailable(step) })).toBe('write start by itself')
    const compare = compareStep({ isOn: true, plan: HANDBOOK })
    expect(next({ check: unavailable('check'), compare })).toBeNull()
    expect(next({ check: unavailable('check'), compare }, { ...ON, check: false })).toBe('compare start by itself')
  })

  test('the rules are checked before they are compared (OLD-3)', () => {
    const compare = compareStep({ isOn: true, plan: HANDBOOK })
    const checked = (rules: Partial<Rules>, more: Partial<CheckFacts> = {}, on = ON) => next({ check: checkOf(rules, more), compare }, on)
    const by = (state: RecoveryRunState, pause: RecoveryPause | null = null): Partial<CheckFacts> => ({ run: { id: ID, state, pause } })
    expect(checked({ withCode: 5, left: 5 })).toBe('check plan by itself')
    expect(checked({ withCode: 5, agree: 3, left: 2 })).toBe('check plan by itself')
    expect(checked({ withCode: 5, left: 5 }, {}, { ...ON, check: false })).toBe('compare start by itself')
    expect(checked({ withCode: 5, left: 5 }, by('planned'))).toBe('check start by itself')
    expect(checked({ withCode: 5, left: 5 }, by('running'))).toBeNull()
    expect(checked({ withCode: 5, left: 5 }, { isWriting: true })).toBeNull()
    expect(checked({ withCode: 5, left: 5 }, by('paused', 'daily_limit'))).toBeNull()
    expect(checked({ withCode: 5, left: 5 }, by('paused', 'budget'))).toBe('check continue by itself')
    expect(checked({ withCode: 5, left: 5 }, by('paused', 'person'))).toBe('check continue')
    // a run that was stopped is over: a person begins another one
    expect(checked({ withCode: 5, left: 5 }, by('stopped'))).toBe('check plan')
    // the rules that wait for a person hold nobody up, and what is left is checked meanwhile
    expect(checked({ withCode: 5, agree: 3, person: 1, left: 1 })).toBe('check plan by itself')
    expect(checked({ withCode: 5, agree: 4, person: 1 })).toBe('compare start by itself')
    expect(checked({ withCode: 5, agree: 5 }, by('done'))).toBe('compare start by itself')
    // rules without a line of code cannot be checked so
    expect(checked({})).toBe('compare start by itself')
    // the documents of the run are created and accepted first
    expect(next({ write: write(run('done', { toReview: 4 }), { rules: 5 }), check: checkOf({ withCode: 5, left: 5 }) })).toBeNull()
    expect(next({ write: write(run('planned'), { rules: 5 }), check: checkOf({ withCode: 5, left: 5 }) })).toBe('write start by itself')
  })
})

describe('the step that waits on the home of the project (SHL-3)', () => {
  const OTHER = '01a2273d-97a2-7000-9e62-918f72541c91'
  const waits = (more: Partial<Steps> = {}, { goesOn = false, userId = ID } = {}) => {
    const all = steps(more)
    return waitingStep({ steps: all, next: nextOf(all, ON) }, { goesOn }, userId)
  }
  const published = publishStep({ isOn: true, isMaking: false, newest: { number: 1, at: '2026-12-28T10:00:00.000Z', rules: 5, confirmed: 0 } })
  const compare = compareStep({ isOn: true, plan: HANDBOOK })

  test('the next step, by the name that the page gives it', () => {
    expect(waits({ read: read({ sorted: [], languages: [] }), sort: sort(), write: write(null) })).toBe('read')
    expect(waits({ sort: sort(aSort({ state: 'draft', waiting: 10, sorted: 0 })), write: write(null) })).toBe('sort')
    expect(waits({ write: write(null) })).toBe('write')
    expect(waits({ check: checkOf({ withCode: 5, left: 5 }) })).toBe('check')
    expect(waits({ compare })).toBe('compare')
    // rules that nobody published; a handbook and experts are for those who want them
    expect(waits()).toBe('publish')
  })

  test('what waits for a person, before what nobody published', () => {
    expect(waits({ write: write(run('done'), { rules: 5, toAccept: { toAccept: 2, firstToAccept: { kind: 'feature', name: 'reminders' }, rulesWaiting: 1 } }) })).toBe('write')
    expect(waits({ check: checkOf({ withCode: 5, agree: 4, person: 1 }) })).toBe('check')
    expect(waits({ check: checkOf({ withCode: 5, agree: 4, toAccept: 1 }) })).toBe('check')
    expect(waits({ compare: compareStep({ isOn: true, plan: { ...HANDBOOK, state: 'done', kinds: kinds(2) } }), publish: published })).toBe('compare')
  })

  test('QAL-2: experts who answer are people and take days: what waits at another step waits meanwhile, and nobody is told of the experts themselves', () => {
    const decide = compareStep({ isOn: true, plan: { ...HANDBOOK, state: 'done', kinds: kinds(2) } })
    const experts = expertsStep({ isOn: true, asked: 5, confirmed: 0, waiting: 5, toRead: 0, sample: null })
    expect(experts.state).toBe('going')
    expect(waits({ compare: decide, experts, publish: published })).toBe('compare')
    expect(waits({ experts, publish: published })).toBeNull()
    // an agent that works is another thing: its step may bring what waits
    expect(waits({ compare: decide, experts, publish: publishStep({ isOn: true, isMaking: true, newest: null }) })).toBeNull()
  })

  test('the documents of a run are created by whom it worked for: nobody else is told', () => {
    const toReview = { write: write(run('done', { toReview: 4 }), { rules: 5 }) }
    expect(waits(toReview)).toBe('write')
    expect(waits(toReview, { userId: OTHER })).toBeNull()
  })

  test('nothing while an agent works, when it goes on by itself, and once the rules are published', () => {
    expect(waits({ write: write(run('running'), { rules: 5 }) })).toBeNull()
    expect(waits({ write: write(run('planning'), { rules: 5 }) })).toBeNull()
    expect(waits({ sort: sort(aSort({ state: 'paused', pause: 'daily_limit', waiting: 3 })) })).toBeNull()
    expect(waits({ publish: publishStep({ isOn: true, isMaking: true, newest: null }) })).toBeNull()
    expect(waits({ publish: published })).toBeNull()
    // it goes on with a comparison by itself, and not with a run that somebody paused
    expect(waits({ compare }, { goesOn: true })).toBeNull()
    expect(waits({ write: write(run('paused', { pause: 'person' })) }, { goesOn: true })).toBe('write')
  })

  test('asked only for what is next, the sorting and the writing answer before the steps after them are read', () => {
    const first = (more: Partial<Steps>, on = ON) => nextOfWriting(steps(more), on)
    const answered: Array<[Partial<Steps>, string]> = [
      [{ read: read({ sorted: [], languages: [] }), sort: sort(), write: write(null) }, 'read'],
      [{ sort: sort(aSort({ state: 'draft', waiting: 10, sorted: 0 })), write: write(null) }, 'sort'],
      [{ write: write(null) }, 'write'],
      [{ write: write(run('paused', { pause: 'person' })) }, 'write'],
    ]
    for (const [more, step] of answered) {
      const next = first(more)
      if (next === null || next === 'later') throw new Error(`${step}: the writing should say what is next, not ${next}`)
      for (const goesOn of [false, true]) expect([step, goesOn, waitingStep({ steps: null, next }, { goesOn }, ID)]).toEqual([step, goesOn, waits(more, { goesOn })])
      expect(waitingStep({ steps: null, next }, { goesOn: false }, ID)).toBe(step as never)
    }
    // the steps after them decide, or a person does: then all of them are read
    expect(first({})).toBe('later')
    expect(first({ write: write(null) }, { ...ON, write: false })).toBe('later')
    expect(first({ write: write(run('running')) })).toBeNull()
    for (const step of ['read', 'sort', 'write'] as const) expect(first({ write: write(null), [step]: unavailable(step) })).toBeNull()
  })

  test('nothing without a rule or where it is switched off, and nothing is guessed when a step cannot be read', () => {
    expect(waits({ write: write(run('done')) })).toBeNull()
    expect(waits({ publish: publishStep({ isOn: false, isMaking: false, newest: null }) })).toBeNull()
    for (const step of OLD_SYSTEM_STEPS) expect(waits({ write: write(run('planned')), [step]: unavailable(step) })).toBeNull()
  })
})

test('the seven steps have the shape of the answer, also when none can be read', () => {
  const shown = stepsOf(steps())
  expect(shown.map((s) => s.step)).toEqual([...OLD_SYSTEM_STEPS])
  const none = OLD_SYSTEM_STEPS.map((s) => unavailable(s))
  for (const step of [...shown, ...none]) expect(OldSystemStep.parse(step)).toEqual(step as OldSystemStep)
})
