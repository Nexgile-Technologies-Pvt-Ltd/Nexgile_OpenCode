/** Which tools are proposed for the calls of a memory, by their names alone (REM-2). The four made-up servers with the names of today's products: `tools.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { type ReadTool, readTool } from '@nexgile/agent-spec/mcp'
import type { Json, JsonObject } from '../../../../contracts/index.ts'
import { proposeJoin } from '../propose.ts'

const TEXT = { type: 'string' }
const tool = async (name: string, fields: Record<string, Json>, { required = Object.keys(fields), ...more }: { required?: string[]; annotations?: JsonObject } = {}): Promise<ReadTool> =>
  (await readTool({ name, description: 'Does what its name says.', inputSchema: { type: 'object', properties: fields, required }, ...more }))!
/** What is proposed, without the digests. */
const proposed = async (...tools: Array<Promise<ReadTool>>) => Object.fromEntries(Object.entries(proposeJoin(await Promise.all(tools))).map(([call, { tool: name, give }]) => [call, [name, give]]))

describe('tools with names of their own', () => {
  test('a server that keeps facts about subjects', async () => {
    const got = await proposed(
      tool('store_fact', { subject: TEXT, fact: TEXT, labels: { type: 'array', items: TEXT } }, { required: ['subject', 'fact'] }),
      tool('browse_facts', { subject: TEXT, cursor: TEXT }, { required: [], annotations: { readOnlyHint: true } }),
      tool('look_up', { subject: TEXT, query: TEXT, top: { type: 'integer' } }, { required: ['query'], annotations: { readOnlyHint: true } }),
      tool('edit_fact', { factId: { type: 'integer' }, fact: TEXT }),
      tool('drop_fact', { factId: { type: 'integer' } }),
      tool('drop_subject', { subject: TEXT }),
      tool('count_facts', {}, { annotations: { readOnlyHint: true } }),
    )
    expect(got).toEqual({
      write: ['store_fact', { subject: '{owner}', fact: '{text}' }],
      list: ['browse_facts', { subject: '{owner}', cursor: '{next}' }],
      find: ['look_up', { subject: '{owner}', query: '{question}', top: '{most}' }],
      change: ['edit_fact', { factId: '{id}', fact: '{text}' }],
      delete: ['drop_fact', { factId: '{id}' }],
      forget: ['drop_subject', { subject: '{owner}' }],
    })
  })
  test('a tool that deletes one is not proposed for a whole person, and one without a person is proposed for nobody', async () => {
    const got = await proposed(tool('drop_note', { noteId: TEXT, subject: TEXT }), tool('drop_table', { table: TEXT }), tool('look_up_weather', { query: TEXT }))
    expect(got).toEqual({ delete: ['drop_note', { noteId: '{id}', subject: '{owner}' }] })
  })
})
