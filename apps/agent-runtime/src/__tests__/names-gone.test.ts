import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { expect, test } from 'bun:test'
import { type NamedHere, namesGone, standStill, subjectGone, type ThereNow, whyGone } from '../names-gone.ts'

const workflow = (...kinds: string[]) => ({ title: 'A letter', triggers: kinds.map((kind) => ({ id: kind, kind })) })
const LETTERS = {
  manifest: { name: 'letters', title: 'Letters' },
  agents: { author: { title: 'Author', chat: { open_to: [], public: {} } }, reader: { title: 'Reader', chat: { open_to: [] } } },
  workflows: { letter: workflow('api'), night: workflow('schedule') },
} as unknown as AgentPackage
const NOW: ThereNow = { active: new Map([['letters', LETTERS]]), retired: new Set(['refunds']) }
const NONE: NamedHere = { budgets: {}, alerts: {}, quality: {}, channels: {}, publicAgents: [], offers: [], connections: new Set(), hasChat: true }
const EMPTY = { 'budget.agent_gone': [], 'alert.agent_gone': [], 'alert.subject_gone': [], 'quality.agent_gone': [], 'channel.agent_gone': [], 'public.agent_gone': [], 'a2a.agent_gone': [] }

test('gone is an agent that the active release has not, and a package of which somebody has retired the last release', () => {
  expect(whyGone({ package: 'letters', agent: 'author' }, NOW)).toBeNull()
  expect(whyGone({ package: 'letters' }, NOW)).toBeNull()
  expect(whyGone({ package: 'letters', agent: 'writer' }, NOW)).toBe('the active release of "letters" has no agent "writer"')
  for (const whom of [{ package: 'refunds' }, { package: 'refunds', agent: 'clerk' }]) expect(whyGone(whom, NOW)).toBe('no release of "refunds" is active any more')
  // somebody writes the settings before the first release comes
  expect(whyGone({ package: 'orders', agent: 'desk' }, NOW)).toBeNull()
  // a name that every object of the language has is no agent
  expect(whyGone({ package: 'letters', agent: 'constructor' }, NOW)).not.toBeNull()
})

test('each setting that names one is said once, and those of the area, of a team or of a connection never', () => {
  const budget = { per: 'month', runs: 10, atEnd: 'warn' } as const
  const found = namesGone({
    ...NONE,
    budgets: { all: { for: 'area', ...budget }, mail: { for: 'agent', package: 'letters', agent: 'writer', ...budget }, back: { for: 'package', package: 'refunds', ...budget }, fine: { for: 'agent', package: 'letters', agent: 'author', ...budget } },
    alerts: { area: { when: { kind: 'runs_failed', percent: 5 } }, writer: { when: { kind: 'runs_failed', percent: 5, package: 'letters', agent: 'writer' } }, away: { when: { kind: 'connection_away' } } } as unknown as NamedHere['alerts'],
    quality: { one: { package: 'letters', agent: 'writer' }, two: { package: 'letters', agent: 'reader' } },
    channels: { slack: { agents: ['letters.author', 'letters.writer', 'refunds.clerk'] }, teams: { agents: [] } },
  }, NOW)
  expect(Object.fromEntries(Object.entries(found).map(([code, all]) => [code, all.map(({ about }) => about)]))).toEqual({
    ...EMPTY,
    'budget.agent_gone': [{ budget: 'mail', package: 'letters', agent: 'writer' }, { budget: 'back', package: 'refunds' }],
    'alert.agent_gone': [{ alert: 'writer', package: 'letters', agent: 'writer' }],
    'quality.agent_gone': [{ package: 'letters', agent: 'writer' }],
    'channel.agent_gone': [{ channel: 'slack', package: 'letters', agent: 'writer' }, { channel: 'slack', package: 'refunds', agent: 'clerk' }],
  })
  expect(found['budget.agent_gone'][0]!.message).toBe('The budget "mail" stops nobody: the active release of "letters" has no agent "writer". It is right again by itself when a release has it again. Otherwise name the agent or the package in it that does the work now, or take the budget away.')
  expect(namesGone(NONE, NOW)).toEqual(EMPTY)
})

test('visitors get no answer from an agent that is gone, and none from one that is not made for them any more', () => {
  const open = (name: string, of: string, agent: string) => ({ name, package: of, agent })
  const found = namesGone({ ...NONE, publicAgents: [open('help', 'letters', 'author'), open('read', 'letters', 'reader'), open('old', 'letters', 'writer'), open('money', 'refunds', 'clerk'), open('soon', 'orders', 'desk')] }, NOW)
  expect(found['public.agent_gone'].map(({ about, message }) => [about, message.slice(0, message.indexOf('. '))])).toEqual([
    [{ name: 'read', package: 'letters', agent: 'reader' }, 'Visitors get no answer from "read": the active release of "letters" does not say any more that the agent "reader" is made for people without an account'],
    [{ name: 'old', package: 'letters', agent: 'writer' }, 'Visitors get no answer from "old": the active release of "letters" has no agent "writer"'],
    [{ name: 'money', package: 'refunds', agent: 'clerk' }, 'Visitors get no answer from "money": no release of "refunds" is active any more'],
  ])
})

test('agents of other platforms find nothing where the agent, the workflow or its start for them is gone', () => {
  const offer = (address: string, kind: 'agent' | 'workflow', name: string, of = 'letters') => ({ address, kind, package: of, name })
  const offers = [offer('a', 'agent', 'reader'), offer('b', 'agent', 'writer'), offer('c', 'workflow', 'letter'), offer('d', 'workflow', 'night'), offer('e', 'workflow', 'gone'), offer('f', 'workflow', 'refund', 'refunds'), offer('g', 'workflow', 'x', 'orders')]
  expect(namesGone({ ...NONE, offers }, NOW)['a2a.agent_gone'].map(({ about }) => about)).toEqual([
    { address: 'b', package: 'letters', agent: 'writer' }, { address: 'd', package: 'letters', workflow: 'night' }, { address: 'e', package: 'letters', workflow: 'gone' }, { address: 'f', package: 'refunds', workflow: 'refund' },
  ])
  // nobody talks with an agent here, so nobody else does
  expect(standStill({ ...NONE, offers, hasChat: false }, NOW).map(({ id }) => id)).toEqual(['a', 'b', 'd', 'e', 'f'])
})

test('an alert about a connection or a budget that nobody has any more never comes', () => {
  const alerts = {
    away: { when: { kind: 'connection_away', connection: 'crm' } }, here: { when: { kind: 'connection_away', connection: 'shop' } }, any: { when: { kind: 'connection_away' } },
    spent: { when: { kind: 'budget', budget: 'mail', percent: 80 } }, fine: { when: { kind: 'budget', budget: 'all', percent: 80 } },
  } as unknown as NamedHere['alerts']
  const named = { ...NONE, alerts, connections: new Set(['shop']), budgets: { all: { for: 'area', per: 'month', runs: 10, atEnd: 'warn' } } as NamedHere['budgets'] }
  expect(namesGone(named, NOW)['alert.subject_gone'].map(({ about, message }) => [about, message.slice(0, message.indexOf('. '))])).toEqual([
    [{ alert: 'away', connection: 'crm' }, 'The alert "away" never comes: this area has no connection "crm" any more'],
    [{ alert: 'spent', budget: 'mail' }, 'The alert "spent" never comes: this area has no budget "mail" any more'],
  ])
  expect(subjectGone({ when: { kind: 'budget', budget: 'constructor', percent: 80 } }, named)).toEqual({ kind: 'budget', id: 'constructor' })
})
