/** OLD-1: the words, numbers and address of "What the old system does". */
import { describe, expect, test } from 'bun:test'
import { OLD_SYSTEM_REASONS, OLD_SYSTEM_STATES, PlatformApiError, type OldSystemStep } from '@nexgile/platform-client'
import { formatDate, formatList } from '../../../format'
import { en } from '../../__tests__/fixtures'
import {
  autoFault, cardOf, nameFault, numberOfPieces, oldSystemProblem, oldSystemSearch, PIECE_FILTERS, pieceFilterSearch, pieceQuery, readOldSystemQuery, readPieceFilter, reasonWords, repositoryChoices, repositoryErrorKey,
  sizeOf, sortWords, standsAt, stateKey, STEP_KEYS, stepInFocus, whatKey, type Translate,
} from '../model'
import { AT, checked, kinds, OLIVIA, sort, step, steps, STEPS, system, SYSTEM, uid } from './fixtures'

const t: Translate = (key, values) => en(key, values)
const card = (s: OldSystemStep) => {
  const { main, line } = cardOf(s, t)
  return `${main} ${line}`
}

describe('the address', () => {
  test('keeps the system and the step, and nothing that is neither', () => {
    expect(readOldSystemQuery('')).toEqual({ system: null, step: null })
    expect(readOldSystemQuery(`?system=${SYSTEM.toUpperCase()}&step=write`)).toEqual({ system: SYSTEM, step: 'write' })
    expect(readOldSystemQuery("?system=1'or'1&step=Write")).toEqual({ system: null, step: null })
    expect(readOldSystemQuery('?step=')).toEqual({ system: null, step: null })
  })
  test('another step or system takes what a step kept for itself with it, and leaves what is not the page’s', () => {
    expect(oldSystemSearch({ system: SYSTEM, step: 'sort' }, '?step=write&show=failed&repository=r&owner=o&chat=c1&sheet=item:X-1')).toBe(`?step=sort&chat=c1&system=${SYSTEM}`)
    expect(oldSystemSearch({ system: null, step: 'write' }, '?step=check&rules=all')).toBe('?step=write')
    expect(oldSystemSearch({ system: null, step: null }, '?step=sort&pieces=person')).toBe('')
  })
  test('the list of pieces has its filter there', () => {
    for (const filter of PIECE_FILTERS) expect(readPieceFilter(pieceFilterSearch(filter, '?step=sort'))).toBe(filter)
    expect(pieceFilterSearch('all', '?step=sort&pieces=person')).toBe('?step=sort')
    expect(pieceFilterSearch('all', '')).toBe('')
    expect(readPieceFilter('?pieces=everything')).toBe('all')
    expect(PIECE_FILTERS.map(pieceQuery)).toEqual([{}, { kind: 'business' }, { kind: 'technical' }, { kind: 'mixed' }, { state: 'person' }, { state: 'waiting' }])
  })
})

describe('the cards', () => {
  test('of a system that is far have the numbers of its steps', () => {
    expect(STEPS.map(card)).toEqual([
      '2,140 programs and jobs',
      '61% is business, the rest is technical',
      '8,420 rules in plain words',
      '8,102 in line with the code, 318 written again',
      '266 differ from the handbook',
      '148 of 400 asked rules are confirmed',
      'not yet pages, Excel, PDF, JSON',
    ])
  })
  test('of a system that nobody has started say what each step will bring, and never a zero that looks like a result', () => {
    const fresh = steps(
      step('read', 'going', { files: 0, programs: 0, jobs: 0, lines: 0, languages: [], repositories: { all: 1, read: 0, failed: 0 } }),
      step('sort', 'not_begun', { pieces: 0, sorted: 0, businessShare: null, sortIds: [] }),
      step('write', 'not_begun', { rules: 0, features: 0, runId: null, areas: { all: 0, done: 0, failed: 0 } }),
      step('check', 'not_begun', { rules: null, runId: null, features: 0, looked: 0, same: 0, different: 0, onlyDocument: 0, onlyCode: 0 }),
      step('compare', 'not_begun', { planId: null, name: null, files: 0, compared: 0, rules: null, kinds: [], same: 0 }, 'no_handbook'),
      step('experts', 'not_begun', { asked: 0, confirmed: 0, waiting: 0, toRead: 0 }),
    )
    expect(fresh.map(card)).toEqual(['not yet programs and jobs', 'not yet business or technical', 'not yet rules in plain words', 'not yet a second look at the code', 'not yet No handbook given', 'not yet confirm the rules', 'not yet pages, Excel, PDF, JSON'])
  })
  test('count files where the code has no programs, and one of something as one', () => {
    expect(card(step('read', 'done', { programs: 0, jobs: 0, files: 40 }))).toBe('40 files of code')
    expect(card(step('read', 'done', { programs: 0, jobs: 0, files: 1 }))).toBe('1 file of code')
    expect(card(step('read', 'done', { programs: 0, jobs: 1 }))).toBe('1 program or job')
    // read, and there was none: that is a result
    expect(card(step('read', 'done', { programs: 0, jobs: 0, files: 0 }, 'no_code'))).toBe('0 files of code')
    expect(card(step('check', 'done', { rules: null, same: 1, different: 0, onlyDocument: 0, onlyCode: 0 }))).toBe('1 rule agrees with the code')
    expect(card(step('check', 'done', { rules: null, same: 9, different: 1, onlyDocument: 0, onlyCode: 0 }))).toBe('9 in line with the code, 1 is not')
    expect(card(step('compare', 'done', { kinds: kinds({ period: 1 }) }))).toBe('1 differs from the handbook')
    // compared, and nothing differs
    expect(card(step('compare', 'done', { kinds: kinds() }))).toBe('0 differ from the handbook')
    expect(card(step('compare', 'not_begun', { kinds: kinds(), compared: 0 }))).toBe('not yet with the old handbook')
    expect(card(step('compare', 'not_begun', { kinds: [], compared: 0 }))).toBe('not yet with the old handbook')
    // the number is the sum of the bars; what is with an expert or decided is said beside it
    expect(card(step('compare', 'needs_you', { kinds: kinds({ value: [104, 3, 7], only_code: [71, 0, 2] }) }))).toBe('175 differ from the handbook, 12 settled')
    expect(card(step('compare', 'done', { kinds: kinds({ value: [0, 0, 9] }) }))).toBe('0 differ from the handbook, 9 settled')
    // one file of many is compared, and it has differences: that is a number already
    expect(card(step('compare', 'going', { compared: 0, kinds: kinds({ value: 2 }) }))).toBe('2 differ from the handbook')
  })
  test('of the check have the rules that were read beside their code, before the second look', () => {
    const check = (over: Parameters<typeof checked>[0]) => card(step('check', 'done', checked(over)))
    expect(check({ again: 1 })).toBe('8,102 in line with the code, 1 written again')
    // what somebody has still to accept says more than what is settled, and less than what waits for an answer
    expect([1, 1_200].map((toAccept) => check({ toAccept }))).toEqual(['8,102 in line with the code, 1 with new words to accept', '8,102 in line with the code, 1,200 with new words to accept'])
    expect(check({ toAccept: 1, person: 2 })).not.toContain('to accept')
    expect(check({ agree: 1, again: 0 })).toBe('1 rule agrees with the code')
    expect(check({ person: 12 })).toBe('8,102 in line with the code, 12 wait for a person')
    expect(check({ person: 1 })).toBe('8,102 in line with the code, 1 waits for a person')
    // checked, and none agrees: that is a result
    expect(check({ withCode: 3, agree: 0, again: 0, person: 3 })).toBe('0 in line with the code, 3 wait for a person')
    expect(check({ withCode: 10, agree: 4, again: 0, left: 6 })).toBe('4 rules agree with the code')
    // nothing is checked yet, so there is no zero, also when somebody had a second look at a feature
    expect(card(step('check', 'not_begun', checked({ withCode: 10, agree: 0, again: 0, left: 10 })))).toBe('not yet each rule beside its code')
    // no rule has a line of code: only the second look can say something
    expect(card(step('check', 'done', { ...checked({ withCode: 0, agree: 0, again: 0 }), same: 9, different: 1, onlyDocument: 0, onlyCode: 0 }))).toBe('9 in line with the code, 1 is not')
  })
  test('say what waits for a person', () => {
    expect(card(step('sort', 'needs_you', { person: 2, businessShare: 38.5 }, 'pieces_to_decide'))).toBe('39% is business, 2 pieces to decide')
    expect(card(step('write', 'needs_you', { rules: 0, toReview: 1 }, 'documents_to_review'))).toBe('0 rules in plain words, 1 document to review')
    // what nobody created comes first, as in its sentence
    expect(card(step('write', 'needs_you', { rules: 3, toReview: 2, toAccept: 1 }, 'documents_to_review'))).toBe('3 rules in plain words, 2 documents to review')
    // created, and no rule counts yet: it does not look as if nothing had begun
    expect(card(step('write', 'needs_you', { rules: 0, toAccept: 1 }, 'texts_to_accept'))).toBe('0 rules in plain words, 1 document to accept')
    expect(card(step('write', 'needs_you', { rules: 1, toAccept: 2 }, 'texts_to_accept'))).toBe('1 rule in plain words, 2 documents to accept')
  })
  test('say how many of the rules somebody accepted, where the documents that wait are known to hold some', () => {
    expect(card(step('write', 'needs_you', { rules: 0, toReview: 28, rulesWaiting: 121 }, 'documents_to_review'))).toBe('0 of 121 rules accepted, 28 documents to review')
    expect(card(step('write', 'needs_you', { rules: 1_100, toAccept: 1, rulesWaiting: 300 }, 'texts_to_accept'))).toBe('1,100 of 1,400 rules accepted, 1 document to accept')
    // the agents still work in the area whose documents they are, so nobody has to do anything yet
    expect(card(step('write', 'going', { rules: 0, rulesWaiting: 12 }))).toBe('0 of 12 rules accepted')
  })
  test('of a step that did not answer say so', () => {
    expect(card(step('check', 'unavailable', null))).toBe('– cannot be read right now')
    expect(reasonWords(step('check', 'unavailable', null))).toEqual({ key: 'specs.oldSystem.reason.unavailable' })
  })
  test('the one of a system that was published says how many rules, and when', () => {
    const newest = (rules: number) => ({ newest: { number: 3, at: AT, rules, confirmed: 1 } })
    expect(card(step('publish', 'done', newest(8_420)))).toBe(`8,420 rules published on ${formatDate(AT)}`)
    expect(card(step('publish', 'done', newest(1)))).toBe(`1 rule published on ${formatDate(AT)}`)
    // while new files are made the ones before them are still there
    expect(card(step('publish', 'going', newest(5)))).toStartWith('5 rules published')
    expect(card(step('publish', 'going', { newest: null }))).toBe('not yet pages, Excel, PDF, JSON')
  })
})

describe('the words', () => {
  test('there are some for every state and reason, with the number of the step', () => {
    for (const state of OLD_SYSTEM_STATES) for (const mayAct of [true, false]) expect(en(stateKey(state, mayAct))).not.toContain('specs.')
    expect([en(stateKey('needs_you', true)), en(stateKey('needs_you', false))]).toEqual(['needs you', 'waits for somebody'])
    for (const reason of OLD_SYSTEM_REASONS) {
      const words = reasonWords(step('write', 'needs_you', {}, reason))!
      expect(en(words.key, words.values)).not.toMatch(/specs\.|\{\{/)
    }
    const said = (s: OldSystemStep) => en(reasonWords(s)!.key, reasonWords(s)!.values)
    expect(said(step('read', 'needs_you', { repositories: { all: 3, read: 1, failed: 2 } }, 'repository_failed'))).toBe('2 repositories could not be read.')
    expect(said(step('sort', 'needs_you', { person: 1 }, 'pieces_to_decide'))).toBe('The agents do not agree about 1 piece of code. Please decide.')
    expect(said(step('write', 'needs_you', { areas: { all: 40, done: 37, failed: 3 }, toReview: 9 }, 'areas_failed'))).toBe('3 areas could not be written. Try them again or leave them out.')
    expect(said(step('write', 'needs_you', { areas: { all: 40, done: 37, failed: 3 }, toReview: 1_200 }, 'documents_to_review'))).toBe('1,200 documents wait for somebody to review and create them.')
    expect(said(step('write', 'needs_you', { toReview: 9, toAccept: 1 }, 'texts_to_accept'))).toBe('1 new document holds the text of the agent as suggestions. Its rules count once somebody accepts them.')
    expect(said(step('check', 'needs_you', { features: 610, looked: 600 }, 'features_left'))).toBe('10 features have no second look yet.')
    expect(said(step('check', 'needs_you', checked({ person: 12, left: 3 }), 'rules_to_decide'))).toBe('12 rules wait for somebody to say what is right.')
    const review = step('write', 'needs_you', { toReview: 2, toReviewBy: OLIVIA }, 'documents_to_review')
    expect(en(reasonWords(review, uid(99))!.key, reasonWords(review, uid(99))!.values)).toBe('2 documents wait for Olivia Owner to review and create them.')
    expect(en(reasonWords(review, OLIVIA.id)!.key, reasonWords(review, OLIVIA.id)!.values)).toBe('2 documents wait for somebody to review and create them.')
    expect(said(step('check', 'needs_you', checked({ person: 1 }), 'rules_to_decide'))).toBe('1 rule waits for somebody to say what is right.')
    expect([1, 1_200].map((toAccept) => said(step('check', 'needs_you', checked({ toAccept, left: 3 }), 'words_to_accept')))).toEqual(['For 1 rule the check found new words, because the old ones do not say what the code does. They wait in its document until somebody accepts them.', 'For 1,200 rules the check found new words, because the old ones do not say what the code does. They wait in the documents until somebody accepts them.'])
    // the same reason, said of the handbook
    const newer = (left: number) => said(step('compare', 'needs_you', { rules: { all: 5_120, looked: 5_120 - left, left } }, 'rules_left'))
    expect([newer(1), newer(1_200)]).toEqual(['1 rule was not looked for in the handbook yet.', '1,200 rules were not looked for in the handbook yet.'])
    expect(said(step('check', 'needs_you', checked({ left: 1_200 }), 'rules_left'))).toBe('1,200 rules were not checked yet, as they are now and with their code of now.')
    expect(said(step('experts', 'needs_you', { toRead: 4 }, 'answers_to_read'))).toBe('4 rules have an answer that somebody has to read.')
    expect(said(step('experts', 'needs_you', {}, 'below_goal'))).toBe('Fewer rules are right than the team wants. Look at what was not right, then have the rules checked again.')
    expect(reasonWords(step('read'))).toBeNull()
  })
  test('the system is named by its languages and its size', () => {
    const size = (read: OldSystemStep) => sizeOf({ steps: steps(read) }, t, { locale: 'en', list: (names) => formatList(names, { locale: 'en' }) })
    expect(size(step('read'))).toBe('COBOL and Assembly, 1.8 million lines')
    expect(size(step('read', 'done', { lines: 9_420 }))).toBe('COBOL and Assembly, 9,420 lines')
    expect(size(step('read', 'done', { lines: 1 }))).toBe('COBOL and Assembly, 1 line')
    // nothing says the language of these files
    expect(size(step('read', 'done', { files: 12, lines: 3_400, languages: [{ language: null, files: 12, lines: 3_400 }] }))).toBe('3,400 lines')
    expect(size(step('read', 'done', { files: 12, lines: 0, languages: [{ language: null, files: 12, lines: 0 }] }))).toBe('12 files')
    const many = (n: number) => size(step('read', 'done', { languages: ['COBOL', 'JCL', 'Assembly', 'PL/I', 'REXX'].slice(0, n).map((language) => ({ language, files: 1, lines: 1 })) }))
    // four are named: "1 more" would take as much room as its name
    expect(many(4)).toBe('COBOL, JCL, Assembly, and PL/I, 1.8 million lines')
    expect(many(5)).toBe('COBOL, JCL, Assembly, and 2 more, 1.8 million lines')
    expect(size(step('read', 'going', { files: 0 }))).toBeNull()
    expect(size(step('read', 'unavailable', null))).toBeNull()
  })
  test('of a piece are known in every language that is cut, and "code" for the rest', () => {
    expect(['function', 'paragraph', 'section', 'step', 'rule', 'declarations', 'lines', 'toString', 'x'].map((what) => en(whatKey(what)))).toEqual(['Function', 'Paragraph', 'Section', 'Step', 'Rule', 'Declarations', 'Code', 'Code', 'Code'])
  })
})

describe('where the page begins', () => {
  const next = (over: object) => ({ step: 'sort', action: 'start', id: uid(60), repositoryIds: [], money: null, whole: null, ...over }) as never
  test('with the step to go on with, else with what waits for a person, goes on, or was done last', () => {
    expect(stepInFocus(system({ next: next({}) }))).toBe('sort')
    expect(stepInFocus(system({ next: next({ action: 'plan' }) }))).toBe('read')
    expect(stepInFocus(system({ next: next({ step: 'write', action: 'plan' }) }))).toBe('write')
    expect(stepInFocus(system({ next: next({ step: 'check', action: 'plan' }) }))).toBe('check')
    expect(stepInFocus(system({ steps: steps(step('write', 'needs_you', {}, 'documents_to_review')) }))).toBe('write')
    expect(stepInFocus(system())).toBe('experts')
    expect(stepInFocus(system({ steps: steps(step('experts')) }))).toBe('experts')
    expect(stepInFocus(system({ steps: STEPS.map((s) => ({ ...s, state: 'not_begun' }) as OldSystemStep) }))).toBe('read')
  })
  test('the bar says where the whole of it stands', () => {
    const said = (over: Parameters<typeof system>[0], mayAct = true) => {
      const at = standsAt(system(over), mayAct)
      return `${at.step ? `${en(STEP_KEYS[at.step])}: ` : ''}${en(at.state)} ${at.tone}`
    }
    expect(said({})).toBe('Experts: going on accent')
    expect(said({ steps: steps(step('sort', 'needs_you', {}, 'pieces_to_decide')) })).toBe('Sort: needs you wait')
    expect(said({ steps: steps(step('sort', 'needs_you', {}, 'pieces_to_decide')) }, false)).toBe('Sort: waits for somebody wait')
    expect(standsAt({ steps: steps(step('write', 'needs_you', { toReview: 1, toReviewBy: OLIVIA }, 'documents_to_review')), next: null }, true, uid(99)).state).toBe('specs.oldSystem.state.needsSomebody')
    const publish = (...as: Parameters<typeof step<'publish'>> extends [unknown, ...infer R] ? R : never) => steps(step('experts'), step('publish', ...as))
    expect(said({ steps: publish('not_begun') })).toBe('Publish: not begun neutral')
    // a step that cannot begin is not what is next
    expect(said({ steps: steps(step('experts'), step('compare', 'not_begun', {}, 'no_handbook'), step('publish', 'done')) })).toBe('Publish: done neutral')
    expect(said({ steps: publish('done') })).toBe('All steps are done good')
    // where nothing may be published, publishing is not what is missing
    expect(said({ steps: publish('not_begun', {}, 'switched_off') })).toBe('All steps are done good')
    expect(said({ steps: steps(step('compare', 'not_begun', {}), step('experts')), next: next({ step: 'compare' }) })).toBe('Compare: not begun neutral')
  })
})

describe('the sorting', () => {
  const said = (over: Parameters<typeof sort>[0]) => sortWords(sort(over)).map((w) => en(w.key, w.values)).join(' ')
  const waiting = (pieces: number) => ({ waiting: { pieces, lines: pieces } })
  const person = { person: { pieces: 2, lines: 20 } }
  test('says where it stands, and what waits for a person', () => {
    expect(said({})).toBe('The code is cut into its pieces, and this cost nothing. 160 pieces wait to be sorted.')
    expect(said({ all: { pieces: 0, lines: 0 }, ...waiting(0) })).toBe('There is no code to sort.')
    expect(said({ state: 'running', ...waiting(1) })).toBe('The agents sort the code. 1 piece is left. You can leave this page.')
    expect(said({ state: 'stopped', ...waiting(5) })).toBe('Somebody stopped the sorting. What is sorted stays. 5 pieces are left.')
    expect(said({ state: 'done', ...waiting(0), ...person })).toBe('Every other piece of code is sorted.')
    expect(said({ state: 'done', ...waiting(0) })).toBe('Every piece of code is sorted.')
    expect(said({ state: 'done', ...waiting(1) })).toBe('1 piece is new or has changed. It is sorted by itself in a moment.')
  })
  test('says why it paused', () => {
    const paused = (pause: 'budget' | 'daily_limit' | 'failures' | 'agent_unavailable', error: string | null = null) => said({ state: 'paused', pause, error, ...waiting(9) })
    expect(paused('budget')).toBe('The sorting paused, because the amount for it is spent. 9 pieces are left.')
    expect(paused('daily_limit')).toBe('The agents have spent what they may spend in a day. The sorting goes on by itself tomorrow.')
    expect(paused('failures', 'no_answer')).toStartWith('The sorting paused, because several runs failed one after the other. ')
    expect(paused('agent_unavailable', 'no_access')).toBe('The sorting paused, because the person who started it may not start it any more. Somebody else can continue it.')
    expect(paused('agent_unavailable', 'agent_not_ready')).toStartWith('The sorting paused, because the agent cannot work now. ')
    expect(paused('agent_unavailable')).toBe('The sorting paused, because the agent cannot work now.')
  })
  test('has a number for each filter of its list', () => {
    const s = sort({ kinds: { business: { pieces: 3, lines: 9 }, technical: { pieces: 4, lines: 9 }, mixed: { pieces: 5, lines: 9 } }, ...person, ...waiting(6) })
    expect(PIECE_FILTERS.map((f) => numberOfPieces(s, f))).toEqual([160, 3, 4, 5, 2, 6])
  })
  test('a repository that could not be read says why, also with a code that the app does not know', () => {
    for (const error of ['no_access', 'something_new', 'toString', null]) expect(en(repositoryErrorKey(error))).not.toContain('specs.')
  })
})

describe('what is typed', () => {
  test('a name has one to 120 characters', () => {
    expect(['', '  ', 'x', 'é'.repeat(120), '😀'.repeat(120), 'x'.repeat(121)].map(nameFault)).toEqual(['missing', 'missing', null, null, null, 'too_long'])
  })
  test('an amount is from 1 to 10,000', () => {
    expect(['', 'ten', '0.99', '-5', '1', '12.50', '10000', '10001', 'Infinity', '1e9'].map(autoFault)).toEqual([true, true, true, true, false, false, false, true, true, true])
  })
})

describe('what the platform refuses', () => {
  const refused = (status: number, code: string, details?: object) => oldSystemProblem(new PlatformApiError({ status, code: code as never, message: 'x', ...(details ? { details } : {}) }))
  test('is said in words, and what is out of date is read again', () => {
    expect(refused(409, 'conflict', { reason: 'repository_taken', systemId: SYSTEM })).toEqual({ key: 'specs.oldSystem.error.repositoryTaken', stale: true })
    expect(refused(409, 'conflict', { reason: 'repository_taken' })).toMatchObject({ key: 'specs.codeSort.error.repositoryTaken', stale: true })
    expect(refused(409, 'conflict', { reason: 'no_repository' })).toMatchObject({ key: 'specs.oldSystem.error.noRepository', stale: true })
    expect(refused(409, 'conflict', { reason: 'too_many_systems' })).toMatchObject({ key: 'specs.oldSystem.error.tooMany', values: { max: 20 } })
    expect(refused(409, 'conflict', { reason: 'too_many_sorts' })).toMatchObject({ key: 'specs.codeSort.error.tooMany', values: { max: 20 } })
    expect(refused(409, 'conflict', { reason: 'sort_state' })).toMatchObject({ key: 'specs.codeSort.error.state', stale: true })
    expect(refused(404, 'not_found')).toEqual({ key: 'specs.oldSystem.error.gone', stale: true, isGone: true })
    expect(refused(403, 'forbidden').key).not.toContain('oldSystem')
    expect(refused(403, 'feature_disabled')).toMatchObject({ stale: true })
    for (const key of ['specs.oldSystem.error.repositoryTaken', 'specs.codeSort.error.repositoryTaken']) expect(en(key)).not.toBe(key)
  })
})

describe('the repositories to choose from', () => {
  const r = (n: number, fullName: string) => ({ id: uid(n), fullName })
  test('are the system’s own and the free ones, each once, by name', () => {
    expect(repositoryChoices([r(1, 'acme/old')], [r(2, 'acme/batch'), r(1, 'acme/old')], [])).toEqual([r(2, 'acme/batch'), r(1, 'acme/old')])
    expect(repositoryChoices([], [], [])).toEqual([])
  })
  test('keep what was sent without an answer, also when the system was made and they are free no more', () => {
    expect(repositoryChoices([], [], [r(1, 'acme/old')])).toEqual([r(1, 'acme/old')])
    expect(repositoryChoices([], [r(1, 'acme/renamed'), r(2, 'acme/batch')], [r(1, 'acme/old')])).toEqual([r(2, 'acme/batch'), r(1, 'acme/renamed')])
  })
})
