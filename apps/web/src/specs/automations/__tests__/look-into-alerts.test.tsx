/** **Look into alerts** where people meet it in Specs (AUT-6): the card on the page Automations, and what an agent found out on the page of an alarm. */
import { describe, expect, test } from 'bun:test'
import type { IncidentAgents, IncidentRow } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { wordsOf } from '../../feedback/AlarmIncidents'
import { LookIntoAlertsView } from '../LookIntoAlerts'

setupI18n()
const t = i18n.t.bind(i18n)
const agent = (isOn: boolean) => ({ isOn }) as IncidentAgents['items'][number]
const card = (items: IncidentAgents['items'], mayManage: boolean) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><LookIntoAlertsView agents={{ items, mayManage }} orgSlug="acme dev" /></I18nextProvider>)

describe('the card on the page Automations', () => {
  test('leads an owner to the form as long as there is none, and everybody to the page after that', () => {
    expect(card([], true)).toContain('href="/o/acme%20dev/agents/incidents/set-up"')
    expect(card([], true)).toContain('No agent looks into alarms yet.')
    expect(card([], false)).toContain('href="/o/acme%20dev/agents/incidents"')
    expect(card([], false)).toContain('Owners and admins set one up.')
    expect(card([agent(true)], false)).toContain('1 agent, 1 turned on.')
    expect(card([agent(true), agent(false)], true)).toContain('2 agents, 1 turned on.')
    expect(card([agent(false)], true)).toContain('data-look-into-alerts="open"')
  })
})

describe('what stands on the alarm', () => {
  test('is the cause, that it is not known, or how far the agent is, and never a guess as a cause', () => {
    const says = (over: Partial<Pick<IncidentRow, 'state' | 'found' | 'cause'>>) => wordsOf(t, { state: 'reported', found: null, cause: null, ...over })
    expect(says({ found: true, cause: '#209 opens\u202E a connection' })).toMatch(/^Most likely: #209 opens.+ a connection$/)
    expect(says({ found: true, cause: 'a\u202Eb' })).not.toContain('\u202E')
    expect(says({ found: false, cause: 'perhaps the network' })).toBe('The cause is not known yet.')
    expect(new Set([says({ state: 'waiting' }), says({ state: 'not_looked' }), says({ state: 'failed' }), says({ found: false })]).size).toBe(4)
    // while it looks again, the report of before still stands
    expect(says({ state: 'looking', found: true, cause: 'x' })).toBe('Most likely: x')
  })
})
