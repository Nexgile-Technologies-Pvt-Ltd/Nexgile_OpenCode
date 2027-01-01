/** An agent for people without an account, in TypeScript (./packages/lamp-help.ts), says the same as the one in YAML (packages/agent-spec/fixtures/v1/lamp-help). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, build, money, type PublicSpec, role } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import lampHelp from './packages/lamp-help.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/lamp-help')

test('what people without an account may have and read is the same in TypeScript and in YAML', () => {
  const built = build(lampHelp)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()].sort()).toEqual(paths)
  const [mine, theirs] = [readPackage(built.files), readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))]
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(mine.package.model.agents.help!.chat).toEqual(theirs.package.model.agents.help!.chat!)
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
})

test('a "public" of another shape is refused with what belongs there', () => {
  const right: PublicSpec = { tools: [], texts: { en: { name: 'Help', greeting: 'Hello.', data: 'We keep it for 30 days.' } } }
  const messages = (wrong: unknown) => {
    const chat = { openTo: [role('visitor')], timeZone: 'UTC', keep: '30d', maxTurns: 10, budget: { money: money('1.00', 'EUR') }, public: wrong as PublicSpec } as const
    const one = agent('talker', { role: 'R.', instructions: 'I.', model: 'main', mode: 'read', tools: [], output: { answer: 'text' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 1, chat })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {} }, contents: [one] }))
    return built.ok ? [] : built.problems.map(({ message }) => message)
  }
  expect(messages(right)).toEqual([])
  expect(messages(true)[0]).toStartWith('The agent "talker": "chat.public" says what people without an account may have:')
  expect(messages({ ...right, tools: 'search' })[0]).toStartWith('The agent "talker": "chat.public.tools" is a list of the tools of the agent:')
  expect(messages({ ...right, hand_over: {} })).toEqual(['The agent "talker": "chat.public" has no field "hand_over". Write "handOver".'])
  expect(messages({ ...right, texts: { en: { ...right.texts.en, other_way: 'Call us.' } } })).toEqual(['The agent "talker": "chat.public.texts.en" has no field "other_way". Write "otherWay".'])
  expect(messages({ ...right, look: 'blue' })[0]).toStartWith('The agent "talker": "chat.public.look" says how the window looks:')
  expect(messages({ ...right, handOver: 'service' })[0]).toStartWith('The agent "talker": "chat.public.handOver" names a workflow and the fields of its input:')
})
