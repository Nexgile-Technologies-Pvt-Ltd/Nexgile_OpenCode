/** LIV-2: the line that sums up the steps, the to-do list's folding, what "Go on from here" asks, and where a step leads. */
import { describe, expect, test } from 'bun:test'
import type { AgentChatStepTarget } from '@nexgile/platform-client'
import { en as t } from '../../../__tests__/fixtures'
import { asWritten, canGoOn, goOnRequest, NO_STEPS, presentStep, stepHref, stepsMissing, stepTime, sumLine, todoCount, todoFolded, withStep, withStepsRead } from '../progress'
import { answer, ANSWER, at, PLACE, readDocument, searchCode, step, todo } from './progress-fixtures'

const ID = '01a2273d-97a2-7000-9e62-0000000000e1'
const sum = (steps: Parameters<typeof sumLine>[0], count = steps.length) => sumLine(steps, count, t, 'en')
const about = (target: AgentChatStepTarget) => ({ target, kind: 'read' as const })

describe('the line that sums up', () => {
  test('documents read and searches of the code, as in the drawing', () => {
    expect(sum([...[0, 1, 2, 3, 4, 5].map((n) => readDocument(n + 1, n)), searchCode(7), searchCode(8), searchCode(9)])).toBe('Read 6 documents, searched the code 3 times')
  })

  test('one of each is said as one; a document read twice is one document', () => {
    expect(sum([readDocument(1, 1), readDocument(2, 1), searchCode(3)])).toBe('Read 1 document, searched the code once')
    expect(sum([step(1, { kind: 'search' })])).toBe('Searched once')
    expect(sum([step(1, { kind: 'ask' })])).toBe('Asked you questions')
    expect(sum([step(1)])).toBe('1 step')
  })

  test('things of several kinds are one list; a file of the code read at two lines is one file', () => {
    const file = (position: number, line: number) => step(position, { kind: 'code', target: { kind: 'code', repository: 'acme/shop', path: 'src/basket.ts', line, url: null } })
    expect(
      sum([
        readDocument(1, 1),
        step(2, about({ kind: 'workItem', id: ID, key: 'SHOP-4', title: 'Merge' })),
        step(3, about({ kind: 'knowledgeFile', id: ID, name: 'Weekly.docx' })),
        file(4, 3),
        file(5, 90),
        step(6, { kind: 'write' }),
        step(7, { kind: 'write' }),
      ]),
    ).toBe('Read 1 document, 1 work item, 1 knowledge file, and 1 file of the code, wrote 2 suggestions or comments')
  })

  test('more than three kinds: the rest is counted, with what has no words of its own and what is not kept', () => {
    const steps = [readDocument(1, 1), searchCode(2), step(3, { kind: 'search' }), step(4, { kind: 'write' }), step(5, { kind: 'write' }), step(6, { kind: 'ask' }), step(7)]
    expect(sum(steps)).toBe('Read 1 document, searched the code once, searched once, 4 other steps')
    expect(sum(steps, 27)).toBe('Read 1 document, searched the code once, searched once, 24 other steps')
    expect(sum([searchCode(1), step(2, { kind: 'search' }), step(3, { kind: 'write' }), step(4, { kind: 'ask' })])).toBe('Searched the code once, searched once, wrote 1 suggestion or comment, 1 other step')
  })

  test('a step that did not work is not something it read; one that goes on or was stopped is not said', () => {
    expect(sum([readDocument(1, 1), readDocument(2, 2, { state: 'failed' }), readDocument(3, 3, { state: 'running' }), readDocument(4, 4, { state: 'stopped' })])).toBe('Read 1 document, 1 step did not work')
    expect(sum([readDocument(1, 1, { state: 'failed' }), searchCode(2, { state: 'failed' })])).toBe('2 steps did not work')
    expect(sum([readDocument(1, 1, { state: 'running' })])).toBe('')
    expect(sum([])).toBe('')
  })

  test('a document that the reader may not open counts as a step: it has no name here', () => {
    expect(sum([readDocument(1, 1), step(2, { kind: 'read', name: 'Read a document' })])).toBe('Read 1 document, 1 other step')
  })
})

describe('the steps as this page has them', () => {
  test('they stand in their order whatever comes first, each once', () => {
    const steps = [step(2), step(1, { state: 'running' }), step(3), step(1)].reduce(withStep, NO_STEPS)
    expect(steps.items.map((s) => [s.position, s.state])).toEqual([[1, 'done'], [2, 'done'], [3, 'done']])
  })

  test('a page that was read before a step ended does not take its end back', () => {
    const live = withStep(NO_STEPS, step(1))
    expect(withStepsRead(live, [step(1, { state: 'running' }), step(2, { state: 'running' })], true).items.map((s) => s.state)).toEqual(['done', 'running'])
  })

  test('the present step is the one that goes on, else the last one', () => {
    expect(presentStep(NO_STEPS)).toBeNull()
    expect(presentStep({ ...NO_STEPS, items: [step(1), step(2, { state: 'running' }), step(3)] })?.position).toBe(2)
    expect(presentStep({ ...NO_STEPS, items: [step(1), step(2)] })?.position).toBe(2)
  })

  test('an answer that ended: what still went on is read again, and nothing else', () => {
    const ended = asWritten({ ...NO_STEPS, items: [step(1), step(2, { state: 'running' })] })
    expect(ended.items.map((s) => s.position)).toEqual([1])
    expect(stepsMissing({ stepCount: 2 }, ended)).toBe(true)
    const whole = { ...NO_STEPS, items: [step(1), step(2)] }
    expect(asWritten(whole)).toBe(whole)
    expect(stepsMissing({ stepCount: 2 }, whole)).toBe(false)
  })

  test('of an answer with more steps than are kept, none is missing once those are here', () => {
    const kept = { ...NO_STEPS, items: Array.from({ length: 400 }, (_, i) => step(i + 1)) }
    expect(stepsMissing({ stepCount: 812 }, kept)).toBe(false)
    expect(stepsMissing({ stepCount: 812 }, { ...kept, items: kept.items.slice(1) })).toBe(true)
    expect(stepsMissing({}, NO_STEPS)).toBe(false)
  })

  test('the time of a step counts from the start of the answer', () => {
    const time = (seconds: number) => stepTime({ createdAt: at(0) }, { startedAt: at(seconds) })
    expect([time(0), time(7), time(65), time(3599), time(3723), time(-3)]).toEqual(['0:00', '0:07', '1:05', '59:59', '1:02:03', '0:00'])
  })
})

describe('the to-do list', () => {
  const nine = [...Array(5).fill('done'), 'doing', 'open', 'open', 'open'] as const

  test('counts what is done; a line that was left out counts in neither, one that is not shown counts', () => {
    expect(todoCount(todo(['done', 'done', 'done', 'done', 'doing', 'open']))).toEqual({ done: 4, total: 6 })
    expect(todoCount(todo(['done', 'left_out', 'open'], 5))).toEqual({ done: 1, total: 7 })
  })

  test('one to seven lines stand whole; from eight on the finished ones fold', () => {
    for (const n of [1, 7]) expect(todoFolded(todo(Array(n).fill('done')))).toEqual({ folded: [], shown: todo(Array(n).fill('done')).lines })
    const { folded, shown } = todoFolded(todo([...nine]))
    expect([folded.length, shown.map((l) => l.id)]).toEqual([5, ['t6', 't7', 't8', 't9']])
    expect(todoFolded(todo(Array(8).fill('done'))).shown).toEqual([])
    expect(todoFolded(todo(Array(30).fill('open'))).shown.length).toBe(30)
  })

  test('one finished line alone is not folded: it would take the same place', () => {
    expect(todoFolded(todo(['done', ...Array(8).fill('open')])).folded).toEqual([])
  })

  test('lines that are not shown count for the length', () => {
    expect(todoFolded(todo(['done', 'done', 'open'], 5)).folded.length).toBe(2)
  })
})

describe('Go on from here', () => {
  const broke = (over = {}) => answer({ status: 'failed', errorCode: 'timeout', stepCount: 3, ...over })

  test('asks with the lines that are still open, in their order', () => {
    expect(goOnRequest(todo(['done', 'doing', 'left_out', 'open']), t)).toBe('Go on from where you stopped.\n\nStill to do:\n- Line 2\n- Line 4')
    expect(goOnRequest(todo(['done']), t)).toBe('Go on from where you stopped.')
    expect(goOnRequest(null, t)).toBe('Go on from where you stopped.')
  })

  test('for the last answer that broke off after it did something', () => {
    expect(canGoOn([broke()], ANSWER)).toBe(true)
    expect(canGoOn([broke({ status: 'canceled', errorCode: null })], ANSWER)).toBe(true)
    expect(canGoOn([broke({ stepCount: 0, todo: todo(['open']) })], ANSWER)).toBe(true)
    // it did nothing yet; it stands; the chat went on; the agent is switched off
    expect(canGoOn([broke({ stepCount: 0 })], ANSWER)).toBe(false)
    expect(canGoOn([broke({ status: 'done' })], ANSWER)).toBe(false)
    expect(canGoOn([broke(), answer({ id: ID, role: 'person', status: 'done' })], ANSWER)).toBe(false)
    expect(canGoOn([broke({ errorCode: 'feature_disabled' })], ANSWER)).toBe(false)
  })
})

describe('where a step leads', () => {
  const href = (target: AgentChatStepTarget | null, place: typeof PLACE | null = PLACE) => stepHref(target, place)?.href ?? null

  test('each thing of the project to its page', () => {
    const spec = readDocument(1, 1).target!
    expect(href(spec)).toStartWith('/o/acme/specs/')
    expect(href(spec)).toContain('document-1')
    // a document of another project of the organisation leads there
    expect(href({ ...spec, projectKey: 'PAY' } as AgentChatStepTarget)).toContain('/PAY/')
    expect(href({ kind: 'document', id: ID, title: 'Checkout', documentKind: 'feature', projectKey: 'SHOP', specSlug: null, specName: null, documentName: 'checkout' })).toContain('checkout')
    expect(href({ kind: 'workItem', id: ID, key: 'SHOP-4', title: 'Merge' })).toEndWith('/SHOP-4')
    expect(href({ kind: 'feedbackItem', id: ID, number: 12, title: 'Slow' })).toEndWith('/feedback/FB-12')
    expect(href({ kind: 'theme', id: ID, number: 3, title: 'Speed' })).toEndWith('/feedback/themes/THM-3')
    expect(href({ kind: 'knowledgeFile', id: ID, name: 'Weekly.docx' })).toContain(ID)
    expect(href({ kind: 'skill', id: ID, name: 'review', title: 'Review' })).toEndWith('/review')
    expect(href({ kind: 'testCase', id: ID, key: 'TC-7', title: 'Merges' })).toEndWith('/cases/7')
  })

  test('a file of the code to its page on the Git host, outside; never to another kind of address', () => {
    const file = (url: string | null): AgentChatStepTarget => ({ kind: 'code', repository: 'acme/shop', path: 'src/a.ts', line: 3, url })
    expect(stepHref(file('https://git.example.test/acme/shop/blob/abc/src/a.ts#L3'), null)).toEqual({ href: 'https://git.example.test/acme/shop/blob/abc/src/a.ts#L3', outside: true })
    expect([href(file(null)), href(file('javascript:alert(1)')), href(file('/o/acme'))]).toEqual([null, null, null])
  })

  test('nothing without a target, without a project, and for a document without an address', () => {
    expect(href(null)).toBeNull()
    expect(href(readDocument(1, 1).target, null)).toBeNull()
    expect(href({ kind: 'document', id: ID, title: 'x', documentKind: 'feature', projectKey: 'SHOP', specSlug: null, specName: null, documentName: null })).toBeNull()
    expect(href({ kind: 'testCase', id: ID, key: 'seven', title: 'x' })).toBeNull()
  })
})
