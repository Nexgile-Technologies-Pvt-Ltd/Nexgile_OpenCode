import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { RunEvent } from '../../contracts/index.ts'
import { buildCase } from '../build.ts'
import { type MadeUpCase, notesOf } from '../made-up-case.ts'
import { PackageTexts } from '../package-texts.ts'
import type { SeenAsk, SeenCase, SeenRun, SeenStep } from '../seen.ts'

const T0 = Date.parse('2026-11-02T08:00:00Z')
const at = (minutes: number): Date => new Date(T0 + minutes * 60_000)

const PACKAGE = {
  manifest: { package: 'letters' },
  workflows: {
    letter: {
      name: 'Letter',
      input: { letter: { type: 'text' } },
      steps: [
        { id: 'look', kind: 'action', action: 'send-letter' },
        { id: 'items', kind: 'each', steps: [{ id: 'first', kind: 'ask' }, { id: 'second', kind: 'ask' }, { id: 'paid', kind: 'wait', event: 'paid', deadline: '3d' }] },
        { id: 'decide', kind: 'approval', title: 'Decide', role: 'boss', stand_in: { role: 'deputy' } },
        { id: 'check', kind: 'workflow', package: 'credit', release: '^1.0', workflow: 'check-customer', expects: { output: { type: 'object', properties: {} } } },
        { id: 'tell', kind: 'workflow', package: 'credit', release: '^1.0', workflow: 'told', expects: {} },
        { id: 'own', kind: 'workflow', workflow: 'letter' },
        { id: 'end', kind: 'end', result: 'sent' },
      ],
    },
  },
  reads: { customer: { connection: 'crm', call: {}, input: { type: 'object', properties: {} } } },
  actions: { 'send-letter': { connection: 'crm', call: {}, input: { type: 'object', properties: { to: { type: 'string' }, askedBy: { type: 'string', from_person: 'email' } } } } },
  connections: { connections: { crm: { kind: 'http' } } },
  agents: { writer: { instructions: 'We sit in Rosenweg 12. Ask the Klein family of products about AB-1200 until 3 January 2027.' } },
  documents: {},
  policies: { base: 'permit(principal in Role::"clerk", action, resource);' },
  facts: { hours: 'Open until 24 December 2026.' },
  tests: { one: { description: 'Petra Haferkamp has AB-9999.' } },
} as unknown as AgentPackage

const run = (own: Partial<SeenRun> = {}): SeenRun => ({ id: 'run-1', workflow: 'letter', place: '', state: 'done', startedAt: at(0), startedBy: { kind: 'person', id: 'person-9' } as never, input: { letter: 'Hello' }, output: null, steps: [], events: [], asks: [], kept: [], done: [], ...own })
const seen = (...runs: [SeenRun, ...SeenRun[]]): SeenCase => ({ key: 'c-1', package: 'letters', releaseId: 'r-1', runs, files: new Map() })
const ask = (own: Partial<SeenAsk> = {}): SeenAsk => ({ id: 'a-1', kind: 'approval', requestKey: 'decide', role: 'role:boss', standIn: null, askedAt: at(1), deadlineAt: at(60), standInAskedAt: null, endedAt: at(9), end: 'answered', said: [], answer: null, ...own }) as SeenAsk
const said = (own: object = {}) => ({ person: 'person-1', role: 'role:boss', answer: 'yes', asStandIn: false, at: at(5), reason: null, wanted: null, ...own }) as unknown as SeenAsk['said'][number]
const step = (own: Partial<SeenStep>): SeenStep => ({ key: 'end', step: 'end', kind: 'end', state: 'done', input: null, output: null, startedAt: at(2), endedAt: at(3), ...own })
const asked = (requestKey: string, input: object, minute: number, kind: 'read' | 'action' = 'read') =>
  ({ at: at(minute), event: { type: 'action.asked', requestKey, agentId: null, forPerson: null, tool: { kind, id: kind === 'read' ? 'customer' : 'send-letter' }, input } as unknown as RunEvent })
const done = (requestKey: string, output: unknown, minute: number) => ({ at: at(minute), event: { type: 'action.done', requestKey, output } as unknown as RunEvent })
const failed = (requestKey: string, by: string, minute: number, type = 'action.failed') => ({ at: at(minute), event: { type, requestKey, problem: { code: 'rejected', message: 'Petra Haferkamp is locked', by } } as unknown as RunEvent })

const built = (one: SeenCase, rolesOfStarter: string[] = []) => {
  const made = buildCase(PACKAGE, one, { rolesOfStarter })
  if ('problem' in made) throw new Error(made.problem)
  return made
}

describe('which run can be a test', () => {
  test.each([
    ['conversation', { workflow: 'chat:writer' }], ['asked', { workflow: 'ask:writer' }], ['canceled', { state: 'canceled' }], ['not_over', { state: 'running' }], ['not_over', { state: 'waiting' }], ['no_workflow', { workflow: 'gone' }], ['no_workflow', { workflow: 'toString' }],
  ] as const)('%s', (problem, own) => {
    expect(buildCase(PACKAGE, seen(run(own as Partial<SeenRun>)), { rolesOfStarter: [] })).toEqual({ problem })
  })

  test('one that asked for more than a test can hold is refused, and not cut', () => {
    const events = Array.from({ length: 3000 }, (_, index) => [asked(`r${index}`, { no: `K-${index}` }, index), done(`r${index}`, { name: `N${index}` }, index)]).flat()
    expect(buildCase(PACKAGE, seen(run({ events })), { rolesOfStarter: [] })).toEqual({ problem: 'too_much' })
  })
})

describe('what a person has to know of it', () => {
  test('that something came from outside which the step could not use', () => {
    const notes = (own: Partial<SeenStep>) => built(seen(run({ steps: [step({ key: 'paid', step: 'paid', kind: 'wait', ...own })] }))).notes
    expect(notes({ state: 'failed', problem: { code: 'output', message: 'It brought something else' } })).toEqual(['waited_for_event'])
    expect([notes({ output: {} }), notes({ state: 'failed', problem: { code: 'no_event', message: 'It did not come' } }), notes({ state: 'skipped' })]).toEqual([[], [], []])
  })
  test('that something came in locked or signed, because a test has other keys', () => {
    const pkg = { ...PACKAGE, workflows: { letter: { ...PACKAGE.workflows.letter!, steps: [...(['decrypt', 'check', 'encrypt', 'sign'] as const).map((does) => ({ id: does, kind: 'protect', do: does, way: 'openpgp', key: 'north', value: '${input.letter}' })), { id: 'end', kind: 'end', result: 'sent' }] } } } as unknown as AgentPackage
    const notes = (id: string, own: Partial<SeenStep> = {}) => {
      const made = buildCase(pkg, seen(run({ steps: [step({ key: id, step: id, kind: 'protect', ...own })] })), { rolesOfStarter: [] })
      return 'problem' in made ? made.problem : made.notes
    }
    expect([notes('decrypt'), notes('check'), notes('decrypt', { state: 'failed', problem: { code: 'not_opened', message: 'It cannot be opened' } })]).toEqual([['encrypted'], ['encrypted'], ['encrypted']])
    expect([notes('encrypt'), notes('sign'), notes('decrypt', { state: 'skipped' })]).toEqual([[], [], []])
  })
  test('that nobody knows how an action ended', () => {
    const { notes, shape } = built(seen(run({ events: [asked('s1', { to: 'x' }, 1, 'action')] })))
    expect([notes, shape.recorded]).toEqual([['no_known_end'], []])
  })
})

describe('what the systems answered', () => {
  test('the refusal of a system is in the test, and that of the Runtime itself is not', () => {
    const { shape, data } = built(seen(run({ events: [asked('a', { no: 'K-1' }, 1), failed('a', 'system', 2), asked('b', { no: 'K-2' }, 3), failed('b', 'runtime', 4, 'action.refused')] })))
    expect(shape.recorded).toEqual([{ kind: 'read', id: 'customer', code: 'rejected' }])
    expect(data.recorded).toEqual([{ with: { no: 'K-1' }, message: 'Petra Haferkamp is locked' }])
  })
  test('a long message is cut before an emoji: half of one makes a file that no Runtime reads', () => {
    const problem = (message: string) => [{ at: at(2), event: { type: 'action.failed', requestKey: 'a', problem: { code: 'rejected', message, by: 'system' } } as unknown as RunEvent }]
    const { data } = built(seen(run({ events: [asked('a', { no: 'K-1' }, 1), ...problem(`${'m'.repeat(999)}👎 no`)] })))
    expect(data.recorded).toEqual([{ with: { no: 'K-1' }, message: 'm'.repeat(999) }])
  })
  test('who the person of the case was is in no test: the Runtime writes the person of the test in (FIN-7)', () => {
    const input = { to: 'K-1', askedBy: 'petra@example.test' }
    const { data } = built(seen(run({ events: [asked('s1', input, 1, 'action'), done('s1', { id: 'L-1' }, 1)], done: [{ action: 'send-letter', requestKey: 's1', input }] as unknown as SeenRun['done'] })))
    expect(data.recorded).toEqual([{ with: { to: 'K-1' }, gave: { id: 'L-1' } }])
    expect(data.expect.actions).toEqual([{ with: { to: 'K-1' } }])
  })
  test('a system that was away for a moment is no part of the case', () => {
    const { shape, data } = built(seen(run({ events: [asked('a', { no: 'K-1' }, 1), failed('a', 'system', 2), asked('a2', { no: 'K-1' }, 3), done('a2', { name: 'Petra' }, 4)] })))
    expect([shape.recorded, data.recorded]).toEqual([[{ kind: 'read', id: 'customer' }], [{ with: { no: 'K-1' }, gave: { name: 'Petra' } }]])
  })
  test('the same answer to the same question stands once, and another one later says from when on', () => {
    const { shape, data } = built(seen(run({ events: [asked('a', { no: 'K-1' }, 1), done('a', { open: 5 }, 1), asked('b', { no: 'K-1' }, 2), done('b', { open: 5 }, 2), asked('c', { no: 'K-1' }, 90), done('c', { open: 0 }, 90)] })))
    expect(data.recorded.map(({ gave }) => gave)).toEqual([{ open: 5 }, { open: 0 }])
    expect(shape.recorded.map(({ after }) => after === undefined)).toEqual([true, true])
    // time passes in a test only while it waits for a person
    const waited = built(seen(run({ asks: [ask({ askedAt: at(3), endedAt: at(80), said: [said({ at: at(80) })] })], events: [asked('a', { no: 'K-1' }, 1), done('a', { open: 5 }, 1), asked('c', { no: 'K-1' }, 90), done('c', { open: 0 }, 90)] })))
    expect(waited.shape.recorded[1]!.after).toBeDefined()
  })
  test('the number of the run itself is not what a system has to be asked with', () => {
    expect(built(seen(run({ events: [asked('a', { no: 'K-1', trace: 'run-1' }, 1), done('a', null, 1)] }))).data.recorded).toEqual([{ with: { no: 'K-1' }, gave: null }])
  })
})

describe('what flows and agents of other packages answered', () => {
  const call = (own: Partial<SeenStep> = {}): SeenStep => step({ key: 'check', step: 'check', kind: 'workflow', input: { no: 'K-1' }, output: { onAccount: true }, startedAt: at(1), endedAt: at(125), ...own })
  const helper = (key: string, input: object, minute: number) => ({ at: at(minute), event: { type: 'helper.asked', step: key, helper: 'credit/expert', input } as unknown as RunEvent })
  const ends = (key: string, minute: number, end: object) => ({ at: at(minute), event: { type: 'step.finished', step: key, result: 'done', output: null, problem: null, ...end } as unknown as RunEvent })
  const others = (one: SeenRun) => {
    const { shape, data } = built(seen(one))
    return shape.others!.map((of, index) => ({ ...of, ...data.others![index]! }))
  }

  test('with what it was asked, what came back and how long it took', () => {
    expect(others(run({ steps: [call()] }))).toEqual([{ package: 'credit', kind: 'workflow', id: 'check-customer', takes: '124m', with: { no: 'K-1' }, gave: { onAccount: true } }])
    expect(others(run({ steps: [call({ endedAt: at(1), input: null })] }))).toEqual([{ package: 'credit', kind: 'workflow', id: 'check-customer', gave: { onAccount: true } }])
    // a workflow of this package is no other one, and nobody knows the end of one that is still open
    expect(others(run({ steps: [call({ key: 'own', step: 'own' }), call({ state: 'running' as never, endedAt: null })] }))).toEqual([])
    // what nobody expects back is not named
    expect(others(run({ steps: [call({ key: 'tell', step: 'tell', output: null })] }))).toEqual([{ package: 'credit', kind: 'workflow', id: 'told', takes: '124m', with: { no: 'K-1' } }])
  })
  test('why it failed, and not a failure that was tried again', () => {
    const problem = { code: 'run_failed', message: 'The run of "credit/check-customer" ended as failed.' }
    const broken = call({ state: 'failed', output: null, problem, endedAt: at(1) })
    expect(others(run({ steps: [broken] }))).toEqual([{ package: 'credit', kind: 'workflow', id: 'check-customer', code: 'run_failed', with: { no: 'K-1' }, message: problem.message }])
    expect(others(run({ steps: [call({ key: 'check/1', endedAt: at(1) }), { ...broken, key: 'check/2' }] }))).toEqual([{ package: 'credit', kind: 'workflow', id: 'check-customer', with: { no: 'K-1' }, gave: { onAccount: true } }])
  })
  test('an agent that another one has asked, and the one that asks for more comes first', () => {
    const events = [helper('write/credit.expert/1', {}, 1), ends('write/credit.expert/1', 1, { output: { why: 'late' } }), helper('write/credit.expert/2', { no: 'K-1' }, 2), ends('write/credit.expert/2', 2, { result: 'failed', problem: { code: 'overdue', message: 'Too late' } }), helper('write/credit.expert/3', { no: 'K-2' }, 3)]
    expect(others(run({ events, input: { no: 'K-1' } }))).toEqual([{ package: 'credit', kind: 'agent', id: 'expert', code: 'overdue', with: { no: 'K-1' }, message: 'Too late' }, { package: 'credit', kind: 'agent', id: 'expert', gave: { why: 'late' } }])
  })
  test('what it gave is known afterwards, and the time that it took counts in the test', () => {
    const { data, shape } = built(seen(run({ steps: [call({ output: { contract: 'V-77' } })], events: [asked('a', { no: 'V-77' }, 1), done('a', { open: 5 }, 1), asked('b', { no: 'V-77' }, 130), done('b', { open: 0 }, 130)] })))
    expect(data.recorded.map(({ with: asked }) => asked)).toEqual([{ no: 'V-77' }, { no: 'V-77' }])
    expect(shape.recorded.map(({ after }) => after)).toEqual([undefined, '124m'])
  })
})

test('the pages of the web are told apart by their address, and a browser gives one of them', () => {
  const pkg = { ...PACKAGE, reads: { ...PACKAGE.reads, page: { connection: 'the-web', call: {} }, browser: { connection: 'the-web', call: {} } }, connections: { connections: { 'the-web': { kind: 'web' } } } } as unknown as AgentPackage
  const read = (id: string, output: unknown, minute: number) => [
    { at: at(minute), event: { type: 'action.asked', requestKey: `r${minute}`, agentId: null, forPerson: null, tool: { kind: 'read', id }, input: {} } as unknown as RunEvent },
    { at: at(minute), event: { type: 'action.done', requestKey: `r${minute}`, output, documents: [] } as unknown as RunEvent },
  ]
  const [hamburg, bremen] = ['https://customs.example.com/hamburg', 'https://customs.example.com/bremen']
  const made = buildCase(pkg, seen(run({ events: [
    ...read('page', [{ title: 'Opening hours', address: hamburg, place: 'Mornings', text: 'From 7:30.', changed_at: '2026-10-01T08:00:00.000Z' }, { title: 'Opening hours', address: hamburg, place: 'Evenings', text: 'Until 16:00.' }], 1),
    ...read('page', [{ title: 'Opening hours', address: bremen, place: '', text: 'From 8:00.' }], 2),
    ...read('browser', { title: 'Calculator', address: 'https://customs.example.com/calculator', text: 'Write the value of the goods.', controls: [] }, 3),
    // what is no page of the internet cannot stand in a test
    ...read('page', [{ title: 'Inside', address: 'http://10.0.0.7/x', text: 'No.' }, { title: 'Nowhere', text: 'No.' }], 4),
  ] })), { rolesOfStarter: [] })
  if ('problem' in made) throw new Error(made.problem)
  expect(made.shape.start).toHaveLength(1)
  expect(made.data.start).toEqual([[
    { address: hamburg, title: 'Opening hours', text: '# Mornings\nFrom 7:30.\n\n# Evenings\nUntil 16:00.', changed_at: '2026-10-01T08:00:00.000Z' },
    { address: bremen, title: 'Opening hours', text: 'From 8:00.' },
    { address: 'https://customs.example.com/calculator', title: 'Calculator', text: 'Write the value of the goods.' },
  ]])
  expect(made.data.recorded).toEqual([])
})

test('a document that an earlier case has brought is there with its key, and one that this case brings is not', () => {
  const pkg = {
    ...PACKAGE, reads: { answers: { connection: 'solved', call: {}, input: { type: 'object', properties: {} } } }, connections: { connections: { solved: { kind: 'knowledge', base: 'solutions' } } },
    workflows: { letter: { name: 'Letter', input: {}, steps: [{ id: 'known', kind: 'keep-in-knowledge', connection: 'solved', look: true }, { id: 'keep', kind: 'keep-in-knowledge', connection: 'solved' }, { id: 'end', kind: 'end', result: 'sent' }] } },
  } as unknown as AgentPackage
  const of = (id: string, output: unknown, minute: number, own: Partial<SeenStep> = {}) => step({ key: id, step: id, kind: 'keep-in-knowledge', output: output as never, startedAt: at(minute), endedAt: at(minute), ...own })
  const kept = (documents: object[], minute: number) => ({ at: at(minute), event: { type: 'knowledge.kept', v: 1, step: 'keep', base: 'solutions', what: 'put', count: documents.length, change: 3, documents } as unknown as RunEvent })
  const found = (title: string, text: string, minute: number) => [
    { at: at(minute), event: { type: 'action.asked', requestKey: `r${minute}`, agentId: null, forPerson: null, tool: { kind: 'read', id: 'answers' }, input: {} } as unknown as RunEvent },
    { at: at(minute), event: { type: 'action.done', requestKey: `r${minute}`, output: [{ title, text, place: '' }], documents: [] } as unknown as RunEvent },
  ]
  const make = (steps: SeenStep[], events: SeenRun['events']) => {
    const made = buildCase(pkg, seen(run({ steps, events })), { rolesOfStarter: [] })
    if ('problem' in made) throw new Error(made.problem)
    return made
  }
  // it was new: the test brings it itself, also when the case has found it afterwards
  const fresh = make([of('known', { key: 't-7', isThere: false }, 1), of('keep', { key: 't-7', wasThere: false }, 2)], [kept([{ key: 't-7', title: 'Stripes', wasThere: false }], 2), ...found('Stripes', 'Clean the glass.', 3), ...found('Toner', 'Shake it.', 4)])
  expect(fresh.data.start).toEqual([[{ title: 'Toner', text: 'Shake it.' }]])
  expect(fresh.notes).toEqual([])
  // an earlier case has brought it. One that this case brings twice was not there before
  const again = make([of('known', { documents: [{ key: 't-7', isThere: true, title: 'Stripes' }, { key: 't-8', isThere: false }] }, 1)], [kept([{ key: 't-8', title: 'New', wasThere: false }, { key: 't-9', title: 'Stripes', wasThere: true }], 2), kept([{ key: 't-8', title: 'New', wasThere: true }], 5), ...found('Stripes', 'Clean the glass.', 3)])
  expect(again.shape.start).toEqual([{ connection: 'solved', documents: [{}, {}] }])
  expect(again.data.start).toEqual([[{ key: 't-7', title: 'Stripes', text: 'Clean the glass.' }, { key: 't-9', title: 'Stripes', text: 'Stripes' }]])
  // the test has a base of its own, and nobody says no there
  const problem = { code: 'refused_by_owner', message: 'The owner has said no.' }
  expect(make([of('keep', null, 2, { state: 'failed', problem })], []).notes).toEqual(['not_kept'])
  expect(make([of('keep', null, 2, { state: 'failed', problem: { ...problem, code: 'empty' } })], []).notes).toEqual([])
})

describe('the one for whom it worked', () => {
  test('has the roles that a policy asks for, and no others', () => {
    expect(built(seen(run()), ['role:clerk', 'role:boss']).shape.person).toEqual({ roles: ['role:clerk'] })
    expect(built(seen(run()), ['role:boss']).shape.person).toBeNull()
    expect(built(seen(run({ startedBy: { kind: 'trigger', id: 'mail' } as never })), ['role:clerk']).shape.person).toBeNull()
  })
})

describe('what people said', () => {
  const answersOf = (own: Partial<SeenAsk>) => built(seen(run({ asks: [ask(own)] })))
  test('yes and no, with the reason beside what is looked through', () => {
    const { shape, data } = answersOf({ said: [said({ answer: 'no', reason: 'Ask Petra' })] })
    expect(shape.answers).toEqual([{ step: 'decide', by: 'role:boss', answer: 'no', after: '4m' }])
    expect(data.answers).toEqual([{ reason: 'Ask Petra' }])
  })
  test('nobody, also not the stand-in', () => {
    expect(answersOf({ end: 'over' }).shape.answers).toEqual([{ step: 'decide', by: 'role:boss', answer: 'none' }])
    expect(answersOf({ end: 'over', standIn: 'role:deputy', standInAskedAt: at(30) }).shape.answers).toEqual([{ step: 'decide', by: 'role:boss', answer: 'none' }, { step: 'decide', by: 'role:deputy', answer: 'none' }])
  })
  test('the stand-in, after the one who was asked said nothing', () => {
    expect(answersOf({ standIn: 'role:deputy', standInAskedAt: at(30), said: [said({ asStandIn: true, at: at(32), role: 'role:deputy' })] }).shape.answers).toEqual([
      { step: 'decide', by: 'role:boss', answer: 'none' }, { step: 'decide', by: 'role:deputy', answer: 'yes', after: '2m' },
    ])
  })
  test('nothing of a question that was taken back before the run stood still, or asked once more because it had changed', () => {
    expect(answersOf({ end: 'withdrawn' }).shape.answers).toEqual([])
    const again = built(seen(run({ state: 'overdue', asks: [ask({ end: 'withdrawn', said: [said()], peopleNeeded: 1 }), ask({ askedAt: at(9), endedAt: at(20), said: [said({ at: at(12) })] })] })))
    expect(again.shape.answers).toEqual([{ step: 'decide', by: 'role:boss', answer: 'yes', after: '3m' }])
  })
  test('nobody, when the time of the run was over first, or when something else came for which it waited', () => {
    const none = { step: 'decide', by: 'role:boss', answer: 'none' as const }
    const answers = (own: Partial<SeenAsk>, more: Partial<SeenRun>) => built(seen(run({ ...more, asks: [ask({ end: 'withdrawn', ...own }), ...(more.asks ?? [])] }))).shape.answers
    expect(answers({}, { state: 'overdue' })).toEqual([none])
    expect(answers({ standIn: 'role:deputy', standInAskedAt: at(5) }, { state: 'overdue' })).toEqual([none, { ...none, by: 'role:deputy' }])
    // it was asked when the run was over already
    expect(answers({ endedAt: at(1) }, { state: 'overdue' })).toEqual([])
    // the first of two has said yes, or both have
    expect(answers({ peopleNeeded: 2, said: [said()] }, { state: 'overdue' })).toEqual([{ ...none, answer: 'yes', after: '4m' }, none])
    expect(answers({ peopleNeeded: 2, said: [said(), said({ person: 'person-2', at: at(6) })] }, { state: 'overdue' })).toEqual([{ ...none, answer: 'yes', after: '4m' }, { ...none, answer: 'yes', after: '5m' }])
    // somebody else has answered in between, or a day was over; before it was asked or after it was taken back is not in between
    const other = (endedAt: Date) => ask({ id: 'a-2', requestKey: 'other', askedAt: at(0), endedAt, said: [said({ at: endedAt, answer: 'no' })] })
    expect([1, 7, 9, 10].map((minute) => answers({}, { state: 'failed', asks: [other(at(minute))] }).map(({ step }) => step))).toEqual([['other'], ['other', 'decide'], ['other', 'decide'], ['other']])
    expect(answers({}, { state: 'failed', steps: [step({ key: 'day', step: 'day', kind: 'wait', endedAt: at(8) })] })).toEqual([none])
  })
})

describe('what people said of the items of a list', () => {
  /** Two questions for each item, and somebody who answers one item completely before the next. */
  const both = (item: number, from: number): SeenAsk[] => ['first', 'second'].map((id, nth) => ask({ id: `${id}-${item}`, kind: 'question', requestKey: `${id}/${item}`, role: 'role:clerk', askedAt: at(from + nth), endedAt: at(from + nth), answer: { of: `${id}-${item}` }, said: [said({ role: 'role:clerk', at: at(from + nth) })] }))
  test('stands in the order of the list, because a test asks for all items at one time', () => {
    const asks = [...both(3, 1), ...both(1, 4), ...both(2, 8)]
    const { shape, data } = built(seen(run({ asks, steps: asks.map(({ requestKey, askedAt }) => step({ key: requestKey, step: requestKey.split('/')[0]!, kind: 'ask', startedAt: requestKey.startsWith('first') ? at(1) : askedAt, endedAt: askedAt })) })))
    expect(shape.answers.map((one, index) => [one.step, (data.answers[index]!.value as { of: string }).of])).toEqual([['first', 'first-1'], ['second', 'second-1'], ['first', 'first-2'], ['second', 'second-2'], ['first', 'first-3'], ['second', 'second-3']])
  })
})

describe('what came from outside', () => {
  const wait = (key: string, from: number, to: number | null, own: Partial<SeenStep> = {}): SeenStep => step({ key, step: 'paid', kind: 'wait', output: { paid: from }, startedAt: at(from), endedAt: to === null ? null : at(to), ...own })
  const eventsOf = (...steps: SeenStep[]) => {
    const { shape, data } = built(seen(run({ steps })))
    return shape.events!.map((one, index) => ({ ...one, ...data.events![index] }))
  }
  test('with what it brought and how long it took, and nothing where it brought nothing or came at once', () => {
    expect(eventsOf(wait('paid/1', 1, 121))).toEqual([{ step: 'paid', after: '2h', brings: { paid: 1 } }])
    expect(eventsOf(wait('paid/1', 1, 1, { output: {} }))).toEqual([{ step: 'paid' }])
  })
  test('in the order of the items, whichever came first', () => {
    // both wait when the test comes there, because in a test nothing before it takes time
    const begun = ['1', '2'].map((item) => step({ key: `first/${item}`, step: 'first', kind: 'ask', state: 'skipped', startedAt: at(1), endedAt: at(1) }))
    const events = eventsOf(...begun, wait('paid/2', 1, 1, { output: { no: 2 } }), wait('paid/1', 5, 65, { output: { no: 1 } }), wait('paid/3', 70, 71, { output: { no: 3 } }))
    expect(events).toEqual([{ step: 'paid', after: '1h', brings: { no: 1 } }, { step: 'paid', brings: { no: 2 } }, { step: 'paid', after: '1m', brings: { no: 3 } }])
    expect(eventsOf(wait('paid/10', 1, 2, { output: { no: 10 } }), wait('paid/9', 1, 2, { output: { no: 9 } })).map(({ brings }) => brings)).toEqual([{ no: 9 }, { no: 10 }])
  })
  test('one that never came has an entry only before another one of the same step, which would come in its place: too late for the deadline', () => {
    const over = { state: 'failed', output: null, problem: { code: 'no_event', message: 'It did not come' } } as const
    expect(eventsOf(wait('paid/1', 1, 4321, over))).toEqual([])
    expect(eventsOf(wait('paid/1', 1, 4321, over), wait('paid/2', 1, 3), wait('paid/3', 1, 4321, over))).toEqual([{ step: 'paid', after: '4d' }, { step: 'paid', after: '2m', brings: { paid: 1 } }])
    // the run was over before it came
    expect(eventsOf(wait('paid/1', 1, null, { state: 'canceled', output: null }), wait('paid/2', 1, 3))).toHaveLength(2)
  })
  test('what it brought is no invention of an agent that asks a system for it', () => {
    const { data } = built(seen(run({ steps: [wait('paid', 1, 2, { output: { no: 'K-77' } })], events: [asked('a', { no: 'K-77' }, 3), done('a', { open: 0 }, 3)] })))
    expect(data.recorded).toEqual([{ with: { no: 'K-77' }, gave: { open: 0 } }])
  })
})

describe('what stands in the package itself', () => {
  const texts = new PackageTexts(PACKAGE)
  test('is no secret, but only as a whole value', () => {
    expect([texts.has('AB-1200'), texts.has('Rosenweg 12'), texts.has('sent')]).toEqual([true, true, true])
    // a piece of another value, a word of a sentence, and what only a test of it says
    expect([texts.has('AB-120'), texts.has('Rosenweg 1'), texts.has('Klein'), texts.has('AB-9999'), texts.has('Petra Haferkamp')]).toEqual([false, false, false, false, false])
  })
  test('the words of its sentences are no names, and its dates are known', () => {
    expect([texts.hasWord('family'), texts.hasWord('klein')]).toEqual([true, false])
    const { all, withoutDocuments } = texts.days('day_first', { y: 2026, m: 11, d: 2 })
    expect([all.length, withoutDocuments.length]).toEqual([2, 1])
  })
})

/** The place of the first made-up value. */
const MARK = '\uE0000\uE001'
describe('a text in letters without capitals', () => {
  const pkg = { ...PACKAGE, facts: { hello: { value: 'أهلا وسهلا' } } } as unknown as AgentPackage
  const notes = (letter: string, more: object = {}) => notesOf({ notes: ['long_file'] } as never, { data: { input: { letter, ...more } } } as unknown as MadeUpCase, pkg)
  test('is one in which nobody has looked for names', () => {
    for (const letter of ['Kind regards, ليلى الحسيني', '王小明', 'こんにちは、山田太郎です。', '김민준', 'שלום, דנה לוי', 'สมชาย ใจดี', 'अमित शर्मा', 'রহিম উদ্দিন', `${MARK} (王小明)`])
      expect([letter, notes(letter)]).toEqual([letter, ['long_file', 'names_not_found']])
    expect(notes('Hello', { 王小明: true })).toEqual(['long_file', 'names_not_found'])
  })
  test('and one of others is not, nor what the package itself says, nor a single sign', () => {
    for (const letter of ['Kind regards, Zoë Müller-Şahin', 'С уважением, Иван Петров', 'Γιώργος Παπαδόπουλος', 'أهلا وسهلا', '', 'The 1st, 2nº and 3ª of 40 円 😀', MARK]) expect([letter, notes(letter)]).toEqual([letter, ['long_file']])
  })
})
