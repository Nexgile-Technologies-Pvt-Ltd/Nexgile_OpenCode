/** What an administrator reads before they change a connection or take it away (CNX-3): everybody who works with it, and nobody else. */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { refundsPackage } from '../../gateway/__tests__/package.ts'
import { type InUse, usersOfConnections, usesOfConnection } from '../index.ts'

const agent = (id: string, connections: Record<string, string>) => ({ kind: 'agent', package: 'refunds', id, connections }) as const
const uses = (packages: InUse[], identities: Array<ReturnType<typeof agent> | { kind: 'workflow'; package: string; id: string; connections: Record<string, string> }>, connection = 'ledgerly', open = false) =>
  usesOfConnection(packages, identities, { connection, open })
const active = (pkg: AgentPackage): InUse => ({ pkg, isActive: true })

test('the agents and workflows that have it, with what they call, and whether a person is asked before', () => {
  const pkg = refundsPackage()
  const [found, ...more] = uses([active(pkg)], [agent('refund-agent', { ledgerly: 'ledgerly' }), agent('reader', { ledgerly: 'ledgerly' }), { kind: 'workflow', package: 'refunds', id: 'refund', connections: { ledgerly: 'ledgerly' } }])
  expect(more).toEqual([])
  expect(found).toMatchObject({ package: 'refunds', title: pkg.manifest.title, version: pkg.manifest.version, isActive: true, starts: [] })
  // the second agent needs it, and nobody has given it to that one
  expect(found!.who.map(({ kind, id, hasAccess }) => [kind, id, hasAccess])).toEqual([['agent', 'refund-agent', true], ['agent', 'second-agent', false], ['agent', 'reader', true], ['workflow', 'refund', true]])
  const calls = new Map(found!.calls.map((one) => [`${one.part}/${one.id}`, one]))
  expect(calls.get('actions/book-refund')).toEqual({ part: 'actions', id: 'book-refund', title: pkg.actions['book-refund']!.title, calls: null, asks: 'sometimes', undoes: null })
  // with it one looks at what became of the action
  expect(calls.has(`reads/${pkg.actions['book-refund']!.check.read}`)).toBe(true)
  expect([...calls.values()].filter(({ part }) => part === 'reads').every(({ asks }) => asks === 'never')).toBe(true)
  // each one is there once, however many use it
  expect(calls.size).toBe(found!.calls.length)
})

test('the action with which a person takes another one back is there too, and says so as long as nobody calls it by itself', () => {
  const pkg = refundsPackage()
  const [, action] = Object.entries(pkg.actions).find(([id]) => id === 'book-refund')!
  Object.assign(pkg.actions, { 'cancel-refund': { ...action, id: 'cancel-refund', title: 'Cancel it', approval: { when: 'never', reason: 'x' }, effect: 'final', undo: null } })
  Object.assign(action, { effect: 'reversible', undo: 'cancel-refund' })
  const undo = () => uses([active(pkg)], [])[0]!.calls.filter(({ id }) => id === 'cancel-refund')
  expect(undo()).toEqual([{ part: 'actions', id: 'cancel-refund', title: 'Cancel it', calls: null, asks: 'never', undoes: action.title }])
  expect(uses([active(pkg)], [])[0]!.calls.at(-1)!.id).toBe('cancel-refund')
  pkg.agents.reader!.tools = ['action:cancel-refund']
  expect(undo()).toMatchObject([{ undoes: null }])
  // over another connection it is not a matter of this one
  pkg.agents.reader!.tools = []
  pkg.actions['cancel-refund']!.connection = 'elsewhere'
  expect(undo()).toEqual([])
})

test('an agent with an account of its own is found at that one, and not at the one with the name in the package', () => {
  const packages = [active(refundsPackage())]
  const identities = [agent('refund-agent', { ledgerly: 'second-books' }), agent('reader', { ledgerly: 'ledgerly' })]
  expect(uses(packages, identities, 'second-books').flatMap(({ who }) => who.map(({ id }) => id))).toEqual(['refund-agent'])
  expect(uses(packages, identities).flatMap(({ who }) => who.filter(({ hasAccess }) => hasAccess).map(({ id }) => id))).toEqual(['reader'])
  expect(uses(packages, identities, 'nothing-here')).toEqual([])
})

test('for a list: the titles of the packages that new runs take, by each connection that one of them works with', () => {
  const [books, old, goodwill] = [refundsPackage(), refundsPackage(), refundsPackage()]
  Object.assign(goodwill.manifest, { name: 'goodwill', title: 'Goodwill' })
  Object.assign(old.manifest, { version: '0.9.0', title: 'Of before' })
  const [workflow] = Object.values(goodwill.workflows)
  workflow!.triggers.push({ id: 'new-order', kind: 'app', connection: 'orders', start: 'created', version: '1.0.0' } as never)
  const identities = [agent('refund-agent', { ledgerly: 'second-books' }), agent('reader', { ledgerly: 'ledgerly' })]
  const users = usersOfConnections([active(books), { pkg: old, isActive: false }, active(goodwill)], identities)
  // one that nobody has given access to stands at the name in its package, where somebody will look for it
  expect(Object.fromEntries(users)).toMatchObject({ ledgerly: ['Goodwill', books.manifest.title].sort(), 'second-books': [books.manifest.title], orders: ['Goodwill'] })
  for (const [connection, titles] of users) expect([...new Set([active(books), active(goodwill)].flatMap((one) => uses([one], identities, connection).map(({ title }) => title)))].sort()).toEqual(titles)
})

test('in an area for tests everybody may use it without an identity, and one of before says that only its runs need it', () => {
  const old = refundsPackage()
  old.manifest.version = '0.9.0'
  const found = uses([active(refundsPackage()), { pkg: old, isActive: false }], [], 'ledgerly', true)
  expect(found.map(({ version, isActive }) => [version, isActive])).toEqual([[refundsPackage().manifest.version, true], ['0.9.0', false]])
  expect(found[0]!.who.every(({ hasAccess }) => hasAccess)).toBe(true)
})

test('of a ready connection: which action of the catalogue a read or an action calls, and what begins a workflow. The approval says when a person is asked', () => {
  const pkg = refundsPackage()
  Object.assign(pkg.connections!.connections, { 'to-dos': { kind: 'app', app: 'todoist', access: 'itself' } })
  const action = pkg.actions['book-refund']!
  const made = (id: string, approval: unknown) => ({ ...action, id, title: id, connection: 'to-dos', call: { action: id, version: '1' }, approval })
  Object.assign(pkg.actions, { 'make-task': made('make-task', { when: 'never', reason: 'It is only a note.' }), 'delete-task': made('delete-task', { ...action.approval, when: 'always' }) })
  pkg.agents.reader!.tools = ['action:make-task', 'action:delete-task']
  pkg.workflows.refund!.triggers = [{ id: 'finished', kind: 'app', connection: 'to-dos', start: 'task-finished', version: '1' }] as unknown as AgentPackage['workflows'][string]['triggers']
  const [found] = uses([active(pkg)], [agent('reader', { 'to-dos': 'to-dos' })], 'to-dos')
  expect(found!.calls.map(({ id, calls, asks }) => [id, calls, asks])).toEqual([['make-task', { action: 'make-task', version: '1' }, 'never'], ['delete-task', { action: 'delete-task', version: '1' }, 'always']])
  expect(found!.starts).toEqual([{ id: 'finished', workflow: 'refund', title: pkg.workflows.refund!.title, start: 'task-finished', version: '1' }])
  // a start that is all alone is enough
  expect(uses([active(pkg)], [], 'to-dos')[0]!.starts).toHaveLength(1)
  pkg.agents.reader!.tools = []
  expect(uses([active(pkg)], [], 'to-dos')).toMatchObject([{ who: [], calls: [], starts: [{ id: 'finished' }] }])
})
