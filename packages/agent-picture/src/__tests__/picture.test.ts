/** From a file to a tree of steps, also when the file is wrong, and the marks of what a check found. */
import { describe, expect, test } from 'bun:test'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { workflowsOf } from '../files.ts'
import { pictureOf, type Finding } from '../picture.ts'
import { linesOfText } from '../size.ts'
import { example, FILE, madeUpWorkflow, picture, steps } from './workflows.ts'

const finding = (path: (string | number)[], message = 'wrong', file = FILE): Finding => ({ file, path, message })

describe('what is in the file is in the picture', () => {
  test('the refund example: steps, lanes and conditions in the order of the file', () => {
    const { title, main, steps, failure } = example('refund')
    expect(title).toBe('Refund a customer')
    expect(steps.map(({ id }) => id)).toEqual(['read-letter', 'invoice', 'decide', 'allowed', 'book', 'ask-finance', 'booked', 'refused'])
    expect(main.steps.map(({ id }) => id)).toEqual(['read-letter', 'invoice', 'decide', 'allowed'])
    expect(main.steps[3]!.lanes.map(({ kind, title, when }) => [kind, title, when])).toEqual([['branch', 'The refund is allowed', '${steps.decide.output.allowed}'], ['otherwise', '', null]])
    expect(steps.find(({ id }) => id === 'book')!.failure).toMatchObject({ kind: 'failure', then: 'stop' })
    expect(failure).toBeNull()
  })
  test('every kind of step of the format is known, and what the whole workflow does after a failure is there', () => {
    const { steps, failure } = example('everything')
    expect(steps.filter(({ known }) => known === null)).toEqual([])
    expect(new Set(steps.map(({ kind }) => kind)).size).toBe(19)
    expect(failure!.steps.map(({ id }) => id)).toEqual(['failed'])
  })
})

describe('a file with mistakes', () => {
  test('a kind that this version does not know: the step and what stands inside it are there', () => {
    const { steps: found } = steps({ id: 'a', title: 'Vote', kind: 'vote', steps: [{ id: 'b', title: 'B', kind: 'read' }] }, { id: 'c', kind: 'toString' })
    expect(found.map(({ id, kind, known }) => [id, kind, known])).toEqual([['a', 'vote', null], ['b', 'read', 'read'], ['c', 'toString', null]])
  })
  test('values of the wrong shape are left out, and nothing throws', () => {
    for (const content of [undefined, null, 5, 'x', [], {}, { steps: 'x' }, { steps: null }]) expect(picture(content).steps).toEqual([])
    const { steps: found } = steps(null as never, { id: 5, title: ['x'], kind: 7, after: 'x', when: {}, branches: [null, 5], otherwise: [], on_failure: 'stop' }, { branches: { a: 1 }, steps: [[]] })
    expect(found.map(({ id, title, kind, lanes }) => [id, title, kind, lanes.length])).toEqual([['', '', '', 0], ['5', '5', '7', 0], ['', '', '', 1], ['', '', '', 0]])
  })
  test('two steps with one id are two steps, and "after" means the first', () => {
    const { main } = steps({ id: 'a' }, { id: 'a' }, { id: 'b', after: ['a', 'a', 'gone'] })
    expect(new Set(main.steps.map(({ key }) => key)).size).toBe(3)
    expect(main.links).toEqual([{ from: 'steps.0', to: 'steps.1', inCircle: false }, { from: 'steps.0', to: 'steps.2', inCircle: false }])
  })
  test('more steps than a workflow can have: the first ones are shown, and the others counted', () => {
    const { steps, leftOut } = picture(madeUpWorkflow(PACKAGE_LIMITS.steps + 40, 5))
    expect([steps.length, leftOut >= 1]).toEqual([PACKAGE_LIMITS.steps, true])
  })
  test('a circle: its steps and lines are marked, and no others', () => {
    const { steps: found, main } = steps({ id: 'a', after: ['c'] }, { id: 'b' }, { id: 'c' }, { id: 'd' }, { id: 'e', after: ['e'] })
    expect(found.map(({ circle }) => circle)).toEqual([['a', 'b', 'c'], ['a', 'b', 'c'], ['a', 'b', 'c'], null, ['e']])
    expect(main.links.filter(({ inCircle }) => inCircle)).toHaveLength(4)
  })
  test('a circle of 200 steps', () => {
    const all = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, ...(i === 0 ? { after: ['s199'] } : {}) }))
    expect(steps(...all).steps.every(({ circle }) => circle?.length === 200)).toBeTrue()
  })
})

describe('what a check found', () => {
  const list = [{ id: 'a', kind: 'choose', branches: [{ id: 'x', steps: [{ id: 'b', kind: 'action', action: 'book' }] }] }, { id: 'c', kind: 'action', action: 'book' }]
  const at = (...findings: Finding[]) => {
    const { steps, findings: others } = pictureOf(FILE, { steps: list }, findings)
    return { steps: Object.fromEntries(steps.map(({ id, findings }) => [id, findings.map(({ message }) => message)])), others: others.map(({ message }) => message) }
  }
  test('stands at the innermost step', () => {
    expect(at(finding(['steps', 0, 'branches', 0, 'steps', 0, 'with', 'x'], 'one'), finding(['steps', 0, 'branches', 0, 'when'], 'two')).steps).toEqual({ a: ['two'], b: ['one'], c: [] })
  })
  test('in an action stands at each step that uses it', () => {
    expect(at(finding(['limit'], 'no limit', 'ontology/actions/book.yaml')).steps).toEqual({ a: [], b: ['no limit'], c: ['no limit'] })
  })
  test('about the workflow stands at none, and one of another file is not shown', () => {
    expect(at(finding(['deadline'], 'too long'), finding([], 'all'), finding(['title'], 'other', 'agents/x.yaml'))).toEqual({ steps: { a: [], b: [], c: [] }, others: ['too long', 'all'] })
  })
})

describe('the lines of a text', () => {
  test('are never fewer than it takes', () => {
    expect(linesOfText('Read the letter', 244, 14)).toBe(1)
    expect(linesOfText('x'.repeat(200), 244, 14)).toBeGreaterThanOrEqual(7)
    expect(linesOfText('🧾'.repeat(30), 244, 14)).toBeGreaterThanOrEqual(3)
    expect(linesOfText('確認する'.repeat(10), 244, 14)).toBeGreaterThanOrEqual(3)
    expect(linesOfText('', 244, 14)).toBe(1)
  })
})

test('the workflows of a package with their titles, also after one of them changes', () => {
  const bytes = (text: string) => new TextEncoder().encode(text)
  const files = new Map([['workflows/b.yaml', bytes('title: Second')], ['workflows/a.yaml', bytes('title: First')], ['workflows/none.yaml', bytes('steps: []')], ['workflows/broken.yaml', bytes('title: [')], ['agents/a.yaml', bytes('title: Agent')]])
  const titles = () => workflowsOf(files).map(({ id, title }) => [id, title])
  expect(titles()).toEqual([['a', 'First'], ['b', 'Second'], ['broken', 'broken'], ['none', 'none']])
  expect(titles()).toEqual([['a', 'First'], ['b', 'Second'], ['broken', 'broken'], ['none', 'none']])
  files.set('workflows/b.yaml', bytes('title: Another'))
  // the same file under two names, each without a title of its own
  files.set('workflows/copy.yaml', files.get('workflows/none.yaml')!)
  expect(titles()).toEqual([['a', 'First'], ['b', 'Another'], ['broken', 'broken'], ['copy', 'copy'], ['none', 'none']])
})
