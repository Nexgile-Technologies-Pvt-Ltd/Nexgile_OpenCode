/** The texts and prompts of an MCP server in TypeScript (./packages/servers.ts) say the same as in YAML (packages/agent-spec/fixtures/v1/servers). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, build, money, read, role } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import servers from './packages/servers.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/servers')

test('a tool, a text and a prompt of a server are the same in TypeScript and in YAML', () => {
  const built = build(servers)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.agents.answers!.prompts).toEqual([{ read: 'house-style', with: { language: '${input.language}' } }])
})

const style = read('style', {
  connection: 'handbook', call: { prompt: 'style', digest: `sha256:${'0'.repeat(64)}` }, input: { language: 'text' }, output: { text: 'text' },
  state: 'approved', source: { kind: 'tool', ref: 'handbook' }, owner: role('lead'), valid: { from: '2026-01-01', until: null },
})
const withPrompts = (prompts: unknown) => {
  const one = agent('talker', {
    role: 'R.', instructions: 'I.', model: 'main', mode: 'read', tools: [], input: { language: 'text' }, output: { answer: 'text' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 1,
    prompts: prompts as [typeof style],
  })
  const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), connections: { handbook: { kind: 'mcp', access: 'itself' } }, models: { main: {} }, contents: [one] }))
  return built.ok ? new TextDecoder().decode(built.files.get('agents/talker.yaml')) : built.problems.map(({ message }) => message)
}

test('a prompt can be named by its read alone, by a read that is written later, and with fixed texts', () => {
  expect(withPrompts([style])).toContain('- { read: style }')
  expect(withPrompts([() => style])).toContain('- { read: style }')
  expect(withPrompts([{ read: () => style, with: { language: 'English' } }])).toContain('- read: style\n    with: { language: English }')
})

test('prompts of another shape are refused with what belongs there', () => {
  expect(withPrompts(style)).toEqual(['The agent "talker": "prompts" is a list of reads that give a prompt: [houseStyle, { read: houseStyle, with: ({ input }) => ({ language: input.language }) }].'])
  expect(withPrompts(['style'])).toEqual(['The agent "talker": "prompts[0]" is a read that gives a prompt, or { read: houseStyle, with: ({ input }) => ({ language: input.language }) }.'])
  expect(withPrompts([{ read: style, values: {} }])).toEqual(['The agent "talker": "prompts[0]" has no field "values". Its fields are: read, with.'])
  expect(withPrompts([{ read: style, with: 'English' }])).toEqual(['The agent "talker": "prompts[0].with" has a text for each value of the prompt: ({ input }) => ({ language: input.language }).'])
})
