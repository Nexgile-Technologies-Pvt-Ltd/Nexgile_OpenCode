import { describe, expect, test } from 'bun:test'
import { example } from '../../files/__tests__/helpers.ts'
import { readPackage } from '../../files/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { personNeedOf, talkNamesPerson, toolNeedsPerson } from '../index.ts'

const packageOf = (name: string): AgentPackage => structuredClone(readPackage(example(`v1/${name}`)).package.model as AgentPackage)
const OWN = { kind: 'http', title: 'With their own account', access: 'person' } as const
/** The package, with one more connection on which each person has an account of their own, after `change`. */
function withOwn(name: string, change: (pkg: AgentPackage) => void): AgentPackage {
  const pkg = packageOf(name)
  pkg.connections!.connections.own = { ...OWN }
  change(pkg)
  return pkg
}
const OF_OWN = { connections: [{ id: 'own', title: OWN.title }], limits: [] }

describe('what a workflow needs a person for', () => {
  test('nothing, when each connection has an account of the agents', () => {
    for (const [name, workflow] of [['refund', 'refund'], ['complaints', 'complaint'], ['credit', 'credit']] as const) expect(personNeedOf(packageOf(name), workflow)).toBeNull()
  })
  test('a connection that is there and that this workflow does not come to counts for nothing', () => {
    expect(personNeedOf(withOwn('refund', () => {}), 'refund')).toBeNull()
  })

  test.each<[string, string, string, (pkg: AgentPackage) => void]>([
    ['a read of a step', 'refund', 'refund', (pkg) => { pkg.reads['get-invoice']!.connection = 'own' }],
    ['an action of a step', 'refund', 'refund', (pkg) => { pkg.actions['book-refund']!.connection = 'own' }],
    ['the look at what became of an action', 'refund', 'refund', (pkg) => { pkg.reads[pkg.actions['book-refund']!.check.read]!.connection = 'own' }],
    ['a tool of a helper', 'credit', 'credit', (pkg) => { pkg.reads['find-orders']!.connection = 'own' }],
    ['the action that takes another one back', 'credit', 'credit', (pkg) => { pkg.actions['remove-note']!.connection = 'own' }],
    ['another workflow that it starts', 'complaints', 'complaint', (pkg) => { pkg.actions['send-letter']!.connection = 'own' }],
  ])('%s', (_, name, workflow, change) => {
    expect(personNeedOf(withOwn(name, change), workflow)).toEqual(OF_OWN)
  })

  test('a limit for each person, also as one of several', () => {
    const pkg = packageOf('refund')
    const action = pkg.actions['book-refund']!
    action.limit = [{ sum_of: '${input.amount}', currency: 'EUR', max: '5000.00', per: 'day', for: 'agent' }, { count_of: 'actions', max: 3, per: 'day', for: 'person' }]
    expect(personNeedOf(pkg, 'refund')).toEqual({ connections: [], limits: [{ id: 'book-refund', title: action.title }] })
  })
  test('a question about tables, because whoever asks sees their own rows', () => {
    const pkg = packageOf('refund')
    pkg.reads['get-invoice']!.call = { question: ['invoice'], limit: 10 } as never
    const { title } = pkg.reads['get-invoice']!
    expect(personNeedOf(pkg, 'refund')).toEqual({ connections: [], limits: [], questions: [{ id: 'get-invoice', title }] })
    expect([toolNeedsPerson(pkg, { kind: 'read', id: 'get-invoice' }), toolNeedsPerson(packageOf('refund'), { kind: 'read', id: 'get-invoice' })]).toEqual([true, false])
  })
  test('two workflows that start each other come to an end, and each connection is there once', () => {
    const pkg = withOwn('complaints', (pkg) => {
      for (const read of Object.values(pkg.reads)) read.connection = 'own'
      const start = { id: 'again', title: 'Again', kind: 'workflow', workflow: 'complaint', with: {} } as never
      pkg.workflows['send-answer']!.steps.unshift(start)
    })
    expect(personNeedOf(pkg, 'complaint')).toEqual(OF_OWN)
    expect(personNeedOf(pkg, 'send-answer')).toEqual(OF_OWN)
  })
  test('of a workflow that is not there, and of names that nothing has, nothing is known', () => {
    expect(personNeedOf(packageOf('refund'), 'none')).toBeNull()
    expect(personNeedOf(withOwn('refund', (pkg) => { pkg.agents = {}; pkg.reads = {}; pkg.actions = {} }), 'refund')).toBeNull()
    expect(personNeedOf(withOwn('refund', (pkg) => { pkg.connections = null as never }), 'refund')).toBeNull()
  })
  test('several connections come in the order of the package, whichever the workflow comes to first', () => {
    const pkg = withOwn('refund', (pkg) => {
      pkg.connections!.connections.ledgerly!.access = 'person'
      pkg.reads['get-invoice']!.connection = 'own'
    })
    expect(personNeedOf(pkg, 'refund')!.connections.map(({ id }) => id)).toEqual(['ledgerly', 'own'])
    pkg.connections!.connections = { own: pkg.connections!.connections.own!, ledgerly: pkg.connections!.connections.ledgerly! }
    expect(personNeedOf(pkg, 'refund')!.connections.map(({ id }) => id)).toEqual(['own', 'ledgerly'])
  })
  test('without a title, the connection has its name', () => {
    const pkg = withOwn('refund', (pkg) => { pkg.reads['get-invoice']!.connection = 'own' })
    delete (pkg.connections!.connections.own as { title?: string }).title
    expect(personNeedOf(pkg, 'refund')!.connections).toEqual([{ id: 'own', title: 'own' }])
  })
})

describe('whether one tool needs a person', () => {
  const [READ, ACTION, CHECK] = [{ kind: 'read', id: 'get-invoice' }, { kind: 'action', id: 'book-refund' }, { kind: 'read', id: 'get-refund' }] as const
  const needs = (pkg: AgentPackage) => [READ, ACTION, CHECK].map((tool) => toolNeedsPerson(pkg, tool))

  test('none, when each connection has an account of the agents, also beside one of a person', () => {
    expect(packageOf('refund').actions['book-refund']!.check.read).toBe(CHECK.id)
    expect(needs(packageOf('refund'))).toEqual([false, false, false])
    expect(needs(withOwn('refund', () => {}))).toEqual([false, false, false])
  })
  test.each<[string, boolean[], (pkg: AgentPackage) => void]>([
    ['a read with the access of a person', [true, false, false], (pkg) => { pkg.reads['get-invoice']!.connection = 'own' }],
    ['an action with it', [false, true, false], (pkg) => { pkg.actions['book-refund']!.connection = 'own' }],
    ['an action whose look at what became of it has it', [false, true, true], (pkg) => { pkg.reads['get-refund']!.connection = 'own' }],
    ['an action with a limit for each person', [false, true, false], (pkg) => { pkg.actions['book-refund']!.limit = { count_of: 'actions', max: 3, per: 'day', for: 'person' } }],
    ['one of several limits is for each person', [false, true, false], (pkg) => { pkg.actions['book-refund']!.limit = [{ count_of: 'actions', max: 9, per: 'day', for: 'area' }, { count_of: 'actions', max: 3, per: 'day', for: 'person' }] }],
    ['a limit for each agent needs nobody', [false, false, false], (pkg) => { pkg.actions['book-refund']!.limit = { count_of: 'actions', max: 3, per: 'day', for: 'agent' } }],
  ])('%s', (_, needed, change) => {
    expect(needs(withOwn('refund', change))).toEqual(needed)
  })
  test('how somebody takes an action back does not count: that is a person', () => {
    const pkg = withOwn('credit', (pkg) => { pkg.actions['remove-note']!.connection = 'own' })
    const undone = Object.values(pkg.actions).filter(({ undo }) => undo === 'remove-note')
    expect(undone.length).toBeGreaterThan(0)
    for (const { id } of undone) expect(toolNeedsPerson(pkg, { kind: 'action', id })).toBe(false)
    expect(toolNeedsPerson(pkg, { kind: 'action', id: 'remove-note' })).toBe(true)
  })
  test('of a tool that is not there, of a name that everything has, and without connections nothing is known', () => {
    for (const id of ['none', 'constructor', 'toString']) for (const kind of ['read', 'action'] as const) expect(toolNeedsPerson(withOwn('refund', () => {}), { kind, id })).toBe(false)
    expect(needs(withOwn('refund', (pkg) => { pkg.connections = null as never }))).toEqual([false, false, false])
  })
})

describe('whether it matters what the person is called who talks with an agent (FIN-7)', () => {
  const says = (name: string, agent: string, change: (pkg: AgentPackage) => void = () => {}) => talkNamesPerson(withOwn(name, change), agent)
  const EMAIL = { type: 'string', from_person: 'email' } as const

  test('not for an agent that hears nothing of them and names them nowhere, and not for one that is not there', () => {
    expect([says('helpdesk', 'refunds'), says('helpdesk', 'nobody'), says('helpdesk', 'constructor')]).toEqual([false, false, false])
  })
  test.each<[string, (pkg: AgentPackage) => void]>([
    ['one that hears it', (pkg) => { pkg.agents.refunds!.chat!.knows = ['name'] }],
    ['one whose action has a field for it, also when the field can stay empty', (pkg) => { pkg.actions['book-refund']!.input.properties.askedBy = EMAIL }],
    ['one whose action says it in its call', (pkg) => { pkg.actions['book-refund']!.key = ['${run.person.id}'] }],
    ['one whose read asks for what is theirs', (pkg) => { Object.assign(pkg.reads['get-invoice']!.call, { path: '/people/${run.person.email}/invoices' }) }],
  ])('for %s', (_, change) => {
    expect(says('helpdesk', 'refunds', change)).toBe(true)
  })
  test('an action that it does not have does not count', () => {
    expect(says('helpdesk', 'refunds', (pkg) => {
      pkg.agents.refunds!.tools = pkg.agents.refunds!.tools.filter((tool) => tool !== 'action:book-refund')
      pkg.actions['book-refund']!.input.properties.askedBy = EMAIL
    })).toBe(false)
  })
})
