/** Which agents cannot work with a model that calls no tools (CNX-2, #2010). */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { expect, test } from 'bun:test'
import { agentsWithTools } from '../index.ts'

const packageOf = (agents: Record<string, object>, models?: Record<string, object>) =>
  ({ agents: Object.fromEntries(Object.entries(agents).map(([id, one]) => [id, { id, model: 'main', tools: [], ...one }])), ...(models && { models: { models } }) }) as unknown as AgentPackage

test('everything that a model has to call counts, and an agent that only writes an answer has none', () => {
  const pkg = packageOf({
    writer: {}, empty: { skills: [], team: { helpers: [] } },
    reads: { tools: ['read:get-invoice'] }, rules: { tools: ['rule:refund-limit'] }, team: { team: { helpers: [{ agent: 'writer' }] } }, skills: { skills: ['letters'] },
    memory: { memory: {} }, calculates: { calculate: { seconds: 10 } }, files: { write_files: { kinds: ['csv'] } },
  })
  expect(agentsWithTools(pkg, 'main')).toEqual(['reads', 'rules', 'team', 'skills', 'memory', 'calculates', 'files'])
})

test('only those of the role, and those for whom it stands in', () => {
  const tools = ['read:get-invoice']
  const pkg = packageOf({ one: { tools }, two: { model: 'large', tools }, three: { model: 'small', tools } }, { main: { reserve: 'spare' }, large: {} })
  expect([agentsWithTools(pkg, 'main'), agentsWithTools(pkg, 'large'), agentsWithTools(pkg, 'spare'), agentsWithTools(pkg, 'judge')]).toEqual([['one'], ['two'], ['one'], []])
})
