import { describe, expect, test } from 'bun:test'
import { PACKAGE_LIMITS as L, STEP_KINDS, StepSchema, WorkflowSchema, byPlace, cronProblem, finishedBefore, stepsBefore, walkSteps, type Step } from '../index.ts'
import { everyStep, fullWorkflow, long, smallestWorkflow } from './examples.ts'
import { onlyProblem, places, problemsOf, valid, without } from './helpers.ts'

const workflow = (change: Record<string, unknown>) => ({ ...smallestWorkflow, ...change })
const withSteps = (...steps: unknown[]) => workflow({ steps })
const end = (id: string): Step => ({ kind: 'end', id, title: 'End', result: 'done' })
const read = (id: string, change: object = {}) => ({ kind: 'read', id, title: 'Read', read: 'r', ...change })

describe('a workflow', () => {
  test('the smallest one and one with everything are valid', () => {
    valid(WorkflowSchema, smallestWorkflow)
    valid(WorkflowSchema, fullWorkflow)
    const kinds = new Set<string>()
    walkSteps(fullWorkflow, (step) => kinds.add(step.kind))
    expect([...kinds].sort()).toEqual([...STEP_KINDS].sort())
  })

  test('every field that is required says so', () => {
    for (const field of Object.keys(smallestWorkflow) as (keyof typeof smallestWorkflow)[]) {
      expect(onlyProblem(WorkflowSchema, without(smallestWorkflow, field), field)).toStartWith(`The field "${field}" is missing.`)
    }
    for (const step of everyStep) {
      for (const field of ['id', 'title'] as const) expect(places(StepSchema, without(step, field))).toEqual([`${field} missing`])
    }
    expect(places(StepSchema, { id: 'a', title: 'A' })).toEqual(['kind missing'])
  })

  test('200 steps are possible, 201 are not, also when they are inside others', () => {
    const many = (count: number) => Array.from({ length: count }, (_, index) => read(`s-${index}`))
    valid(WorkflowSchema, withSteps(...many(L.steps)))
    expect(places(WorkflowSchema, withSteps(...many(L.steps + 1)))).toEqual(['steps too_large'])
    const inside = (count: number) => withSteps({ kind: 'each', id: 'all', title: 'All', items: '${input.list}', at_once: 1, max: 10, steps: many(count) })
    valid(WorkflowSchema, inside(L.steps - 1))
    expect(onlyProblem(WorkflowSchema, inside(L.steps), 'steps')).toContain('has 201 steps')
  })

  test('a step id is there once in the whole workflow', () => {
    const nested = { kind: 'repeat', id: 'loop', title: 'Loop', until: 'true', max: 2, steps: [read('a')] }
    expect(onlyProblem(WorkflowSchema, withSteps(read('a'), nested), 'steps[1].steps[0].id')).toContain('"a" is there twice')
    expect(places(WorkflowSchema, workflow({ steps: [end('a')], on_failure: { steps: [end('a')] } }))).toEqual(['on_failure.steps[0].id wrong_value'])
    expect(places(WorkflowSchema, withSteps(read('a', { on_failure: { steps: [end('a')], then: 'stop' } })))).toEqual(['steps[0].on_failure.steps[0].id wrong_value'])
    expect(places(WorkflowSchema, withSteps({ kind: 'choose', id: 'c', title: 'C', branches: [{ id: 'x', title: 'X', when: 'true', steps: [end('a')] }], otherwise: { steps: [end('a')] } }))).toEqual(['steps[0].otherwise.steps[0].id wrong_value'])
  })

  test('a loop has a maximum, and it is 50', () => {
    const loop = { kind: 'repeat', id: 'loop', title: 'Loop', until: 'true', max: L.rounds, steps: [read('a')] }
    valid(StepSchema, loop)
    expect(onlyProblem(StepSchema, without(loop, 'max'), 'max')).toContain('A loop without an end is not possible')
    expect(places(StepSchema, { ...loop, max: L.rounds + 1 })).toEqual(['max too_large'])
    expect(places(StepSchema, { ...loop, max: 0 })).toEqual(['max wrong_value'])
  })

  test('an action is not repeated when something may have happened', () => {
    const action = (errors: string) => ({ kind: 'action', id: 'a', title: 'A', action: 'book', retry: { attempts: 3, wait: '5s', errors } })
    valid(StepSchema, action('before_effect'))
    expect(onlyProblem(StepSchema, action('any_error'), 'retry.errors')).toContain('proven that nothing has happened')
    valid(StepSchema, read('a', { retry: { attempts: L.attempts, wait: '5s', errors: 'any_error' } }))
    expect(places(StepSchema, read('a', { retry: { attempts: L.attempts + 1, wait: '5s' } }))).toEqual(['retry.attempts too_large'])
  })

  test('an action without on_failure has a valid shape: the whole check refuses it (PKG-4)', () => {
    valid(StepSchema, { kind: 'action', id: 'a', title: 'A', action: 'book' })
    valid(StepSchema, { kind: 'choose', id: 'c', title: 'C', branches: [{ id: 'x', title: 'X', when: 'true', steps: [end('e')] }] })
  })

  test('a field that this kind of step does not have is refused by its name', () => {
    expect(places(StepSchema, { ...end('e'), retry: { attempts: 1, wait: '1s' } })).toEqual(['retry unknown_field'])
    expect(onlyProblem(StepSchema, read('a', { depends_on: ['b'] }), 'depends_on')).toContain('Write "after"')
    expect(onlyProblem(StepSchema, { id: 'a', title: 'A', kind: 'shell' }, 'kind')).toContain('"agent", "read", "rule"')
    expect(onlyProblem(StepSchema, read('a', { on_failure: 'retry' }), 'on_failure')).toContain('"stop", "continue", or { steps')
  })

  test('a wait has one reason, and an event has a key and an end', () => {
    const wait = (change: object) => ({ kind: 'wait', id: 'w', title: 'W', ...change })
    expect(onlyProblem(StepSchema, wait({}), '')).toContain('None is there')
    expect(onlyProblem(StepSchema, wait({ for: '1d', until: '${input.day}' }), '')).toContain('"for" and "until"')
    expect(places(StepSchema, wait({ event: 'paid' }))).toEqual(['key wrong_value', 'deadline wrong_value'])
    expect(places(StepSchema, wait({ for: '1d', key: 'x' }))).toEqual(['key wrong_value'])
  })

  test('branches: 60 are possible, and an id is there once', () => {
    const branches = (count: number) => ({ kind: 'choose', id: 'c', title: 'C', branches: Array.from({ length: count }, (_, index) => ({ id: `b-${index}`, title: 'B', when: 'true', steps: [end(`e-${index}`)] })) })
    valid(StepSchema, branches(L.branches))
    expect(places(StepSchema, branches(L.branches + 1))).toEqual(['branches too_large'])
    const twice = branches(2)
    twice.branches[1]!.id = 'b-0'
    expect(places(StepSchema, twice)).toEqual(['branches[1].id wrong_value'])
    expect(places(StepSchema, { ...branches(1), branches: [] })).toEqual(['branches wrong_value'])
  })

  test('numbers with a point are refused in what a step hands on, at their place', () => {
    expect(onlyProblem(StepSchema, read('a', { with: { lines: [{ price: 0.1 }] } }), 'with.lines[0].price')).toContain('Write "0.10".')
    valid(StepSchema, read('a', { with: { lines: [{ price: '0.10', count: 3, gift: false, note: null }] } }))
    expect(places(StepSchema, read('a', { with: { text: long(L.template + 1) } }))).toEqual(['with.text wrong_value'])
    expect(places(StepSchema, read('a', { with: { 'a-b': 1 } }))).toEqual(['with.a-b wrong_value'])
  })

  test('the time zone, the deadline and the case', () => {
    expect(onlyProblem(WorkflowSchema, workflow({ time_zone: 'CET+1' }), 'time_zone')).toContain('Europe/Berlin')
    expect(onlyProblem(WorkflowSchema, workflow({ deadline: 5 }), 'deadline')).toContain('"5d" for days')
    expect(onlyProblem(WorkflowSchema, workflow({ deadline: '0d' }), 'deadline')).toContain('"48h"')
    expect(places(WorkflowSchema, workflow({ case: {} }))).toEqual(['case.key missing'])
    expect(places(WorkflowSchema, workflow({ case: { key: ' ' } }))).toEqual(['case.key wrong_value'])
  })

  test('one that decides about a person says to this person at every end what was decided, and how to ask for a review', () => {
    const about = { person: 'the customer', review: { by: 'role:shop-head', how: 'Write to us.' } }
    const told = { ...end('over'), message: 'You get it.' }
    const deciding = (change: object, ...steps: unknown[]) => ({ ...withSteps(...steps), decides_about: { ...about, ...change } })
    valid(WorkflowSchema, deciding({}, told))
    // without the mark, an end needs no words
    valid(WorkflowSchema, withSteps(end('over')))
    expect(onlyProblem(WorkflowSchema, deciding({}, end('over')), 'steps[0].message')).toContain('Say to this person')
    const inside = { kind: 'choose', id: 'c', title: 'C', branches: [{ id: 'a', title: 'A', when: 'true', steps: [end('inside')] }], otherwise: { steps: [told] } }
    expect(places(WorkflowSchema, deciding({}, inside))).toEqual(['steps[0].branches[0].steps[0].message wrong_value'])
    expect(places(WorkflowSchema, { ...deciding({}, told), on_failure: { steps: [end('late')] } })).toEqual(['on_failure.steps[0].message wrong_value'])
    expect(onlyProblem(WorkflowSchema, deciding({}, read('a')), 'decides_about')).toContain('needs a step of the kind "end"')
    expect(places(WorkflowSchema, deciding({ review: { by: 'shop-head', how: 'x' } }, told))).toEqual(['decides_about.review.by wrong_value'])
    expect(places(WorkflowSchema, deciding({ review: { by: 'role:shop-head' } }, told))).toEqual(['decides_about.review.how missing'])
    expect(places(WorkflowSchema, deciding({ person: 'x'.repeat(L.title + 1) }, told))).toEqual(['decides_about.person wrong_value'])
  })

  test('triggers: four kinds, their ids once, and at most 20', () => {
    const triggers = (count: number) => workflow({ triggers: Array.from({ length: count }, (_, index) => ({ kind: 'api', id: `t-${index}` })) })
    valid(WorkflowSchema, triggers(L.triggers))
    expect(places(WorkflowSchema, triggers(L.triggers + 1))).toEqual(['triggers too_large'])
    expect(onlyProblem(WorkflowSchema, workflow({ triggers: [{ kind: 'mail', id: 'a' }] }), 'triggers[0].kind')).toContain('"schedule"')
    expect(places(WorkflowSchema, workflow({ triggers: [{ kind: 'api', id: 'a' }, { kind: 'manual', id: 'a' }] }))).toEqual(['triggers[1].id wrong_value'])
    expect(places(WorkflowSchema, workflow({ triggers: [{ kind: 'event', id: 'a' }] }))).toEqual(['triggers[0].proof missing'])
  })
  test('a start by a person can be open to roles, each once, and no other start can', () => {
    const start = (open_to: unknown, more: object = { kind: 'manual' }) => workflow({ triggers: [{ id: 'a', open_to, ...more }] })
    valid(WorkflowSchema, start(['role:employee', 'role:finance-lead']))
    valid(WorkflowSchema, start(Array.from({ length: L.openTo }, (_, index) => `role:r-${index}`)))
    expect(places(WorkflowSchema, start(Array.from({ length: L.openTo + 1 }, (_, index) => `role:r-${index}`)))).toEqual(['triggers[0].open_to too_large'])
    expect(places(WorkflowSchema, start([]))).toEqual(['triggers[0].open_to wrong_value'])
    expect(onlyProblem(WorkflowSchema, start(['role:employee', 'role:employee']), 'triggers[0].open_to[1]')).toBe('The role "role:employee" is there twice.')
    for (const wrong of ['employee', 'person:mia@acme.test', 'role:*', 'role:']) expect([wrong, places(WorkflowSchema, start([wrong])).length]).toEqual([wrong, 1])
    // a program, another system and the clock have no role that a package names
    for (const more of [{ kind: 'api' }, { kind: 'event', proof: 'signature' }, { kind: 'schedule', cron: '0 6 * * *' }]) expect([more.kind, places(WorkflowSchema, start(['role:employee'], more)).length]).toEqual([more.kind, 1])
  })

  test('schedules', () => {
    for (const good of ['0 6 * * 1-5', '30 2 * * *', '*/15 8-18 1,15 JAN-MAR MON', '0 0 29 2 *', '0 0 * * 7']) expect([good, cronProblem(good)]).toEqual([good, null])
    for (const bad of ['', '0 6 * *', '0 6 * * * *', '60 6 * * *', '0 24 * * *', '0 0 0 * *', '0 0 * 13 *', '0 0 * * 8', '0 0 * * FOO', '5-1 * * * *', '*/0 * * * *', '@daily', 'a b c d e']) expect([bad, cronProblem(bad) === null]).toEqual([bad, false])
  })
})

describe('the order of steps', () => {
  test('without "after" a list is a sequence, and an empty "after" begins at once', () => {
    const list = [read('a'), read('b'), read('c', { after: [] }), read('d', { after: ['b', 'c'] })] as Step[]
    expect([...stepsBefore(list)]).toEqual([['a', []], ['b', ['a']], ['c', []], ['d', ['b', 'c']]])
  })

  test('everything that is finished before a step: also what the steps before it waited for', () => {
    const list = [read('a'), read('b'), read('c', { after: [] }), read('d', { after: ['b', 'c'] }), read('e', { after: ['d', 'gone'] })] as Step[]
    const before = finishedBefore(list)
    // in any order, and more than once
    expect(['e', 'a', 'd', 'c', 'b', 'e'].map((id) => [...before(id)].sort().join(' '))).toEqual(['a b c d gone', '', 'a b c', '', 'a', 'a b c d gone'])
    expect([...before('gone')]).toEqual([])
    // in a circle each one stands before itself, whichever is asked first
    const circle = [read('a', { after: ['c'] }), read('b', { after: ['a'] }), read('c', { after: ['b'] }), read('d', { after: ['b'] })] as Step[]
    for (const first of ['a', 'b', 'c', 'd']) {
      const round = finishedBefore(circle)
      expect([first, 'a', 'b', 'c', 'd'].map((id) => [...round(id)].sort().join(''))).toEqual(Array(5).fill('abc'))
    }
  })

  test('two hundred steps that each name all earlier ones are gone through once', () => {
    let asked = 0
    const names = Array.from({ length: 200 }, (_, index) => `s${index}`)
    const list = names.map((id, index) => read(id, { after: new Proxy(names.slice(0, index), { get: (all, key) => (typeof key === 'string' && /^\d+$/.test(key) && asked++, Reflect.get(all, key) as unknown) }) })) as Step[]
    const before = finishedBefore(list)
    expect(names.map((id) => before(id).size)).toEqual(names.map((_, index) => index))
    expect(asked).toBeLessThan(200 * 200)
  })

  test('every step is visited once with its place', () => {
    const seen: string[] = []
    walkSteps(fullWorkflow, (step, path) => seen.push(`${path.join('.')} ${step.id}`))
    expect(seen).toContain('steps.3.branches.0.steps.0.on_failure.steps.0 help')
    expect(seen).toContain('steps.3.otherwise.steps.0 refused')
    expect(seen).toContain('steps.5.steps.0 line-read')
    expect(seen).toContain('on_failure.steps.0 overdue')
    expect(new Set(seen).size).toBe(seen.length)
  })

  test('the places in a run: steps in the order of the file, items in that of their list, and a step in the run that another one has started', () => {
    const inner = (id: string, workflow: string) => ({ id, title: id, kind: 'workflow', workflow }) as unknown as Step
    const each = (id: string, steps: Step[]) => ({ id, title: id, kind: 'each', items: '${input.list}', steps }) as unknown as Step
    const flows = {
      day: { steps: [read('zebra'), each('letters', [inner('second', 'pay'), inner('first', 'pay')]), read('ant')] as Step[] },
      pay: { steps: [read('look'), read('book'), each('again', [inner('deeper', 'pay')])] as Step[] },
    }
    const places = ['zebra', 'second/1>look', 'second/2>look', 'second/2>book', 'second/2>deeper/1>book', 'second/2>deeper/2>book', 'second/10>book', 'second/10>book/back-1', 'first/1>book', 'ant']
    for (const start of [places, places.toReversed(), [...places].sort()]) expect(start.toSorted(byPlace(flows, 'day'))).toEqual(places)
    // of what the package does not know, such as the step of an agent that is tested alone, only the name can count
    expect(['book/10', 'agent/2/call-1', 'book/2', 'agent/1/call-3'].sort(byPlace(flows, 'constructor'))).toEqual(['agent/1/call-3', 'agent/2/call-1', 'book/2', 'book/10'])
  })
})

test('a value that is too deep or refers to itself is refused before it is checked', () => {
  let deep: Record<string, unknown> = end('e') as unknown as Record<string, unknown>
  for (let index = 0; index < 20_000; index++) deep = { kind: 'repeat', id: 'r', title: 'R', until: 'true', max: 1, steps: [deep] }
  expect(problemsOf(WorkflowSchema, withSteps(deep)).map((problem) => problem.code)).toEqual(['too_large'])
  const circle: Record<string, unknown> = { kind: 'repeat', id: 'r', title: 'R', until: 'true', max: 1 }
  circle.steps = [circle]
  expect(problemsOf(WorkflowSchema, withSteps(circle)).map((problem) => problem.code)).toEqual(['too_large'])
  const wide = { a: Array.from({ length: 1000 }, () => 'x') } as Record<string, unknown>
  const billion = Array.from({ length: 1000 }, () => wide)
  expect(problemsOf(WorkflowSchema, withSteps(billion)).map((problem) => problem.code)).toEqual(['too_large'])
})
