import { expect, test } from 'bun:test'
import type { BudgetTold } from '../../api/client.ts'
import { textsOf } from '../../i18n/all.ts'
import { toldSentence } from '../budget.ts'

const en = textsOf('en')
const de = textsOf('de')

test('whoever starts a run reads whose budget it is and until when, and no amount', () => {
  const told = (more: Partial<BudgetTold> = {}): BudgetTold => ({ for: 'agent', package: 'desk', agent: 'clerk', per: 'day', until: '2026-12-28T23:00:00.000Z', isHeld: false, message: 'In English', ...more })
  const say = (texts: typeof en, one: BudgetTold, does: 'waits' | 'refused', isTheirs = false) => toldSentence(texts, one, { does, isTheirs, moment: () => 'MOMENT' })
  expect(say(en, told(), 'waits')).toBe('The budget of the agent “clerk” for today is used up. The run begins by itself on MOMENT, or when an administrator gives more.')
  expect(say(en, told({ isHeld: true }), 'waits')).toBe('The budget of the agent “clerk” for today has nothing free now: the rest is set aside for runs that are at work. The run begins by itself as soon as something is free.')
  expect(say(en, told({ for: 'package', per: 'month' }), 'refused')).toBe('The budget of the package “desk” for this month is used up. Start it again on MOMENT or later, or ask an administrator to give more.')
  expect(say(en, told({ for: 'person' }), 'refused', true)).toStartWith('Your budget for today is used up.')
  expect(say(en, told({ for: 'person' }), 'refused')).toStartWith('The budget of the person of this run for today is used up.')
  expect(say(de, told({ for: 'other_packages', per: 'week' }), 'refused')).toBe('Das gemeinsame Budget aller anderen Pakete für diese Woche ist aufgebraucht. Starten Sie ihn am MOMENT oder später noch einmal, oder bitten Sie einen Administrator, mehr zu geben.')
  const ofUnit = { for: 'unit', package: undefined, agent: undefined, per: 'month' } as const
  expect(say(en, told({ ...ofUnit, unit: 'Europe' }), 'waits')).toBe('The budget of “Europe” in Studio for this month is used up. The run begins by itself on MOMENT, or when the budget is raised in Studio.')
  expect(say(en, told({ ...ofUnit, unit: null }), 'refused')).toBe('The budget of the organisation in Studio for this month is used up. Start it again on MOMENT or later, or ask for a higher budget in Studio.')
  for (const texts of [en, de]) for (const whom of ['unit', 'area', 'package', 'other_packages', 'agent', 'person', 'access_key'] as const) for (const isHeld of [true, false]) for (const does of ['waits', 'refused'] as const) expect(say(texts, told({ for: whom, isHeld }), does)).not.toMatch(/\{\{|undefined|USD|\d/)
})

test('whoever is held back by the share of this Runtime reads that, and no amount', () => {
  const say = (texts: typeof en, more: Partial<BudgetTold>, does: 'waits' | 'refused') => toldSentence(texts, { for: 'unit', unit: 'Europe', per: 'any_60_minutes', until: '2026-12-28T23:00:00.000Z', isHeld: false, message: 'In English', ...more }, { does, isTheirs: false, moment: () => 'MOMENT' })
  expect(say(en, { share: 'full' }, 'waits')).toBe('The share of this Runtime in the budget of “Europe” in Studio for any 60 minutes is used up. The run begins by itself on MOMENT, or when the budget is raised in Studio.')
  expect(say(en, { share: 'full', unit: null, says: 'Ask your lead.' }, 'refused')).toBe('The share of this Runtime in the budget of the organisation in Studio for any 60 minutes is used up. Start it again on MOMENT or later, or ask for a higher budget in Studio. Ask your lead.')
  const grows = 'The budget of “Europe” in Studio for any 60 minutes is not used up, but the share of this Runtime is. The others need less, so it gets more in a moment.'
  expect(say(en, { share: 'grows' }, 'waits')).toBe(`${grows} The run begins by itself.`)
  expect(say(en, { share: 'grows', isCall: true }, 'waits')).toBe(`${grows} The run waits before its next question to a model, and goes on by itself.`)
  expect(say(en, { share: 'grows', isCall: true }, 'refused')).toBe(`${grows} Try again in a minute.`)
  expect(say(de, { share: 'grows' }, 'waits')).toBe('Das Budget von „Europe“ in Studio für je 60 Minuten ist nicht aufgebraucht, der Anteil dieser Runtime aber schon. Die anderen brauchen weniger, deshalb bekommt sie gleich mehr. Der Lauf beginnt von selbst.')
})
