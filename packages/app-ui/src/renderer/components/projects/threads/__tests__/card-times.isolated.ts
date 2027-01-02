/** A card that suggests a scheduled task says when it would run, by whose clock; the line of the daily cap says until when it holds. */
import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { I18nextProvider } from 'react-i18next'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { SetupCard } from '@nexgile/shared/threads/cards'
import { installAppHost, resetAppHostForTests } from '../../../../host'
import { createTestHost } from '../../../../host/test'

mock.module('@/context/ThemeContext', () => ({ ThemeProvider: () => null, useTheme: () => ({ isDark: false }) }))
const { TooltipProvider } = await import('@nexgile/ui')
const { SetupCardView } = await import('../ProjectChatCards')
const { LimitEventLine } = await import('../ThreadLimitLines')

const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

setupI18n()
const before = (globalThis as { window?: unknown }).window
beforeEach(() => {
  ;(globalThis as { window?: unknown }).window = { electronAPI: { isChannelAvailable: () => true } }
  installAppHost(createTestHost({ workspaceAccess: 'owner' }))
})
afterEach(resetAppHostForTests)
afterAll(() => { (globalThis as { window?: unknown }).window = before })

const h = React.createElement
const inWords = (part: React.ReactNode) => renderToStaticMarkup(h(I18nextProvider, { i18n }, part))

/** What the card says under the label of a suggested task. */
function said(schedule: Record<string, unknown>): string {
  const card = { kind: 'setup_card', id: 'c1', at: '2027-01-01T08:00:00.000Z', items: [{ key: 'schedule-1', kind: 'schedule', label: 'Look at the audit', schedule: { name: 'Audit', instructions: 'Check it.', ...schedule } }] } as unknown as SetupCard
  const html = inWords(h(TooltipProvider, null, h(SetupCardView, { card, decisions: [], threads: new Map(), onAction: async () => true })))
  return /<div class="text-label-sm text-secondary">(Audit[^<]*)<\/div>/.exec(html)?.[1] ?? html
}

test('the time by the clock of whoever it was suggested for, with its zone for a reader elsewhere', () => {
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  const elsewhere = here === 'Asia/Kolkata' ? 'Europe/London' : 'Asia/Kolkata'
  expect(said({ schedule: 'weekly', day: 'monday', time: '09:00', timeZone: elsewhere })).toBe(`Audit · Every Monday at 09:00 (${elsewhere})`)
  expect(said({ schedule: 'daily', time: '18:30', timeZone: here })).toBe('Audit · Every day at 18:30')
  expect(said({ schedule: 'interval', everyMinutes: 30 })).toBe('Audit · Every 30 minutes')
})

test('a date is told in the time of the reader, and fields that say no time say nothing', () => {
  const when = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(Date.parse('2027-01-31T20:00:00Z'))
  expect(said({ schedule: 'once', at: '2027-02-01T09:00', timeZone: 'Pacific/Auckland' })).toBe(`Audit · Once, ${when}`)
  expect(said({ schedule: 'daily', time: 'nine' })).toBe('Audit')
})

test('the daily cap holds until the day of the workspace ends, which is midnight only for who shares its clock', () => {
  const line = (until?: Date) => inWords(h(LimitEventLine, { entry: { kind: 'event', id: 'e1', at: '2027-01-02T08:00:00.000Z', event: 'daily_cap', count: 20, ...(until ? { until: until.toISOString() } : {}) } }))
  expect(line(new Date(2027, 0, 3, 13))).toContain('no new thread starts until Sun 1:00 PM, when the day of this workspace ends (the cap is 20 a day)')
  for (const until of [new Date(2027, 0, 3), undefined]) expect(line(until)).toContain('no new thread starts until midnight (the cap is 20 a day)')
})
