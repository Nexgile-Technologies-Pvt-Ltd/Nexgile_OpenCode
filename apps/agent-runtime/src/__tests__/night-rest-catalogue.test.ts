/** What counts as a telephone that rings (docs/agents/night-rest.md#what-counts) goes by the names in the catalogue of the ready connections. A new action of a chat program has to be known there. */
import { expect, test } from 'bun:test'
import { APPS } from '@nexgile/agent-connectors/all'
import { mayReach } from '@nexgile/agent-runtime/night-rest'

const reaches = (app: string, action: string) => mayReach({ id: 'tell', title: 'Do it', connection: app, app, operation: { action } }, {})
const idsOf = (app: string): string[] => Object.keys(APPS[app]!.actions)

test('each action of Telegram and of X with which an agent writes to one person is known as one', () => {
  const sending = idsOf('telegram').filter((id) => /^(?:send|forward)-/.test(id))
  expect(sending.length).toBeGreaterThan(3)
  expect(sending.map((id) => [id, reaches('telegram', id)])).toEqual(sending.map((id) => [id, 'chat']))
  expect([idsOf('x').includes('write-message'), reaches('x', 'write-message'), reaches('x', 'write-post')]).toEqual([true, 'chat', null])
})

test('no other ready connection is taken for a telephone without a number in its fields', () => {
  const others = Object.keys(APPS).filter((app) => app !== 'telegram' && app !== 'x').flatMap((app) => idsOf(app).map((id) => [app, id, reaches(app, id)]))
  expect(others.length).toBeGreaterThan(100)
  expect(others.filter(([, , what]) => what !== null)).toEqual([])
})
