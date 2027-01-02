import { describe, expect, test } from 'bun:test'
import { daysFor, emptyDraft, endOf, fieldsNamed, functionsOf, KEY_ROLES, keyRolesOf, mayMakeKeys, newKeyOf, type KeyChoices, type KeyDraft } from '../draft.ts'

const NOW = new Date(2026, 11, 25, 15, 30)
const CHOICES: KeyChoices = {
  workers: [{ connection: 'prices', functions: [{ name: 'computeTax', usedBy: [], secrets: [] }] }],
  agents: [
    { package: 'refunds', packageTitle: 'Refunds', agent: 'clerk', title: 'Clerk', workflows: [{ id: 'by-clerk', title: 'By the clerk' }, { id: 'late', title: 'Late ones' }], forPerson: [] },
    // the same id in another package is another agent
    { package: 'claims', packageTitle: 'Claims', agent: 'clerk', title: 'Clerk', workflows: [{ id: 'claims', title: 'Claims' }], forPerson: [] },
  ],
  memory: { owners: [{ name: 'supplier', isPeople: false }, { name: 'customer', isPeople: false }, { name: 'person', isPeople: true }] },
  clients: true,
}
const draft = (more: Partial<KeyDraft> = {}): KeyDraft => ({ ...emptyDraft(NOW), name: 'Build server', role: 'operator', ...more })
const of = (more: Partial<KeyDraft> = {}) => newKeyOf(draft(more), CHOICES, NOW)

describe('the last day', () => {
  test('is from today on, a year at most, and 90 days when nobody says anything', () => {
    expect(daysFor(NOW)).toEqual({ least: '2026-12-25', most: '2027-12-24', usual: '2027-03-25' })
    expect(emptyDraft(NOW).lastDay).toBe('2027-03-25')
  })

  test('the most is never more than a year away, also from a day that the next year does not have and just before midnight', () => {
    for (const now of [NOW, new Date(2028, 1, 29, 0, 0, 1), new Date(2028, 1, 29, 23, 59, 59), new Date(2026, 0, 1), new Date(2027, 1, 28, 12), new Date(2026, 2, 29, 2, 30)]) {
      const { most, least } = daysFor(now)
      const year = new Date(now)
      year.setUTCFullYear(year.getUTCFullYear() + 1)
      expect(endOf(most).getTime()).toBeLessThanOrEqual(year.getTime())
      expect(year.getTime() - endOf(most).getTime()).toBeLessThan(2 * 86_400_000)
      expect(endOf(least).getTime()).toBeGreaterThanOrEqual(now.getTime() - 999)
    }
  })

  test('the key works until its end, by the clock of the administrator', () => {
    const end = endOf('2027-06-30')
    expect([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours(), end.getMinutes(), end.getSeconds()]).toEqual([2027, 5, 30, 23, 59, 59])
  })
})

describe('what goes to the Runtime', () => {
  test('a name without what stands around it, the role and the end', () => {
    expect(of({ name: '  Build server ', lastDay: '2027-06-30' })).toEqual({ body: { name: 'Build server', role: 'operator', endsAt: endOf('2027-06-30').toISOString() } })
  })

  test('a worker names its connection and its functions: those that were ticked and those that were written, each once', () => {
    const functions = { functions: ['computeTax'], others: '\n book \r\ncomputeTax\n\n  \nsendLetter' }
    expect(functionsOf(functions)).toEqual(['computeTax', 'book', 'sendLetter'])
    expect(of({ role: 'worker', connection: 'prices', ...functions })).toMatchObject({ body: { role: 'worker', worker: { connection: 'prices', functions: ['computeTax', 'book', 'sendLetter'] } } })
  })

  test('an agent names its package, its id and its workflow', () => {
    expect(of({ role: 'agent', agent: 'claims/clerk', workflow: 'claims' })).toMatchObject({ body: { role: 'agent', agent: { package: 'claims', agent: 'clerk', workflow: 'claims' } } })
  })

  test('a program that comes with a token names what the sign-in service calls it, and only where the settings let one come', () => {
    expect(of({ role: 'caller' })).toEqual({ body: { name: 'Build server', role: 'caller', endsAt: endOf(emptyDraft(NOW).lastDay).toISOString() } })
    const program = { role: 'caller', comesWith: 'token', clientId: ' shop@acme ' } as const
    expect(of(program)).toMatchObject({ body: { role: 'caller', client: { id: 'shop@acme' } } })
    for (const clientId of ['', '  ', 'the shop', 'x'.repeat(301), 'müller']) expect(of({ ...program, clientId })).toEqual({ missing: ['clientId'] })
    expect(newKeyOf(draft(program), { ...CHOICES, clients: false }, NOW)).toEqual(of({ role: 'caller' }))
    expect(fieldsNamed([{ field: 'client.id' }, { field: 'client' }])).toEqual(['clientId'])
  })

  test('a key that can only read costs, only the memory or only ask for checks is offered where the area has this part, and nowhere else', () => {
    expect(keyRolesOf({ features: ['chat', 'usage', 'memory', 'organization_rules'] })).toEqual(KEY_ROLES)
    const without = (...gone: string[]) => KEY_ROLES.filter((role) => !gone.includes(role))
    expect(keyRolesOf({ features: ['chat', 'usage'] })).toEqual(without('memory', 'guard'))
    for (const area of [{}, { features: ['budgets' as const] }]) expect(keyRolesOf(area)).toEqual(without('costs', 'memory', 'guard'))
    expect(keyRolesOf({ features: ['memory'] })).toEqual(without('costs', 'guard'))
    expect(keyRolesOf({ features: ['organization_rules'] })).toEqual(without('costs', 'memory'))
  })

  test('a program for the memory names about whom it writes and reads, in the order of the form, and only those that the area has', () => {
    const memory = { read: ['person', 'gone'], write: ['customer', 'supplier'] }
    expect(of({ role: 'memory', memory })).toMatchObject({ body: { role: 'memory', memory: { read: ['person'], write: ['supplier', 'customer'] } } })
    for (const nothing of [{ read: [], write: [] }, { read: ['gone'], write: [] }]) expect(of({ role: 'memory', memory: nothing })).toEqual({ missing: ['memory'] })
    // the part was taken out of the area while the form was open
    expect(newKeyOf(draft({ role: 'memory', memory }), { ...CHOICES, memory: null }, NOW)).toEqual({ missing: ['memory'] })
    expect(fieldsNamed([{ field: 'memory.write.0' }, { field: 'memory' }])).toEqual(['memory'])
  })

  test('a program with a model of its own names its policies and how often it asks, or says nothing about them', () => {
    expect(of({ role: 'guard' })).toMatchObject({ body: { role: 'guard', guard: { policies: null, perMinute: null } } })
    expect(of({ role: 'guard', guard: { policies: ['shop', 'front'], perMinute: ' 600 ' } })).toMatchObject({ body: { guard: { policies: ['shop', 'front'], perMinute: 600 } } })
    expect(of({ role: 'guard', guard: { policies: null, perMinute: '1,200' } })).toMatchObject({ body: { guard: { perMinute: 1200 } } })
    expect(of({ role: 'guard', guard: { policies: [], perMinute: '0' } })).toEqual({ missing: ['policies', 'perMinute'] })
    for (const perMinute of ['1.5', '-1', 'many', '10000000']) expect(of({ role: 'guard', guard: { policies: null, perMinute } })).toEqual({ missing: ['perMinute'] })
    expect(fieldsNamed([{ field: 'guard.policies.0' }, { field: 'guard.perMinute' }])).toEqual(['policies', 'perMinute'])
  })

  test('nothing of a role that was chosen before goes with another one', () => {
    const all = { comesWith: 'token' as const, clientId: 'shop', connection: 'prices', functions: ['computeTax'], others: 'book', agent: 'refunds/clerk', workflow: 'by-clerk', memory: { read: ['customer'], write: [] }, guard: { policies: ['shop'], perMinute: '600' } }
    for (const role of KEY_ROLES) {
      const wanted = of({ role, ...all })
      if ('missing' in wanted) throw new Error(wanted.missing.join())
      expect(Object.keys(wanted.body).sort()).toEqual(['endsAt', 'name', 'role', ...(role === 'worker' || role === 'agent' || role === 'memory' || role === 'guard' ? [role] : role === 'caller' ? ['client'] : [])].sort())
    }
  })
})

describe('what is missing, in the order of the form', () => {
  test.each<[string, Partial<KeyDraft>, string[]]>([
    ['everything', { name: ' ', role: null, lastDay: '' }, ['name', 'role', 'lastDay']],
    ['the connection and the functions of a worker', { role: 'worker' }, ['connection', 'functions']],
    ['a connection that is not there any more', { role: 'worker', connection: 'gone', others: 'book' }, ['connection']],
    ['functions, when only empty lines were written', { role: 'worker', connection: 'prices', others: ' \n\n' }, ['functions']],
    ['the agent, and not its workflow, for which nobody can see a field yet', { role: 'agent' }, ['agent']],
    ['an agent that is not there any more', { role: 'agent', agent: 'refunds/gone', workflow: 'by-clerk' }, ['agent']],
    ['the workflow of an agent with several', { role: 'agent', agent: 'refunds/clerk' }, ['workflow']],
    ['a workflow of another agent', { role: 'agent', agent: 'refunds/clerk', workflow: 'claims' }, ['workflow']],
    ['a day that is over', { lastDay: '2026-12-24' }, ['lastDay']],
    ['a day that is too far away', { lastDay: '2027-12-25' }, ['lastDay']],
    ['a day with a year of five digits', { lastDay: '20270-01-01' }, ['lastDay']],
  ])('%s', (_, more, missing) => {
    expect(of(more)).toEqual({ missing } as never)
  })

  test('the first and the last possible day are none of it', () => {
    for (const lastDay of ['2026-12-25', '2027-12-24']) expect(of({ lastDay })).toHaveProperty('body')
  })
})

test('what the Runtime says about a field stands at the field of the form', () => {
  const named = (...fields: string[]) => fieldsNamed(fields.map((field) => ({ field })))
  expect(named('endsAt', 'name')).toEqual(['name', 'lastDay'])
  expect(named('worker')).toEqual(['connection'])
  expect(named('worker.connection')).toEqual(['connection'])
  expect(named('worker.functions.3')).toEqual(['functions'])
  expect(named('agent.workflow', 'agent.package')).toEqual(['agent', 'workflow'])
  // nothing that the form has: it is said below the form
  expect(named('nameless', 'body', '')).toEqual([])
})

test('an administrator gets the buttons, and nobody else', () => {
  expect(['administrator', 'auditor', 'operator', 'builder', 'approver', 'worker'].filter((role) => mayMakeKeys([role]))).toEqual(['administrator'])
  expect(mayMakeKeys(['auditor', 'administrator'])).toBe(true)
  expect(mayMakeKeys([])).toBe(false)
})
