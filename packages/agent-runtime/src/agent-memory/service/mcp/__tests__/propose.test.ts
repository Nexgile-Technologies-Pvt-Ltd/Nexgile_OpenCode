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
  test('where an entry is deleted by a name, the Runtime gives it that name, also when the field can stay empty', async () => {
    const got = await proposed(tool('save_memory', { key: TEXT, value: TEXT, title: TEXT }, { required: ['value'] }), tool('list_memories', { prefix: TEXT }, { required: [] }), tool('delete_memory', { key: TEXT }), tool('read_memory', { key: TEXT }))
    expect(got).toEqual({ write: ['save_memory', { key: '{name}', value: '{text}' }], list: ['list_memories', {}], delete: ['delete_memory', { key: '{name}' }], read: ['read_memory', { key: '{name}' }] })
  })
  test('a tool that nobody could call, because its fields are described with something from elsewhere, is not proposed', async () => {
    const add = (content: Json) => tool('add_memory', { content, user_id: TEXT })
    expect((await add({ $ref: 'https://tools.acme.example/text.json' })).problem).not.toBeNull()
    expect(await proposed(add({ $ref: 'https://tools.acme.example/text.json' }))).toEqual({})
    expect(await proposed(add(TEXT))).toEqual({ write: ['add_memory', { content: '{text}', user_id: '{owner}' }] })
  })
  test('a tool that deletes one is not proposed for a whole person, and one without a person is proposed for nobody', async () => {
    const got = await proposed(tool('drop_note', { noteId: TEXT, subject: TEXT }), tool('drop_table', { table: TEXT }), tool('look_up_weather', { query: TEXT }))
    expect(got).toEqual({ delete: ['drop_note', { noteId: '{id}', subject: '{owner}' }] })
  })
})
