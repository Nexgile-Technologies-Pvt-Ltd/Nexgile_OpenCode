/** What a viewer reads about the role Editor, and when the card that was put away comes back. */
import { expect, test } from 'bun:test'
import type { RoleAsk, RoleAskResponse } from '@nexgile/platform-client'
import { askSentence, askStep } from '../AskForEditor'

const at = '2026-12-01T09:00:00.000Z'
const from = '2026-12-08T09:00:00.000Z'
const found = (ask: RoleAsk, administrators: string[] = []): RoleAskResponse => ({ ask, administrators })
const t = ((key: string, values?: object) => (values ? `${key} ${JSON.stringify(values)}` : key)) as never

test('it says who decides, by name when they have one, and how the request stands', () => {
  expect(askSentence(null, t)).toBe('web.roles.ask.lineUnnamed')
  expect(askSentence(found({ state: 'open' }), t)).toBe('web.roles.ask.lineUnnamed')
  expect(askSentence(found({ state: 'open' }, ['Olivia Owner', 'Adam Admin']), t)).toBe('web.roles.ask.line {"names":"Olivia Owner or Adam Admin"}')
  expect(askSentence(found({ state: 'waiting', at }, ['Olivia Owner']), t)).toStartWith('web.roles.ask.waiting {"date":')
  expect(askSentence(found({ state: 'waiting', at }), t)).toStartWith('web.roles.ask.waitingUnnamed')
  expect(askSentence(found({ state: 'declined', at, from }), t)).toStartWith('web.roles.ask.declined')
  expect(askSentence(found({ state: 'group', group: 'Readers' }, ['Olivia Owner']), t)).toBe('web.roles.ask.group {"group":"Readers"}')
})

test('each step is a card of its own', () => {
  const steps: RoleAsk[] = [{ state: 'none' }, { state: 'open' }, { state: 'waiting', at }, { state: 'declined', at, from }, { state: 'group', group: 'Readers' }]
  expect(steps.map(ask => askStep(found(ask)))).toEqual(['none', 'open', `waiting:${at}`, `declined:${at}`, 'group:Readers'])
})
