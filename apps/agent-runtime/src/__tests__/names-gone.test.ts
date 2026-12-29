import { expect, test } from 'bun:test'
import { type NamedSettings, namesGone, type ThereNow, whyGone } from '../names-gone.ts'

const NOW: ThereNow = { active: new Map([['letters', new Set(['author', 'reader'])]]), retired: new Set(['refunds']) }
const NONE: NamedSettings = { budgets: {}, alerts: {}, quality: {}, channels: {} }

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
    budgets: { all: { for: 'area', ...budget }, mail: { for: 'agent', package: 'letters', agent: 'writer', ...budget }, back: { for: 'package', package: 'refunds', ...budget }, fine: { for: 'agent', package: 'letters', agent: 'author', ...budget } } as unknown as NamedSettings['budgets'],
    alerts: { area: { when: { kind: 'runs_failed', percent: 5 } }, writer: { when: { kind: 'runs_failed', percent: 5, package: 'letters', agent: 'writer' } }, away: { when: { kind: 'connection_away' } } } as unknown as NamedSettings['alerts'],
    quality: { one: { package: 'letters', agent: 'writer' }, two: { package: 'letters', agent: 'reader' } },
    channels: { slack: { agents: ['letters.author', 'letters.writer', 'refunds.clerk'] }, teams: { agents: [] } },
  }, NOW)
  expect(Object.fromEntries(Object.entries(found).map(([kind, all]) => [kind, all.map(({ about }) => about)]))).toEqual({
    budgets: [{ budget: 'mail', package: 'letters', agent: 'writer' }, { budget: 'back', package: 'refunds' }],
    alerts: [{ alert: 'writer', package: 'letters', agent: 'writer' }],
    quality: [{ package: 'letters', agent: 'writer' }],
    channels: [{ channel: 'slack', package: 'letters', agent: 'writer' }, { channel: 'slack', package: 'refunds', agent: 'clerk' }],
  })
  expect(found.budgets[0]!.message).toBe('The budget "mail" stops nobody: the active release of "letters" has no agent "writer". It is right again by itself when a release has it again. Otherwise name the agent or the package in it that does the work now, or take the budget away.')
  expect(namesGone(NONE, NOW)).toEqual({ budgets: [], alerts: [], quality: [], channels: [] })
})
