/** What a setting about a memory service has to say (#2083). */
import { expect, test } from 'bun:test'
import { KNOWN_MEMORY_SERVICES } from '@nexgile/agent-spec/content-rules'
import { MEMORY_SERVICES, memoryServiceKind } from '../kinds.ts'
import { memoryServiceSchema, outerKeyOf } from '../settings.ts'

const schema = memoryServiceSchema(memoryServiceKind('mem0')!)
const wrong = (value: unknown) => schema.safeParse(value).error?.issues.map(({ path, message }) => `${path.join('.')} ${message.slice(0, 16)}`)

test('Studio names the same services, for the rules of an organisation', () => {
  expect(KNOWN_MEMORY_SERVICES).toEqual(Object.fromEntries(Object.entries(MEMORY_SERVICES).map(([id, { title }]) => [id, title])))
})

test('nobody sets one without saying yes to what it means', () => {
  expect(schema.parse({ textsLeaveTheNetwork: true })).toEqual({ address: 'https://api.mem0.ai', key: 'stored', textsLeaveTheNetwork: true })
  for (const value of [{}, { textsLeaveTheNetwork: false }, { textsLeaveTheNetwork: 'true' }]) expect(wrong(value)).toEqual(['textsLeaveTheNetwork has to be true: '])
})

test('it says where the key lies, and never the key', () => {
  const at = (key: unknown) => ({ key, textsLeaveTheNetwork: true })
  expect(outerKeyOf(schema.parse(at('stored')))).toBeNull()
  expect(outerKeyOf(schema.parse(at({ vault: 'agents/mem0#key' })))).toEqual({ source: 'vault', reference: 'agents/mem0#key' })
  expect(outerKeyOf(schema.parse(at({ aws: 'agents/mem0' })))).toEqual({ source: 'aws', reference: 'agents/mem0' })
  expect(outerKeyOf(schema.parse(at({ azure: 'agents-mem0' })))).toEqual({ source: 'azure', reference: 'agents-mem0' })
  for (const key of ['m0-a-key', { value: 'm0-a-key' }, { env: 'MEM0_KEY' }, { file: './key' }, { vault: 'agents/mem0' }]) expect(wrong(at(key))?.[0]).toStartWith('key')
})
