/** What a list finds by a title (#2215). */
import { expect, test } from 'bun:test'
import { CALL_PACKAGE, CALL_TITLES, CALL_WORKFLOW } from '@nexgile/agent-runtime/schedules'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { titledAs, titlesIn } from '../workflow-titles.ts'

const titled = (ids: Record<string, string>) => Object.fromEntries(Object.entries(ids).map(([id, title]) => [id, { title }]))
const pkg = (name: string, title: string, parts: Partial<Record<'agents' | 'workflows' | 'reads' | 'actions', Record<string, string>>>): AgentPackage =>
  ({ manifest: { name, title }, ...Object.fromEntries((['agents', 'workflows', 'reads', 'actions'] as const).map((part) => [part, titled(parts[part] ?? {})])) }) as unknown as AgentPackage

// the release in use stands first, and an older one still has an open run
const PACKAGES = [
  pkg('shop', 'Réclamations', { agents: { reader: 'Liest Briefe' }, workflows: { returns: 'Take back an order' }, reads: { stock: 'Look at the stock' }, actions: { pay: 'Pay an order back' } }),
  pkg('shop', 'Returns, as before', { workflows: { returns: 'Returns of before', 'by-hand': 'Order by hand' } }),
  pkg('order', 'Night shift', { agents: { order: 'Straße' } }),
]
const found = (search: string) => titledAs(PACKAGES, search).map(({ package: name, of, id }) => `${name} ${of} ${id}`)

test('finds what has the words in the title that a person sees, and nothing by an id or by a title of before', () => {
  expect(found('order')).toEqual(['shop workflow returns', 'shop workflow by-hand', 'shop tool pay'])
  expect(found('as before')).toEqual([])
  expect(found('RECLAMATIONS')).toEqual(['shop package shop'])
  expect(found('strasse')).toEqual(['order agent order'])
  expect(found('stock')).toEqual(['shop tool stock'])
  expect(found('nobody has this')).toEqual([])
})

test('a call of a schedule has a title, and no package', () => {
  expect(titledAs([], CALL_TITLES.workflow)).toEqual([{ package: CALL_PACKAGE, of: 'workflow', id: CALL_WORKFLOW }])
  expect(titledAs([], CALL_TITLES.package.toLowerCase())).toEqual([{ package: CALL_PACKAGE, of: 'package', id: CALL_PACKAGE }])
})

test('each one is found by the title that `titlesIn` shows for it', () => {
  const titles = titlesIn(PACKAGES)
  for (const { package: name, of, id } of titledAs(PACKAGES, 'e')) expect(of === 'package' ? titles.package(name) : titles[of](name, id)).toMatch(/[eé]/i)
})
