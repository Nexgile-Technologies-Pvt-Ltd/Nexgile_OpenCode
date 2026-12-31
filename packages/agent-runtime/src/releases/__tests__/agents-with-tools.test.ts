/** Which agents cannot work with a model that calls no tools (CNX-2, #2010), and which packages need a part of the area (GRD-7, #2185). */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { expect, test } from 'bun:test'
import { agentsWithTools, featuresOf } from '../index.ts'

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

test('a package that does something with links, dates, ages, numbers of devices, towns, organisations or jobs needs the part that finds them', () => {
  const needs = (more: { rules?: object; steps?: object[]; connection?: object }): boolean =>
    featuresOf({
      manifest: { content_rules: more.rules }, agents: {}, reads: {}, actions: {}, judges: {}, javascript: {}, python: {}, skills: {}, rules: {}, workflows: more.steps ? { one: { id: 'one', triggers: [], steps: more.steps } } : {},
      connections: { connections: more.connection ? { house: { kind: 'mcp', ...more.connection } } : {} },
    } as unknown as AgentPackage).includes('organization_rules')
  const rule = (...kinds: string[]) => ({ rules: { data: [{ kinds, then: 'hide' }] } })
  expect([needs({}), needs(rule('iban', 'birth_date')), needs({ connection: { hide: ['email'] } })]).toEqual([false, false, false])
  for (const kind of ['link', 'date', 'time', 'age', 'device_number', 'town', 'country', 'region', 'organisation', 'job']) expect([kind, needs(rule('iban', kind))]).toEqual([kind, true])
  expect([needs({ rules: { data: [], hidden_as: { date: 'year' } } }), needs({ connection: { hide: ['email', 'link'] } })]).toEqual([true, true])
  const keep = (hide: string[]) => needs({ steps: [{ kind: 'keep-in-knowledge', id: 'keep', hide }] })
  expect([keep(['name']), keep(['name', 'date'])]).toEqual([false, true])
})
