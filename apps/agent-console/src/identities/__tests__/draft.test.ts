import { describe, expect, test } from 'bun:test'
import { accessFieldsNamed, bodyOf, draftOf, entriesOf, isAsSent, isNearTheEnd, mayGiveAccess, type AccessDraft, type Identities } from '../draft.ts'
import { accessPath, nameOf } from '../address.ts'

const NOW = new Date(2026, 11, 25, 15, 30)
type Identity = Identities['identities'][number]
const identity = (id: string, more: Partial<Identity> = {}): Identity => ({
  kind: 'agent', package: 'refunds', id, title: `The ${id}`, needs: ['ledgerly'], sponsor: { id: 'p-adam', name: 'Adam', isHere: true }, until: '2027-06-30',
  connections: { ledgerly: 'ledgerly' }, state: 'active', pausesAt: null, changedBy: { id: 'p-olivia', name: 'Olivia' }, changedAt: '2026-12-01T09:00:00.000Z', ...more,
})
const answer = (more: Partial<Identities> = {}): Identities => ({ identities: [], missing: [], shared: [], ...more })

describe('the list', () => {
  test('has everybody once: those with access, those who lack some of it, and those whom nobody has answered for', () => {
    const list = entriesOf(answer({
      identities: [identity('clerk'), identity('reader', { needs: ['crm', 'ledgerly'] })],
      missing: [
        { kind: 'agent', package: 'refunds', id: 'reader', title: 'The reader', connections: ['crm'] },
        { kind: 'workflow', package: 'refunds', id: 'clerk', title: 'The clerk', connections: ['ledgerly'] },
      ],
    }))
    // who cannot work comes first, and a workflow with the id of an agent is another one
    expect(list.map(({ kind, id, lacks, identity: has }) => [kind, id, lacks, has !== null])).toEqual([
      ['workflow', 'clerk', ['ledgerly'], false],
      ['agent', 'reader', ['crm'], true],
      ['agent', 'clerk', [], true],
    ])
    expect(list[0]!.needs).toEqual(['ledgerly'])
  })

  test('puts whoever is paused, or whose person is gone, before the others', () => {
    const list = entriesOf(answer({ identities: [identity('a'), identity('b', { state: 'paused' }), identity('c', { state: 'sponsor_gone' })] }))
    expect(list.map(({ id }) => id)).toEqual(['b', 'c', 'a'])
  })

  test('says with whom somebody shares an account, by the title, and not that they share it with themselves', () => {
    const users = [{ kind: 'agent' as const, package: 'refunds', id: 'clerk' }, { kind: 'agent' as const, package: 'refunds', id: 'reader' }]
    const list = entriesOf(answer({ identities: [identity('clerk'), identity('reader', { title: null }), identity('third')], shared: [{ account: 'ledgerly', usedBy: users }] }))
    expect(Object.fromEntries(list.map(({ id, shares }) => [id, shares]))).toEqual({
      clerk: [{ account: 'ledgerly', with: ['reader'] }],
      reader: [{ account: 'ledgerly', with: ['The clerk'] }],
      third: [],
    })
  })

  test('gives each a name that fits into an address', () => {
    expect(nameOf({ kind: 'agent', package: 'refunds', id: 'a/b?c' })).toBe('agent/refunds/a%2Fb%3Fc')
    expect(accessPath('finance', { kind: 'agent', package: 'refunds', id: 'a/b?c' })).toBe('areas/finance/access?for=agent%2Frefunds%2Fa%252Fb%253Fc')
  })
})

describe('the form', () => {
  test('begins with the connections of the same name, a year, and nobody', () => {
    expect(draftOf({ identity: null, needs: ['ledgerly', 'crm'] }, ['ledgerly', 'other'], NOW)).toEqual({ sponsor: '', until: '2027-12-24', accounts: { crm: '', ledgerly: 'ledgerly' } })
  })

  test('begins with what holds now, and with what the new release needs beside it', () => {
    const has = identity('clerk', { connections: { ledgerly: 'ledgerly-of-clerk', old: 'old' } })
    expect(draftOf({ identity: has, needs: ['crm', 'ledgerly'] }, ['crm', 'ledgerly', 'ledgerly-of-clerk', 'old'], NOW)).toEqual({
      sponsor: 'p-adam', until: '2027-06-30', accounts: { crm: 'crm', ledgerly: 'ledgerly-of-clerk', old: 'old' },
    })
  })

  test('asks anew for a person who is gone and for a day that is over', () => {
    const over = identity('clerk', { sponsor: { id: 'p-gone', name: 'Gone', isHere: false }, until: '2026-12-24', state: 'paused' })
    expect(draftOf({ identity: over, needs: [] }, ['ledgerly'], NOW)).toMatchObject({ sponsor: '', until: '2027-12-24' })
    expect(draftOf({ identity: identity('clerk', { until: '2026-12-25' }), needs: [] }, [], NOW).until).toBe('2026-12-25')
  })

  test('sends what was seen, and leaves out what it shall not use', () => {
    const draft: AccessDraft = { sponsor: 'p-adam', until: '2027-06-30', accounts: { ledgerly: 'ledgerly-of-clerk', crm: '' } }
    expect(bodyOf(draft, null, NOW)).toEqual({ body: { sponsor: 'p-adam', until: '2027-06-30', connections: { ledgerly: 'ledgerly-of-clerk' }, seen: null } })
    expect(bodyOf(draft, '2026-12-01T09:00:00.000Z', NOW)).toMatchObject({ body: { seen: '2026-12-01T09:00:00.000Z' } })
  })

  test('knows an entry of the list that it has sent itself, when the answer to that got lost', () => {
    const connections = { crm: 'crm', ledgerly: 'ledgerly-of-clerk' }
    const sent = { sponsor: 'p-adam', until: '2027-06-30', connections, seen: '2026-12-01T09:00:00.000Z' }
    const now = identity('clerk', { connections: { ledgerly: 'ledgerly-of-clerk', crm: 'crm' }, changedAt: '2026-12-25T15:30:00.000Z' })
    expect(isAsSent(now, sent)).toBe(true)
    // the first one of all
    expect(isAsSent(now, { ...sent, seen: null })).toBe(true)
    // it stood there before
    expect(isAsSent({ ...now, changedAt: sent.seen }, sent)).toBe(false)
    expect(isAsSent({ ...now, until: '2027-07-01' }, sent)).toBe(false)
    expect(isAsSent({ ...now, sponsor: { id: 'p-olivia', name: 'Olivia', isHere: true } }, sent)).toBe(false)
    expect(isAsSent({ ...now, connections: { ...connections, crm: 'other' } }, sent)).toBe(false)
    expect(isAsSent({ ...now, connections: { crm: 'crm' } }, sent)).toBe(false)
  })

  test('names every field that is missing, in the order of the form', () => {
    expect(bodyOf({ sponsor: '', until: '', accounts: { ledgerly: '' } }, null, NOW)).toEqual({ missing: ['sponsor', 'until', 'connections'] })
    const day = (until: string) => bodyOf({ sponsor: 'p', until, accounts: { ledgerly: 'ledgerly' } }, null, NOW)
    for (const until of ['2026-12-24', '2028-01-01', '31.12.2026', '20270-01-01']) expect(day(until)).toEqual({ missing: ['until'] })
    for (const until of ['2026-12-25', '2027-12-24']) expect(day(until)).toHaveProperty('body')
    // it uses no system at all any more, so there is none to choose
    expect(bodyOf({ sponsor: 'p', until: '2027-06-30', accounts: {} }, null, NOW)).toHaveProperty('body')
  })

  test('finds its field for what the Runtime did not take', () => {
    expect(accessFieldsNamed([{ field: 'connections.ledgerly' }, { field: 'sponsor' }, { field: 'seen' }])).toEqual(['sponsor', 'connections'])
  })
})

test('a last day is near from 14 days before it on, and not when it is over', () => {
  expect(['2026-12-24', '2026-12-25', '2027-01-07', '2027-01-08'].map((day) => isNearTheEnd(day, NOW))).toEqual([false, true, true, false])
})

test('only an administrator gets the buttons', () => {
  expect(mayGiveAccess(['administrator'])).toBe(true)
  expect(mayGiveAccess(['auditor', 'operator', 'builder', 'approver', 'finance-lead'])).toBe(false)
})
