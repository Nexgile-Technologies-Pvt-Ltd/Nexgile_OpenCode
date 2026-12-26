/** The titles of workflows for the lists: from the packages that are in use, and a list never waits long for them or fails without them. */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { Runtime } from '../../runtime.ts'
import { workflowTitles } from '../workflow-titles.ts'

const packageOf = (name: string, titles: Record<string, string>): AgentPackage => ({ manifest: { name }, workflows: Object.fromEntries(Object.entries(titles).map(([id, title]) => [id, { title }])) }) as unknown as AgentPackage

/** What the lines say, and the titles for an area whose packages come like this. */
async function titled(inUse: (area: string) => Promise<AgentPackage[]>) {
  const lines: string[] = []
  const runtime = { releases: { inUse }, log: { warn: (event: string) => lines.push(event) } } as unknown as Runtime
  return { titleOf: await workflowTitles(runtime, 'finance'), lines }
}

test('the active release says the title, and an older one that a run still uses says those that the active one lost', async () => {
  const { titleOf, lines } = await titled(async (area) => (area === 'finance' ? [packageOf('refunds', { refund: 'Refund a customer' }), packageOf('orders', { refund: 'Another one' }), packageOf('refunds', { refund: 'Refund', remind: 'Send a reminder' })] : []))
  expect([titleOf('refunds', 'refund'), titleOf('orders', 'refund'), titleOf('refunds', 'remind')]).toEqual(['Refund a customer', 'Another one', 'Send a reminder'])
  expect([titleOf('refunds', 'gone'), titleOf('orders', 'remind'), titleOf('gone', 'refund'), titleOf('refunds', 'constructor'), titleOf('refunds', '__proto__')]).toEqual([null, null, null, null, null])
  expect(lines).toEqual([])
})

test('when the packages cannot be read, the list has no titles, and the log says so', async () => {
  const { titleOf, lines } = await titled(async () => { throw new Error('the store is away') })
  expect(titleOf('refunds', 'refund')).toBeNull()
  expect(lines).toEqual(['list_shown_without_titles'])
})

test('a list does not wait for packages that do not come', async () => {
  const before = performance.now()
  const { titleOf } = await titled(() => new Promise(() => {}))
  expect(titleOf('refunds', 'refund')).toBeNull()
  expect(performance.now() - before).toBeLessThan(5_000)
})
