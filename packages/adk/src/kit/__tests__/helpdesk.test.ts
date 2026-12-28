/** An agent that people talk with, in TypeScript (./packages/helpdesk.ts), says the same as the one in YAML (packages/agent-spec/fixtures/v1/helpdesk). */
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { agent, agentPackage, build, money, role } from '@nexgile/adk'
import { describeChanges } from '@nexgile/agent-spec/changes'
import { checkPackage } from '@nexgile/agent-spec/check'
import { readPackage } from '@nexgile/agent-spec/files'
import helpdesk from './packages/helpdesk.ts'

const YAML = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/helpdesk')

test('who may talk with the agent, how long and for how much is the same in TypeScript and in YAML', () => {
  const built = build(helpdesk)
  if (!built.ok) throw new Error(built.problems.map(({ file, path, message }) => `${file} ${path.join('.')}: ${message}`).join('\n'))
  expect(checkPackage(built.files).findings).toEqual([])
  const paths = [...new Bun.Glob('**/*').scanSync(YAML)].map((path) => path.replaceAll('\\', '/')).sort()
  expect([...built.files.keys()]).toEqual(paths)
  const mine = readPackage(built.files)
  const theirs = readPackage(new Map(paths.map((path) => [path, new Uint8Array(readFileSync(join(YAML, path)))] as const)))
  if (!mine.ok || !theirs.ok) throw new Error('One of the two cannot be read.')
  expect(describeChanges(theirs.package, mine.package)).toMatchObject({ changes: [], unreadable: [] })
  expect(mine.package.model.agents.refunds!.chat).toEqual({
    open_to: ['role:employee'], time_zone: 'Europe/Berlin', keep: '30d', max_turns: 100, budget: { money: { amount: '2.00', currency: 'EUR' }, tokens: 400_000 },
    history: { last: 8, older: 'summary', model: 'main' },
    examples: ['Has the invoice inv-1001 been paid?', 'A customer sends something back. What are the rules?', 'Please refund 24.80 EUR for the invoice inv-1001.'],
  })
})

test('a "chat" of another shape is refused with what belongs there', () => {
  const chat = { openTo: [role('employee')], timeZone: 'UTC', keep: '30d', maxTurns: 10, budget: { money: money('1.00', 'EUR') } } as const
  const messages = (wrong: unknown) => {
    const one = agent('talker', { role: 'R.', instructions: 'I.', model: 'main', mode: 'read', tools: [], output: { answer: 'text' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 1, chat: wrong as typeof chat })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {} }, contents: [one] }))
    return built.ok ? [] : built.problems.map(({ message }) => message)
  }
  expect(messages(chat)).toEqual([])
  expect(messages(true)[0]).toStartWith('The agent "talker": "chat" says who may talk with the agent, and how much:')
  expect(messages({ ...chat, open_to: [] })).toEqual(['The agent "talker": "chat" has no field "open_to". Write "openTo".'])
  expect(messages({ ...chat, budget: '2.00' })[0]).toStartWith('The agent "talker": "chat.budget" says what one conversation may cost:')
  expect(messages({ ...chat, budget: { ...chat.budget, money: undefined } }).length).toBeGreaterThan(0)
  expect(messages({ ...chat, history: 8 })).toEqual([`The agent "talker": "chat.history" says what the agent hears of what was said before: { last: 8, older: 'summary' }.`])
  expect(messages({ ...chat, history: { newest: 8 } })[0]).toStartWith('The agent "talker": "chat.history" has no field "newest".')
  expect(messages({ ...chat, history: { last: 0 } }).length).toBeGreaterThan(0)
})

test('what an agent hears of earlier messages is written as it is given, and not at all when nothing is said', () => {
  const chat = { openTo: [role('employee')], timeZone: 'UTC', keep: '30d', maxTurns: 10, budget: { money: money('1.00', 'EUR') } } as const
  const written = (history?: { last?: number; older?: 'summary' | 'left_out'; model?: string }) => {
    const one = agent('talker', { role: 'R.', instructions: 'I.', model: 'main', mode: 'read', tools: [], output: { answer: 'text' }, budget: { money: money('0.10', 'EUR') }, maxModelCalls: 1, chat: { ...chat, history } })
    const built = build(agentPackage({ name: 'a', version: '1.0.0', title: 'A', description: 'A.', owner: role('head'), models: { main: {}, small: {} }, contents: [one] }))
    if (!built.ok) throw new Error(built.problems.map(({ message }) => message).join(' '))
    const read = readPackage(built.files)
    if (!read.ok) throw new Error('The format cannot read what the kit has written.')
    return read.package.model.agents.talker!.chat!
  }
  expect(written()).not.toHaveProperty('history')
  expect(written({ last: 4 }).history).toEqual({ last: 4 })
  expect(written({ last: 12, older: 'summary', model: 'small' }).history).toEqual({ last: 12, older: 'summary', model: 'small' })
  expect(written({ older: 'left_out' }).history).toEqual({ older: 'left_out' })
})
