/** Whose rights count when a package searches in a base, and who of them would find nothing there (#2087). */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { askersIn, type BaseAsker, basesIn, broughtTo, cannotSearch, cannotSearchAny, groupAskersIn, groupsIn, usersIn, withLabelOf } from '../users.ts'

const read = async (name: string, from = 'ready'): Promise<AgentPackage> => {
  const folder = join(import.meta.dir, '../../../../agent-spec', from, name)
  const paths = (await Array.fromAsync(new Bun.Glob('**/*').scan({ cwd: folder }))).map((path) => path.replaceAll('\\', '/'))
  const found = readPackage(new Map(await Promise.all(paths.map(async (path) => [path, await Bun.file(join(folder, path)).bytes()] as const))))
  if (!found.ok) throw new Error(JSON.stringify(found.problems))
  return found.package.model
}
const changed = (pkg: AgentPackage, change: (copy: any) => void): AgentPackage => {
  const copy = structuredClone(pkg)
  change(copy)
  return copy
}
const base = { owner: 'it-lead', editors: ['it-team'], searchers: ['employee'] }

test('an agent that people write to searches with their rights, with everything that it and its helpers can read', async () => {
  const desk = await read('help-desk')
  const asker: BaseAsker = { kind: 'agent', id: 'help-desk', title: 'Help desk', roles: ['employee'] }
  expect([...askersIn(desk)]).toEqual([['help-desk', [asker]]])
  // it searches as itself: the rights of nobody count
  expect([...askersIn(changed(desk, ({ connections }) => (connections.connections.guides.access = 'itself')))]).toEqual([])
  // nobody writes to it
  expect([...askersIn(changed(desk, ({ agents }) => delete agents['help-desk'].chat))]).toEqual([])
  // only a helper of it searches there, and works for the same person. The helper itself is asked by nobody
  const withHelper = changed(desk, ({ agents }) => {
    const { chat, ...own } = agents['help-desk']
    agents.reader = { ...own, id: 'reader', title: 'Reader', tools: ['read:search-guides'] }
    agents['help-desk'].tools = ['read:get-ticket']
    agents['help-desk'].knows = []
    agents['help-desk'].team = { helpers: [{ agent: 'reader' }] }
  })
  expect([...askersIn(withHelper)]).toEqual([['help-desk', [asker]]])
})

test('a workflow counts when people start it, and not when only a clock or an operator does', async () => {
  const desk = await read('help-desk')
  const withFlow = (triggers: object[], steps: object[]) => askersIn(changed(desk, (copy) => {
    delete copy.agents['help-desk'].chat
    copy.workflows = { look: { id: 'look', title: 'Look it up', triggers, steps } }
  })).get('help-desk')
  const byHand = { id: 'by-hand', kind: 'manual', open_to: ['role:employee', 'role:it-on-call'] }
  const asker: BaseAsker = { kind: 'workflow', id: 'look', title: 'Look it up', roles: ['employee', 'it-on-call'] }
  expect(withFlow([byHand], [{ id: 'a', kind: 'read', read: 'search-guides' }])).toEqual([asker])
  expect(withFlow([byHand, { id: 'again', kind: 'manual', open_to: ['role:employee'] }], [{ id: 'a', kind: 'agent', agent: 'help-desk' }])).toEqual([asker])
  expect(withFlow([byHand], [{ id: 'a', kind: 'read', read: 'get-ticket' }])).toBeUndefined()
  expect(withFlow([{ id: 'by-hand', kind: 'manual' }, { id: 'night', kind: 'schedule' }], [{ id: 'a', kind: 'read', read: 'search-guides' }])).toBeUndefined()
})

test('a workflow that brings documents stands beside those that search, and needs the right to search only when it searches', async () => {
  const tickets = await read('closed-tickets', 'fixtures/v1')
  const close = { package: 'closed-tickets', kind: 'workflow', id: 'close-ticket', title: 'Close a ticket' } as const
  const tidy = { ...close, id: 'tidy-up', title: 'Take old solutions out' }
  expect([...usersIn([tickets])]).toEqual([['solutions', [close, { ...close, brings: true }, { ...tidy, brings: true }]]])
  expect(broughtTo(tickets)).toEqual({ brings: new Set(['solutions']), only: new Set() })
  // it still looks whether the document is there, for which the right to bring one is enough
  const onlyBrings = changed(tickets, ({ workflows }) => (workflows['close-ticket'].steps = workflows['close-ticket'].steps.filter((step: { kind: string }) => step.kind !== 'read')))
  expect([...usersIn([onlyBrings])]).toEqual([['solutions', [{ ...close, brings: true }, { ...tidy, brings: true }]]])
  expect(broughtTo(onlyBrings)).toEqual({ brings: new Set(['solutions']), only: new Set(['solutions']) })
  const onlyLooks = changed(onlyBrings, ({ workflows }) => {
    delete workflows['tidy-up']
    workflows['close-ticket'].steps = workflows['close-ticket'].steps.filter((step: { look?: true }) => step.look)
  })
  expect([...usersIn([onlyLooks])]).toEqual([['solutions', [close]]])
  expect(broughtTo(onlyLooks)).toEqual({ brings: new Set(), only: new Set() })
})

test('whoever owns a base, brings documents or searches there finds something, and an administrator does not', () => {
  const askers = [{ kind: 'agent', id: 'a', title: 'A', roles: ['employee', 'it-lead', 'it-team'] }, { kind: 'workflow', id: 'b', title: 'B', roles: ['visitor', 'administrator', 'employee'] }] as const
  const all = askers.map((one) => ({ ...one, roles: [...one.roles] }))
  expect(cannotSearch(all, base)).toEqual(['administrator', 'visitor'])
  expect(cannotSearch(all, { ...base, searchers: [] })).toEqual(['administrator', 'employee', 'visitor'])
  expect(cannotSearch([], base)).toEqual([])
  // there is no such base yet: all of them will need the right
  expect(cannotSearch(all, null)).toEqual(['administrator', 'employee', 'it-lead', 'it-team', 'visitor'])
})

describe('Several bases that are searched as one (KNW-8)', () => {
  const labels = withLabelOf(new Map([['service', [{ id: 'refund-rules', agents: ['*'] }, { id: 'secret-rules', agents: ['invoices'] }, { id: 'shops', agents: ['service-answers'] }]]]))

  test('each base that is named is used, and of a label those that are open to the package', async () => {
    const answers = await read('service-answers', 'fixtures/v1')
    expect([...groupsIn(answers)]).toEqual([['company', { bases: ['travel', 'it-help', 'purchasing'] }], ['service', { label: 'service' }]])
    expect(basesIn(answers).size).toBe(0)
    const users = usersIn([answers], labels)
    expect([...users.keys()].sort()).toEqual(['it-help', 'purchasing', 'refund-rules', 'shops', 'travel'])
    expect(users.get('travel')!.map(({ kind, id }) => `${kind} ${id}`)).toEqual(['agent rules-of-the-company'])
    expect(['travel', 'shops'].map((id) => users.get(id)!.map(({ label }) => label))).toEqual([[undefined], ['service']])
    // what is named and found by its label, too, is named
    const both = changed(answers, ({ connections }) => (connections.connections.company.bases = ['travel', 'shops']))
    expect(usersIn([both], labels).get('shops')!.map(({ kind, id, label }) => `${kind} ${id} ${label}`)).toEqual(expect.arrayContaining(['agent rules-of-the-company undefined']))
    // whoever has no list of the labels hears of the named ones
    expect([...usersIn([answers]).keys()].sort()).toEqual(['it-help', 'purchasing', 'travel'])
    expect(broughtTo(answers)).toEqual({ brings: new Set(), only: new Set() })
  })

  test('only somebody who may search in none of them is answered from nothing', async () => {
    const answers = await read('service-answers', 'fixtures/v1')
    const [company, service] = groupAskersIn(answers)
    expect(company).toMatchObject({ connection: 'company', group: { bases: ['travel', 'it-help', 'purchasing'] }, askers: [{ kind: 'agent', id: 'rules-of-the-company' }] })
    // this one searches as itself
    expect(service).toMatchObject({ connection: 'service', askers: [] })
    expect([...askersIn(answers)]).toEqual([])
    const [role] = company!.askers[0]!.roles
    const [open, closed] = [{ ...base, searchers: [role!] }, { ...base, searchers: ['nobody'] }]
    expect([cannotSearchAny(company!.askers, [closed, open]), cannotSearchAny(company!.askers, [closed])[0], cannotSearchAny(company!.askers, [])[0]]).toEqual([[], role, role])
  })
})
