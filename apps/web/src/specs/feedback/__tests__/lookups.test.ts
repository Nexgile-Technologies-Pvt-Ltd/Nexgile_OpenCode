/** #2520: a page of Feedback asks for the one theme of its key, and for nothing when what stands in the address is no key. */
import { expect, test } from 'bun:test'
import { findThemeByKey } from '../lookups'
import type { SpecsClient } from '../../hooks/useSpecsProject'

const client = (items: unknown[]) => {
  const calls: unknown[] = []
  return { calls, client: { call: async (id: string, input: unknown) => (calls.push([id, input]), { items }) } as unknown as SpecsClient }
}

test('a theme is asked for by its key', async () => {
  const c = client([{ key: 'THM-3', title: 'Paying by invoice' }])
  expect(await findThemeByKey(c.client, 'o', 'p', 'THM-3')).toMatchObject({ title: 'Paying by invoice' })
  expect(c.calls).toEqual([['specs.themes.list', { params: { orgId: 'o', projectId: 'p' }, query: { key: 'THM-3' } }]])
  expect(await findThemeByKey(client([]).client, 'o', 'p', 'THM-4')).toBeNull()
})

test('what is no key is asked for nowhere', async () => {
  const c = client([])
  for (const key of ['', 'THM-', 'FB-3', 'THM-3x', '../themes', 'THM-'.concat('9'.repeat(30))]) expect([key, await findThemeByKey(c.client, 'o', 'p', key)]).toEqual([key, null])
  expect(c.calls).toEqual([])
})
