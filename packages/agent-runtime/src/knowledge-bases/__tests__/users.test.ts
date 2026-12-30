/** Whose rights count when a package searches in a base, and who of them would find nothing there (#2087). */
import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { askersIn, type BaseAsker, broughtTo, cannotSearch, usersIn } from '../users.ts'

const read = async (name: string, from = 'ready'): Promise<AgentPackage> => {
  const folder = join(import.meta.dir, '../../../../agent-spec', from, name)
  const paths = await Array.fromAsync(new Bun.Glob('**/*').scan({ cwd: folder }))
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
