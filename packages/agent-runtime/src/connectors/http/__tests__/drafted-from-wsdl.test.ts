/**
 * From the WSDL file of a system to a call that it takes (docs/agents/drafts-from-openapi.md): the connection fetches the file of Yardly, which
 * checks every message as strictly as its own file says, and what is drafted from it is called as it stands.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { draftFromOpenApi } from '@nexgile/agent-ontology/from-openapi'
import type { Action, Read } from '@nexgile/agent-spec/schema'
import { DEV_YARDLY, startFakeBusiness, type FakeBusiness, type World, type YardlyState } from '../../../../../../infra/dev/fake-business.ts'
import type { JsonObject, ToolCall } from '../../../contracts/index.ts'
import { callOf, connected } from './world.ts'

let business: FakeBusiness
let world: World
beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  world = business.openWorld({ yardly: { deliveries: [{ number: 'D-1', day: '2027-03-01', weight: '12.50', items: [{ article: 'ART-1', pieces: 3 }] }] } })
})
afterAll(() => business.stop())

/** The drafts of the file at this address of Yardly, by their ids. */
async function draftsAt(openapi: string): Promise<{ entries: Map<string, JsonObject>; call(id: string, input: JsonObject, more?: Partial<ToolCall>): ReturnType<ReturnType<typeof connected>['connector']['read']> }> {
  const { connector } = connected({ url: world.urls.yardly, sign_in: { header: 'X-Api-Key' }, openapi }, DEV_YARDLY.apiKey)
  const read = await connector.description('finance', 'ledger')
  if (!read.ok) throw new Error(read.message)
  const drafts = await draftFromOpenApi({ text: read.text, ref: 'yardly', connection: 'yard', readAt: '2026-12-28T09:00:00Z' })
  if (!drafts.ok) throw new Error(drafts.message)
  const entries = new Map(drafts.finds.map(({ content }) => [content.id as string, content as JsonObject]))
  return {
    entries,
    call: (id, input, more) => {
      const entry = entries.get(id) as unknown as Read | Action
      const isWrite = 'effect' in entry
      // the address of the file is the whole one, and the connection has its beginning
      const base = new URL(world.urls.yardly).pathname
      const { path, ...others } = entry.call as unknown as JsonObject & { path: string }
      const operation = { ...others, path: path.startsWith(`${base}/`) ? path.slice(base.length) : path, ...(isWrite && { key_sent_as: entry.key_sent_as }) } as JsonObject
      return connector[isWrite ? 'write' : 'read'](callOf(operation, input, { outputSchema: entry.output as unknown as JsonObject, ...more }))
    },
  }
}

test('a read of the WSDL file is asked as it was drafted, and its answer fits', async () => {
  const { call } = await draftsAt('/services/delivery?wsdl')
  expect(await call('get-delivery', { Number: 'D-1' })).toMatchObject({ kind: 'done', output: { Number: 'D-1', Day: '2027-03-01', State: 'planned', Weight: { _text: '12.50', _unit: 'kg' }, Item: [{ Article: 'ART-1', Pieces: 3 }] } })
  expect(await call('get-delivery', { Number: 'nobody knows it' })).toMatchObject({ kind: 'done', output: { State: 'UNKNOWN', Day: null, Item: [] } })
})

test('an action too; and with the number of the message, as the question of the draft says, a second one changes nothing', async () => {
  const { entries, call } = await draftsAt('/services/planning?wsdl')
  const moves = () => (world.state().yardly as YardlyState).moves.map(({ number, to }) => [number, to])
  const input = { Number: 'D-1', Day: '2027-03-05' }
  expect(await call('move-delivery', input, { key: 'case-1/D-1' })).toMatchObject({ kind: 'done', output: { Number: 'D-1', Day: '2027-03-05' } })
  expect(moves()).toEqual([['D-1', '2027-03-05']])

  const move = entries.get('move-delivery') as JsonObject & { call: JsonObject & { soap: JsonObject } }
  move.call.soap.header = '<a:MessageID xmlns:a="http://www.w3.org/2005/08/addressing"/>'
  move.key_sent_as = { field: 'MessageID' }
  for (let turn = 0; turn < 3; turn++) expect(await call('move-delivery', { ...input, Day: '2027-03-08' }, { key: 'case-2/D-1' })).toMatchObject({ kind: 'done', output: { Day: '2027-03-08' } })
  expect(moves()).toEqual([['D-1', '2027-03-05'], ['D-1', '2027-03-08']])
  expect(await call('cancel-move', { Number: 'D-1' }, { key: 'case-3/D-1' })).toMatchObject({ kind: 'done', output: { Day: '2027-03-05' } })
})
