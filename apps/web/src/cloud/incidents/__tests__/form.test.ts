/** The form of an agent that looks into alarms (AUT-6): what is chosen at first, what is wrong with it, and that what it sends is what the platform takes. */
import { describe, expect, test } from 'bun:test'
import { AddIncidentAgentBody, ChangeIncidentAgentBody, INCIDENT_LIMITS as L, type IncidentAgent, type IncidentAgentChoices } from '@nexgile/platform-client'
import { addBody, changeBody, commandsIn, firstForm, formOf, isForm, lessThanTyped, workspaceFor, wrongIn, type Form } from '../form'

const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const project = (n: number, hasAddress = false) => ({ id: id(n), key: `P${n}`, name: `Project ${n}`, hasAddress })
const CHOICES: IncidentAgentChoices = {
  projects: [project(1), project(2, true)], repositories: [{ id: id(10), name: 'shop/web' }], workspaces: [{ id: id(20), name: 'Other', repositoryIds: [id(11)] }, { id: id(21), name: 'Shop', repositoryIds: [id(10), id(11)] }],
  channels: [{ id: id(30), name: '#incidents', program: 'slack' }], secrets: [], severities: [], services: [], environments: [], mostUsd: 50,
}
const AGENT: IncidentAgent = {
  id: id(1), version: 3, name: 'Night watch', isOn: true, projects: [{ id: id(2), key: 'SHOP', name: 'Web shop' }], otherProjects: 0, tools: ['grafana'], severities: ['critical'], services: ['checkout'], environments: [], workspace: null,
  repositories: [{ id: id(3), name: 'shop/web' }], sources: ['grafana'], readCommands: ['kubectl logs', 'kubectl get'], secrets: ['KUBE'], note: null, tell: 'webhook', tells: 'hooks.example.test', roomId: null, mayRepair: true, budgetUsd: 2.5,
  perDay: 20, timeZone: 'Europe/Berlin', actsFor: null, problem: null, problemAt: null, today: 0, mayManage: true,
}
const HOOK = 'https://hooks.example.test/services/made-up'
const good = (over: Partial<Form> = {}): Form => ({ ...firstForm(CHOICES, 'Night watch', 'Europe/Berlin'), ...over })

describe('what the organisation allows for one thread', () => {
  test.each([['60', 50, 50], ['50', 50, null], ['50.01', 50, 50], ['3', 0.05, 0.05], ['3', 50, null], ['', 50, null], ['many', 50, null], ['500', 50, null]])('%p with a limit of %p: %p', (typed, most, says) => {
    expect(lessThanTyped(typed, most)).toBe(says)
    // it is no mistake: the limit may rise again
    if (says !== null) expect(wrongIn(good({ budget: typed }), '', null)).toEqual([])
  })
})

describe('what stands in it at first', () => {
  test('where there is only one thing to choose, it is chosen', () => {
    expect(good()).toMatchObject({ projectIds: [id(2)], repositoryIds: [id(10)], workspaceId: id(21), to: 'channel', roomId: id(30), mayRepair: false, budget: String(L.budgetUsd.usual), perDay: String(L.perDay.usual) })
    expect(wrongIn(good(), '', null)).toEqual([])
  })
  test('with many, a person chooses', () => {
    const many = firstForm({ ...CHOICES, projects: [project(1, true), project(2, true)], repositories: [{ id: id(10), name: 'a' }, { id: id(11), name: 'b' }], channels: [] }, 'x', 'UTC')
    expect(many).toMatchObject({ projectIds: [], repositoryIds: [], workspaceId: '', to: 'nobody', roomId: '' })
    expect(wrongIn(many, '', null)).toEqual(['projectIds', 'repositoryIds'])
  })
  test('the workspace is one that holds all of the repositories', () => {
    expect([workspaceFor(CHOICES, [id(11)], ''), workspaceFor(CHOICES, [id(11)], id(21)), workspaceFor(CHOICES, [id(10)], id(20)), workspaceFor(CHOICES, [id(12)], id(21)), workspaceFor(CHOICES, [], id(21))]).toEqual([
      id(20), id(21), id(21), '', '',
    ])
  })
})

describe('what is wrong with it', () => {
  test('each field, alone', () => {
    const wrong: Array<[Partial<Form>, string]> = [
      [{ name: '  ' }, 'name'], [{ projectIds: [] }, 'projectIds'], [{ projectIds: Array.from({ length: L.projects + 1 }, (_, n) => id(n)) }, 'projectIds'], [{ repositoryIds: [] }, 'repositoryIds'],
      [{ repositoryIds: Array.from({ length: L.repositories + 1 }, (_, n) => id(n)) }, 'repositoryIds'], [{ to: 'webhook' }, 'address'], [{ to: 'channel', roomId: '' }, 'roomId'],
      ...['', '0', '-1', 'x', String(L.budgetUsd.max + 1)].map((budget): [Partial<Form>, string] => [{ budget }, 'budgetUsd']), ...['', '0', '1.5', '1e2', String(L.perDay.max + 1)].map((perDay): [Partial<Form>, string] => [{ perDay }, 'perDay']),
      ...['kubectl', 'kubectl logs; rm -rf x', 'kubectl logs | sh', 'kubectl $(id) x', 'kubectl logs > x', 'kubectl logs `id`', "sh -c 'x'", 'kubectl logs &', `kubectl ${'x'.repeat(L.readCommand)}`, Array.from({ length: L.readCommands + 1 }, (_, n) => `kubectl logs${n}`).join('\n')]
        .map((commands): [Partial<Form>, string] => [{ commands }, 'readCommands']),
    ]
    for (const [over, field] of wrong) expect(wrongIn(good(over), '', null) as string[], JSON.stringify(over).slice(0, 80)).toEqual([field])
  })
  test('a webhook is an address with https', () => {
    for (const address of ['', 'hooks.example.test/x', 'http://hooks.example.test/x', 'javascript:alert(1)', 'https://']) expect(wrongIn(good({ to: 'webhook' }), address, null), address).toEqual(['address'])
    expect(wrongIn(good({ to: 'webhook' }), ` ${HOOK} `, null)).toEqual([])
  })
  test('what one may not see stays: a webhook that is there, and projects of others', () => {
    expect(wrongIn(formOf(AGENT), '', AGENT)).toEqual([])
    expect(wrongIn(formOf(AGENT), 'http://x', AGENT)).toEqual(['address'])
    expect(wrongIn(good({ to: 'webhook' }), '', { ...AGENT, tell: 'nobody' })).toEqual(['address'])
    expect(wrongIn({ ...formOf(AGENT), projectIds: [] }, '', { ...AGENT, projects: [], otherProjects: 1 })).toEqual([])
    expect(wrongIn({ ...formOf(AGENT), projectIds: [] }, '', AGENT)).toEqual(['projectIds'])
  })
})

describe('what is sent', () => {
  test('is what the platform takes', () => {
    const body = addBody(good({ name: ' Night watch ', commands: ' kubectl   logs \n\nkubectl get\nkubectl logs', note: '  ', budget: '2,5', perDay: ' 7 ', tools: ['grafana', 'made_up'], workspaceId: '' }), '')
    expect(AddIncidentAgentBody.safeParse(body).success).toBe(true)
    expect(body).toMatchObject({ name: 'Night watch', readCommands: ['kubectl logs', 'kubectl get'], note: null, budgetUsd: 2.5, perDay: 7, tools: ['grafana'], workspaceId: null, tell: { to: 'channel', roomId: id(30) } })
    expect(addBody(good({ to: 'webhook' }), ` ${HOOK} `).tell).toEqual({ to: 'webhook', address: HOOK })
    expect(addBody(good({ to: 'nobody' }), HOOK).tell).toEqual({ to: 'nobody' })
  })
  test('a change leaves a webhook alone when no new one was typed, and never sends that it has none', () => {
    const same = changeBody(formOf(AGENT), '', AGENT)
    expect(ChangeIncidentAgentBody.safeParse(same).success).toBe(true)
    expect(same.version).toBe(3)
    expect('tell' in same).toBe(false)
    expect(changeBody(formOf(AGENT), HOOK, AGENT).tell).toEqual({ to: 'webhook', address: HOOK })
    expect(changeBody({ ...formOf(AGENT), to: 'nobody' }, '', AGENT).tell).toEqual({ to: 'nobody' })
    expect('projectIds' in changeBody({ ...formOf(AGENT), projectIds: [] }, '', { ...AGENT, otherProjects: 1 })).toBe(false)
  })
  test('commands: one in each line, none twice', () => expect(commandsIn('\r\n a  b \r\na b\n\nc d')).toEqual(['a b', 'c d']))
})

describe('a form that a tab kept', () => {
  test('is taken only when all of it is there', () => {
    const kept = JSON.parse(JSON.stringify(good())) as Record<string, unknown>
    expect(isForm(kept)).toBe(true)
    for (const name of Object.keys(kept)) expect(isForm({ ...kept, [name]: undefined }), name).toBe(false)
    for (const other of [null, 'x', [], {}, { ...kept, projectIds: [1] }]) expect(isForm(other)).toBe(false)
  })
})
